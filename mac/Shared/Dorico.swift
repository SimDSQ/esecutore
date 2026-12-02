import AppKit

/// Trova Dorico (dalla versione 6 in giù) e gli fa aprire un file.
enum Dorico {
    static let url: URL? = {
        for id in ["com.steinberg.dorico6", "com.steinberg.dorico5", "com.steinberg.dorico4", "com.steinberg.dorico3.5", "com.steinberg.dorico3"] {
            if let u = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) { return u }
        }
        return nil
    }()

    static var name: String { url?.deletingPathExtension().lastPathComponent ?? "Dorico" }

    /// Apre il file in Dorico; se Dorico non c'è, con il programma predefinito
    static func open(_ file: URL) {
        if let app = url {
            NSWorkspace.shared.open([file], withApplicationAt: app, configuration: NSWorkspace.OpenConfiguration()) { _, err in
                if let err { NSLog("Esecutore: Dorico non aperto (\(err))") }
            }
        } else {
            NSWorkspace.shared.open(file)
        }
    }

    /// Nome di file leggibile e sicuro
    static func slug(_ s: String) -> String {
        let folded = s.folding(options: .diacriticInsensitive, locale: Locale(identifier: "it_IT"))
        var out = String(folded.map { $0.isLetter || $0.isNumber ? $0 : "-" })
        while out.contains("--") { out = out.replacingOccurrences(of: "--", with: "-") }
        out = out.trimmingCharacters(in: CharacterSet(charactersIn: "-"))
        return out.isEmpty ? "idea" : String(out.prefix(60))
    }
}
