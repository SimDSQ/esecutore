import CoreMIDI
import Foundation

/// Ascolta tutte le sorgenti MIDI (KeyLab compresa). Nessun timer: lavora solo quando arrivano eventi.
final class MIDIManager {
    struct Device {
        let name: String
        let daw: Bool      // porta "DAW" della KeyLab: tasti di trasporto, non note
        let enabled: Bool
        let online: Bool
    }

    enum Event {
        case noteOn(Int, Int, Int)   // altezza, velocità, canale
        case noteOff(Int, Int)       // altezza, canale
        case pedal(Bool)
        case transport(String)
    }

    /// Chiamato sul thread di CoreMIDI, con l'istante esatto dell'evento (secondi, orologio host)
    var onEvent: ((Event, Double) -> Void)?
    /// Chiamato sul thread principale quando cambiano i dispositivi
    var onDevices: (([Device]) -> Void)?
    var isEnabled: (String) -> Bool = { _ in true }
    private(set) var devices: [Device] = []

    private var client = MIDIClientRef()
    private var port = MIDIPortRef()
    private var connected: [MIDIEndpointRef] = []
    private var dawFlags: [Int: Bool] = [:]
    private let lock = NSLock()
    private let ticksToSeconds: Double

    private static let umpWords = [1, 1, 1, 2, 2, 4, 1, 1, 2, 2, 2, 3, 3, 4, 4, 4]
    private static let transportNotes: [Int: String] = [94: "play", 93: "stop", 95: "record", 91: "rewind", 92: "forward", 86: "loop"]
    private static let wordsOffset = MemoryLayout<MIDIEventPacket>.offset(of: \MIDIEventPacket.words) ?? 12

    init() {
        var tb = mach_timebase_info_data_t()
        mach_timebase_info(&tb)
        ticksToSeconds = Double(tb.numer) / Double(tb.denom) / 1_000_000_000
    }

    func now() -> Double { Double(mach_absolute_time()) * ticksToSeconds }

    func start() {
        let s1 = MIDIClientCreateWithBlock("Esecutore" as CFString, &client) { [weak self] note in
            if note.pointee.messageID == .msgSetupChanged {
                DispatchQueue.main.async { self?.reconnect() }
            }
        }
        guard s1 == noErr else { NSLog("Esecutore: client MIDI non creato (\(s1))"); return }
        let s2 = MIDIInputPortCreateWithProtocol(client, "Esecutore ingresso" as CFString, ._1_0, &port) { [weak self] list, refCon in
            self?.receive(list, refCon)
        }
        guard s2 == noErr else { NSLog("Esecutore: porta MIDI non creata (\(s2))"); return }
        reconnect()
    }

    /// Collega tutte le sorgenti abilitate (all'avvio e ogni volta che colleghi o scolleghi qualcosa)
    func reconnect() {
        guard port != 0 else { return }
        for src in connected { MIDIPortDisconnectSource(port, src) }
        connected.removeAll()
        var flags: [Int: Bool] = [:]
        var list: [Device] = []
        for i in 0..<MIDIGetNumberOfSources() {
            let src = MIDIGetSource(i)
            guard src != 0 else { continue }
            let name = Self.name(of: src)
            // porte di controllo: "DAW" (KeyLab mk2), "MCU/HUI" e "ALV" (KeyLab mk3): tasti e manopole, mai note
            let daw = Self.isControlPort(name)
            var offline: Int32 = 0
            MIDIObjectGetIntegerProperty(src, kMIDIPropertyOffline, &offline)
            let enabled = isEnabled(name)
            list.append(Device(name: name, daw: daw, enabled: enabled, online: offline == 0))
            guard enabled else { continue }
            let tag = connected.count + 1
            flags[tag] = daw
            if MIDIPortConnectSource(port, src, UnsafeMutableRawPointer(bitPattern: tag)) == noErr {
                connected.append(src)
            }
        }
        lock.lock(); dawFlags = flags; lock.unlock()
        devices = list
        onDevices?(list)
    }

    static func isControlPort(_ name: String) -> Bool {
        name.range(of: #"\b(DAW|MCU|HUI|ALV)\b"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// Porte "di passaggio" (es. DINTHRU): valide, ma non sono la tastiera da mostrare
    static func isThruPort(_ name: String) -> Bool {
        name.range(of: "THRU", options: .caseInsensitive) != nil
    }

    private static func name(of obj: MIDIObjectRef) -> String {
        var cf: Unmanaged<CFString>?
        if MIDIObjectGetStringProperty(obj, kMIDIPropertyDisplayName, &cf) == noErr, let s = cf?.takeRetainedValue() { return s as String }
        if MIDIObjectGetStringProperty(obj, kMIDIPropertyName, &cf) == noErr, let s = cf?.takeRetainedValue() { return s as String }
        return "MIDI"
    }

    private func receive(_ list: UnsafePointer<MIDIEventList>, _ refCon: UnsafeMutableRawPointer?) {
        let tag = Int(bitPattern: refCon)
        lock.lock(); let daw = dawFlags[tag] ?? false; lock.unlock()
        for packet in list.unsafeSequence() {
            let ts = packet.pointee.timeStamp
            let t = ts == 0 ? now() : Double(ts) * ticksToSeconds
            let count = Int(packet.pointee.wordCount)
            let words = UnsafeRawPointer(packet).advanced(by: Self.wordsOffset).assumingMemoryBound(to: UInt32.self)
            var i = 0
            while i < count {
                let w = words[i]
                let type = Int(w >> 28)
                i += Self.umpWords[type]
                guard type == 0x2 else { continue } // messaggi MIDI 1.0 di canale
                let status = Int((w >> 16) & 0xF0), ch = Int((w >> 16) & 0x0F)
                let d1 = Int((w >> 8) & 0x7F), d2 = Int(w & 0x7F)
                if daw {
                    if status == 0x90, d2 > 0, let name = Self.transportNotes[d1] { onEvent?(.transport(name), t) }
                    continue
                }
                switch status {
                case 0x90: onEvent?(d2 > 0 ? .noteOn(d1, d2, ch) : .noteOff(d1, ch), t)
                case 0x80: onEvent?(.noteOff(d1, ch), t)
                case 0xB0 where d1 == 64: onEvent?(.pedal(d2 >= 64), t)
                default: break
                }
            }
        }
    }
}
