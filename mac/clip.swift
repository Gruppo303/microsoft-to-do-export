import AppKit
// Puts a list on the clipboard the way a browser does: text and HTML together.
let a = CommandLine.arguments
let p = NSPasteboard.general
p.clearContents()
p.declareTypes(a.count > 2 ? [.html, .string] : [.string], owner: nil)
p.setString(a[1].replacingOccurrences(of: "\\n", with: "\n").replacingOccurrences(of: "\\t", with: "\t"), forType: .string)
if a.count > 2 { p.setString(a[2], forType: .html) }
