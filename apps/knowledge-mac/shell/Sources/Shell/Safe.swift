import Foundation
import Security

/// What the Keychain says of the connection. That none was ever kept, that the app was not let have it, and that what came is no connection are three things: only
/// after the first is there nothing to show but the sample.
public enum Kept: Equatable, Sendable {
    case none, refused, broken
    case connection(Connection)
    public var connection: Connection? { if case .connection(let connection) = self { connection } else { nil } }
    /// There is one, but it was not read.
    public var isLost: Bool { self == .refused || self == .broken }
}

/// Where the connection is kept: one item of the login keychain, token and all.
public struct Safe: Sendable {
    public struct Failure: Error, LocalizedError {
        let status: OSStatus
        public var errorDescription: String? { "钥匙串没有存下来：\(SecCopyErrorMessageString(status, nil) as String? ?? String(status))" }
    }
    let service: String, account: String
    public init(service: String, account: String = "library") { self.service = service; self.account = account }
    private var item: [CFString: Any] { [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: account] }

    public func keep(_ connection: Connection) throws {
        let data = try JSONEncoder().encode(connection)
        var status = SecItemUpdate(item as CFDictionary, [kSecValueData: data] as CFDictionary)
        if status == errSecItemNotFound { status = SecItemAdd(item.merging([kSecValueData: data, kSecAttrLabel: "Deep Research 的知识库"]) { $1 } as CFDictionary, nil) }
        guard status == errSecSuccess else { throw Failure(status: status) }
    }
    /// May wait for the reader to allow it, so it is not called where the window would stand still.
    public func kept() -> Kept {
        var found: CFTypeRef?
        let status = SecItemCopyMatching(item.merging([kSecReturnData: true, kSecMatchLimit: kSecMatchLimitOne]) { $1 } as CFDictionary, &found)
        return Self.kept(status, found as? Data)
    }
    static func kept(_ status: OSStatus, _ data: Data?) -> Kept {
        switch status {
        case errSecItemNotFound: .none
        case errSecSuccess: data.flatMap { try? JSONDecoder().decode(Connection.self, from: $0) }.map(Kept.connection) ?? .broken
        // The reader said no, the Keychain is locked, or it failed in some other way: whatever is in there, the app does not know it.
        default: .refused
        }
    }
    public func forget() { SecItemDelete(item as CFDictionary) }
}
