#!/usr/bin/env python3
"""Select release checks and carry prior passes only for unchanged inputs."""
import argparse
import fnmatch
import json
from pathlib import Path
import re
import subprocess

SURFACES = ("api", "mobile", "web")
DB_CHECKS = {"build94", "api-migrations", "api-device-db", "api-publication", "api-realtime", "api-http"}
NATIVE = {"ios-prebuild", "ios-pods", "ios-release"}
ALL = {
    "supervisor", "staging-runtime-config", "staging-window", "staging-cd", "firmware-host", "docker-local",
    "api-client", "api-typecheck", "api-build", "api-unit", "api-network-unit", "staging", "reservation",
    "api-db-start", "api-db-cleanup", "mobile-typecheck", "mobile-lint", "mobile-unit", "mobile-ios-bundle",
    "mobile-chromium", "mobile-browser", "web-lint", "web-typecheck", "web-chromium", "web-build", "web-browser",
} | DB_CHECKS | NATIVE | {
    f"{surface}-{suffix}" for surface in SURFACES for suffix in ("install", "audit", "audit-production")
}


def git(*args):
    return subprocess.check_output(["git", *args]).decode()


def changed_inputs(base):
    return set(filter(None, (
        git("diff", "--name-only", "-z", base, "--") +
        git("ls-files", "--others", "--exclude-standard", "-z")
    ).split("\0")))


def runtime_graph(base, surface):
    manifest = f"services/{surface}/package.json"
    lockfile = f"services/{surface}/package-lock.json"

    def project(package, lock):
        return ({key: value for key, value in package.items() if key not in ("devDependencies", "overrides")},
                {key: value for key, value in lock["packages"].items() if key and not value.get("dev")})

    return project(json.loads(git("show", f"{base}:{manifest}")), json.loads(git("show", f"{base}:{lockfile}"))) != project(
        json.loads(Path(manifest).read_text()), json.loads(Path(lockfile).read_text()))


