import Foundation

/// Una registrazione grezza, così come l'hai suonata.
struct Take {
    struct Note { var p: Int; var v: Int; var on: Double; var off: Double? }
    var notes: [Note]
    var pedal: [(t: Double, down: Bool)]
    var duration: Double
    var startedAt: Date

    func json() -> String {
        let o: [String: Any] = [
            "notes": notes.map { ["p": $0.p, "v": $0.v, "on": $0.on, "off": $0.off ?? ($0.on + 0.1)] },
            "pedal": pedal.map { ["t": $0.t, "down": $0.down] },
            "duration": duration,
            "startedAt": (startedAt.timeIntervalSince1970 * 1000).rounded(),
        ]
        let data = (try? JSONSerialization.data(withJSONObject: o)) ?? Data("{}".utf8)
        return String(decoding: data, as: UTF8.self)
    }
}

/// Registra sempre: l'idea inizia alla prima nota e si chiude da sola dopo qualche secondo di silenzio
/// (tasti rilasciati e pedale alzato). Vive sul thread principale; i tempi arrivano già esatti da CoreMIDI.
final class Capture {
    var silence: Double = 4
    var minNotes = 3
    var onStart: (() -> Void)?
    var onLive: (([String: Any]) -> Void)?
    var onFinish: ((Take?) -> Void)?
    private(set) var recording = false

    private var t0 = 0.0
    private var startedAt = Date()
    private var notes: [Take.Note] = []
    private var pedalEvents: [(t: Double, down: Bool)] = []
    private var held: [Int: Int] = [:]
    private var pedalDown = false
    private var silenceWork: DispatchWorkItem?
    private var idleWork: DispatchWorkItem?
    private let clock: () -> Double

    init(clock: @escaping () -> Double) { self.clock = clock }

    func noteOn(_ p: Int, _ v: Int, at t: Double) {
        if !recording {
            recording = true
            t0 = t
            startedAt = Date(timeIntervalSinceNow: -(clock() - t))
            notes = []
            held = [:]
            pedalEvents = pedalDown ? [(0, true)] : []
            onStart?()
            onLive?(["ev": "start", "t": 0.0])
        }
        if held[p] != nil { noteOff(p, at: t) }
        let rel = max(0, t - t0)
        notes.append(Take.Note(p: p, v: v, on: rel, off: nil))
        held[p] = notes.count - 1
        arm()
        onLive?(["ev": "on", "p": p, "v": v, "t": rel])
    }

    func noteOff(_ p: Int, at t: Double) {
        guard recording, let i = held.removeValue(forKey: p) else { return }
        let rel = max(notes[i].on + 0.02, t - t0)
        notes[i].off = rel
        arm()
        onLive?(["ev": "off", "p": p, "t": rel])
    }

    func pedal(_ down: Bool, at t: Double) {
        pedalDown = down
        guard recording else { return }
        let rel = max(0, t - t0)
        if pedalEvents.last?.down != down {
            pedalEvents.append((rel, down))
            onLive?(["ev": "pedal", "down": down, "t": rel])
        }
        arm()
    }

    private func arm() {
        silenceWork?.cancel()
        idleWork?.cancel()
        guard recording else { return }
        // rete di sicurezza: un minuto senza eventi (per esempio tastiera scollegata con un tasto premuto)
        let idle = DispatchWorkItem { [weak self] in self?.finish() }
        idleWork = idle
        DispatchQueue.main.asyncAfter(deadline: .now() + 60, execute: idle)
        guard held.isEmpty else { return }
        let work = DispatchWorkItem { [weak self] in self?.finish() }
        silenceWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + (pedalDown ? silence * 2.5 : silence), execute: work)
    }

    /// Chiude l'idea in corso (da sola dopo il silenzio, o con "Salva adesso")
    @discardableResult
    func finish() -> Bool {
        silenceWork?.cancel()
        idleWork?.cancel()
        guard recording else { return false }
        recording = false
        let end = max(0, clock() - t0)
        for (_, i) in held { notes[i].off = max(notes[i].on + 0.05, end) }
        held = [:]
        onLive?(["ev": "end"])
        let done = notes.filter { $0.off != nil }
        guard done.count >= minNotes else { onFinish?(nil); return true }
        let lastOff = done.compactMap { $0.off }.max() ?? 0
        var ped = pedalEvents.filter { $0.t <= lastOff + 3 }
        if let last = ped.last, last.down { ped.append((min(end, lastOff + 1), false)) }
        onFinish?(Take(notes: done, pedal: ped, duration: lastOff + 0.3, startedAt: startedAt))
        return true
    }

    /// La registrazione in corso, per una finestra appena aperta
    func snapshot() -> [String: Any]? {
        guard recording else { return nil }
        return [
            "ev": "sync", "t": clock() - t0,
            "notes": notes.map { n -> [String: Any] in ["p": n.p, "v": n.v, "on": n.on, "off": n.off.map { $0 as Any } ?? NSNull()] },
            "pedal": pedalEvents.map { ["t": $0.t, "down": $0.down] },
        ]
    }
}
