import Foundation

/// Which library the app is on. The Keychain is asked once, and may take as long as the reader does to answer it. The reader may turn to another library
/// meanwhile, and what they chose is never overwritten by what had been kept before.
@MainActor public final class Held {
    /// Nil until it is known. What was not read is not known: the next one to ask has the Keychain asked again.
    public private(set) var now: Kept?
    public private(set) var wasLost = false
    private let ask: @Sendable () -> Kept
    private var asking: Task<Kept, Never>?, turns = 0
    /// `ask` may wait, so it is asked away from the window.
    public init(ask: @escaping @Sendable () -> Kept) { self.ask = ask }

    public func library() async -> Kept {
        if let now { return now }
        let ask = ask, turn = turns, asked = asking ?? Task.detached { ask() }
        asking = asked
        let found = await asked.value
        // The reader has turned to another library since, or someone else who asked was told first.
        guard turn == turns else { return now ?? .none }
        asking = nil; wasLost = found.isLost
        if !found.isLost { now = found }
        return found
    }
    public func turn(to next: Connection?) { turns += 1; asking = nil; wasLost = false; now = next.map(Kept.connection) ?? Kept.none }
}
