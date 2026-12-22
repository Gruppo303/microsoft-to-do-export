import XCTest

// What Reminders does with a pasted list on an iPhone, with the gestures of a person: new
// reminder, press on the title, Paste. Nothing is asserted: every step leaves a picture and
// what's on the screen in the log.
final class PhoneUITests: XCTestCase {
    let out = ProcessInfo.processInfo.environment["OUT"] ?? "/tmp/phone"
    let app = XCUIApplication(bundleIdentifier: "com.apple.reminders")
    let home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    override func setUp() { continueAfterFailure = true }

    func look(_ name: String) {
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "\(out)/\(name).png"))
        print("PHONE \(name)")
        for l in app.debugDescription.split(separator: "\n") where l.contains("TextView") || l.contains("TextField") || l.contains("MenuItem") || l.contains("Alert") || l.contains("Cell") {
            print("PHONE   \(l.trimmingCharacters(in: .whitespaces))")
        }
    }
    func press(_ names: [String], in where_: XCUIApplication, wait: TimeInterval = 2) -> Bool {
        for name in names {
            for q in [where_.buttons[name], where_.menuItems[name], where_.staticTexts[name]] {
                let e = q.firstMatch
                if e.waitForExistence(timeout: wait), e.isHittable { e.tap(); sleep(2); return true }
            }
        }
        return false
    }
    // What a new phone asks before letting anyone write: contacts, iCloud, notifications.
    func settle() {
        for _ in 0..<3 {
            let a = press(["Share All 6 Contacts", "Continue", "Allow", "OK"], in: home, wait: 1)
            let b = press(["Continue", "Not Now", "Allow While Using App"], in: app, wait: 1)
            if !a && !b { break }
        }
    }
    func pasteByHand(_ n: String, _ text: String) {
        app.launch(); sleep(5); settle()
        let list = app.cells.containing(.staticText, identifier: "Reminders").firstMatch
        if list.exists { list.tap(); sleep(2) } else { _ = press(["Reminders"], in: app) }
        settle(); look("\(n)-1-list")
        UIPasteboard.general.string = text
        // The round + at the bottom right: its name changes from one system to the next.
        app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.89, dy: 0.94)).tap()
        sleep(2); settle(); look("\(n)-2-new")
        let field = app.textFields.firstMatch.exists ? app.textFields.firstMatch : app.textViews.firstMatch
        if field.waitForExistence(timeout: 5) {
            field.tap(); sleep(1); field.press(forDuration: 1.3); sleep(1)
            look("\(n)-3-menu")
            if !press(["Paste"], in: app) { print("PHONE no Paste in the menu") }
        } else { print("PHONE no field") }
        if press(["Allow Paste", "Allow"], in: home, wait: 2) { print("PHONE allowed") }
        sleep(2); look("\(n)-4-pasted")
        _ = press(["Done", "Add"], in: app)
        sleep(1); look("\(n)-5-done")
    }
    func test1Lines() { pasteByHand("40-lines", "Milk\nBread\nPay rent 5 January 2027") }
    func test2More() { pasteByHand("41-more", "Apples\nPears") }
}
