#!/usr/bin/env bash
# What Apple's Reminders makes of a pasted list, on a real Mac and on a simulated iPhone:
# one reminder for the lot or one for each line? Only for GitHub's throwaway Macs.
set -uo pipefail
: "${GITHUB_ACTIONS:?only on GitHub\'s throwaway Macs}"
here=$(cd "$(dirname "$0")" && pwd)
out=${1:?where the results go}
mkdir -p "$out"
exec > >(tee "$out/log.txt") 2>&1
shot() { screencapture -x /tmp/shot.png 2>/dev/null && sips -Z 1400 /tmp/shot.png --out "$out/$1.png" >/dev/null; echo "[picture $1]"; }
t() { echo; echo "=== $* ($(date +%T))"; }
at_most() { local s=$1; shift; perl -e 'alarm shift; exec @ARGV' "$s" "$@"; }
se() { at_most 20 osascript -e "tell application \"System Events\" to $1"; }
rows() { se 'tell process "Reminders" to get value of every text area of every group of every scroll area of every group of window 1' | cut -c1-1500; se 'tell process "Reminders" to get entire contents of window 1' | tr ',' '\n' | grep -i -E 'text (area|field)|outline|row' | cut -c1-200 | head -60; }

t "this Mac"; sw_vers
user_db="$HOME/Library/Application Support/com.apple.TCC/TCC.db"
sudo GITHUB_ACTIONS=1 "$(command -v python3)" "$here/grant.py" "/Library/Application Support/com.apple.TCC/TCC.db" /tmp/dump >/dev/null
sudo GITHUB_ACTIONS=1 "$(command -v python3)" "$here/grant.py" "$user_db" /tmp/dump >/dev/null
sudo killall tccd 2>/dev/null; sleep 2
swiftc "$here/clip.swift" -o /tmp/clip

open -a Reminders; sleep 8; se 'key code 36'; sleep 2
se 'tell process "Reminders" to click button "Not Now" of sheet 1 of window 1'; sleep 1
paste() { # picture, text, html
  local n=$1; shift
  t "$n"; /tmp/clip "$@"; open -a Reminders; sleep 2
  se 'keystroke "n" using command down'; sleep 1; se 'keystroke "v" using command down'; sleep 3; shot "$n"
  se 'key code 53'; sleep 1; rows
}
paste 1-lines 'Milk\nBread\n\tWholemeal\nPay rent 5 January 2027'
paste 2-html 'Apples\nPears\nBananas' '<ul><li>Apples</li><li>Pears<ul><li>Ripe ones</li></ul></li><li>Bananas</li></ul>'
paste 3-paragraphs 'One\nTwo\nThree' '<p>One</p><p>Two</p><p>Three</p>'

t "simulated iPhone"
dev=$(xcrun simctl list devices available | grep -oE 'iPhone [^(]*\(([0-9A-F-]{36})\)' | tail -1 | grep -oE '[0-9A-F-]{36}')
xcrun simctl list devices available | grep "$dev"; xcrun simctl boot "$dev"; at_most 240 xcrun simctl bootstatus "$dev" >/dev/null
xcrun simctl spawn "$dev" defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool true
mkdir -p /tmp/phone; chmod 777 /tmp/phone
HOMEBREW_NO_AUTO_UPDATE=1 at_most 200 brew install -q xcodegen >/dev/null 2>&1
cp -R "$here/phone" /tmp/phone-project
( cd /tmp/phone-project && xcodegen -q && TEST_RUNNER_OUT=/tmp/phone at_most 1200 xcodebuild test -project Phone.xcodeproj -scheme Phone -destination "id=$dev" -derivedDataPath /tmp/dd > /tmp/phone.txt 2>&1; echo "xcodebuild: $?" )
grep -E '^PHONE|error:|Test Case|FAILED|SUCCEEDED' /tmp/phone.txt | cut -c1-3000
for f in /tmp/phone/*.png; do [ -f "$f" ] && sips -Z 1000 "$f" --out "$out/$(basename "$f")" >/dev/null; done
exit 0
