import Foundation

/// Which library the app is connected to, and the token that opens it. It is read from a connection file the reader picks, lives in the Keychain,
/// and never goes to the page, a log or a file.
public struct Connection: Equatable, Sendable, Codable {
    /// An origin: scheme, host and port.
    public let service: String
    public let projectId: String, spaceId: String, purpose: String
    let token: String

    public struct Unusable: Error, Equatable, LocalizedError {
        public let says: String
        public var errorDescription: String? { says }
    }

    /// Longer than any connection file is.
    static let longest = 16_384
    /// Says what is wrong with a file in words for the reader, which never repeat what it holds.
    public static func from(file: Data) throws -> Connection {
        guard file.count <= longest, let held = try? JSONSerialization.jsonObject(with: file) as? [String: Any] else { throw Unusable(says: "这不是连接文件") }
        func of(_ name: String) -> String { (held[name] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "" }
        // A line break in a token would end the header it is sent in.
        guard !of("token").isEmpty, of("token").unicodeScalars.allSatisfy({ $0.isASCII && $0.value > 32 && $0.value != 127 }) else { throw Unusable(says: "文件里没有令牌") }
        guard !of("projectId").isEmpty, !of("spaceId").isEmpty else { throw Unusable(says: "不知道是哪个项目、哪个分库") }
        guard let address = URLComponents(string: of("baseUrl")), let scheme = address.scheme?.lowercased(), let host = address.host, !host.isEmpty, ["http", "https"].contains(scheme) else { throw Unusable(says: "这不是连接文件") }
        guard scheme == "https" || isNear(host) else { throw Unusable(says: "这个地址没有加密，令牌不能发过去") }
        var origin = URLComponents()
        origin.scheme = scheme; origin.host = host; origin.port = address.port
        guard let service = origin.string else { throw Unusable(says: "这不是连接文件") }
        return Connection(service: service, projectId: of("projectId"), spaceId: of("spaceId"), purpose: of("purpose").isEmpty ? "exploration_reading" : of("purpose"), token: of("token"))
    }

    /// This Mac, or one that is reached without leaving the reader's own network. Only there may a token travel without encryption.
    static func isNear(_ host: String) -> Bool {
        let name = host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
        if ["localhost", "::1"].contains(name) || name.hasSuffix(".localhost") || name.hasSuffix(".local") { return true }
        let parts = name.split(separator: ".", omittingEmptySubsequences: false).map { UInt8($0) }
        guard parts.count == 4, let a = parts[0], let b = parts[1], parts[2] != nil, parts[3] != nil else { return false }
        // 100.64.0.0/10 is what a private overlay network hands out.
        return a == 127 || a == 10 || (a == 192 && b == 168) || (a == 172 && (16...31).contains(b)) || (a == 100 && (64...127).contains(b))
    }

    /// The part of an address that stands for one name, whatever is in the name.
    private static func escaped(_ name: String) -> String { name.addingPercentEncoding(withAllowedCharacters: CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~")) ?? "" }
    public func address(of port: Port) -> URL? {
        let base = Port.base.replacingOccurrences(of: ":projectId", with: Self.escaped(projectId)).replacingOccurrences(of: ":spaceId", with: Self.escaped(spaceId))
        return URL(string: service + base + port.path + (port.purposeInAddress ? "?purpose=\(Self.escaped(purpose))" : ""))
    }
    /// The one place where the token is put into anything: the header of a request to the service its own file names.
    public func request(_ port: Port, body: String) -> URLRequest? {
        guard let url = address(of: port) else { return nil }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 20)
        request.httpMethod = "POST"; request.httpBody = Data(body.utf8); request.httpShouldHandleCookies = false
        for (name, value) in ["Accept": "application/json", "Content-Type": "application/json", "Authorization": "Bearer \(token)"] { request.setValue(value, forHTTPHeaderField: name) }
        return request
    }
}
/// However it is printed, the token is not in it.
extension Connection: CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {
    public var description: String { "\(service) \(projectId)/\(spaceId)" }
    public var debugDescription: String { description }
    public var customMirror: Mirror { Mirror(self, children: ["library": description]) }
}

/// What a page may ask of a service. These only read.
public enum Port: String, CaseIterable, Sendable {
    case questions, map, rounds, conclusions, chains, claims, sources, readSource
    static let base = "/api/v2/projects/:projectId/spaces/:spaceId/knowledge"
    var path: String { self == .readSource ? "/read-source" : "/\(rawValue)" }
    /// The shapes of these four have no cell for the purpose, so the service takes it from the address.
    var purposeInAddress: Bool { [.map, .rounds, .conclusions, .chains].contains(self) }
}

/// Asks the service. It keeps nothing: no cookies, no cache, no saved passwords.
public final class Reader: NSObject, URLSessionTaskDelegate, Sendable {
    private let session: URLSession
    public override init() {
        let plain = URLSessionConfiguration.ephemeral
        plain.httpCookieStorage = nil; plain.urlCache = nil; plain.urlCredentialStorage = nil; plain.waitsForConnectivity = false; plain.timeoutIntervalForResource = 60
        session = URLSession(configuration: plain)
        super.init()
    }
    public func read(_ port: Port, body: String, from connection: Connection) async throws -> (status: Int, body: String) {
        guard let request = connection.request(port, body: body) else { throw URLError(.badURL) }
        let (data, reply) = try await session.data(for: request, delegate: self)
        guard let reply = reply as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        return (reply.statusCode, String(decoding: data, as: UTF8.self))
    }
    /// Knocks before a connection is kept, so that one that does not open cannot take the place of one that does.
    public func knock(at connection: Connection) async throws {
        let body = String(decoding: try JSONSerialization.data(withJSONObject: ["purpose": connection.purpose, "limit": 1]), as: UTF8.self)
        guard let answer = try? await read(.questions, body: body, from: connection) else { throw Connection.Unusable(says: "那边没有回话") }
        guard answer.status == 200 else { throw Connection.Unusable(says: [401, 403].contains(answer.status) ? "这份连接进不去" : "那边答不上来") }
    }
    /// A service that sends the reader elsewhere would send the token there too.
    public func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest) async -> URLRequest? { nil }
}
