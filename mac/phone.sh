#!/usr/bin/env bash
# A list pasted into Reminders on a simulated iPhone. Only for GitHub's throwaway Macs.
set -uo pipefail
: "${GITHUB_ACTIONS:?only on GitHub\'s throwaway Macs}"
here=$(cd "$(dirname "$0")" && pwd); out=${1:?where the results go}; mkdir -p "$out"
exec > >(tee "$out/log.txt") 2>&1
at_most() { local s=$1; shift; perl -e 'alarm shift; exec @ARGV' "$s" "$@"; }
sw_vers
dev=$(xcrun simctl list devices available | grep -oE 'iPhone [^(]*\(([0-9A-F-]{36})\)' | tail -1 | grep -oE '[0-9A-F-]{36}')
xcrun simctl list devices available -j | python3 -c "import json,sys; [print(k.split('.')[-1],d['name']) for k,v in json.load(sys.stdin)['devices'].items() for d in v if d['udid']=='$dev']"
xcrun simctl boot "$dev"; at_most 240 xcrun simctl bootstatus "$dev" >/dev/null
xcrun simctl spawn "$dev" defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool true
mkdir -p /tmp/phone; chmod 777 /tmp/phone
HOMEBREW_NO_AUTO_UPDATE=1 at_most 200 brew install -q xcodegen >/dev/null 2>&1
cp -R "$here/phone" /tmp/phone-project
( cd /tmp/phone-project && xcodegen -q && TEST_RUNNER_OUT=/tmp/phone at_most 1200 xcodebuild test -project Phone.xcodeproj -scheme Phone -destination "id=$dev" -derivedDataPath /tmp/dd > /tmp/phone.txt 2>&1; echo "xcodebuild: $?" )
grep -E '^PHONE|error:|Test Case|FAILED|SUCCEEDED' /tmp/phone.txt | cut -c1-400
for f in /tmp/phone/*.png; do [ -f "$f" ] && sips -Z 1000 "$f" --out "$out/$(basename "$f")" >/dev/null; done
exit 0
