import AppKit

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
#if DEBUG
// A scripted run stays out of the Dock and away from the keyboard of whoever is at this Mac.
app.setActivationPolicy(SelfCheck.isAsked ? .accessory : .regular)
#endif
app.run()
