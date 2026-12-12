#!/bin/sh
# Run independent release checks even when an earlier suite fails.
set -u
umask 077
use_installed=0
resume=
baseline=
only=
usage() {
  printf '%s\n' 'Usage: sh scripts/test-pr38-mac.sh [--use-installed] [--only check[,check...]] [--resume log-dir --baseline commit]' >&2
  exit 2
}
while [ "$#" -gt 0 ]; do
  case "$1" in
    --use-installed) use_installed=1 ;;
    --only) [ "$#" -ge 2 ] || usage; only=$2; shift ;;
    --resume) [ "$#" -ge 2 ] || usage; resume=$2; shift ;;
    --baseline) [ "$#" -ge 2 ] || usage; baseline=$2; shift ;;
    *) usage ;;
  esac
  shift
done
cd "$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)" || exit 1

mkdir -p .local-dev || exit 1
logs=$(mktemp -d "$PWD/.local-dev/pr38-mac.XXXXXX") || exit 1
summary="$logs/summary.txt"
plan="$logs/plan.txt"
set --
[ -z "$resume" ] || set -- "$@" --resume "$resume"
[ -z "$baseline" ] || set -- "$@" --baseline "$baseline"
[ -z "$only" ] || set -- "$@" --only "$only"
python3 scripts/verification-plan.py "$@" > "$plan" || exit 2
if [ -z "$(git status --porcelain)" ]; then git rev-parse HEAD > "$logs/tested-commit.txt"; fi
planned() { grep -qxF "$1 RUN" "$plan"; }

carry_or_omit() {
  if grep -qxF "$1 CARRIED" "$plan"; then
    record CARRIED "$1" "unchanged inputs ($resume/summary.txt)"
    last_status=0
  else
    record NOT-RUN "$1" 'outside selected checks'
    last_status=1
  fi
}
failed=0
db_project=
printf 'Verification logs: %s\n' "$logs"

record() {
  printf '%-7s %-23s %s\n' "$1" "$2" "$3" >> "$summary"
}

run() {
  suite=$1
  shift
  if ! planned "$suite"; then carry_or_omit "$suite"; return 0; fi
  printf 'Running %s\n' "$suite"
  "$@" > "$logs/$suite.log" 2>&1
  last_status=$?
  if [ "$last_status" -eq 0 ]; then
    record PASS "$suite" ''
  else
    record FAIL "$suite" "exit $last_status ($suite.log)"
    failed=1
  fi
}

skip() {
  if ! planned "$1"; then carry_or_omit "$1"; return 0; fi
  printf '%s\n' "$2" > "$logs/$1.log"
  record SKIPPED "$1" "$2"
  failed=1
}

package() (
  folder=$1
  shift
  cd "services/$folder" || exit 1
  "$@"
)

install_package() {
  if [ "$use_installed" -eq 1 ]; then
    package "$1" node -e '
      const expected = require("./package-lock.json").packages;
      const actual = require("./node_modules/.package-lock.json").packages;
      for (const [path, pkg] of Object.entries(actual)) {
        if (pkg.version !== expected[path]?.version || pkg.integrity !== expected[path]?.integrity)
          throw Error("Installed packages differ from the lockfile. Rerun without --use-installed.");
      }
      for (const [path, pkg] of Object.entries(expected)) {
        if (path && !pkg.optional && !pkg.devOptional && !actual[path])
          throw Error("Required package missing. Rerun without --use-installed.");
      }
    '
  else
    package "$1" npm ci --no-audit --no-fund
  fi
}

install_chromium() {
  if [ "$use_installed" -eq 1 ]; then
    package "$1" node -e 'const fs=require("node:fs");const pw=require("playwright");fs.accessSync(pw.chromium.executablePath(),fs.constants.X_OK)'
  else
    package "$1" npx --no-install playwright install chromium
  fi
}

staging_verification() (
  previous=$(awk '$1 == "staging-image" { print $2 }' "$plan")
  ids=
  if [ "$previous" != "-" ]; then
    for service in api web migrate; do
      id=$(docker image inspect --format '{{.Id}}' "locker-staging-$service:$previous" 2>/dev/null) || break
      expected=$(awk -v label="staging-$service-id" '$1 == label { $1=""; print }' "$plan")
      case " $expected " in
        *" $id "*) ids="$ids $service:$id" ;;
        *) break ;;
      esac
    done
  fi
  case "$ids" in
    *' migrate:sha256:'*)
      printf 'Reuse staging images %s\n' "$previous"
      for pair in $ids; do printf 'Staging image %s %s\n' "${pair%%:*}" "${pair#*:}"; done
      python3 scripts/staging/test-local.py --release-id "$previous"
      ;;
    *) python3 scripts/staging/test-local.py --build --release-id "pr38-mac-$$" ;;
  esac
)

