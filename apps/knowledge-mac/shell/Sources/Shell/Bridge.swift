import Foundation

/// What the page says to the app. The shapes stand in ../../../bridge.json, which the tests of both sides read.
public enum Said: Equatable, Sendable {
    case begin
    case read(Port, body: String)
    case show(Around)
    case web(URL)
    case connect

    /// Nil for anything that was not agreed.
    public init?(_ message: Any) {
        guard let message = message as? [String: Any], let what = message["do"] as? String else { return nil }
        switch what {
        case "begin": self = .begin
        case "connect": self = .connect
        case "read":
            guard let port = (message["port"] as? String).flatMap(Port.init), let body = message["body"] as? String else { return nil }
            self = .read(port, body: body)
        case "web":
            guard let url = (message["address"] as? String).flatMap(URL.init), ["http", "https"].contains(url.scheme?.lowercased()), url.host?.isEmpty == false else { return nil }
            self = .web(url)
        case "show":
            guard let data = try? JSONSerialization.data(withJSONObject: message), let around = try? JSONDecoder().decode(Around.self, from: data) else { return nil }
            self = .show(around)
        default: return nil
        }
    }
}

/// What the app shows around the page.
public struct Around: Equatable, Sendable, Decodable {
    public struct Named: Equatable, Sendable, Decodable { public let id: String, text: String }
    public var topics: [Named] = []
    public var topic: String?
    /// The pages of this one topic to turn between, and which of them is open. None where there is nothing to turn to.
    public var views: [Named] = []
    public var view: String?
    public var back = false, forward = false
    /// What the way back is called, where there is one to name.
    public var label: String?
    public var web: String?
    /// Whether something is open beside the page.
    public var panel = false
    /// What is shown is made up.
    public var synthetic = false
    public init() {}
}

/// What the app tells the page to do.
public enum Tell: Equatable, Sendable {
    case back, forward, label, close, again, web
    case topic(String), view(String)
    var message: [String: String] {
        switch self {
        case .back: ["do": "back"]
        case .forward: ["do": "forward"]
        case .label: ["do": "label"]
        case .close: ["do": "close"]
        case .again: ["do": "again"]
        case .web: ["do": "web"]
        case .topic(let id): ["do": "topic", "id": id]
        case .view(let id): ["do": "view", "id": id]
        }
    }
    /// JSON is written so that it stays a value inside the script, whatever the id holds.
    public var script: String {
        let data = (try? JSONSerialization.data(withJSONObject: message, options: [.sortedKeys])) ?? Data("{}".utf8)
        return "window.deepResearch?.tell(\(String(decoding: data, as: UTF8.self)))"
    }
}

/// The answer to `begin`. The page learns which library it is, and neither where it is nor how it is opened; and where a connection was not read, that it was not.
public func begun(_ kept: Kept) -> [String: Any] {
    switch kept {
    case .none: ["library": NSNull()]
    case .refused: ["library": NSNull(), "lost": "refused"]
    case .broken: ["library": NSNull(), "lost": "broken"]
    case .connection(let connection): ["library": ["projectId": connection.projectId, "spaceId": connection.spaceId, "purpose": connection.purpose]]
    }
}
