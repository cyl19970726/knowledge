import AppKit
import Shell
import UniformTypeIdentifiers

/// The menus, and which library the window shows.
@MainActor final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuItemValidation {
    private(set) lazy var window = MainWindow(page: page)
    private(set) lazy var page = Page(safe: Self.safe)
    private static var safe: Safe {
        #if DEBUG
        if let account = SelfCheck.account { return Safe(service: Bundle.main.bundleIdentifier ?? "app.deep-research.mac.debug", account: account) }
        #endif
        return Safe(service: Bundle.main.bundleIdentifier ?? "app.deep-research.mac")
    }
    private let topics = NSMenu(title: "选题")

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSWindow.allowsAutomaticWindowTabbing = false
        NSApp.mainMenu = menu()
        page.onShow = { [weak self] around in self?.window.show(around); self?.list(around) }
        page.load()
        #if DEBUG
        if SelfCheck.isAsked { window.window?.orderBack(nil); SelfCheck.run(self); return }
        #endif
        window.showWindow(nil)
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool { if !hasVisibleWindows { window.showWindow(nil) }; return true }
    func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }

    // MARK: Menus

    private func menu() -> NSMenu {
        let bar = NSMenu()
        func add(_ title: String, _ items: [NSMenuItem]) -> NSMenu { let menu = NSMenu(title: title), item = NSMenuItem(); menu.items = items; item.submenu = menu; bar.addItem(item); return menu }
        func item(_ title: String, _ action: Selector?, _ key: String = "", _ with: NSEvent.ModifierFlags = .command, to target: AnyObject? = nil) -> NSMenuItem { let item = NSMenuItem(title: title, action: action, keyEquivalent: key); item.keyEquivalentModifierMask = with; item.target = target; return item }
        let name = "Deep Research", line = NSMenuItem.separator
        _ = add(name, [item("关于 \(name)", #selector(NSApplication.orderFrontStandardAboutPanel(_:))), line(), item("隐藏 \(name)", #selector(NSApplication.hide(_:)), "h"), item("隐藏其他", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]), item("全部显示", #selector(NSApplication.unhideAllApplications(_:))), line(), item("退出 \(name)", #selector(NSApplication.terminate(_:)), "q")])
        _ = add("文件", [item("连接知识库…", #selector(connect(_:)), "o", to: self), item("断开，看样例", #selector(disconnect(_:)), to: self), line(), item("关闭窗口", #selector(NSWindow.performClose(_:)), "w")])
        _ = add("编辑", [item("拷贝", #selector(NSText.copy(_:)), "c"), item("全选", #selector(NSText.selectAll(_:)), "a")])
        // The same key without the shift that a plus sign needs.
        let larger = item("字大一点", #selector(larger(_:)), "=", to: self); larger.isAlternate = false; larger.isHidden = true; larger.allowsKeyEquivalentWhenHidden = true
        // The pages of a topic. Which there are, and what they are called, the page says.
        func leaf(_ index: Int, _ title: String) -> NSMenuItem { let leaf = item(title, #selector(goToView(_:)), String(index + 1), [.command, .option], to: self); leaf.tag = index; return leaf }
        let look = add("查看", [item("后退", #selector(goBack(_:)), "[", to: self), item("前进", #selector(goForward(_:)), "]", to: self), item("收起右边", #selector(closePanel(_:)), "\u{1b}", [], to: self), line(), leaf(0, "头版"), leaf(1, "图谱"), line(), item("收起左栏", #selector(toggleTopics(_:)), "s", [.command, .control], to: self), item("左栏宽一点", #selector(widen(_:)), "\u{f703}", [.command, .control], to: self), item("左栏窄一点", #selector(narrow(_:)), "\u{f702}", [.command, .control], to: self), item("左栏原来宽窄", #selector(plainWidth(_:)), to: self), line(), item("再读一遍", #selector(readAgain(_:)), "r", to: self), line(),
            item("字大一点", #selector(larger(_:)), "+", to: self), larger, item("字小一点", #selector(smaller(_:)), "-", to: self), item("原来大小", #selector(plain(_:)), "0", to: self), line(), item("进入全屏幕", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control])])
        look.autoenablesItems = true
        let shown = NSMenuItem(); shown.submenu = topics; bar.addItem(shown)
        NSApp.windowsMenu = add("窗口", [item("最小化", #selector(NSWindow.performMiniaturize(_:)), "m"), item("缩放", #selector(NSWindow.performZoom(_:))), line(), item("前置全部窗口", #selector(NSApplication.arrangeInFront(_:)))])
        return bar
    }
    /// The first nine topics have a key each, as tabs do. The keys have to be there before anyone opens the menu.
    private func list(_ around: Around) {
        topics.items = around.topics.enumerated().map { index, topic in
            let item = NSMenuItem(title: topic.text, action: #selector(goToTopic(_:)), keyEquivalent: index < 9 ? String(index + 1) : "")
            item.target = self; item.representedObject = topic.id; item.state = topic.id == around.topic ? .on : .off
            return item
        }
    }
    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        switch item.action {
        case #selector(goBack(_:)): page.around.back
        case #selector(goForward(_:)): page.around.forward
        case #selector(closePanel(_:)): page.around.panel
        case #selector(goToView(_:)): { let view = view(item); if let view { item.title = view.text }; item.state = view != nil && view?.id == page.around.view ? .on : .off; return view != nil }()
        case #selector(disconnect(_:)): page.isConnected
        case #selector(widen(_:)): window.canWiden(1)
        case #selector(narrow(_:)): window.canWiden(-1)
        case #selector(larger(_:)): page.canZoom(1)
        case #selector(toggleTopics(_:)): { item.title = window.isFolded ? "打开左栏" : "收起左栏"; return true }()
        case #selector(smaller(_:)): page.canZoom(-1)
        default: true
        }
    }
    @objc func goBack(_ sender: Any?) { page.tell(.back) }
    @objc func goForward(_ sender: Any?) { page.tell(.forward) }
    @objc func closePanel(_ sender: Any?) { page.tell(.close) }
    private func view(_ item: NSMenuItem) -> Around.Named? { page.around.views.indices.contains(item.tag) ? page.around.views[item.tag] : nil }
    @objc func goToView(_ sender: NSMenuItem) { if let view = view(sender) { page.tell(.view(view.id)) } }
    @objc func readAgain(_ sender: Any?) { page.tell(.again) }
    @objc func toggleTopics(_ sender: Any?) { window.fold() }
    @objc func widen(_ sender: Any?) { window.widen(1) }
    @objc func narrow(_ sender: Any?) { window.widen(-1) }
    @objc func plainWidth(_ sender: Any?) { window.widen(0) }
    @objc func larger(_ sender: Any?) { page.zoom(1) }
    @objc func smaller(_ sender: Any?) { page.zoom(-1) }
    @objc func plain(_ sender: Any?) { page.zoom(0) }
    @objc func goToTopic(_ sender: NSMenuItem) { if let id = sender.representedObject as? String { page.tell(.topic(id)) } }

    // MARK: The library

    /// The reader picks a connection file. What it holds goes to the Keychain and nowhere else.
    @objc func connect(_ sender: Any?) {
        guard let window = window.window else { return }
        let panel = NSOpenPanel()
        panel.message = "选一份连接文件"; panel.prompt = "连接"; panel.allowedContentTypes = [.json]; panel.allowsMultipleSelection = false
        panel.beginSheetModal(for: window) { [weak self] answer in
            guard let self, answer == .OK, let file = panel.url else { return }
            Task { do { try await self.connect(file: file) } catch { let alert = NSAlert(error: error); alert.messageText = "没有连上"; alert.informativeText = error.localizedDescription; await alert.beginSheetModal(for: window) } }
        }
    }
    func connect(file: URL) async throws {
        // No longer than a connection file is, whatever was picked.
        guard let handle = try? FileHandle(forReadingFrom: file), let data = try? handle.read(upToCount: 20_000) else { throw CocoaError(.fileReadNoPermission) }
        try? handle.close()
        try await page.use(Connection.from(file: data))
    }
    @objc func disconnect(_ sender: Any?) { page.leave() }
}