local_docker() (
  set -e
  if [ -n "${DOCKER_CONTEXT:-}" ] || [ -z "${DOCKER_HOST:-}" ]; then
    context=$(docker context show)
    endpoint=$(docker context inspect --format '{{.Endpoints.docker.Host}}' "$context")
  else
    endpoint=$DOCKER_HOST
  fi
  case "$endpoint" in
    unix:///*) docker info >/dev/null ;;
    *) printf '%s\n' 'Use a local Docker Unix socket for verification.' >&2; exit 1 ;;
  esac
)

compose() {
  docker compose -p "$db_project" -f infra/test/reservation-compose.yml "$@"
}

start_api_db() {
  compose up -d --wait && compose exec -T postgres createdb -U ci locker_ci
}

api_fixture() (
  export NODE_ENV=test DEVICE_MAX_PULSE_MS=5000
  export DATABASE_URL='postgresql://ci:ci@127.0.0.1:55440/locker_ci?schema=public'
  export REDIS_URL='redis://127.0.0.1:56390' JWT_SECRET='ci-only-fixture-signing-secret-32-characters'
  export STRIPE_SECRET_KEY='sk_test_ci_fixture' STRIPE_WEBHOOK_SECRET='whsec_ci_fixture'
  "$@"
)

build94() (
  export PGPORT=55440
  if command -v brew >/dev/null 2>&1; then
    export PATH="$(brew --prefix libpq)/bin:$(brew --prefix coreutils)/libexec/gnubin:$PATH"
  fi
  for tool in createdb dropdb psql sha256sum; do
    command -v "$tool" >/dev/null 2>&1 || {
      printf 'Missing %s. Install Homebrew libpq and coreutils.\n' "$tool" >&2
      exit 1
    }
  done
  sh scripts/staging/test-build94-upgrade.sh
)

finish() {
  if [ -n "$db_project" ]; then
    run api-db-cleanup compose down --volumes
    db_project=
  fi
  printf '\nLockerReserve release verification summary\n'
  cat "$summary"
  printf '\nLogs: %s\n' "$logs"
}
trap 'finish; exit "$failed"' EXIT
trap 'failed=1; exit 130' INT
trap 'failed=1; exit 143' TERM

mobile_fixture() (
  export EXPO_NO_DOTENV=1 CI=1 EXPO_NO_TELEMETRY=1
  export EXPO_PUBLIC_API_BASE_URL=https://mobile.lockerreserve.com
  export EXPO_PUBLIC_TEST_LOCKER_ID=518cf2f3-c0db-46b0-8138-f579f76aac3c
  export EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_ci_fixture
  "$@"
)

ios_project="$logs/mobile-ios"
ios_prepare() (
  set -e
  command -v xcodebuild >/dev/null
  mkdir "$ios_project"
  for path in app assets modules src app.json package.json package-lock.json tsconfig.json; do
    cp -R "services/mobile/$path" "$ios_project/"
  done
  cp -cR services/mobile/node_modules "$ios_project/node_modules"
  cd "$ios_project"
  mobile_fixture npx --no-install expo prebuild --platform ios --no-install
)

ios_pods() (
  cd "$ios_project/ios" || exit 1
  mobile_fixture pod install --repo-update
)

ios_release() (
  set -e
  cd "$ios_project" || exit 1
  mobile_fixture xcodebuild -workspace ios/LockerReserve.xcworkspace -scheme LockerReserve \
    -configuration Release -destination 'generic/platform=iOS' -derivedDataPath "$ios_project/build" \
    CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO build
  test -s "$ios_project/build/Build/Products/Release-iphoneos/LockerReserve.app/main.jsbundle"
)

for surface in api mobile web; do
  run "$surface-audit" package "$surface" npm audit --json --fetch-retries=0 --fetch-timeout=12000
  run "$surface-audit-production" package "$surface" npm audit --omit=dev --json --fetch-retries=0 --fetch-timeout=12000
done

run supervisor python3 scripts/test-dev-supervisor.py
run staging-runtime-config node --test scripts/staging/runtime-config.test.cjs
run staging-window python3 scripts/staging/test-window.py
run staging-cd python3 scripts/staging/test-cd.py
run firmware-host sh firmware/scripts/run-host.sh
run docker-local local_docker
docker_status=$last_status

run api-install install_package api
api_install=$last_status
api_client=1
if [ "$api_install" -eq 0 ]; then
  run api-client package api npx --no-install prisma generate
  api_client=$last_status
else
  skip api-client 'API install failed'
fi
if [ "$api_client" -eq 0 ]; then
  run api-typecheck package api npx --no-install tsc --noEmit
  run api-build package api npm run build
  run api-unit api_fixture package api env RUN_DEVICE_DB_TESTS=0 RUN_REALTIME_BENCH=0 npm test -- --ci --runInBand \
    --testPathIgnorePatterns='\.integration\.spec\.ts$' 'realtime-benchmark\.spec\.ts$' 'device-socket\.spec\.ts$' 'proxy-http\.spec\.ts$'
  run api-network-unit package api npx --no-install jest --ci --runInBand --runTestsByPath src/devices/device-socket.spec.ts src/proxy-http.spec.ts
