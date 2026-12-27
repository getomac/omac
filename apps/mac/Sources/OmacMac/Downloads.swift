import AppKit
import WebKit

/// The files the cockpit hands over, saved in Downloads and shown in the Finder. Each one is written in a temporary
/// folder of its own and moved once whole: Downloads never holds half a file, and moving never replaces one.
final class Downloads: NSObject, WKDownloadDelegate {
  private var arriving: [ObjectIdentifier: URL] = [:]
  private let failed: (String?) -> Void

  init(failed: @escaping (String?) -> Void) { self.failed = failed }

  func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                completionHandler: @escaping (URL?) -> Void) {
    let refused = ((response as? HTTPURLResponse)?.statusCode ?? 200) >= 400
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    do {
      if refused { throw URLError(.badServerResponse) }
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      let file = folder.appendingPathComponent((suggestedFilename as NSString).lastPathComponent)
      arriving[ObjectIdentifier(download)] = file
      completionHandler(file)
    } catch {
      completionHandler(nil)
    }
  }

  func downloadDidFinish(_ download: WKDownload) {
    guard let file = arriving.removeValue(forKey: ObjectIdentifier(download)) else { return }
    defer { discard(file) }
    do {
      NSWorkspace.shared.activateFileViewerSelecting([try keep(file)])
    } catch {
      failed(file.lastPathComponent)
    }
  }

  func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
    let file = arriving.removeValue(forKey: ObjectIdentifier(download))
    if let file { discard(file) }
    failed(file?.lastPathComponent)
  }

  private func keep(_ file: URL) throws -> URL {
    let folder = try FileManager.default.url(for: .downloadsDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    var number = 1
    while true {
      let destination = folder.appendingPathComponent(numbered(file, number))
      do {
        try FileManager.default.moveItem(at: file, to: destination)
        return destination
      } catch CocoaError.fileWriteFileExists {
        number += 1
      }
    }
  }

  /// "rapport.pdf", then "rapport 2.pdf", "rapport 3.pdf"…
  private func numbered(_ file: URL, _ number: Int) -> String {
    guard number > 1 else { return file.lastPathComponent }
    let name = "\(file.deletingPathExtension().lastPathComponent) \(number)"
    return file.pathExtension.isEmpty ? name : "\(name).\(file.pathExtension)"
  }

  private func discard(_ file: URL) {
    try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
  }
}
