import AVFoundation

/// Pianoforte (quello General MIDI incluso in macOS) per ascoltarti mentre suoni e per riascoltare le idee.
/// Il motore audio si accende solo quando serve e si spegne dopo un minuto di silenzio: zero CPU a riposo.
final class Sound {
    private var engine: AVAudioEngine?
    private var sampler: AVAudioUnitSampler?
    private var sequencer: AVAudioSequencer?
    private var configObserver: NSObjectProtocol?
    private let lock = NSLock()            // protegge running/sampler: il thread MIDI suona direttamente
    private var running = false
    private var lastActivity = 0.0
    private var sleepTimer: Timer?
    private var playTimer: Timer?
    private(set) var playing = false
    private var playFrom = 0.0, playRate = 1.0, playEnd = 0.0, prerollEnd = 0.0
    private var generation = 0
    var onTick: ((Double?) -> Void)?
    var onEnded: (() -> Void)?
    var muted = false   // solo per i test automatici
    private let clock: () -> Double

    static let soundBank = URL(fileURLWithPath: "/System/Library/Components/CoreAudio.component/Contents/Resources/gs_instruments.dls")

    init(clock: @escaping () -> Double) { self.clock = clock }

    // MARK: motore

    /// Accende il motore (thread principale). Restituisce false se l'audio non è disponibile.
    @discardableResult
    func wake() -> Bool {
        if let e = engine, e.isRunning { touch(); return true }
        if engine == nil {
            let e = AVAudioEngine()
            let s = AVAudioUnitSampler()
            let reverb = AVAudioUnitReverb()
            reverb.loadFactoryPreset(.mediumHall)
            reverb.wetDryMix = 16
            e.attach(s)
            e.attach(reverb)
            e.connect(s, to: reverb, format: nil)
            e.connect(reverb, to: e.mainMixerNode, format: nil)
            if muted { e.mainMixerNode.outputVolume = 0 }
            do {
                try s.loadSoundBankInstrument(at: Self.soundBank, program: 0,
                                              bankMSB: UInt8(kAUSampler_DefaultMelodicBankMSB),
                                              bankLSB: UInt8(kAUSampler_DefaultBankLSB))
            } catch {
                NSLog("Esecutore: pianoforte non caricato (\(error))")
            }
            configObserver = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: e, queue: .main) { [weak self] _ in
                guard let self, let e = self.engine, !e.isRunning else { return }
                try? e.start() // cambio di uscita audio (cuffie, casse…)
            }
            lock.lock(); engine = e; sampler = s; lock.unlock()
        }
        guard let e = engine else { return false }
        do {
            e.prepare()
            try e.start()
        } catch {
            NSLog("Esecutore: audio non avviato (\(error))")
            return false
        }
        lock.lock(); running = true; lock.unlock()
        touch()
        if sleepTimer == nil {
            let t = Timer(timeInterval: 20, repeats: true) { [weak self] _ in self?.sleepIfIdle() }
            t.tolerance = 5
            RunLoop.main.add(t, forMode: .common)
            sleepTimer = t
        }
        return true
    }

    func touch() { lock.lock(); lastActivity = clock(); lock.unlock() }

    private func sleepIfIdle() {
        lock.lock(); let idle = clock() - lastActivity; lock.unlock()
        if !playing && idle > 60 { shutdown() }
    }

    private func shutdown() {
        sleepTimer?.invalidate(); sleepTimer = nil
        sequencer?.stop(); sequencer = nil
        lock.lock(); running = false; let e = engine; engine = nil; sampler = nil; lock.unlock()
        e?.stop()
        if let o = configObserver { NotificationCenter.default.removeObserver(o); configObserver = nil }
    }

    // MARK: ascolto dal vivo (chiamato dal thread MIDI)

    func liveOn(_ p: Int, _ v: Int) {
        lock.lock(); let s = running ? sampler : nil; lock.unlock()
        if let s {
            s.startNote(UInt8(clamping: p), withVelocity: UInt8(clamping: v), onChannel: 0)
            touch()
        } else {
            DispatchQueue.main.async {
                if self.wake() { self.sampler?.startNote(UInt8(clamping: p), withVelocity: UInt8(clamping: v), onChannel: 0) }
            }
        }
    }

    func liveOff(_ p: Int) {
        lock.lock(); let s = running ? sampler : nil; lock.unlock()
        s?.stopNote(UInt8(clamping: p), onChannel: 0)
    }

    func livePedal(_ down: Bool) {
        lock.lock(); let s = running ? sampler : nil; lock.unlock()
        s?.sendController(64, withValue: down ? 127 : 0, onChannel: 0)
    }

    // MARK: riproduzione

    func play(notes: [(p: Int, v: Int, on: Double, off: Double)], pedal: [(t: Double, down: Bool)], from: Double, rate: Double, preroll: Double) {
        stop(notify: false)
        guard !notes.isEmpty, wake(), let e = engine, let s = sampler else { return }
        let seq = AVAudioSequencer(audioEngine: e)
        do {
            try seq.load(from: SMF.make(notes: notes, pedal: pedal), options: [])
        } catch {
            NSLog("Esecutore: sequenza non caricata (\(error))")
            return
        }
        for track in seq.tracks { track.destinationAudioUnit = s }
        seq.rate = Float(rate)
        seq.currentPositionInSeconds = max(0, from)
        seq.prepareToPlay()
        sequencer = seq
        playing = true
        playFrom = max(0, from)
        playRate = rate
        playEnd = (notes.map { $0.off }.max() ?? 0) + 0.6
        prerollEnd = clock() + preroll
        generation += 1
        let gen = generation
        let begin = { [weak self] in
            guard let self, self.generation == gen, let seq = self.sequencer else { return }
            do { try seq.start() } catch { NSLog("Esecutore: riproduzione non avviata (\(error))") }
        }
        if preroll > 0 { DispatchQueue.main.asyncAfter(deadline: .now() + preroll, execute: begin) } else { begin() }
        let t = Timer(timeInterval: 1.0 / 30, repeats: true) { [weak self] _ in self?.tick() }
        RunLoop.main.add(t, forMode: .common)
        playTimer = t
    }

    /// Posizione nell'idea, in secondi (negativa durante il conto alla rovescia iniziale)
    func position() -> Double? {
        guard playing else { return nil }
        let n = clock()
        if n < prerollEnd { return playFrom - (prerollEnd - n) * playRate }
        return sequencer?.currentPositionInSeconds ?? playFrom
    }

    private func tick() {
        touch()
        guard let pos = position() else { return }
        onTick?(pos)
        if pos >= playEnd {
            stop(notify: false)
            onEnded?()
        }
    }

    func stop(notify: Bool = true) {
        playTimer?.invalidate(); playTimer = nil
        generation += 1
        let was = playing
        playing = false
        sequencer?.stop()
        sequencer = nil
        if was, let s = sampler {
            s.sendController(64, withValue: 0, onChannel: 0)
            s.sendController(123, withValue: 0, onChannel: 0)
            s.sendController(120, withValue: 0, onChannel: 0)
        }
        if was && notify { onTick?(nil) }
    }

    /// Istante di un tap (orologio host) → tempo dell'idea, tenendo conto della latenza d'uscita audio
    func ideaTime(at t: Double) -> Double? {
        guard let pos = position() else { return nil }
        let latency = engine?.outputNode.presentationLatency ?? 0
        return pos - (clock() - t) * playRate - latency * playRate
    }
}

