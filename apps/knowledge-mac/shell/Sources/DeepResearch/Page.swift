import AppKit
import Shell
import WebKit

/// The pages, the files they are made of, and the bridge to them.
@MainActor final class Page: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate {
    private let safe: Safe, held: Held, reader = Reader(), served: Served
    let view: WKWebView
    private(set) var around = Around()
    /// How often the reader has picked a library. Of two that are knocked at, the one picked last counts.
    private var picked = 0
    var onShow: (Around) -> Void = { _ in }, onSize: (Double) -> Void = { _ in }
    /// How high the toolbar over the page is.
    var bar: CGFloat = 52 { didSet { if bar != oldValue { layBar() } } }

    init(safe: Safe) {
        self.safe = safe; held = Held { safe.kept() }
        served = Served(files: Files(folder: Bundle.main.resourceURL!.appending(path: "pages")))
        let setup = WKWebViewConfiguration()
        setup.setURLSchemeHandler(served, forURLScheme: Files.scheme)
        setup.preferences.isElementFullscreenEnabled = false; setup.allowsAirPlayForMediaPlayback = false
        view = WKWebView(frame: .zero, configuration: setup)
        super.init()
        setup.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "shell")
        view.navigationDelegate = self; view.uiDelegate = self; view.allowsMagnification = false; view.allowsLinkPreview = false
        // The page paints its own paper. Until it does, nothing white flashes in the dark.
        view.underPageBackgroundColor = .textBackgroundColor
        view.setValue(false, forKey: "drawsBackground")
        view.pageZoom = Self.sizes.contains(UserDefaults.standard.double(forKey: "size")) ? UserDefaults.standard.double(forKey: "size") : 1
    }
    func load() { view.load(URLRequest(url: Files.page)) }
    func tell(_ what: Tell) { view.evaluateJavaScript(what.script) { _, _ in } }

    // MARK: Size of text

    private static let sizes: [Double] = [0.85, 1, 1.15, 1.3, 1.5]
    var size: Double { view.pageZoom }
    private func size(_ step: Int) -> Double? { let now = Self.sizes.firstIndex(of: view.pageZoom) ?? 1; return Self.sizes.indices.contains(now + step) ? Self.sizes[now + step] : nil }
    func canZoom(_ step: Int) -> Bool { size(step) != nil }
    /// One step up or down; none is back to how it was made.
    func zoom(_ step: Int) {
        guard let size = step == 0 ? 1 : size(step) else { return }
        view.pageZoom = size; UserDefaults.standard.set(size, forKey: "size"); layBar(); onSize(size)
    }
    /// The toolbar stays as high as it is while the letters of the page grow, so the page is told in its own measure.
    private func layBar() { view.evaluateJavaScript("document.documentElement.style.setProperty('--bar', '\(Double(bar) / view.pageZoom)px')") { _, _ in } }

    // MARK: The library

    var connection: Connection? { held.now?.connection }
    /// Whether there is anything to leave: a library, or one that is kept and was not read.
    var isConnected: Bool { connection != nil || held.wasLost }
    func use(_ next: Connection) async throws {
        picked += 1
        let pick = picked
        try await reader.knock(at: next)
        guard pick == picked else { return }
        try safe.keep(next); held.turn(to: next); view.reload()
    }
    func leave() { picked += 1; safe.forget(); held.turn(to: nil); view.reload() }

    // MARK: The bridge

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard message.frameInfo.isMainFrame, Files.isOwn(message.frameInfo.request.url), let said = Said(message.body) else { return (nil, "unknown") }
        switch said {
        case .begin: return (begun(await held.library()), nil)
        case .read(let port, let body):
            guard let connection = await held.library().connection, let answer = try? await reader.read(port, body: body, from: connection) else { return (nil, "no answer") }
            return (["status": answer.status, "body": answer.body] as [String: Any], nil)
        case .show(let next): around = next; onShow(next)
        case .web(let url): Self.open(url)
        case .connect: NSApp.sendAction(#selector(AppDelegate.connect(_:)), to: NSApp.delegate, from: nil)
        }
        return (NSNull(), nil)
    }
    private static func open(_ url: URL) {
        #if DEBUG
        if SelfCheck.isAsked { SelfCheck.say("would open \(url)"); return }
        #endif
        NSWorkspace.shared.open(url)
    }

    // MARK: Staying on the pages

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy { Files.isOwn(action.request.url) ? .allow : .cancel }
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { layBar() }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? { nil }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { load() }
}

/// Answers the page from the files inside the app.
private final class Served: NSObject, WKURLSchemeHandler {
    private let files: Files
    init(files: Files) { self.files = files }
    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        guard let url = task.request.url, let file = files.file(at: url), let reply = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: file.headers) else { task.didFailWithError(URLError(.fileDoesNotExist)); return }
        task.didReceive(reply); task.didReceive(file.data); task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}
}
