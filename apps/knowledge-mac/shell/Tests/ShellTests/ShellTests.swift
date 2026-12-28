import Foundation
import Testing
@testable import Shell

/// What both sides agreed to say. The tests of the pages read the same file.
nonisolated(unsafe) let bridge = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(filePath: #filePath).appending(path: "../../../../bridge.json").standardized)) as! [String: Any]
func part(_ names: String...) -> [String: Any] { names.reduce(bridge) { $0[$1] as! [String: Any] } }
func same(_ a: Any, _ b: Any) -> Bool { (a as AnyObject).isEqual(b as AnyObject) }
func connection(_ library: [String: Any]) -> Connection { Connection(service: library["service"] as! String, projectId: library["projectId"] as! String, spaceId: library["spaceId"] as! String, purpose: library["purpose"] as! String, token: "made-up-token") }

@Suite("The bridge") struct BridgeTests {
    @Test("the app knows the ports the page asks for, and no others") func ports() {
        let agreed = part("ports")
        #expect(Set(Port.allCases.map(\.rawValue)) == Set(agreed.keys)); #expect(Port.base == bridge["base"] as? String)
        for port in Port.allCases { let one = agreed[port.rawValue] as! [String: Any]; #expect(port.path == one["path"] as? String); #expect(port.purposeInAddress == one["purposeInAddress"] as? Bool) }
        #expect(Said(["do": "read", "port": "putBack", "body": "{}"]) == nil)
    }
    @Test("it understands everything that was agreed") func said() throws {
        let agreed = part("toShell")
        #expect(Said(agreed["begin"]!) == .begin); #expect(Said(agreed["connect"]!) == .connect); #expect(Said(agreed["read"]!) == .read(.map, body: "{\"questionId\":\"q1\"}")); #expect(Said(agreed["web"]!) == .web(URL(string: "https://harbour.example/notice")!))
        guard case .show(let around) = Said(agreed["show"]!) else { Issue.record("show"); return }
        #expect(around.topics.map(\.text) == ["渡船为什么晚开"]); #expect(around.views.map(\.text) == ["头版", "图谱"] && around.view == "chain"); #expect(around.topic == "q1" && around.back && !around.forward && around.label == "北滩" && around.web == nil && !around.panel && around.synthetic)
    }
    @Test("anything else is not heard") func unsaid() {
        for message: Any in ["begin", ["do": "erase"], ["do": "web", "address": "file:///etc/hosts"], ["do": "web", "address": "javascript:alert(1)"], ["do": "web", "address": "smb://harbour.example/x"], ["do": "web", "address": "vnc://harbour.example"], ["do": "web", "address": "https:"], ["do": "show"], ["do": "read", "port": "map"]] { #expect(Said(message) == nil) }
    }
    @Test("it says what the page expects") func told() throws {
        let agreed = part("toPage"), tells: [String: Tell] = ["back": .back, "forward": .forward, "label": .label, "close": .close, "again": .again, "web": .web, "topic": .topic("q1"), "view": .view("chain")]
        #expect(Set(tells.keys) == Set(agreed.keys))
        for (name, tell) in tells { #expect(same(tell.message, agreed[name]!)) }
        #expect(Tell.topic("\"); alert(1)//").script == #"window.deepResearch?.tell({"do":"topic","id":"\"); alert(1)\/\/"})"#)
    }
    @Test("the page learns which library it is, and neither the address nor the token") func begin() {
        let library = (part("connections")["good"] as! [[String: Any]])[0]["library"] as! [String: Any]
        #expect(same(begun(.connection(connection(library))), part("answers", "begin"))); #expect(same(begun(.none), part("answers", "beginWithNone")))
        #expect(same(begun(.refused), part("answers", "beginRefused"))); #expect(same(begun(.broken), part("answers", "beginBroken")))
    }
}

@Suite("The connection") struct ConnectionTests {
    @Test("a connection file says where the library is") func good() throws {
        for one in part("connections")["good"] as! [[String: Any]] { #expect(try Connection.from(file: JSONSerialization.data(withJSONObject: one["file"]!)) == connection(one["library"] as! [String: Any])) }
    }
    @Test("what is wrong with a file is said in plain words, without what it holds") func bad() {
        for one in part("connections")["bad"] as! [[String: String]] { #expect(throws: Connection.Unusable(says: one["says"]!)) { try Connection.from(file: Data(one["text"]!.utf8)) } }
        #expect(throws: Connection.Unusable.self) { try Connection.from(file: Data(repeating: 32, count: 20_000)) }
        #expect(throws: Connection.Unusable(says: "文件里没有令牌")) { try Connection.from(file: Data(#"{"baseUrl":"https://library.example","projectId":"a","spaceId":"b","token":"one\r\nCookie: two"}"#.utf8)) }
    }
    @Test("a token goes without encryption only to this Mac or a network of one's own", arguments: [("127.0.0.1", true), ("[::1]", true), ("localhost", true), ("studio.local", true), ("10.0.0.4", true), ("172.20.1.1", true), ("100.101.2.3", true), ("172.40.1.1", false), ("100.10.2.3", false), ("8.8.8.8", false), ("library.example", false), ("10.example", false), ("127.0.0.1.example", false)])
    func near(host: String, near: Bool) { #expect(Connection.isNear(host) == near) }
    @Test("a request goes to the address both sides agreed on, with the token in its header alone") func request() throws {
        for ask in bridge["asks"] as! [[String: Any]] {
            let request = try #require(connection(ask["library"] as! [String: Any]).request(Port(rawValue: ask["port"] as! String)!, body: "{}"))
            #expect(request.url?.absoluteString == ask["address"] as? String); #expect(request.httpMethod == "POST"); #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer made-up-token")
            #expect(!request.url!.absoluteString.contains("made-up-token")); #expect(request.httpBody == Data("{}".utf8))
        }
    }
    @Test("the token is in nothing that is printed") func printed() {
        let library = connection(part("connections")["good"].map { ($0 as! [[String: Any]])[0]["library"] as! [String: Any] }!)
        var dumped = ""
        dump(library, to: &dumped)
        for text in ["\(library)", String(reflecting: library), String(describing: Optional(library)), dumped] { #expect(!text.contains("made-up-token")) }
    }
    @Test("a connection that does not open is told apart from one that does") func knock() async throws {
        for (reply, says) in [("200 OK", nil), ("401 Unauthorized", "这份连接进不去"), ("403 Forbidden", "这份连接进不去"), ("500 Internal Server Error", "那边答不上来"), ("302 Found\r\nLocation: http://127.0.0.1:9/", "那边答不上来")] as [(String, String?)] {
            let door = try Door(reply: reply), library = connection(["service": "http://127.0.0.1:\(door.port)", "projectId": "a", "spaceId": "b", "purpose": "c"])
            if let says { await #expect(throws: Connection.Unusable(says: says)) { try await Reader().knock(at: library) } } else { try await Reader().knock(at: library) }
        }
        await #expect(throws: Connection.Unusable(says: "那边没有回话")) { try await Reader().knock(at: connection(["service": "http://127.0.0.1:9", "projectId": "a", "spaceId": "b", "purpose": "c"])) }
    }
    @Test("the Keychain gives back what it was given, and forgets it") func safe() throws {
        let safe = Safe(service: "app.deep-research.mac.tests.\(UUID().uuidString)"), first = connection(["service": "http://127.0.0.1:1", "projectId": "a", "spaceId": "b", "purpose": "c"]), second = connection(["service": "http://127.0.0.1:2", "projectId": "a", "spaceId": "b", "purpose": "c"])
        defer { safe.forget() }
        #expect(safe.kept() == .none); try safe.keep(first); #expect(safe.kept() == .connection(first)); try safe.keep(second); #expect(safe.kept() == .connection(second)); safe.forget(); #expect(safe.kept() == .none)
    }
    @Test("none kept, not let have it, and no connection are three things") func three() throws {
        let one = connection(["service": "http://127.0.0.1:1", "projectId": "a", "spaceId": "b", "purpose": "c"])
        #expect(Safe.kept(errSecItemNotFound, nil) == .none); #expect(Safe.kept(errSecSuccess, try JSONEncoder().encode(one)) == .connection(one))
        for status in [errSecUserCanceled, errSecAuthFailed, errSecInteractionNotAllowed, errSecNotAvailable] { #expect(Safe.kept(status, nil) == .refused) }
        #expect(Safe.kept(errSecSuccess, Data("not a connection".utf8)) == .broken); #expect(Safe.kept(errSecSuccess, nil) == .broken)
    }
}

@Suite("Which library the app is on") @MainActor struct HeldTests {
    let old = connection(["service": "http://127.0.0.1:1", "projectId": "old", "spaceId": "b", "purpose": "c"]), new = connection(["service": "http://127.0.0.1:2", "projectId": "new", "spaceId": "b", "purpose": "c"])
    /// A Keychain that answers when the test says so, and counts how often it is asked.
    final class Slow: @unchecked Sendable {
        let asked = DispatchSemaphore(value: 0), answer = DispatchSemaphore(value: 0)
        var says: [Kept], times = 0
        init(_ says: Kept...) { self.says = says }
        func kept() -> Kept { times += 1; let next = says.removeFirst(); asked.signal(); answer.wait(); return next }
        func wasAsked() async { await withCheckedContinuation { go in DispatchQueue.global().async { self.asked.wait(); go.resume() } } }
    }
    @Test("what the reader turned to while the Keychain was asked is not overwritten by what it had") func race() async {
        let slow = Slow(.connection(old)), held = Held { slow.kept() }, first = Task { await held.library() }
        await slow.wasAsked()
        held.turn(to: new); slow.answer.signal()
        #expect(await first.value == .connection(new)); #expect(held.now == .connection(new)); #expect(await held.library() == .connection(new)); #expect(slow.times == 1)
    }
    @Test("nor is that the reader left") func left() async {
        let slow = Slow(.connection(old)), held = Held { slow.kept() }, first = Task { await held.library() }
        await slow.wasAsked()
        held.turn(to: nil); slow.answer.signal()
        #expect(await first.value == Kept.none); #expect(held.now == Kept.none)
    }
    @Test("whoever asks meanwhile waits for the same answer, and afterwards it is known") func once() async {
        let slow = Slow(.connection(old)), held = Held { slow.kept() }, first = Task { await held.library() }, second = Task { await held.library() }
        await slow.wasAsked()
        slow.answer.signal()
        #expect(await first.value == .connection(old)); #expect(await second.value == .connection(old)); #expect(await held.library() == .connection(old)); #expect(slow.times == 1)
    }
    @Test("what was not read is asked for again") func again() async {
        let slow = Slow(.refused, .broken, .connection(old)), held = Held { slow.kept() }
        for _ in 0..<3 { slow.answer.signal() }
        #expect(await held.library() == .refused); #expect(held.now == nil && held.wasLost); #expect(await held.library() == .broken); #expect(held.wasLost)
        #expect(await held.library() == .connection(old)); #expect(!held.wasLost && slow.times == 3)
    }
}

@Suite("The files") struct FilesTests {
    @Test("only the files of the pages are served, each as what it is") func served() throws {
        let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString), pages = root.appending(path: "pages")
        try FileManager.default.createDirectory(at: pages.appending(path: "assets"), withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        try Data("<p>".utf8).write(to: pages.appending(path: "index.html")); try Data("1".utf8).write(to: pages.appending(path: "assets/a.js")); try Data("no".utf8).write(to: root.appending(path: "secret.html")); try Data("no".utf8).write(to: pages.appending(path: "notes.txt"))
        try FileManager.default.createSymbolicLink(at: pages.appending(path: "link.html"), withDestinationURL: root.appending(path: "secret.html"))
        let files = Files(folder: pages), at = { (path: String) in files.file(at: URL(string: path)!) }
        #expect(Files.page.absoluteString == bridge["page"] as? String); #expect(at("deep-research://pages/index.html")?.data == Data("<p>".utf8)); #expect(at("deep-research://pages/assets/a.js")?.headers["Content-Type"] == "text/javascript; charset=utf-8")
        #expect(at("deep-research://pages/index.html")?.headers["Content-Security-Policy"]?.contains("connect-src 'none'") == true)
        for path in ["deep-research://pages/../secret.html", "deep-research://pages/%2e%2e/secret.html", "deep-research://pages/link.html", "deep-research://pages/notes.txt", "deep-research://pages/none.html", "deep-research://pages/", "deep-research://other/index.html", "https://pages/index.html"] { #expect(at(path) == nil, "\(path)") }
    }
}

/// Answers one request on this machine with the same words, whatever was asked.
final class Door: Sendable {
    let port: UInt16
    private let listening: Int32
    init(reply: String) throws {
        let listening = socket(AF_INET, SOCK_STREAM, 0)
        var at = sockaddr_in(); at.sin_family = sa_family_t(AF_INET); at.sin_addr.s_addr = inet_addr("127.0.0.1"); var size = socklen_t(MemoryLayout<sockaddr_in>.size)
        let bound = withUnsafeMutablePointer(to: &at) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(listening, $0, size) == 0 && listen(listening, 1) == 0 && getsockname(listening, $0, &size) == 0 } }
        guard bound else { throw POSIXError(.EADDRNOTAVAIL) }
        self.listening = listening; port = UInt16(bigEndian: at.sin_port)
        Thread.detachNewThread {
            let caller = accept(listening, nil, nil)
            var asked = [UInt8](repeating: 0, count: 8_192)
            _ = recv(caller, &asked, asked.count, 0)
            let said = Array("HTTP/1.1 \(reply)\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}".utf8)
            _ = send(caller, said, said.count, 0); close(caller)
        }
    }
    deinit { close(listening) }
}
