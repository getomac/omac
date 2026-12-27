import Foundation
import UIKit
import UniformTypeIdentifiers

// What another app shares with omac (#1882): its text, its link, its images and files, read from the extension's input
// items. A file is copied into the extension's temporary folder, so it is uploaded from disk (no image held in memory:
// an extension has little) and stays readable for a retry.
struct SharedItem: Identifiable {
    enum Kind {
        case text(String)
        case link(URL, title: String)
        case image(URL, name: String, size: Int)
        case file(URL, name: String, size: Int, type: String)
    }

    let id = UUID()
    var kind: Kind

    var file: URL? {
        switch kind {
        case .image(let url, _, _), .file(let url, _, _, _): return url
        default: return nil
        }
    }

    var size: Int {
        switch kind {
        case .image(_, _, let size), .file(_, _, let size, _): return size
        default: return 0
        }
    }

    var name: String {
        switch kind {
        case .image(_, let name, _), .file(_, let name, _, _): return name
        case .link(let url, let title): return title.isEmpty ? url.absoluteString : title
        case .text: return ""
        }
    }

    var mime: String {
        switch kind {
        case .image(let url, _, _): return UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "image/jpeg"
        case .file(_, _, _, let type): return type
        default: return "text/plain"
        }
    }
}

enum SharedItems {
    // A text longer than this goes as a .txt file, as the cockpit does with a long paste (chatUpload.ts).
    static let textMax = 30_000

    static func load(from context: NSExtensionContext?) async -> [SharedItem] {
        let inputs = context?.inputItems.compactMap { $0 as? NSExtensionItem } ?? []
        var items: [SharedItem] = []
        for input in inputs {
            let title = input.attributedContentText?.string ?? input.attributedTitle?.string ?? ""
            for provider in input.attachments ?? [] {
                if let item = await item(from: provider, title: title) { items.append(item) }
            }
        }
        // The same link given twice (as a URL and as its text), once.
        var seen = Set<String>()
        items = items.filter { item in
            switch item.kind {
            case .link(let url, _): return seen.insert(url.absoluteString).inserted
            case .text(let text): return seen.insert(text.trimmingCharacters(in: .whitespacesAndNewlines)).inserted
            default: return true
            }
        }
        return items.map(longTextAsFile)
    }

    private static func item(from provider: NSItemProvider, title: String) async -> SharedItem? {
        if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) || provider.hasItemConformingToTypeIdentifier(UTType.image.identifier)
            || provider.hasItemConformingToTypeIdentifier(UTType.pdf.identifier) {
            return await file(from: provider)
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
           let url = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL, !url.isFileURL {
            return SharedItem(kind: .link(url, title: title))
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
           let text = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String {
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            if let url = URL(string: trimmed), let scheme = url.scheme, ["http", "https"].contains(scheme), !trimmed.contains(" ") {
                return SharedItem(kind: .link(url, title: title))
            }
            return trimmed.isEmpty ? nil : SharedItem(kind: .text(trimmed))
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.data.identifier) { return await file(from: provider) }
        return nil
    }

    // A file of the provider, copied into this extension's temporary folder.
    private static func file(from provider: NSItemProvider) async -> SharedItem? {
        let isImage = provider.hasItemConformingToTypeIdentifier(UTType.image.identifier)
        let type = provider.registeredTypeIdentifiers.compactMap { UTType($0) }.first(where: { $0.conforms(to: .data) }) ?? .data
        if let copied = await copy(provider, type: isImage ? .image : type) {
            return item(at: copied, isImage: isImage)
        }
        // A screenshot from the markup editor comes as an image in memory, not a file.
        if isImage, let image = try? await provider.loadItem(forTypeIdentifier: UTType.image.identifier) as? UIImage,
           let data = image.jpegData(compressionQuality: 0.9) {
            let url = folder().appendingPathComponent("image-\(UUID().uuidString.prefix(6)).jpg")
            guard (try? data.write(to: url)) != nil else { return nil }
            return item(at: url, isImage: true)
        }
        return nil
    }

    private static func copy(_ provider: NSItemProvider, type: UTType) async -> URL? {
        await withCheckedContinuation { done in
            _ = provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
                guard let url else { return done.resume(returning: nil) }
                // The provider's file is gone once this returns: copied now.
                // One folder per file: two files of the same name both stay.
                let own = folder().appendingPathComponent(UUID().uuidString, isDirectory: true)
                try? FileManager.default.createDirectory(at: own, withIntermediateDirectories: true)
                let kept = own.appendingPathComponent(url.lastPathComponent)
                done.resume(returning: (try? FileManager.default.copyItem(at: url, to: kept)) != nil ? kept : nil)
            }
        }
    }

    private static func item(at url: URL, isImage: Bool) -> SharedItem {
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        let type = UTType(filenameExtension: url.pathExtension)
        if isImage || type?.conforms(to: .image) == true {
            return SharedItem(kind: .image(url, name: url.lastPathComponent, size: size))
        }
        return SharedItem(kind: .file(url, name: url.lastPathComponent, size: size, type: type?.preferredMIMEType ?? "application/octet-stream"))
    }

    private static func longTextAsFile(_ item: SharedItem) -> SharedItem {
        guard case .text(let text) = item.kind, text.count > textMax else { return item }
        let url = folder().appendingPathComponent("shared-text.txt")
        guard (try? text.write(to: url, atomically: true, encoding: .utf8)) != nil else { return item }
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        return SharedItem(kind: .file(url, name: "shared-text.txt", size: size, type: "text/plain"))
    }

    private static func folder() -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("shared", isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    // Dropped when the sheet closes.
    static func clean() {
        try? FileManager.default.removeItem(at: folder())
    }
}
