#!/usr/bin/env bash
# Sourced only after checking the unsigned archive. Keep signing material
# out of npm lifecycle scripts, the checkout and the uploaded artifacts.
: "${tmp:?}" "${key:?}" "${APPLE_TEAM_ID:?}" "${distribution:?}" "${profile:?}" "${password:?}"
keychain="$tmp/Summon.keychain-db"
installed_profile=""
original_keychains=()
while IFS= read -r line; do
  original_keychains+=("$line")
done < <(security list-keychains -d user | sed -E 's/^[[:space:]]*"//;s/"$//')
[[ ${#original_keychains[@]} -gt 0 ]]
cleanup_signing() {
  set +e
  security list-keychains -d user -s "${original_keychains[@]}" >/dev/null
  security delete-keychain "$keychain" >/dev/null 2>&1
  if [[ -n "$installed_profile" ]] && cmp -s "$tmp/Summon.mobileprovision" "$installed_profile"; then
    rm -f "$installed_profile"
  fi
  rm -f "$key" "$tmp/Summon.p12" "$tmp/Summon.mobileprovision" "$tmp/profile.plist" "$tmp/ExportOptions.plist"
}
trap cleanup_signing EXIT

printf '%s' "$profile" | base64 -D > "$tmp/Summon.mobileprovision"
printf '%s' "$distribution" | base64 -D > "$tmp/Summon.p12"
unset profile distribution
security cms -D -i "$tmp/Summon.mobileprovision" > "$tmp/profile.plist"
# Require this team's exact App Store profile, with a single distribution identity.
python3 - "$tmp" "$APPLE_TEAM_ID" <<'PY'
import datetime, hashlib, pathlib, plistlib, sys, uuid
root, team = pathlib.Path(sys.argv[1]), sys.argv[2]
app = "com.summonworld.app"
p = plistlib.loads((root / "profile.plist").read_bytes())
entitlements = p["Entitlements"]
if (p["TeamIdentifier"] != [team] or entitlements["application-identifier"] != team + "." + app
    or entitlements.get("get-task-allow") is not False or not entitlements.get("beta-reports-active")
    or "ProvisionedDevices" in p or p.get("ProvisionsAllDevices") or "iOS" not in p["Platform"]
    or p["ExpirationDate"] <= datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
    or len(p["DeveloperCertificates"]) != 1 or str(uuid.UUID(p["UUID"])).upper() != p["UUID"].upper()):
    sys.exit("Expected an unexpired Summon World App Store distribution profile")
opts = plistlib.loads(pathlib.Path("ios/App/ExportOptions.plist").read_bytes())
if opts.get("method") != "app-store-connect" or opts.get("manageAppVersionAndBuildNumber") is not False:
    sys.exit("Unexpected App Store export method or build renumbering")
# Xcode uses the signing certificate's SHA-1 fingerprint as the identity selector.
opts.update(signingStyle="manual", teamID=team, provisioningProfiles={app:p["UUID"]},
            signingCertificate=hashlib.sha1(p["DeveloperCertificates"][0]).hexdigest().upper())
(root / "ExportOptions.plist").write_bytes(plistlib.dumps(opts))
PY
profile_id=$(/usr/libexec/PlistBuddy -c 'Print :UUID' "$tmp/profile.plist")
identity=$(/usr/libexec/PlistBuddy -c 'Print :signingCertificate' "$tmp/ExportOptions.plist")
chain_password="$(openssl rand -hex 24)"
security create-keychain -p "$chain_password" "$keychain"
security set-keychain-settings -lut 3600 "$keychain"
security unlock-keychain -p "$chain_password" "$keychain"
security import "$tmp/Summon.p12" -k "$keychain" -P "$password" -T /usr/bin/codesign -T /usr/bin/security >/dev/null
rm -f "$tmp/Summon.p12"
unset password
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$chain_password" "$keychain" >/dev/null
unset chain_password
security list-keychains -d user -s "$keychain" "${original_keychains[@]}"
security find-identity -v -p codesigning "$keychain" | grep -F "$identity" >/dev/null || {
  echo "Distribution identity does not match the profile or is not trusted" >&2
  exit 1
}
profiles="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
mkdir -p "$profiles"
destination="$profiles/$profile_id.mobileprovision"
if [[ -e "$destination" ]]; then
  cmp -s "$destination" "$tmp/Summon.mobileprovision" || { echo "Conflicting local profile" >&2; exit 1; }
else
  cp "$tmp/Summon.mobileprovision" "$destination"
  installed_profile="$destination"
fi
echo "Summon World App Store identity and provisioning profile verified"
