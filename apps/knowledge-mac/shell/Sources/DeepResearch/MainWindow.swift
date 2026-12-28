import AppKit
import Shell
import WebKit

/// The window: the topics on the left, the page on the right, and the toolbar over both.
@MainActor final class MainWindow: NSWindowController, NSToolbarDelegate, NSToolbarItemValidation {
    private let page: Page, topics = Topics(), split = NSSplitViewController(), sides = Sides(), paper: Paper
    private var around = Around()

    init(page: Page) {
        self.page = page
        paper = Paper(page: page)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 880), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        super.init(window: window)
        let side = NSSplitViewItem(sidebarWithViewController: topics), main = NSSplitViewItem(viewController: paper)
        side.minimumThickness = Self.least; side.maximumThickness = Self.most; side.canCollapse = true; main.minimumThickness = 600
        sides.isVertical = true; sides.dividerStyle = .thin; split.splitView = sides
        sides.onReset = { [weak self] in self?.widen(0) }
        split.splitViewItems = [side, main]
        window.contentViewController = split
        window.title = "Deep Research"; window.titleVisibility = .hidden; window.titlebarAppearsTransparent = true; window.toolbarStyle = .unified; window.isReleasedWhenClosed = false
        window.contentMinSize = NSSize(width: 960, height: 600)
        let bar = NSToolbar(identifier: "main")
        bar.delegate = self; bar.displayMode = .iconOnly; bar.allowsUserCustomization = false
        window.toolbar = bar
        window.setContentSize(NSSize(width: 1440, height: 880)); window.center()
        topics.onPick = { page.tell(.topic($0)) }
        topics.set(size: page.size); page.onSize = { [topics] in topics.set(size: $0) }
        #if DEBUG
        // A scripted run neither takes nor leaves a size of its own.
        let keeps = !SelfCheck.isAsked || SelfCheck.keeps
        #else
        let keeps = true
        #endif
        let known = UserDefaults.standard.object(forKey: "NSSplitView Subview Frames sides") != nil
        if keeps { window.setFrameAutosaveName("main"); sides.autosaveName = "sides" }
        // As wide as it was drawn, until the reader has set it otherwise.
        if !keeps || !known { sides.layoutSubtreeIfNeeded(); widen(0) }
    }
    required init?(coder: NSCoder) { nil }

    func show(_ next: Around) {
        let before = around.views
        around = next
        topics.show(next)
        // What is there to press depends on the page: no button stands there that does nothing.
        guard let bar = window?.toolbar else { return }
        let wanted = items
        if before != next.views, let index = bar.items.firstIndex(where: { $0.itemIdentifier == .views }) { bar.removeItem(at: index) }
        for index in bar.items.indices.reversed() where !wanted.contains(bar.items[index].itemIdentifier) { bar.removeItem(at: index) }
        for (index, item) in wanted.enumerated() where index >= bar.items.count || bar.items[index].itemIdentifier != item { bar.insertItem(withItemIdentifier: item, at: index) }
        for item in bar.items where item.itemIdentifier == .label { (item.view as? NSButton)?.title = label }
        for case let views as NSToolbarItemGroup in bar.items where views.itemIdentifier == .views { views.selectedIndex = viewed }
        bar.validateVisibleItems()
    }
    var isFolded: Bool { split.splitViewItems[0].isCollapsed }
    func fold() { split.toggleSidebar(nil) }

    // MARK: How wide the list is

    private static let least: CGFloat = 180, drawn: CGFloat = 216, most: CGFloat = 340, step: CGFloat = 20
    private var wide: CGFloat { topics.view.frame.width }
    func canWiden(_ step: Int) -> Bool { !isFolded && (step > 0 ? wide < Self.most : wide > Self.least) }
    /// One step wider or narrower; none is back to how it was drawn.
    func widen(_ step: Int) { sides.setPosition(step == 0 ? Self.drawn : min(Self.most, max(Self.least, wide + CGFloat(step) * Self.step)), ofDividerAt: 0) }
    private var viewed: Int { around.views.firstIndex { $0.id == around.view } ?? -1 }
    private var label: String { "回到“\(around.label ?? "")”" }

    #if DEBUG
    /// Two clicks on the border, for a scripted run. Says how wide the list was, and how wide it is then.
    func doubleClickBorder() -> String {
        guard let window else { return "NO WINDOW" }
        let before = wide, at = sides.convert(NSPoint(x: before + sides.dividerThickness / 2, y: sides.bounds.midY), to: nil), hit = window.contentView?.superview?.hitTest(at)
        guard hit === sides else { return "HITS \(hit.map { String(describing: type(of: $0)) } ?? "nothing")" }
        window.sendEvent(NSEvent.mouseEvent(with: .leftMouseDown, location: at, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 2, pressure: 1)!)
        sides.layoutSubtreeIfNeeded()
        return "\(before) → \(wide)"
    }
    #endif

    // MARK: Toolbar

    private var items: [NSToolbarItem.Identifier] { [.toggleSidebar, .sidebarTrackingSeparator, .ways] + (around.views.isEmpty ? [] : [.views]) + (around.label == nil ? [] : [.label]) + [.flexibleSpace] + (around.panel ? [.shut] : around.web == nil ? [] : [.web]) }
    func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] { items }
    func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] { [.toggleSidebar, .sidebarTrackingSeparator, .ways, .views, .label, .flexibleSpace, .web, .shut] }
    func toolbar(_ toolbar: NSToolbar, itemForItemIdentifier id: NSToolbarItem.Identifier, willBeInsertedIntoToolbar flag: Bool) -> NSToolbarItem? {
        func symbol(_ name: String, _ says: String) -> NSImage { NSImage(systemSymbolName: name, accessibilityDescription: says)! }
        func button(_ says: String, _ image: String?, _ action: Selector) -> NSToolbarItem {
            let item = NSToolbarItem(itemIdentifier: id), button = NSButton(title: says, target: self, action: action)
            if let image { button.image = symbol(image, says); button.imagePosition = .imageLeading }
            button.bezelStyle = .toolbar; button.showsBorderOnlyWhileMouseInside = true; button.font = .systemFont(ofSize: 15, weight: .semibold); button.lineBreakMode = .byTruncatingTail; button.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
            button.widthAnchor.constraint(lessThanOrEqualToConstant: 420).isActive = true
            item.view = button; item.label = says
            return item
        }
        switch id {
        case .ways:
            let ways = NSToolbarItemGroup(itemIdentifier: id, images: [symbol("chevron.left", "后退"), symbol("chevron.right", "前进")], selectionMode: .momentary, labels: ["后退", "前进"], target: self, action: #selector(way(_:)))
            ways.isNavigational = true; ways.controlRepresentation = .expanded
            for (item, says) in zip(ways.subitems, ["后退", "前进"]) { item.toolTip = says }
            return ways
        case .views:
            let names = around.views.map(\.text), views = NSToolbarItemGroup(itemIdentifier: id, titles: names, selectionMode: .selectOne, labels: names, target: self, action: #selector(turn(_:)))
            views.isNavigational = true; views.controlRepresentation = .expanded; views.selectedIndex = viewed
            return views
        case .label: let item = button(label, nil, #selector(goUp(_:))); item.isNavigational = true; return item
        case .web: return button("看原网页", "eye", #selector(openWeb(_:)))
        case .shut:
            let item = NSToolbarItem(itemIdentifier: id)
            item.image = symbol("xmark", "收起"); item.label = "收起"; item.toolTip = "收起"; item.isBordered = true; item.target = self; item.action = #selector(shut(_:))
            return item
        default: return nil
        }
    }
    func validateToolbarItem(_ item: NSToolbarItem) -> Bool {
        if item.itemIdentifier == .ways, let ways = item as? NSToolbarItemGroup { ways.subitems[0].isEnabled = around.back; ways.subitems[1].isEnabled = around.forward; return around.back || around.forward }
        return true
    }
    @objc private func way(_ sender: NSToolbarItemGroup) { page.tell(sender.selectedIndex == 0 ? .back : .forward) }
    @objc private func turn(_ sender: NSToolbarItemGroup) { if around.views.indices.contains(sender.selectedIndex) { page.tell(.view(around.views[sender.selectedIndex].id)) } }
    @objc private func goUp(_ sender: Any?) { page.tell(.label) }
    @objc private func openWeb(_ sender: Any?) { page.tell(.web) }
    @objc private func shut(_ sender: Any?) { page.tell(.close) }
}
extension NSToolbarItem.Identifier { static let ways = Self("ways"), views = Self("views"), label = Self("label"), web = Self("web"), shut = Self("shut") }

/// The two sides. The system drags the border between them; a double click on it puts it back.
@MainActor private final class Sides: NSSplitView {
    var onReset: () -> Void = {}
    override func mouseDown(with event: NSEvent) { if event.clickCount == 2 { onReset() } else { super.mouseDown(with: event) } }
}

/// Holds the page, right up under the toolbar.
@MainActor private final class Paper: NSViewController {
    private let page: Page, band = Band()
    init(page: Page) { self.page = page; super.init(nibName: nil, bundle: nil) }
    required init?(coder: NSCoder) { nil }
    override func loadView() { view = NSView(); view.addSubview(page.view); view.addSubview(band) }
    override func viewDidLayout() {
        super.viewDidLayout()
        guard let window = view.window else { return }
        let high = window.contentView.map { $0.bounds.height - window.contentLayoutRect.height } ?? 52
        page.view.frame = view.bounds; page.bar = high
        band.frame = NSRect(x: 0, y: view.bounds.height - high, width: view.bounds.width, height: high)
    }
}
/// The page draws what is under the toolbar, but the window is still moved by it.
private final class Band: NSView {
    override var mouseDownCanMoveWindow: Bool { true }
    override func mouseDown(with event: NSEvent) { if event.clickCount == 2 { window?.performZoom(nil) } else { window?.performDrag(with: event) } }
}

/// The list of topics, set as it was drawn: a heading, and under it each topic, the present one in a box. The letters grow with those of the page.
@MainActor final class Topics: NSViewController, NSTableViewDataSource, NSTableViewDelegate {
    private let table = NSTableView(), scroll = NSScrollView()
    private var topics: [Around.Named] = [], heading = "选题", size: CGFloat = 1, setting = false
    var onPick: (String) -> Void = { _ in }

    override func loadView() {
        let column = NSTableColumn(identifier: .init("topic"))
        column.resizingMask = .autoresizingMask
        // The system's own list would set the heading small and pale, and its letters keep their size.
        table.addTableColumn(column); table.headerView = nil; table.style = .plain; table.backgroundColor = .clear; table.intercellSpacing = .zero; table.usesAutomaticRowHeights = true; table.allowsEmptySelection = true; table.focusRingType = .none
        table.dataSource = self; table.delegate = self; table.target = self; table.action = #selector(pick(_:)); table.setAccessibilityLabel("选题")
        scroll.documentView = table; scroll.drawsBackground = false; scroll.hasVerticalScroller = true; scroll.autohidesScrollers = true
        view = scroll
    }
    func show(_ around: Around) {
        let named = around.synthetic ? "样例选题" : "选题", row = around.topics.firstIndex { $0.id == around.topic }
        if topics != around.topics || heading != named { topics = around.topics; heading = named; reload() }
        select(row.map { $0 + 1 })
    }
    func set(size next: Double) { size = next; let row = table.selectedRow; reload(); select(row < 0 ? nil : row) }
    private func reload() { setting = true; table.reloadData(); setting = false }
    private func select(_ row: Int?) { setting = true; table.selectRowIndexes(row.map { [$0] } ?? [], byExtendingSelection: false); setting = false }
    /// A click on the topic one is already in goes back up to it. With the keyboard, moving on to a topic is enough.
    @objc private func pick(_ sender: Any?) { choose(table.clickedRow) }
    func tableViewSelectionDidChange(_ notification: Notification) { if !setting, NSApp.currentEvent?.type == .keyDown { choose(table.selectedRow) } }
    private func choose(_ row: Int) { if topics.indices.contains(row - 1) { onPick(topics[row - 1].id) } }

    func numberOfRows(in tableView: NSTableView) -> Int { topics.isEmpty ? 0 : topics.count + 1 }
    func tableView(_ tableView: NSTableView, shouldSelectRow row: Int) -> Bool { row > 0 }
    func tableView(_ tableView: NSTableView, rowViewForRow row: Int) -> NSTableRowView? { TopicRow() }
    func tableView(_ tableView: NSTableView, viewFor column: NSTableColumn?, row: Int) -> NSView? {
        let cell = NSTableCellView(), text = row == 0 ? words(heading, 14, line: 20, Ink.quiet) : words(topics[row - 1].text, 16, line: 25, Ink.ink)
        text.translatesAutoresizingMaskIntoConstraints = false
        if row == 0 { text.maximumNumberOfLines = 1; text.lineBreakMode = .byTruncatingTail }
        cell.textField = text; cell.addSubview(text)
        let left: CGFloat = row == 0 ? 20 : TopicRow.side + 12, top = row == 0 ? 10 : TopicRow.apart + 7 * size, bottom = row == 0 ? 2 : top
        NSLayoutConstraint.activate([text.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: left), text.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -left), text.topAnchor.constraint(equalTo: cell.topAnchor, constant: top), text.bottomAnchor.constraint(equalTo: cell.bottomAnchor, constant: -bottom)])
        return cell
    }
    /// Every line as high as it was drawn, with the letters in the middle of it.
    private func words(_ string: String, _ points: CGFloat, line: CGFloat, _ ink: NSColor) -> NSTextField {
        let font = NSFont.systemFont(ofSize: points * size, weight: .semibold), high = line * size, lines = NSMutableParagraphStyle()
        lines.minimumLineHeight = high; lines.maximumLineHeight = high; lines.lineBreakMode = .byWordWrapping
        let text = NSTextField(labelWithAttributedString: NSAttributedString(string: string, attributes: [.font: font, .foregroundColor: ink, .paragraphStyle: lines, .baselineOffset: (high - font.ascender + font.descender) / 2]))
        text.maximumNumberOfLines = 0; text.cell?.wraps = true; text.isSelectable = false; text.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return text
    }
}
private final class TopicRow: NSTableRowView {
    /// From the sides of the list, and half of what lies between two boxes.
    static let side: CGFloat = 10, apart: CGFloat = 4
    /// The same whether or not the window is in front.
    override var isEmphasized: Bool { get { false } set {} }
    override func drawSelection(in dirtyRect: NSRect) { Ink.chosen.setFill(); NSBezierPath(roundedRect: bounds.insetBy(dx: Self.side, dy: Self.apart), xRadius: 8, yRadius: 8).fill() }
}
/// The colours of the list, which are those of the pages.
private enum Ink {
    static let ink = both(0x17191d, 0xecebe7), quiet = both(0x50545a, 0xb4b7bc), chosen = both(0xcfd3d7, 0x3b3f45)
    private static func both(_ light: Int, _ dark: Int) -> NSColor {
        NSColor(name: nil) { look in let hex = look.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? dark : light; return NSColor(srgbRed: CGFloat(hex >> 16) / 255, green: CGFloat(hex >> 8 & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: 1) }
    }
}
