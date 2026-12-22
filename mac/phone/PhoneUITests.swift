import XCTest

// What Reminders and Calendar do with our lists on an iPhone: nothing is asserted, every step
// leaves a picture and a line in the log.
final class PhoneUITests: XCTestCase {
    let out = ProcessInfo.processInfo.environment["OUT"] ?? "/tmp/phone"
    override func setUp() { continueAfterFailure = true }

    func picture(_ name: String) {
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "\(out)/\(name).png"))
        print("PHONE picture \(name)")
    }
    func texts(_ app: XCUIApplication, _ what: String) {
        let all = app.descendants(matching: .any).allElementsBoundByIndex.prefix(400)
        let seen = all.compactMap { e -> String? in
            let l = e.label.isEmpty ? (e.value as? String ?? "") : e.label
            return l.isEmpty ? nil : "\(e.elementType.rawValue):\(l.replacingOccurrences(of: "\n", with: "⏎"))"
        }
        print("PHONE \(what): \(seen.joined(separator: " | "))")
    }
    // The first screens of a program never opened before.
    func welcome(_ app: XCUIApplication) {
        for _ in 0..<4 {
            for name in ["Continue", "Not Now", "Allow While Using App", "OK", "Don’t Allow", "Skip"] {
                let b = app.buttons[name].firstMatch
                if b.waitForExistence(timeout: 1.5), b.isHittable { b.tap(); sleep(1) }
            }
        }
    }

    func testPasteIntoReminders() {
        let app = XCUIApplication(bundleIdentifier: "com.apple.reminders")
        app.launch(); sleep(5); picture("30-reminders-first"); welcome(app); picture("31-reminders")
        texts(app, "reminders home")
        let lists = app.cells.matching(NSPredicate(format: "label CONTAINS[c] 'Reminders'"))
        if lists.count > 0 { lists.element(boundBy: lists.count - 1).tap(); sleep(2) }
        picture("32-list")
        UIPasteboard.general.string = "Milk\nBread\nPay rent 5 January 2027\nCall the plumber"
        let new = app.buttons["New Reminder"].firstMatch
        if new.waitForExistence(timeout: 4) { new.tap() }
        sleep(2); picture("33-new")
        texts(app, "new reminder")
        for field in [app.textViews.firstMatch, app.textFields.firstMatch] where field.exists {
            field.tap(); sleep(1)
            field.press(forDuration: 1.2); sleep(1); picture("34-menu")
            let paste = app.menuItems["Paste"].firstMatch
            let pasteB = app.buttons["Paste"].firstMatch
            if paste.exists { paste.tap() } else if pasteB.exists { pasteB.tap() } else { continue }
            sleep(3); picture("35-pasted")
            break
        }
        texts(app, "after paste"); welcome(app)
        for name in ["Done", "Add"] where app.buttons[name].exists { app.buttons[name].firstMatch.tap(); sleep(1); break }
        sleep(2); picture("36-pasted-done"); texts(app, "after done")
    }

    func safari(_ address: String, _ n: String) {
        let s = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        s.launch(); sleep(4); welcome(s); picture("\(n)-safari")
        s.open(URL(string: address)!); sleep(8); picture("\(n)-opened"); texts(s, "\(n) opened")
        for name in ["Allow", "Download", "Add All", "Add"] {
            let b = s.buttons[name].firstMatch
            if b.waitForExistence(timeout: 2), b.isHittable { b.tap(); sleep(3); picture("\(n)-after-\(name.replacingOccurrences(of: " ", with: "-"))"); texts(s, "\(n) after \(name)") }
        }
        let board = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        texts(board, "\(n) springboard")
    }
    func testCalendarInSafari() { safari("http://localhost:8765/calendar.ics", "40-calendar") }
    func testTodosInSafari() { safari("http://localhost:8765/tasks.ics", "50-todos") }
}
