#if DEBUG
import AppKit
import Shell
import WebKit

/// A scripted run, to look at the app without anyone at the keyboard. Only debug builds have it.
///
///     DEEP_RESEARCH_SCRIPT="wait:2;snap:front;click:.stroke|北滩;snap:because;menu:后退;quit"  DEEP_RESEARCH_OUT=/where/pictures/go
///
/// `click:<selector>|<words>` presses what holds those words, `menu:<title>`, `bar:<label>` and `key:cmd [` or `key:esc` press the app's own controls, `size:1100x700`, `look:dark`,
/// `connect:<file>` reads a connection file as the menu would (this Mac's addresses only), `page` writes down what the page says, `list` what the list says, `eval:<script>` or `eval:@<file>` what a script answers.
/// `press:tab`, `press:left` and `press:right` go to the page as if typed there, and `border` double-clicks the border of the list. `DEEP_RESEARCH_KEPT=broken` starts with something in the Keychain that is no connection.
/// The window stays behind all others and never takes the keyboard. What it keeps in the Keychain has an account of its own and is gone at the end.
@MainActor enum SelfCheck {
    nonisolated private static var asked: [String: String] { ProcessInfo.processInfo.environment }
    nonisolated static var isAsked: Bool { asked["DEEP_RESEARCH_SCRIPT"]?.isEmpty == false }
    /// `DEEP_RESEARCH_KEEP=1` lets a scripted run remember the size of its window, as any other run does.
    nonisolated static var keeps: Bool { asked["DEEP_RESEARCH_KEEP"] == "1" }
    nonisolated static let account: String? = isAsked ? "check-\(ProcessInfo.processInfo.processIdentifier)" : nil
    nonisolated static func say(_ words: String) { FileHandle.standardError.write(Data("check: \(words)\n".utf8)) }