else
  skip api-typecheck 'Prisma client prerequisite failed'
  skip api-build 'Prisma client prerequisite failed'
  skip api-unit 'Prisma client prerequisite failed'
  skip api-network-unit 'Prisma client prerequisite failed'
fi

# Run the reservation project to completion before starting the separate API
# project. Both publish PostgreSQL and Redis on the same loopback ports.
api_db=1
if [ "$docker_status" -eq 0 ]; then
  run staging staging_verification
  if [ "$api_install" -eq 0 ]; then
    run reservation sh scripts/test-reservation-e2e.sh --ci
  else
    skip reservation 'API install failed'
  fi
  if ! planned api-db-start; then
    carry_or_omit api-db-start
  elif db_id=$(node -p 'require("node:crypto").randomUUID()'); then
    db_project="locker-pr38-api-$db_id"
    run api-db-start start_api_db
    api_db=$last_status
  else
    skip api-db-start 'Node could not generate a disposable Compose project ID'
  fi
else
  skip staging 'Local Docker unavailable'
  skip reservation 'Local Docker unavailable'
  skip api-db-start 'Local Docker unavailable'
fi

api_schema=1
if [ "$api_db" -eq 0 ]; then
  run build94 build94
  if [ "$api_client" -eq 0 ]; then
    run api-migrations api_fixture package api npx --no-install prisma migrate deploy
    api_schema=$last_status
  else
    skip api-migrations 'Prisma client prerequisite failed'
  fi
else
  skip build94 'Disposable API database unavailable'
  skip api-migrations 'Disposable API database unavailable'
fi

if [ "$api_schema" -eq 0 ]; then
  run api-device-db api_fixture package api env RUN_DEVICE_DB_TESTS=1 RUN_REALTIME_BENCH=0 \
    npx --no-install jest --ci --runInBand --testPathPatterns='\.integration\.spec\.ts$'
  run api-publication api_fixture package api env RUN_DEVICE_DB_TESTS=1 node --test scripts/publish-catalog.test.cjs
  run api-realtime api_fixture package api env RUN_REALTIME_BENCH=1 \
    npx --no-install jest --ci --runInBand --runTestsByPath src/devices/realtime-benchmark.spec.ts
  run api-http api_fixture package api npm run test:e2e -- --ci --runInBand
else
  for suite in api-device-db api-publication api-realtime api-http; do
    skip "$suite" 'Migrated disposable API database unavailable'
  done
fi
if [ -n "$db_project" ]; then
  run api-db-cleanup compose down --volumes
  db_project=
else
  skip api-db-cleanup 'No disposable database project started'
fi

run mobile-install install_package mobile
mobile_installed=$last_status
if [ "$mobile_installed" -eq 0 ]; then
  run mobile-typecheck package mobile npm run typecheck
  run mobile-lint package mobile npm run lint
  run mobile-unit package mobile npm test
  run mobile-ios-bundle mobile_fixture package mobile npx --no-install expo export --platform ios --output-dir "$logs/ios-bundle"
  run mobile-chromium install_chromium mobile
  if [ "$last_status" -eq 0 ]; then
    run mobile-browser package mobile npm run test:e2e
  else
    skip mobile-browser 'Mobile Chromium install failed'
  fi
else
  for suite in mobile-typecheck mobile-lint mobile-unit mobile-ios-bundle mobile-chromium mobile-browser; do
    skip "$suite" 'Mobile install failed'
  done
fi

run web-install install_package web
if [ "$last_status" -eq 0 ]; then
  run web-lint package web npm run lint
  run web-typecheck package web npx --no-install tsc --noEmit
  run web-chromium install_chromium web
  web_chromium=$last_status
  run web-build package web env NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:3001 \
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_ci_fixture npm run build
  web_build=$last_status
  if [ "$web_chromium" -ne 0 ] && [ "$web_build" -ne 0 ]; then
    skip web-browser 'Web Chromium install and production build failed'
  elif [ "$web_chromium" -ne 0 ]; then
    skip web-browser 'Web Chromium install failed'
  elif [ "$web_build" -ne 0 ]; then
    skip web-browser 'Web production build failed'
  else
    run web-browser package web env PW_CHANNEL= npm run test:web
  fi
else
  for suite in web-lint web-typecheck web-chromium web-build web-browser; do
    skip "$suite" 'Web install failed'
  done
fi

if [ "$mobile_installed" -ne 0 ]; then
  for suite in ios-prebuild ios-pods ios-release; do skip "$suite" 'Mobile install failed'; done
elif [ "$(uname -s)" != Darwin ]; then
  for suite in ios-prebuild ios-pods ios-release; do skip "$suite" 'Xcode requires macOS'; done
else
  run ios-prebuild ios_prepare
  if [ "$last_status" -eq 0 ]; then
    run ios-pods ios_pods
    if [ "$last_status" -eq 0 ]; then
      run ios-release ios_release
    else
      skip ios-release 'CocoaPods prerequisite failed'
    fi
  else
    skip ios-pods 'Native prebuild prerequisite failed'
    skip ios-release 'Native prebuild prerequisite failed'
  fi
fi
