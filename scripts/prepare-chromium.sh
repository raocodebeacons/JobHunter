#!/usr/bin/env bash
# Downloads the Chromium builds Playwright actually needs at runtime and stages
# them for electron-builder to bundle, so packaged apps don't depend on
# Playwright being installed separately on the end user's machine.
#
# Playwright's default `headless: true` launch uses the *headless-shell*
# binary (chromium_headless_shell-<rev>), not the full chromium-<rev> build —
# both must be bundled or `chromium.launch()` fails at runtime with
# "Executable doesn't exist".
#
# Produces:
#   resources/chromium/       — mac (arm64 + x64), both chromium-<rev> and
#                                chromium_headless_shell-<rev>
#   resources/chromium-win/   — windows x64, same two revisions
set -euo pipefail
cd "$(dirname "$0")/.."

REVISION=$(node -e "console.log(require('playwright-core/browsers.json').browsers.find(b => b.name === 'chromium').revision)")

stage_variant() {
  local variant="$1" src_root="$2" folder_name="$3" dest_root="$4"
  mkdir -p "$dest_root/$variant-${REVISION}"
  cp -R "$src_root/$variant-${REVISION}/$folder_name" "$dest_root/$variant-${REVISION}/"
}

echo "== macOS arm64 (revision ${REVISION}) =="
npx playwright install chromium
MAC_CACHE="$HOME/Library/Caches/ms-playwright"
stage_variant chromium "$MAC_CACHE" chrome-mac-arm64 resources/chromium
stage_variant chromium_headless_shell "$MAC_CACHE" chrome-headless-shell-mac-arm64 resources/chromium

echo "== macOS x64 (revision ${REVISION}) =="
TMP_X64=$(mktemp -d)
PLAYWRIGHT_BROWSERS_PATH="$TMP_X64" PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=mac14 npx playwright install chromium
stage_variant chromium "$TMP_X64" chrome-mac-x64 resources/chromium
stage_variant chromium_headless_shell "$TMP_X64" chrome-headless-shell-mac-x64 resources/chromium
rm -rf "$TMP_X64"

echo "== Windows x64 (revision ${REVISION}) =="
TMP_WIN=$(mktemp -d)
PLAYWRIGHT_BROWSERS_PATH="$TMP_WIN" PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=win64 npx playwright install chromium
stage_variant chromium "$TMP_WIN" chrome-win64 resources/chromium-win
stage_variant chromium_headless_shell "$TMP_WIN" chrome-headless-shell-win64 resources/chromium-win
rm -rf "$TMP_WIN"

for d in "resources/chromium/chromium-${REVISION}" "resources/chromium/chromium_headless_shell-${REVISION}" \
         "resources/chromium-win/chromium-${REVISION}" "resources/chromium-win/chromium_headless_shell-${REVISION}"; do
  touch "$d/DEPENDENCIES_VALIDATED" "$d/INSTALLATION_COMPLETE"
done

echo "Done: resources/chromium ($(du -sh resources/chromium | cut -f1)), resources/chromium-win ($(du -sh resources/chromium-win | cut -f1))"