    static func run(_ app: AppDelegate) {
        guard let script = asked["DEEP_RESEARCH_SCRIPT"], let window = app.window.window else { return }
        let out = URL(filePath: asked["DEEP_RESEARCH_OUT"] ?? NSTemporaryDirectory()), web = app.page.view
        window.ignoresMouseEvents = true
        if asked["DEEP_RESEARCH_KEPT"] == "broken" { SecItemAdd([kSecClass: kSecClassGenericPassword, kSecAttrService: Bundle.main.bundleIdentifier!, kSecAttrAccount: account!, kSecValueData: Data("no connection".utf8)] as CFDictionary, nil) }
        Task { @MainActor in
            for step in script.split(separator: ";").map(String.init) {
                let parts = step.split(separator: ":", maxSplits: 1).map(String.init), with = parts.count > 1 ? parts[1] : ""
                switch parts[0] {
                case "wait": try? await Task.sleep(for: .seconds(Double(with) ?? 1)); continue
                case "click":
                    let find = with.split(separator: "|", maxSplits: 1).map(String.init)
                    let pressed = try? await web.callAsyncJavaScript("const all = [...document.querySelectorAll(css)], it = all.find(one => (one.textContent + (one.getAttribute('aria-label') ?? '')).includes(words)); it?.dispatchEvent(new MouseEvent('click', { bubbles: true })); return !!it", arguments: ["css": find[0], "words": find.count > 1 ? find[1] : ""], contentWorld: .page) as? Bool
                    say("click \(with) \(pressed == true ? "" : "FOUND NOTHING")")
                case "menu": say("menu \(with) \(menu(with, in: NSApp.mainMenu) ? "" : "NOT THERE OR OFF")")
                case "key":
                    let command = with.hasPrefix("cmd "), key = with == "esc" ? "\u{1b}" : command ? String(with.dropFirst(4)) : with
                    let press = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: command ? .command : [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, characters: key, charactersIgnoringModifiers: key, isARepeat: false, keyCode: 0)!
                    say("key \(with) \(NSApp.mainMenu!.performKeyEquivalent(with: press) ? "" : "NOTHING HAS IT")")
                case "press":
                    let (key, code): (String, UInt16) = ["tab": ("\t", 48), "left": ("\u{f702}", 123), "right": ("\u{f703}", 124)][with] ?? (with, 0)
                    for kind in [NSEvent.EventType.keyDown, .keyUp] { let event = NSEvent.keyEvent(with: kind, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, characters: key, charactersIgnoringModifiers: key, isARepeat: false, keyCode: code)!; kind == .keyDown ? web.keyDown(with: event) : web.keyUp(with: event) }
                case "border": say("border \(app.window.doubleClickBorder())")
                case "bar": say("bar \(with) \(bar(with, in: window) ? "" : "NOT THERE")")
                case "size": let n = with.split(separator: "x").compactMap { Double($0) }; if n.count == 2 { window.setContentSize(NSSize(width: n[0], height: n[1])) }
                case "look": NSApp.appearance = NSAppearance(named: with == "dark" ? .darkAqua : .aqua)
                case "connect":
                    do {
                        let held = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(filePath: with))) as? [String: Any], host = (held?["baseUrl"] as? String).flatMap { URL(string: $0)?.host() }
                        guard ["127.0.0.1", "localhost"].contains(host) else { say("connect refused: only this Mac"); break }
                        try await app.connect(file: URL(filePath: with)); say("connected \(app.page.connection.map(String.init(describing:)) ?? "nothing")")
                    } catch { say("connect: \(error.localizedDescription)") }
                case "page": say("page \((try? await web.evaluateJavaScript("document.body.innerText.replace(/\\s+/g, ' ')") as? String) ?? "nothing")")
                case "eval": let code = with.hasPrefix("@") ? (try? String(contentsOfFile: String(with.dropFirst()), encoding: .utf8)) ?? "" : with; say("eval \((try? await web.evaluateJavaScript(code)).map { "\($0)" } ?? "nothing")")
                case "list": say("list \(app.page.around)")
                case "snap": try? await Task.sleep(for: .milliseconds(400)); snap(window, to: out.appending(path: "\(with).png"))
                case "quit": Safe(service: Bundle.main.bundleIdentifier!, account: account!).forget(); exit(0)
                default: say("unknown step \(step)")
                }
                try? await Task.sleep(for: .milliseconds(350))
            }
        }
    }
    private static func menu(_ title: String, in menu: NSMenu?) -> Bool {
        guard let menu else { return false }
        menu.update()
        for (index, item) in menu.items.enumerated() {
            if item.title == title, item.submenu == nil, !item.isHidden { guard item.isEnabled else { return false }; menu.performActionForItem(at: index); return true }
            if self.menu(title, in: item.submenu) { return true }
        }
        return false
    }
    private static func bar(_ label: String, in window: NSWindow) -> Bool {
        for item in window.toolbar?.items ?? [] {
            if let ways = item as? NSToolbarItemGroup, let index = ways.subitems.firstIndex(where: { $0.label == label }) { guard ways.subitems[index].isEnabled else { return false }; ways.selectedIndex = index; return NSApp.sendAction(ways.action!, to: ways.target, from: ways) }
            if item.label.hasPrefix(label) || (item.view as? NSButton)?.title.hasPrefix(label) == true { if let button = item.view as? NSButton { button.performClick(nil) } else { NSApp.sendAction(item.action!, to: item.target, from: item) }; return true }
        }
        return false
    }
    /// The window as the system puts it together for the screen, out of everything it is made of. Drawn by the window itself, letters over the see-through left side come out twice as heavy as they are.
    /// An app may take this picture of a window of its own without asking, and of no other. The way to it has left the headers, but not the system.
    private static func snap(_ window: NSWindow, to file: URL) {
        typealias Take = @convention(c) (CGRect, UInt32, UInt32, UInt32) -> Unmanaged<CGImage>?
        let thisWindow: UInt32 = 1 << 3, noShadow: UInt32 = 1 << 0, sharp: UInt32 = 1 << 3
        guard let found = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGWindowListCreateImage"), let picture = unsafeBitCast(found, to: Take.self)(.null, thisWindow, UInt32(window.windowNumber), noShadow | sharp)?.takeRetainedValue(),
              let png = NSBitmapImageRep(cgImage: picture).representation(using: .png, properties: [:]) else { say("snap \(file.lastPathComponent) NOTHING CAME"); return }
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? png.write(to: file); say("snap \(file.lastPathComponent)")
    }
}
#endif
