#!/usr/bin/env bash
# On a clean Mac checkout with Xcode 26 and Node 22, supply the four Apple
# credentials from the release secret manager. Run bash scripts/ios-upload.sh
# --upload, or SUM_IOS_BUILD_NUMBER=... bash scripts/ios-upload.sh --status.
set -euo pipefail
cd "$(dirname "$0")/.."
case "${1:-}" in
  --upload|--status|--prepare|--sign-prepared) mode="$1" ;;
  *) echo 'Choose --upload or --status' >&2; exit 2 ;;
esac
[[ "$(uname)" == Darwin ]] || { echo 'Requires macOS' >&2; exit 1; }
umask 077
# Never pass key bytes to npm, project build phases, or child processes.
credential="${APP_STORE_CONNECT_API_KEY_BASE64:-}"
distribution="${SUMMON_DISTRIBUTION_P12:-}"
password="${SUMMON_DISTRIBUTION_PASSWORD:-}"
profile="${SUMMON_APPSTORE_PROFILE:-}"
unset APP_STORE_CONNECT_API_KEY_BASE64 SUMMON_DISTRIBUTION_P12 SUMMON_DISTRIBUTION_PASSWORD SUMMON_APPSTORE_PROFILE
export SUM_IOS_TARGET="${SUM_IOS_TARGET:-production}"
if [[ "$mode" == --status ]]; then
  # The Apple build number identifies the upload, independent of the web URL.
  export SUM_IOS_TARGET=production SUM_IOS_APP_URL=https://summoner.world/app
elif [[ "$SUM_IOS_TARGET" == production ]]; then
  export SUM_IOS_APP_URL="${SUM_IOS_APP_URL:-https://summoner.world/app}"
elif [[ "$SUM_IOS_TARGET" != preview || -z "${SUM_IOS_APP_URL:-}" ]]; then
  echo 'Select a valid release target' >&2; exit 1
fi
SUM_IOS_COMMIT="$(git rev-parse HEAD)"
export SUM_IOS_COMMIT
[[ "$SUM_IOS_COMMIT" == "${GITHUB_SHA:-$SUM_IOS_COMMIT}" ]]
if [[ "$mode" == --status && -z "${SUM_IOS_BUILD_NUMBER:-}" ]]; then
  echo 'Set the original SUM_IOS_BUILD_NUMBER to query its status' >&2; exit 1
fi
SUM_IOS_BUILD_NUMBER="$(node scripts/ios-upload.cjs number)"
export SUM_IOS_BUILD_NUMBER
SUM_IOS_VERSION="$(awk '/MARKETING_VERSION = /{gsub(";","",$3); print $3}' ios/App/App.xcodeproj/project.pbxproj | sort -u)"
export SUM_IOS_VERSION
echo "iOS $SUM_IOS_VERSION build $SUM_IOS_BUILD_NUMBER, $SUM_IOS_TARGET, $SUM_IOS_COMMIT"
mkdir -p ios/build
if [[ "$mode" != --status ]]; then
  node scripts/ios-verify-target.cjs
  node scripts/ios-upload.cjs target
  xcodebuild -version | grep -E '^Xcode 26(\.|$)'
fi
if [[ "$mode" == --upload || "$mode" == --prepare ]]; then
  [[ -z "$(git status --porcelain)" ]] || { echo 'Use a clean checkout' >&2; exit 1; }
  npm ci
  node scripts/test-ios-xcodeproj-integrity.cjs
  if [[ "$SUM_IOS_TARGET" == preview ]]; then
    host="$(node -p 'new URL(process.env.SUM_IOS_APP_URL).hostname')"
    /usr/libexec/PlistBuddy -c "Set :WKAppBoundDomains:0 $host" ios/App/App/Info.plist
  fi
  npm run ios:sync
  node scripts/ios-check-bundle.cjs --prepare
  npm run ios:doctor
  if [[ "$mode" == --prepare ]]; then
    echo "SUM_IOS_BUILD_NUMBER=$SUM_IOS_BUILD_NUMBER" >> "$GITHUB_ENV"
    exit 0
  fi
fi
[[ -n "$credential" && "${APP_STORE_CONNECT_KEY_ID:-}" =~ ^[A-Za-z0-9]{10}$ &&
   "${APP_STORE_CONNECT_ISSUER_ID:-}" =~ ^[A-Fa-f0-9-]{36}$ ]] || { echo 'Missing or invalid App Store Connect configuration' >&2; exit 1; }
tmp="$(mktemp -d)"
key="$tmp/AuthKey_${APP_STORE_CONNECT_KEY_ID}.p8"
trap 'rm -f "$key"' EXIT
printf '%s' "$credential" | base64 -D > "$key"
unset credential
if [[ "$mode" == --status ]]; then
  node scripts/ios-upload.cjs status "$key"
  exit 0
fi
[[ "${APPLE_TEAM_ID:-}" =~ ^[A-Z0-9]{10}$ ]] || { echo 'Missing Apple Developer team' >&2; exit 1; }
node scripts/ios-upload.cjs preflight "$key"
[[ -n "$distribution" && -n "$password" && -n "$profile" ]] || { echo 'Missing distribution identity or profile' >&2; exit 1; }
# A development-signed archive requires a registered device. Sign for distribution
# at export instead, keeping the release team out of the checked-in plist.
npm run ios:archive -- CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" CURRENT_PROJECT_VERSION="$SUM_IOS_BUILD_NUMBER"
verify_bundle() {
  node scripts/ios-check-bundle.cjs "$1"
  plutil -convert json -o "$tmp/info.json" "$1/Info.plist"
  node scripts/ios-upload.cjs bundle "$tmp/info.json"
}
verify_bundle ios/build/SummonWorld.xcarchive/Products/Applications/App.app
source scripts/ios-sign.sh
SUM_IOS_EXPORT_OPTIONS="$tmp/ExportOptions.plist" npm run ios:export
ipas=(ios/build/AppStore/*.ipa)
[[ "${#ipas[@]}" == 1 && -f "${ipas[0]}" ]]
ipa="${ipas[0]}"
ditto -x -k "$ipa" "$tmp/ipa"
apps=("$tmp"/ipa/Payload/*.app)
[[ "${#apps[@]}" == 1 && -d "${apps[0]}" ]]
verify_bundle "${apps[0]}"
codesign --verify --strict --deep "${apps[0]}"
cmp -s "$tmp/Summon.mobileprovision" "${apps[0]}/embedded.mobileprovision" || { echo "Unexpected embedded profile" >&2; exit 1; }
codesign -dv --verbose=4 "${apps[0]}" 2>&1 | grep -Fx "TeamIdentifier=$APPLE_TEAM_ID" >/dev/null
SUM_IOS_IPA_SHA256="$(shasum -a 256 "$ipa" | awk '{print $1}')"
export SUM_IOS_IPA_SHA256
export API_PRIVATE_KEYS_DIR="$tmp"
args=(--type ios --file "$ipa" --apiKey "$APP_STORE_CONNECT_KEY_ID" --apiIssuer "$APP_STORE_CONNECT_ISSUER_ID")
xcrun altool --validate-app "${args[@]}"
node scripts/ios-upload.cjs target
xcrun altool --upload-app "${args[@]}"
echo "App Store Connect upload accepted for processing. Build $SUM_IOS_BUILD_NUMBER"
node scripts/ios-upload.cjs status "$key"
