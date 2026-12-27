// swift-tools-version:5.9
// omac for Mac: the thin shell that installs omac on first launch, then shows the cockpit (apps/mac/README.md).
// Built into omac.app by scripts/build-dmg.sh, which adds Resources/ and Info.plist.
import PackageDescription

let package = Package(
  name: "OmacMac",
  platforms: [.macOS(.v13)],
  targets: [.executableTarget(name: "OmacMac", path: "Sources/OmacMac")]
)