def inputs(base):
    parts = changed_inputs(base)

    def touched(*patterns):
        return any(fnmatch.fnmatchcase(p, pattern) for p in parts for pattern in patterns)

    changes = set()
    for s in SURFACES:
        if touched(f"services/{s}/package*.json"):
            changes.update({f"{s}-install", f"{s}-audit"})
        if runtime_graph(base, s):
            changes.add(f"{s}-audit-production")

    if touched("scripts/dev-supervisor.py", "scripts/test-dev-supervisor.py"):
        changes.add("supervisor")
    if touched("scripts/staging/*", "infra/staging/*"):
        changes.add("staging")
    if touched("services/api/scripts/runtime-config.cjs", "scripts/staging/runtime-config.test.cjs"):
        changes.add("staging-runtime-config")
    if touched("scripts/staging/maintenance.py", "scripts/staging/test-window.py"):
        changes.add("staging-window")
    if touched("scripts/staging/cd.py", "scripts/staging/test-cd.py", "scripts/staging/preflight.py"):
        changes.add("staging-cd")
    if touched("firmware/*"):
        changes.add("firmware-host")

    api_runtime = any(p.startswith("services/api/src/") and not p.endswith(".spec.ts") for p in parts)
    api_image = api_runtime or runtime_graph(base, "api") or touched(
        "services/api/Dockerfile", "services/api/prisma/*", "services/api/tsconfig*.json",
        "services/api/nest-cli.json", "services/api/scripts/runtime-config.cjs", "services/api/scripts/owner-access.cjs")
    web_image = runtime_graph(base, "web") or touched(
        "services/web/Dockerfile", "services/web/app/*", "services/web/src/*",
        "services/web/public/*", "services/web/next.config.*", "services/web/tsconfig*.json",
        "services/web/postcss.config.*", "services/web/tailwind.config.*")
    if api_image or web_image:
        changes.add("staging")
    if api_image:
        changes.update(DB_CHECKS | {"api-client", "api-typecheck", "api-build", "api-unit", "api-network-unit", "reservation"})
    if touched("services/api/test/reservation/*", "services/api/test/jest-reservation.json",
               "scripts/test-reservation-e2e.sh", "infra/test/reservation-compose.yml"):
        changes.add("reservation")
    if touched("services/api/package*.json"):
        changes.add("api-build")
    if touched("services/api/src/*.spec.ts", "services/api/package*.json", "services/api/scripts/*.test.cjs"):
        changes.update({"api-typecheck", "api-unit"})
    if touched("services/api/src/*.integration.spec.ts"):
        changes.add("api-device-db")
    if touched("services/api/src/devices/device-socket.spec.ts", "services/api/src/proxy-http.spec.ts"):
        changes.add("api-network-unit")
    if touched("services/api/src/devices/realtime-benchmark.spec.ts"):
        changes.add("api-realtime")
    if touched("services/api/test/*.e2e-spec.ts", "services/api/test/jest-e2e.json"):
        changes.add("api-http")
    if touched("scripts/staging/test-build94-upgrade.sh"):
        changes.add("build94")

    if touched("services/mobile/app/*", "services/mobile/src/*", "services/mobile/assets/*",
               "services/mobile/app.json", "services/mobile/metro.config.*", "services/mobile/babel.config.*",
               "services/mobile/package*.json", "services/mobile/tsconfig.json"):
        changes.update({"mobile-typecheck", "mobile-lint", "mobile-unit", "mobile-browser", "mobile-ios-bundle"})
    if touched("services/mobile/tests/*.test.mjs"):
        changes.update({"mobile-unit", "mobile-lint"})
    if touched("services/mobile/tests/browser/*", "services/mobile/playwright.config.*"):
        changes.update({"mobile-browser", "mobile-lint"})
    if touched("services/mobile/app.json", "services/mobile/app.config.*", "services/mobile/modules/*",
               "services/mobile/ios/*", "services/mobile/plugins/*", "services/mobile/package*.json"):
        changes.update(NATIVE)

    if web_image:
        changes.update({"web-typecheck", "web-lint", "web-build", "web-browser"})
    if touched("services/web/tests/*", "services/web/playwright.config.*"):
        changes.add("web-browser")
    if touched("services/web/eslint.config.*", "services/web/package*.json"):
        changes.add("web-lint")
    return changes, api_image or web_image


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--resume", type=Path)
    parser.add_argument("--baseline")
    parser.add_argument("--only")
    args = parser.parse_args()
    if args.resume and not args.baseline:
        parser.error("--resume requires --baseline with the commit tested by the earlier run")
    if args.baseline and not args.resume:
        parser.error("--baseline is only used with --resume")
    status = {}
    staging_image = ""
    identities = {}
    changed = set()
    base = ""
    if args.resume:
        base = git("rev-parse", "--verify", args.baseline + "^{commit}").strip()
        recorded = args.resume / "tested-commit.txt"
        if recorded.is_file() and recorded.read_text().strip() != base:
            parser.error("--baseline differs from the commit recorded by the previous run")
        for line in (args.resume / "summary.txt").read_text().splitlines():
            columns = line.split()
            if len(columns) >= 2:
                status[columns[1]] = columns[0]
        changed, rebuild = inputs(base)
        if not rebuild and (args.resume / "staging.log").exists():
            log = (args.resume / "staging.log").read_text()
            match = re.search(r"(?m)^(?: Image locker-staging-api:(pr38-mac-\d+) Built\s*|Reuse staging images (pr38-mac-\d+))$", log)
            if match:
                staging_image = match[1] or match[2]
                for service in ("api", "web", "migrate"):
                    reused = re.search(rf"(?m)^Staging image {service} (sha256:[0-9a-f]{{64}})$", log)
                    built = re.search(rf"(?m)^#(\d+) naming to docker.io/library/locker-staging-{service}:{staging_image} done$", log)
                    if reused:
                        identities[service] = [reused[1]]
                    elif built:
                        identities[service] = re.findall(
                            rf"(?m)^#{built[1]} exporting (?:config|manifest(?: list)?) (sha256:[0-9a-f]{{64}}) done$", log)
                if not all(identities.get(s) for s in ("api", "web", "migrate")):
                    staging_image = ""

    carried = {s for s in ALL - changed if status.get(s) in ("PASS", "CARRIED")}
    if args.only:
        selected = set(args.only.split(","))
        if selected - ALL:
            parser.error("unknown checks: " + ", ".join(sorted(selected - ALL)))
    else:
        selected = ALL - carried

    # Add setup only when it is unavailable or shared by a new disposable DB.
    if selected & DB_CHECKS:
        selected.update({"api-db-start", "api-migrations", "api-db-cleanup"})
    if selected & {"staging", "reservation", "api-db-start"}:
        selected.add("docker-local")
    if selected & ({"api-typecheck", "api-build", "api-unit", "api-network-unit", "reservation"} | DB_CHECKS):
        if "api-install" not in carried or not Path("services/api/node_modules").is_dir():
            selected.add("api-install")
        if "api-install" in selected or "api-client" not in carried or not Path("services/api/node_modules/.prisma/client").is_dir():
            selected.add("api-client")
    if "api-client" in selected and ("api-install" not in carried or not Path("services/api/node_modules").is_dir()):
        selected.add("api-install")
    for surface in ("mobile", "web"):
        offline = {f"{surface}-audit", f"{surface}-audit-production"}
        if any(s.startswith(surface + "-") and s not in offline for s in selected) or (surface == "mobile" and selected & NATIVE):
            if f"{surface}-install" not in carried or not Path(f"services/{surface}/node_modules").is_dir():
                selected.add(f"{surface}-install")
        if f"{surface}-browser" in selected and f"{surface}-chromium" not in carried:
            selected.add(f"{surface}-chromium")
    if "web-browser" in selected and ("web-build" not in carried or not Path("services/web/.next/BUILD_ID").is_file()):
        selected.add("web-build")
    if "ios-release" in selected:
        selected.add("ios-pods")
    if "ios-pods" in selected:
        selected.add("ios-prebuild")
    print(f"baseline {base or '-'}")
    print(f"staging-image {staging_image or '-'}")
    if staging_image:
        for service, digests in sorted(identities.items()):
            print(f"staging-{service}-id {' '.join(digests)}")
    for s in sorted(ALL):
        state = "RUN" if s in selected else "CARRIED" if s in carried else "NOT-RUN"
        print(f"{s} {state}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        raise SystemExit(f"Could not plan verification: {error}") from error
