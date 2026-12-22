// What Calendar and Reminders really hold (EventKit): lists, dates, alerts and repeats.
// Only used by the test on GitHub's Macs.
import EventKit
import Foundation

let store = EKEventStore()
let wait = DispatchSemaphore(value: 0)
store.requestFullAccessToReminders { ok, err in print("reminders access:", ok, err?.localizedDescription ?? ""); wait.signal() }
_ = wait.wait(timeout: .now() + 15)
store.requestFullAccessToEvents { ok, err in print("calendar access:", ok, err?.localizedDescription ?? ""); wait.signal() }
_ = wait.wait(timeout: .now() + 15)

func alerts(_ x: EKCalendarItem) -> String {
    (x.alarms ?? []).map { $0.absoluteDate.map { "\($0)" } ?? "\($0.relativeOffset)" }.joined(separator: ";")
}
func rules(_ x: EKCalendarItem) -> String {
    (x.recurrenceRules ?? []).map { r in r.description.components(separatedBy: "RRULE ").last ?? r.description }.joined(separator: ";")
}
func notes(_ x: EKCalendarItem) -> String { (x.notes ?? "").replacingOccurrences(of: "\n", with: "⏎") }

for cal in store.calendars(for: .reminder) {
    store.fetchReminders(matching: store.predicateForReminders(in: [cal])) { found in
        print("REMINDER LIST", cal.title, "-", found?.count ?? 0)
        for x in (found ?? []).prefix(12) {
            print("  •", x.title ?? "", "| done", x.isCompleted, "| due", x.dueDateComponents.map { "\($0)" } ?? "-", "| alerts", alerts(x), "| repeats", rules(x), "| notes", notes(x))
        }
        wait.signal()
    }
    _ = wait.wait(timeout: .now() + 15)
}
let from = ISO8601DateFormatter().date(from: "2026-12-01T00:00:00Z")!
let to = ISO8601DateFormatter().date(from: "2028-12-31T00:00:00Z")!
for cal in store.calendars(for: .event) {
    let all = store.events(matching: store.predicateForEvents(withStart: from, end: to, calendars: [cal]))
    print("CALENDAR", cal.title, "-", all.count)
    var seen = Set<String>()
    for x in all where seen.insert(x.calendarItemIdentifier).inserted {
        let days = all.filter { $0.calendarItemIdentifier == x.calendarItemIdentifier }.prefix(6).map { "\($0.startDate!)" }.joined(separator: ", ")
        print("  •", x.title ?? "", "| all day", x.isAllDay, "| free", x.availability == .free, "| alerts", alerts(x), "| repeats", rules(x), "| days", days, "| notes", notes(x).prefix(160))
    }
}
