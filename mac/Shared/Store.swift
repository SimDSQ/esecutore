import Foundation

/// Le idee sono semplici file JSON in ~/Musica/Esecutore/Idee: leggibili, copiabili, inclusi in Time Machine.
/// Restano sul disco interno, così la registrazione funziona anche con i dischi esterni scollegati.
final class Store {
    struct Meta {
        let id: String
        var name: String
        var createdAt: Double
        var duration: Double
        var key: String
        var favorite: Bool
    }

    let root: URL
    let ideasDir: URL
    let exportsDir: URL
    private var metas: [String: Meta] = [:]
    private var scannedAt: Date?
    private let fm = FileManager.default

    init(root: URL) {
        self.root = root
        ideasDir = root.appendingPathComponent("Idee", isDirectory: true)
        exportsDir = root.appendingPathComponent("Per Dorico", isDirectory: true)
        try? fm.createDirectory(at: ideasDir, withIntermediateDirectories: true)
        try? fm.createDirectory(at: exportsDir, withIntermediateDirectories: true)
    }

    static func defaultRoot() -> URL {
        let fm = FileManager.default
        let music = fm.urls(for: .musicDirectory, in: .userDomainMask).first ?? fm.homeDirectoryForCurrentUser.appendingPathComponent("Music")
        return music.appendingPathComponent("Esecutore", isDirectory: true)
    }

    static func safe(_ id: String) -> String {
        let s = String(id.filter { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }.prefix(80))
        return s.isEmpty ? "idea" : s
    }

    func url(for id: String) -> URL { ideasDir.appendingPathComponent(Store.safe(id) + ".json") }

    private func files() -> [URL] {
        ((try? fm.contentsOfDirectory(at: ideasDir, includingPropertiesForKeys: nil)) ?? []).filter { $0.pathExtension == "json" }
    }

    private func parseMeta(_ data: Data) -> Meta? {
        guard let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], let id = o["id"] as? String else { return nil }
        let key = ((o["analysis"] as? [String: Any])?["key"] as? [String: Any])?["name"] as? String ?? ""
        return Meta(
            id: id,
            name: o["name"] as? String ?? "Idea",
            createdAt: (o["createdAt"] as? NSNumber)?.doubleValue ?? 0,
            duration: (o["duration"] as? NSNumber)?.doubleValue ?? 0,
            key: key,
            favorite: o["favorite"] as? Bool ?? false
        )
    }

    /// Rilegge la cartella solo se è cambiata (file aggiunti o tolti a mano nel Finder)
    private func scanIfNeeded() {
        let changed = (try? ideasDir.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? Date()
        if let at = scannedAt, changed <= at { return }
        scannedAt = Date()
        var fresh: [String: Meta] = [:]
        for u in files() {
            if let d = try? Data(contentsOf: u), let m = parseMeta(d) { fresh[m.id] = m }
        }
        metas = fresh
    }

    func recent(_ n: Int) -> [Meta] {
        scanIfNeeded()
        return Array(metas.values.sorted { $0.createdAt > $1.createdAt }.prefix(n))
    }

    var count: Int { scanIfNeeded(); return metas.count }
    func meta(_ id: String) -> Meta? { scanIfNeeded(); return metas[id] }
    func latestID() -> String? { recent(1).first?.id }

    @discardableResult
    func save(id: String, json: String) -> Bool {
        let data = Data(json.utf8)
        guard (try? JSONSerialization.jsonObject(with: data)) is [String: Any] else { return false }
        do { try data.write(to: url(for: id), options: .atomic) } catch {
            NSLog("Esecutore: salvataggio non riuscito (\(error))")
            return false
        }
        if let m = parseMeta(data) { metas[m.id] = m }
        return true
    }

    func load(_ id: String) -> Data? { try? Data(contentsOf: url(for: id)) }

    /// Nome non ancora usato: "Idea in do maggiore · 2 dic 12:55", poi "(2)", "(3)"…
    func uniqueName(_ name: String) -> String {
        scanIfNeeded()
        let used = Set(metas.values.map { $0.name })
        guard used.contains(name) else { return name }
        var n = 2
        while used.contains("\(name) (\(n))") { n += 1 }
        return "\(name) (\(n))"
    }

    func loadObject(_ id: String) -> [String: Any]? {
        load(id).flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] }
    }

    /// Tutte le idee in un unico array JSON (per la finestra); i file rovinati vengono saltati
    func allJSON() -> Data {
        var out = Data("[".utf8)
        var first = true
        for u in files().sorted(by: { $0.lastPathComponent > $1.lastPathComponent }) {
            guard let d = try? Data(contentsOf: u), (try? JSONSerialization.jsonObject(with: d)) is [String: Any] else { continue }
            if !first { out.append(UInt8(ascii: ",")) }
            out.append(d)
            first = false
        }
        out.append(UInt8(ascii: "]"))
        return out
    }

    /// Nel Cestino, non cancellata: si può sempre recuperare
    func trash(_ id: String) {
        let u = url(for: id)
        if fm.fileExists(atPath: u.path) { try? fm.trashItem(at: u, resultingItemURL: nil) }
        metas[id] = nil
    }
}
