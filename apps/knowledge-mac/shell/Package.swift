// swift-tools-version:6.0
import PackageDescription

let package = Package(
    name: "DeepResearch",
    platforms: [.macOS(.v14)],
    targets: [
        // What can be tested without a window: the connection, the bridge, the files, the Keychain.
        .target(name: "Shell"),
        .executableTarget(name: "DeepResearch", dependencies: ["Shell"]),
        .testTarget(name: "ShellTests", dependencies: ["Shell"]),
    ]
)
