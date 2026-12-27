import Foundation

/// Runs Resources/first-run.sh and hands back its output line by line, on the main queue. The script does the work
/// (apps/mac/Resources/first-run.sh says what it prints); this only carries lines out and the password in.
final class FirstRun {
  private var process: Process?
  private var input: FileHandle?
  private var pending = Data()
  private let onLine: (String) -> Void
  private let onExit: (Int32) -> Void

  init(onLine: @escaping (String) -> Void, onExit: @escaping (Int32) -> Void) {
    self.onLine = onLine
    self.onExit = onExit
  }

  var running: Bool { process?.isRunning ?? false }

  func start(script: URL, arguments: [String] = []) {
    stop()
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/bin/bash")
    process.arguments = [script.path] + arguments
    process.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
    var environment = ProcessInfo.processInfo.environment
    environment["LANG"] = environment["LANG"] ?? "en_US.UTF-8"
    process.environment = environment
    let output = Pipe()
    let stdin = Pipe()
    process.standardOutput = output
    process.standardError = output
    process.standardInput = stdin
    pending = Data()
    output.fileHandleForReading.readabilityHandler = { [weak self] handle in
      let chunk = handle.availableData
      DispatchQueue.main.async { self?.receive(chunk) }
    }
    process.terminationHandler = { [weak self] finished in
      output.fileHandleForReading.readabilityHandler = nil
      let rest = output.fileHandleForReading.readDataToEndOfFile()
      DispatchQueue.main.async {
        guard let self else { return }
        self.receive(rest)
        self.flush()
        if self.process === finished { self.process = nil; self.input = nil }
        self.onExit(finished.terminationStatus)
      }
    }
    do {
      try process.run()
      self.process = process
      self.input = stdin.fileHandleForWriting
    } catch {
      onLine("::fail tools unknown")
      onExit(1)
    }
  }

  /// One answer to "::password": the password, or an empty line when the user cancelled.
  func answer(_ text: String) {
    guard let input else { return }
    let line = text.replacingOccurrences(of: "\n", with: "") + "\n"
    try? input.write(contentsOf: Data(line.utf8))
  }

  func stop() {
    if let process, process.isRunning { process.terminate() }
    process = nil
    input = nil
  }

  private func receive(_ chunk: Data) {
    guard !chunk.isEmpty else { return }
    pending.append(chunk)
    while let newline = pending.firstIndex(of: 0x0A) {
      let line = pending[pending.startIndex..<newline]
      pending.removeSubrange(pending.startIndex...newline)
      onLine(String(decoding: line, as: UTF8.self))
    }
  }

  private func flush() {
    guard !pending.isEmpty else { return }
    onLine(String(decoding: pending, as: UTF8.self))
    pending = Data()
  }
}
