#!/usr/bin/env bash
# What Apple's Reminders and Calendar accept from a file, on a real Mac and on a simulated
# iPhone. Apple's guides no longer say it, so this looks at the programs themselves.
# Only for GitHub's throwaway Macs.
set -uo pipefail
: "${GITHUB_ACTIONS:?only on GitHub\'s throwaway Macs}"
here=$(cd "$(dirname "$0")" && pwd)
out=${1:?where the results go}
mkdir -p "$out"
exec > >(tee "$out/log.txt") 2>&1
shot() { screencapture -x /tmp/shot.png 2>/dev/null && sips -Z 1400 /tmp/shot.png --out "$out/$1.png" >/dev/null; echo "[picture $1]"; }
t() { echo; echo "=== $* ($(date +%T))"; }
# A command that may sit in front of a question: N seconds at most.
at_most() { local s=$1; shift; perl -e 'alarm shift; exec @ARGV' "$s" "$@"; }
dump_all() { at_most 60 /tmp/dump | grep -v 'all day true'; }
ui() { at_most 20 osascript -e "tell application \"System Events\" to tell process \"$1\" to $2"; }

t "this Mac"
sw_vers; uname -m; csrutil status; xcodebuild -version | head -1; stat -f %Su /dev/console

t permissions
# On macOS 27 the question about reminders appears all the same: someone has to press Allow.
allow() {
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
    for p in UserNotificationCenter CoreServicesUIAgent; do
      at_most 10 osascript -e "tell application \"System Events\" to tell process \"$p\" to click button \"Allow\" of window 1" 2>/dev/null
      at_most 10 osascript -e "tell application \"System Events\" to tell process \"$p\" to click button \"Allow Full Access\" of window 1" 2>/dev/null
    done
    sleep 3
  done
}
swiftc "$here/dump.swift" -o /tmp/dump -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker "$here/dump.plist"
user_db="$HOME/Library/Application Support/com.apple.TCC/TCC.db"
sudo GITHUB_ACTIONS=1 "$(command -v python3)" "$here/grant.py" "/Library/Application Support/com.apple.TCC/TCC.db" /tmp/dump | tail -30
sudo GITHUB_ACTIONS=1 "$(command -v python3)" "$here/grant.py" "$user_db" /tmp/dump | tail -1
sudo killall tccd 2>/dev/null; sleep 2
allow >/tmp/allow.txt 2>&1 </dev/null & dump_all
cat /tmp/allow.txt
at_most 20 osascript -e 'tell application "System Events" to get name of every process whose visible is true'

t "Reminders: first screens"
open -a Reminders; sleep 8
at_most 20 osascript -e 'tell application "System Events" to tell process "Reminders" to key code 36'; sleep 2
not_now() { ui Reminders 'click (first button of sheet 1 of window 1 whose name is "Not Now")'; ui Reminders 'click (first button of window 1 whose name is "Not Now")'; }

t "a file with to-dos (.ics, VTODO) opened with Reminders, the question about iCloud set aside"
open -a Reminders "$here/tasks.ics"; echo "open: $?"; sleep 4; shot 03-todos-with-reminders
ui Reminders 'get entire contents of window 1' | tr ',' '\n' | grep -i -E 'button|sheet' | tail -12
not_now; sleep 3; shot 04-todos-not-now
dump_all
open -a Reminders "$here/tasks.ics"; sleep 4; shot 05-todos-again; not_now; sleep 2
cp "$here/tasks.ics" /tmp/double-click.ics; open /tmp/double-click.ics; sleep 6; shot 06-todos-double-click
at_most 20 osascript -e 'tell application "System Events" to get name of every process whose background only is false'
dump_all

t "the same file given to Calendar"
open -a Calendar "$here/tasks.ics"; sleep 7; shot 06-todos-calendar
at_most 20 osascript -e 'tell application "System Events" to key code 36'; sleep 4; shot 06-todos-calendar-after; dump_all
at_most 20 osascript -e 'tell application "Calendar" to quit'

paste_lines() { # name of the picture, text
  printf %b "$2" | pbcopy
  open -a Reminders; sleep 2; not_now
  at_most 20 osascript -e 'tell application "System Events" to keystroke "n" using command down'; sleep 1
  at_most 20 osascript -e 'tell application "System Events" to keystroke "v" using command down'; sleep 3; shot "$1"
  at_most 20 osascript -e 'tell application "System Events" to key code 36'; sleep 1
  at_most 20 osascript -e 'tell application "System Events" to key code 53'; sleep 2; shot "$1-after"
  dump_all
}
t "lines pasted into a new reminder"
paste_lines 07-lines 'Milk\nBread\n\tWholemeal\nPay rent 5 January 2027\nCall the plumber tomorrow at 5pm'
t "a checklist in Markdown pasted into a new reminder"
paste_lines 07-markdown '- [ ] Apples\n- [x] Pears\n  - [ ] Ripe ones\n'

t "Apple Calendar: our file, double click"
if [ -f "$here/calendar.ics" ]; then
  cp "$here/calendar.ics" /tmp/calendar.ics; open /tmp/calendar.ics; sleep 8; shot 08-calendar
  ui Calendar 'get name of every button of every window' ; ui Calendar 'get name of every button of every sheet of every window'
  at_most 20 osascript -e 'tell application "System Events" to key code 36'; sleep 8; shot 09-calendar-after
  dump_all
fi

t "Shortcuts: signing without an account"
at_most 60 shortcuts sign --mode anyone --input /dev/null --output /tmp/x.shortcut; echo "sign: $?"

t "simulated iPhone"
xcrun simctl list runtimes | tail -4
dev=$(xcrun simctl list devices available | grep -oE 'iPhone [^(]*\(([0-9A-F-]{36})\)' | tail -1 | grep -oE '[0-9A-F-]{36}')
echo "phone: $dev"
xcrun simctl boot "$dev"; at_most 240 xcrun simctl bootstatus "$dev" >/dev/null
phone() { xcrun simctl io "$dev" screenshot /tmp/p.png >/dev/null 2>&1 && sips -Z 1000 /tmp/p.png --out "$out/$1.png" >/dev/null; echo "[phone $1]"; }
# Detached from the log: a server that keeps it open would never let the step end.
python3 -m http.server -d "$here" 8765 </dev/null >/tmp/http.log 2>&1 &
served=$!
sleep 2
curl -sI http://localhost:8765/calendar.ics | head -5
mkdir -p /tmp/phone; chmod 777 /tmp/phone
command -v xcodegen >/dev/null || HOMEBREW_NO_AUTO_UPDATE=1 at_most 200 brew install -q xcodegen >/dev/null
cp -R "$here/phone" /tmp/phone-project; ( cd /tmp/phone-project && xcodegen -q && TEST_RUNNER_OUT=/tmp/phone at_most 780 xcodebuild test -project Phone.xcodeproj -scheme Phone -destination "id=$dev" -derivedDataPath /tmp/dd > /tmp/phone.txt 2>&1; echo "xcodebuild: $?" )
grep -E '^PHONE|error:|Test Case|FAILED|SUCCEEDED' /tmp/phone.txt | cut -c1-6000
for f in /tmp/phone/*.png; do [ -f "$f" ] && sips -Z 1000 "$f" --out "$out/$(basename "$f")" >/dev/null; done
kill "$served" 2>/dev/null
exit 0
