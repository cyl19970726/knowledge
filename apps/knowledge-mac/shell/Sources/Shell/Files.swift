import Foundation

/// The files of the pages, served from inside the app under a scheme of its own.
public struct Files: Sendable {
    public static let scheme = "deep-research", page = URL(string: "deep-research://pages/index.html")!
    /// The same rule the pages carry: they may load themselves and nothing else.
    public static let policy = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'"
    static let types = ["html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8", "svg": "image/svg+xml", "png": "image/png", "woff2": "font/woff2"]
    let folder: URL
    public init(folder: URL) { self.folder = folder.resolvingSymlinksInPath() }

    public static func isOwn(_ url: URL?) -> Bool { url?.scheme == scheme && url?.host == page.host }
    /// Nil for whatever is not one of the files.
    public func file(at url: URL) -> (data: Data, headers: [String: String])? {
        guard Self.isOwn(url), let type = Self.types[url.pathExtension.lowercased()] else { return nil }
        let file = folder.appendingPathComponent(url.path).standardizedFileURL.resolvingSymlinksInPath()
        guard file.path.hasPrefix(folder.path + "/"), let data = try? Data(contentsOf: file) else { return nil }
        return (data, ["Content-Type": type, "Content-Length": String(data.count), "Content-Security-Policy": Self.policy, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store"])
    }
}