/// File MIDI minimo a 60 bpm: un movimento = un secondo, così le posizioni del sequencer sono in secondi.
enum SMF {
    static func make(notes: [(p: Int, v: Int, on: Double, off: Double)], pedal: [(t: Double, down: Bool)]) -> Data {
        let ppq = 960
        var events: [(tick: Int, order: Int, bytes: [UInt8])] = [(0, 0, [0xFF, 0x51, 0x03, 0x0F, 0x42, 0x40])]
        func tick(_ s: Double) -> Int { max(0, Int((s * Double(ppq)).rounded())) }
        for n in notes {
            let a = tick(n.on), b = max(a + 1, tick(n.off))
            events.append((a, 2, [0x90, UInt8(clamping: n.p), UInt8(clamping: max(1, min(127, n.v)))]))
            events.append((b, 1, [0x80, UInt8(clamping: n.p), 0]))
        }
        for e in pedal { events.append((tick(e.t), 1, [0xB0, 64, e.down ? 127 : 0])) }
        events.sort { $0.tick != $1.tick ? $0.tick < $1.tick : $0.order < $1.order }
        var track: [UInt8] = []
        var last = 0
        for e in events {
            track += vlq(e.tick - last)
            track += e.bytes
            last = e.tick
        }
        track += [0x00, 0xFF, 0x2F, 0x00]
        var d: [UInt8] = Array("MThd".utf8) + [0, 0, 0, 6, 0, 0, 0, 1, UInt8(ppq >> 8), UInt8(ppq & 0xFF)]
        d += Array("MTrk".utf8) + be32(track.count) + track
        return Data(d)
    }

    static func vlq(_ value: Int) -> [UInt8] {
        var n = max(0, value)
        var out = [UInt8(n & 0x7F)]
        n >>= 7
        while n > 0 {
            out.insert(UInt8(n & 0x7F) | 0x80, at: 0)
            n >>= 7
        }
        return out
    }

    static func be32(_ v: Int) -> [UInt8] {
        [UInt8((v >> 24) & 0xFF), UInt8((v >> 16) & 0xFF), UInt8((v >> 8) & 0xFF), UInt8(v & 0xFF)]
    }
}
