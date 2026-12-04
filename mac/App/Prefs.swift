import Foundation

/// Preferenze persistenti dell'app.
final class Prefs {
    private let d: UserDefaults

    init(suite: String? = nil) {
        d = suite.flatMap { UserDefaults(suiteName: $0) } ?? .standard
        d.register(defaults: [
            "silence": 4.0, "defMeter": "auto", "monitor": false, "capture": true,
            "legato": true, "ornaments": true, "faithful": false, "rate": "1", "qwerty": false, "pauseInApps": true, "askSave": true,
            "disabledDevices": [String](), "enabledDevices": [String](), "loginConfigured": false,
        ])
    }

    var silence: Double { get { d.double(forKey: "silence") } set { d.set(newValue, forKey: "silence") } }
    var defMeter: String { get { d.string(forKey: "defMeter") ?? "auto" } set { d.set(newValue, forKey: "defMeter") } }
    var monitor: Bool { get { d.bool(forKey: "monitor") } set { d.set(newValue, forKey: "monitor") } }
    var capture: Bool { get { d.bool(forKey: "capture") } set { d.set(newValue, forKey: "capture") } }
    var legato: Bool { get { d.bool(forKey: "legato") } set { d.set(newValue, forKey: "legato") } }
    var ornaments: Bool { get { d.bool(forKey: "ornaments") } set { d.set(newValue, forKey: "ornaments") } }
    var faithful: Bool { get { d.bool(forKey: "faithful") } set { d.set(newValue, forKey: "faithful") } }
    var rate: String { get { d.string(forKey: "rate") ?? "1" } set { d.set(newValue, forKey: "rate") } }
    var qwerty: Bool { get { d.bool(forKey: "qwerty") } set { d.set(newValue, forKey: "qwerty") } }
    var pauseInApps: Bool { get { d.bool(forKey: "pauseInApps") } set { d.set(newValue, forKey: "pauseInApps") } }
    /// Dopo ogni idea una notifica chiede se tenerla ("Salva" / "Non salvare")
    var askSave: Bool { get { d.bool(forKey: "askSave") } set { d.set(newValue, forKey: "askSave") } }
    var loginConfigured: Bool { get { d.bool(forKey: "loginConfigured") } set { d.set(newValue, forKey: "loginConfigured") } }

    private var disabled: Set<String> {
        get { Set(d.stringArray(forKey: "disabledDevices") ?? []) }
        set { d.set(Array(newValue), forKey: "disabledDevices") }
    }
    private var enabled: Set<String> {
        get { Set(d.stringArray(forKey: "enabledDevices") ?? []) }
        set { d.set(Array(newValue), forKey: "enabledDevices") }
    }

    /// I bus interni (IAC) restano esclusi finché non li attivi tu: spesso portano il MIDI di altri programmi.
    func deviceEnabled(_ name: String) -> Bool {
        if disabled.contains(name) { return false }
        if enabled.contains(name) { return true }
        let n = name.lowercased()
        return !(n.contains("iac") || n.contains("esecutore"))
    }

    func setDevice(_ name: String, enabled on: Bool) {
        var dis = disabled, en = enabled
        if on { dis.remove(name); en.insert(name) } else { en.remove(name); dis.insert(name) }
        disabled = dis
        enabled = en
    }
}
