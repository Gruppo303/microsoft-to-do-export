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
ui() { at_most 20 osascript -e "tell application \"System Events\" to tell process \"$1\" to $2"; }

t "this Mac"
sw_vers; uname -m; csrutil status; xcodebuild -version | head -1; stat -f %Su /dev/console

t permissions
swiftc "$here/dump.swift" -o /tmp/dump -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker "$here/dump.plist"
user_db="$HOME/Library/Application Support/com.apple.TCC/TCC.db"
sudo GITHUB_ACTIONS=1 "$(command -v python3)" "$here/grant.py" "/Library/Application Support/com.apple.TCC/TCC.db" /tmp/dump | tail -30
sudo GITHUB_ACTIONS=1 "$(command -v python3)" "$here/grant.py" "$user_db" /tmp/dump | tail -1
sudo killall tccd 2>/dev/null; sleep 2
at_most 60 /tmp/dump

t "Reminders: the File menu"
open -a Reminders; sleep 8; shot 01-reminders
ui Reminders 'get name of every button of every window'
at_most 20 osascript -e 'tell application "System Events" to tell process "Reminders" to key code 36'; sleep 2
ui Reminders 'get name of every menu item of menu 1 of menu bar item 3 of menu bar 1'
shot 02-reminders

t "a file with to-dos (.ics, VTODO) opened with Reminders"
open -a Reminders "$here/tasks.ics"; echo "open: $?"; sleep 5; shot 03-todos-with-reminders
ui Reminders 'get value of every static text of every sheet of every window'
at_most 60 /tmp/dump

t "the same file, double click"
cp "$here/tasks.ics" /tmp/double-click.ics; open /tmp/double-click.ics; echo "open: $?"; sleep 6; shot 04-todos-double-click
at_most 20 osascript -e 'tell application "System Events" to get name of every process whose background only is false'
at_most 20 osascript -e 'tell application "System Events" to key code 36'; sleep 4; shot 05-todos-after-enter
at_most 60 /tmp/dump

t "many lines pasted into Reminders"
printf 'Milk\nBread\n\tWholemeal\nPay rent 5 January 2027\n' | pbcopy
open -a Reminders; sleep 2
at_most 20 osascript -e 'tell application "System Events" to keystroke "n" using command down'; sleep 1
at_most 20 osascript -e 'tell application "System Events" to keystroke "v" using command down'; sleep 3; shot 06-pasted-lines
at_most 20 osascript -e 'tell application "System Events" to key code 36'; sleep 2; shot 07-pasted-lines-enter
at_most 60 /tmp/dump

t "Apple Calendar: our file, double click"
if [ -f "$here/calendar.ics" ]; then
  cp "$here/calendar.ics" /tmp/calendar.ics; open /tmp/calendar.ics; sleep 8; shot 08-calendar
  ui Calendar 'get name of every button of every window' ; ui Calendar 'get name of every button of every sheet of every window'
  at_most 20 osascript -e 'tell application "System Events" to key code 36'; sleep 8; shot 09-calendar-after
  at_most 60 /tmp/dump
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
xcrun simctl openurl "$dev" "http://localhost:8765/tasks.ics"; sleep 25; phone 20-phone-todos
xcrun simctl openurl "$dev" "http://localhost:8765/calendar.ics"; sleep 12; phone 21-phone-calendar
xcrun simctl openurl "$dev" "http://localhost:8765/event.ics"; sleep 8; phone 22-phone-event
kill "$served" 2>/dev/null
exit 0
