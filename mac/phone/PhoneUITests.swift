import XCTest

// What Reminders does with a pasted list on an iPhone. Nothing is asserted: every step leaves
// a picture and a line in the log.
final class PhoneUITests: XCTestCase {
    let out = ProcessInfo.processInfo.environment["OUT"] ?? "/tmp/phone"
    let app = XCUIApplication(bundleIdentifier: "com.apple.reminders")
    override func setUp() { continueAfterFailure = true }

    func picture(_ name: String) {
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "\(out)/\(name).png"))
        print("PHONE picture \(name)")
    }
    func welcome() {
        for name in ["Continue", "Not Now", "Allow While Using App", "Continue"] {
            let b = app.buttons[name].firstMatch
            if b.waitForExistence(timeout: 2), b.isHittable { b.tap(); sleep(1) }
        }
    }
    // The titles on the screen: text fields and text views with something in them.
    func titles(_ what: String) {
        let lines = app.debugDescription.split(separator: "\n").filter { $0.contains("TextView") || $0.contains("TextField") }
        print("PHONE \(what): \(lines.count) fields")
        for l in lines { print("PHONE   \(l.trimmingCharacters(in: .whitespaces))") }
    }
    func paste(_ n: String, _ items: [String: Any]) {
        app.launch(); sleep(4); welcome()
        if app.buttons["New Reminder"].firstMatch.waitForExistence(timeout: 5) == false {
            app.staticTexts["Reminders"].firstMatch.tap(); sleep(2)
        }
        UIPasteboard.general.setItems([items])
        app.buttons["New Reminder"].firstMatch.tap(); sleep(2); welcome()
        app.typeKey("v", modifierFlags: .command); sleep(3); picture("\(n)-pasted"); titles("\(n) pasted")
        for name in ["Allow Paste", "Paste"] where app.buttons[name].exists { app.buttons[name].firstMatch.tap(); sleep(3); picture("\(n)-\(name)") }
        if app.buttons["Done"].firstMatch.exists { app.buttons["Done"].firstMatch.tap(); sleep(2) }
        picture("\(n)-done"); titles("\(n) done")
    }
    func test1Lines() { paste("30-lines", ["public.utf8-plain-text": "Milk\nBread\nPay rent 5 January 2027"]) }
    func test2Html() {
        paste("31-html", ["public.utf8-plain-text": "Apples\nPears\nBananas", "public.html": "<ul><li>Apples</li><li>Pears<ul><li>Ripe ones</li></ul></li><li>Bananas</li></ul>"])
    }
}
