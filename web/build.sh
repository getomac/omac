#!/usr/bin/env bash
# omac — builds the React front into web/dist: the product's entry (web/src/main.tsx), the code brick's views
# (packages/code/web/src) on the cockpit's front (packages/cockpit/web/src), one Vite build. Without --force, it builds
# only when one of them, the Core modules the page imports (packages/base/core, @omac/base) or the service worker it
# copies changed since the last build: the
# fingerprint of what went in is kept in web/dist/.build-hash. The build goes to
# web/dist.next, which takes dist's place only once it is complete: a failed
# build leaves the front built before as it was, for omac serve. Its packages are
# the monorepo's (the root's package-lock.json, installed by core_deps): npm ci at
# the root only when none are there.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "$here"
digest() { if command -v shasum >/dev/null 2>&1; then shasum -a 256; else sha256sum; fi | cut -d' ' -f1; }
current=$({ cat package.json ../package-lock.json tsconfig.json vite.config.ts index.html demo.html ../packages/cockpit/package.json ../packages/code/package.json ../packages/base/package.json ../packages/cockpit/serve/web/sw.js; { find src ../packages/cockpit/web/src ../packages/code/web/src -type f; find ../packages/base/core -type f ! -name '*.test.ts'; } | sort | while IFS= read -r file; do cat "$file"; done; } | digest)
if [ "${1:-}" != --force ] && [ -f dist/index.html ] && [ "$(cat dist/.build-hash 2>/dev/null)" = "$current" ]; then
  echo "React front up to date"
  exit 0
fi
rm -rf dist.next dist.old
[ -d ../node_modules ] || (cd .. && npm ci --no-audit --no-fund)
npm run build -- --outDir dist.next
printf '%s\n' "$current" > dist.next/.build-hash
if [ -d dist ]; then mv dist dist.old; fi
mv dist.next dist
rm -rf dist.old
