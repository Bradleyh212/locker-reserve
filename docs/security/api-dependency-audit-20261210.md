# API dependency audit, December 10, 2026

Branch `feature/mobile-ui-integration`, checkpoint `77907e2`, API lockfile. Node 24.22.2 and npm 11.19.1 reproduced the Mac report with a fresh writable cache. **26 affected package entries** include one critical, five high and 20 moderate. **The production-only install has four high entries**. npm counts affected parents as well as packages with advisories.

## Production exposure

The Docker runner uses `npm ci --omit=dev`. Its lockfile includes `@prisma/client@6.19.3 → prisma@6.19.3 → @prisma/config@6.19.3 → deepmerge-ts@7.1.5 / effect@3.21.0`. npm flags the last four packages in that chain. The builder and the one-shot migrator contain the full installation. These are image-recipe and lockfile findings. The deployed image was outside the scope of this check.

| Package with an advisory | Exposure in LockerReserve | Remediation target |
|---|---|---|
| `deepmerge-ts@7.1.5` (high) | Recursive object graphs can exhaust the stack during a merge. The identified consumer is Prisma's configuration loader. No API handler passing customer data to this function was found. | Use a compatible Prisma release containing deepmerge-ts 8.0.0 or later. [Advisory](https://github.com/advisories/GHSA-ggr8-5vv4-36mx) |
| `effect@3.21.0` (high) | Certain template-literal schema decoders can exhaust CPU. Prisma pins the package in its configuration dependency. No request handler using the affected decoder was found. | Use a compatible Prisma release containing Effect 3.22.1 or later. [Advisory](https://github.com/advisories/GHSA-7589-6fvf-x4pw) |

npm proposes Prisma 7.10.1, a major upgrade. Review the CLI, client, generation, engine and migration configuration together. Test a candidate against the frozen schema, all 17 migrations, backup/restore and the payment, reservation and device suites before adopting it. Verify the rebuilt runner's dependency tree and repeat the production audit. Treat the two production advisories as open until the patched image is verified.

## Build, migration-image and developer tooling

| Package with advisories | Exposure | Recommended change |
|---|---|---|
| `cross-spawn@7.0.6` (critical) | Used by ESLint and Jest tooling. The three advisories involve Windows command execution. The API runner omits the package and the Debian build/migration images do not meet the Windows prerequisite. Review Windows developer and CI uses. | Prioritize a compatible lockfile refresh to at least 7.1.1 to cover all three. [Critical advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) · [Additional fix](https://github.com/advisories/GHSA-w3gc-668g-rf8f) |
| `brace-expansion@1.1.14` (high) | Pattern expansion in lint/build tooling can consume CPU, memory or stack. | Refresh the affected 1.x copy to at least 1.1.21. [Advisory](https://github.com/advisories/GHSA-q2hr-2g5m-vwhr) |
| `glob@10.5.0 / 13.0.6` and `minimatch@9.0.9 / 10.2.6 / 11.0.9` (moderate package entries) | File discovery, filtering and coverage in Nest CLI, Jest and TypeScript lint tooling. Issues include expensive matching, cancellation and inaccurate ignore/escape handling. | Refresh the owning packages. Verify the resolved graph covers glob 14.0.6 and minimatch 11.0.10 fixes or patched backports. npm proposes Nest CLI 12.0.15. Check CLI compatibility and test coverage selection separately. [Glob advisory](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) · [Minimatch advisory](https://github.com/advisories/GHSA-3924-r96c-gp9w) |
| `terser@5.46.1` (moderate) | The Nest webpack toolchain can retain input source content in generated source maps when affected minification is used. No customer request path was identified. | Refresh to at least 5.51.3 and inspect any published source maps. [Advisory](https://github.com/advisories/GHSA-6jpm-p5cq-9q44) |

The remaining 17 moderate entries inherit findings through the toolchain. `@jest/core`, `@jest/expect`, `@jest/globals`, `@jest/reporters`, `@jest/transform`, `@nestjs/cli`, `babel-jest`, `babel-plugin-istanbul`, `jest`, `jest-circus`, `jest-cli`, `jest-config`, `jest-resolve-dependencies`, `jest-runner`, `jest-runtime`, `jest-snapshot`, `test-exclude`.

## Reproduction and closure

From the repository root, run these read-only checks. An audit exits nonzero while findings remain.

```sh
cd services/api
audit_cache=$(mktemp -d)
npm audit --cache="$audit_cache" --json > "$audit_cache/full.json"
npm audit --cache="$audit_cache" --omit=dev --json > "$audit_cache/production.json"
npm ls --package-lock-only --omit=dev @prisma/client prisma @prisma/config deepmerge-ts effect
```

Review compatible lockfile updates in a separate dependency change. Run clean build, lint, test and migration jobs, compare both audit reports and review any remaining advisories before accepting a major upgrade. This review made no dependency changes.
