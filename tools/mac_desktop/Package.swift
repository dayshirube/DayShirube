// swift-tools-version: 5.7
import PackageDescription

// Let CodeQL autobuild the same entry point as the macOS distribution.
let package = Package(
    name: "DayShirube",
    platforms: [.macOS(.v13)],
    targets: [
        .executableTarget(
            name: "DayShirube",
            path: ".",
            exclude: ["DayShirube.entitlements"],
            sources: ["DayShirube.swift"]
        )
    ]
)
