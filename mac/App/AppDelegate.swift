import AppKit
import ServiceManagement

/// Opzioni da riga di comando, usate solo per i test automatici.
struct Args {
    var dataDir: String?
    var open = false
    var snapshot: String?
    var demo = false
    var quitAfter: Double?
    var closeAfter: Double?
    var mute = false

    init(_ a: [String]) {
        var i = 1
        while i < a.count {
            switch a[i] {
            case "--data": i += 1; if i < a.count { dataDir = a[i] }
            case "--open": open = true
            case "--snapshot": i += 1; if i < a.count { snapshot = a[i] }
            case "--demo": demo = true
            case "--quit-after": i += 1; if i < a.count { quitAfter = Double(a[i]) }
            case "--close-after": i += 1; if i < a.count { closeAfter = Double(a[i]) }
            case "--mute": mute = true
            default: break
            }
            i += 1
        }
    }
}

/// Esecutore nella barra dei menu: ascolta la KeyLab, registra, analizza, salva.
/// Non carica mai WebKit: il quaderno è un processo separato che parte solo quando lo apri.
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    enum Mode: String { case capture, tap, melody }

    let args = Args(CommandLine.arguments)
    lazy var ipcSuffix = args.dataDir != nil ? ".test" : ""
    lazy var prefs = Prefs(suite: args.dataDir != nil ? "it.esecutore.test" : nil)
    lazy var store = Store(root: args.dataDir.map { URL(fileURLWithPath: $0, isDirectory: true) } ?? Store.defaultRoot())
    let midi = MIDIManager()
    lazy var capture = Capture(clock: { [unowned self] in self.midi.now() })
    lazy var sound = Sound(clock: { [unowned self] in self.midi.now() })
    lazy var engine = Engine(scriptURL: Bundle.main.url(forResource: "engine", withExtension: "js"))
    lazy var notebook = IPCClient(name: IPCName.notebook(ipcSuffix))
    let question = SaveQuestion()
    private var server: IPCServer?
    private var notebookConnected = false
    private var notebookReady = false

    private var statusItem: NSStatusItem!
    private var mode: Mode = .capture
    private var pausedByApp: String?          // programma musicale in primo piano
    private var activity: NSObjectProtocol?
    private var savedFlash: DispatchWorkItem?
    private var playingID: String?
    private var terminating = false
    private var manualSave = false           // "Salva adesso": l'hai deciso tu, niente domanda
    // letti anche dal thread MIDI
    private var monitorOn = false
    private var tapping = false

    private static let musicApps = ["com.steinberg.", "org.musescore.", "com.apple.logic", "com.apple.garageband", "com.ableton.",
                                    "com.avid.", "com.presonus.", "com.image-line.", "com.cockos.", "com.bitwig.", "com.apple.mainstage"]

    // MARK: avvio

    func applicationDidFinishLaunching(_ notification: Notification) {
        // la domanda "salvo l'idea?": il delegato va impostato subito, anche per le risposte arrivate ad app chiusa
        question.setUp()
        question.onDiscard = { [weak self] id in self?.discardIdea(id) }
        question.onOpen = { [weak self] id in self?.openNotebook(select: id) }
        if prefs.askSave { question.requestPermission() }
        setupStatusItem()
        monitorOn = prefs.monitor
        capture.silence = prefs.silence
        capture.onStart = { [weak self] in self?.takeStarted() }
        capture.onLive = { [weak self] ev in self?.liveEvent(ev) }
        capture.onFinish = { [weak self] take in self?.takeFinished(take) }
        sound.onTick = { [weak self] pos in self?.toNotebook(["type": "tick", "pos": pos.map { $0 as Any } ?? NSNull()]) }
        sound.onEnded = { [weak self] in self?.playbackEnded() }
        sound.muted = args.mute
        notebook.onGone = { [weak self] in self?.notebookGone() }
        server = IPCServer(name: IPCName.main(ipcSuffix))
        server?.onMessage = { [weak self] m in self?.fromNotebook(m) }
        server?.onRequest = { [weak self] m in (m["cmd"] as? String) == "state" ? self?.stateJSON() : nil }
        midi.isEnabled = { [weak self] name in self?.prefs.deviceEnabled(name) ?? true }
        midi.onDevices = { [weak self] _ in self?.devicesChanged() }
        midi.onEvent = { [weak self] ev, t in self?.midiEvent(ev, t) }
        midi.start()
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(frontAppChanged(_:)),
                                                          name: NSWorkspace.didActivateApplicationNotification, object: nil)
        if let front = NSWorkspace.shared.frontmostApplication { updatePause(for: front) }
        configureLoginOnFirstRun()
        updateIcon()
        if CommandLine.arguments.contains("--menu-dump") { dumpMenu(); exit(0) }
        if args.open || args.snapshot != nil { openNotebook() }
        if let sec = args.quitAfter { DispatchQueue.main.asyncAfter(deadline: .now() + sec) { NSApp.terminate(nil) } }
    }

    /// Riaprire Esecutore (Spotlight, Finder, Launchpad) apre il quaderno
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        openNotebook()
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        terminating = true
        capture.finish() // un'idea in corso non va mai persa
        server?.invalidate()
    }

    // MARK: quaderno (processo separato)

    private var notebookURL: URL { Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/Quaderno.app") }

    func openNotebook(select id: String? = nil) {
        let alive = notebook.isAlive
        let cfg = NSWorkspace.OpenConfiguration()
        cfg.activates = true
        cfg.createsNewApplicationInstance = false
        var a: [String] = []
        if let d = args.dataDir { a += ["--data", d, "--ipc-suffix", ipcSuffix] }
        if let id, !alive { a += ["--select", id] }
        if let s = args.snapshot { a += ["--snapshot", s] }
        if args.demo { a.append("--demo") }
        if let c = args.closeAfter { a += ["--close-after", String(c)] }
        cfg.arguments = a
        NSWorkspace.shared.openApplication(at: notebookURL, configuration: cfg) { _, err in
            if let err { NSLog("Esecutore: quaderno non aperto (\(err))") }
        }
        if alive, let id { notebook.send(["type": "activate", "id": id]) }
    }

    /// Messaggio verso il quaderno, se è aperto
    private func toNotebook(_ msg: [String: Any]) {
        guard notebookConnected else { return }
        // solo gli aggiornamenti di posizione si possono saltare, mai il segnale di fine (pos = null)
        let droppable = (msg["type"] as? String) == "tick" && !(msg["pos"] is NSNull)
        notebook.send(msg, droppable: droppable)
    }

    private func notebookGone() {
        notebookConnected = false
        notebookReady = false
        mode = .capture
        tapping = false
        if sound.playing { sound.stop(notify: false) }
        playingID = nil
    }

    private func fromNotebook(_ m: [String: Any]) {
        guard let cmd = m["cmd"] as? String else { return }
        switch cmd {
        case "hello":
            notebookConnected = true
            notebookReady = false
        case "bye":
            notebookGone()
        case "quit":
            NSApp.terminate(nil)
        case "ready":
            notebookConnected = true
            notebookReady = true
            toNotebook(["type": "devices", "list": deviceList()])
            toNotebook(["type": "rec", "state": recState(), "app": pausedByApp ?? ""])
            if var snap = capture.snapshot() { snap["type"] = "take"; toNotebook(snap) }
        default:
            handle(cmd: cmd, body: m)
        }
    }

    private func stateJSON() -> Data? {
        let o: [String: Any] = ["prefs": prefsDict(), "devices": deviceList(), "rec": recState(), "app": pausedByApp ?? "", "folder": store.ideasDir.path]
        return try? JSONSerialization.data(withJSONObject: o)
    }

    // MARK: MIDI

    /// Thread MIDI: il suono parte subito, il resto passa al thread principale
    private func midiEvent(_ ev: MIDIManager.Event, _ t: Double) {
        if monitorOn && !tapping {
            switch ev {
            case .noteOn(let p, let v, let ch) where ch != 9: sound.liveOn(p, v)
            case .noteOff(let p, let ch) where ch != 9: sound.liveOff(p)
            case .pedal(let down): sound.livePedal(down)
            default: break
            }
        }
        DispatchQueue.main.async { self.route(ev, t) }
    }

    private func route(_ ev: MIDIManager.Event, _ t: Double) {
        if case .transport(let name) = ev { transport(name); return }
        switch mode {
        case .tap:
            switch ev {
            case .noteOn: registerTap(at: t)
            case .pedal(true): registerTap(at: t)
            default: break
            }
        case .melody:
            if case .noteOn(let p, let v, _) = ev { toNotebook(["type": "note", "p": p, "v": v]) }
        case .capture:
            switch ev {
            case .noteOn(let p, let v, let ch):
                guard ch != 9 else { return } // pad della KeyLab
                if !capture.recording && (!prefs.capture || pausedByApp != nil) { return }
                capture.noteOn(p, v, at: t)
            case .noteOff(let p, let ch):
                if ch != 9 { capture.noteOff(p, at: t) }
            case .pedal(let down):
                capture.pedal(down, at: t)
            default: break
            }
        }
    }

    /// Tasti di trasporto della KeyLab: valgono solo quando il quaderno è in primo piano.
    /// In ogni altro momento appartengono a Dorico (o al DAW): Esecutore li ignora, tranne Stop che ferma sempre il suo ascolto.
    private func transport(_ name: String) {
        if name == "stop" && sound.playing { sound.stop(); playingID = nil; tapping = false }
        let front = NSWorkspace.shared.frontmostApplication?.bundleIdentifier
        guard notebookReady, front == "it.esecutore.quaderno" else { return }
        toNotebook(["type": "transport", "name": name])
    }

    private func devicesChanged() {
        toNotebook(["type": "devices", "list": deviceList()])
    }

    private func deviceList() -> [[String: Any]] {
        midi.devices.map { ["name": $0.name, "daw": $0.daw, "enabled": $0.enabled, "state": $0.online ? "connected" : "disconnected"] }
    }

    // MARK: registrazione

    private func takeStarted() {
        activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical],
                                                         reason: "Registrazione di un'idea musicale")
        updateIcon()
        toNotebook(["type": "rec", "state": "on"])
    }

    private func liveEvent(_ ev: [String: Any]) {
        guard notebookReady else { return }
        var m = ev
        m["type"] = "take"
        toNotebook(m)
    }

    private func takeFinished(_ take: Take?) {
        let manual = manualSave
        manualSave = false
        if let a = activity { ProcessInfo.processInfo.endActivity(a); activity = nil }
        updateIcon()
        toNotebook(["type": "rec", "state": recState(), "app": pausedByApp ?? ""])
        guard let take else { return }
        if terminating {
            // in chiusura non c'è tempo per l'analisi: si salva così com'è, il quaderno la analizzerà
            let json = fallbackIdea(take)
            if let id = idOf(json) { store.save(id: id, json: json) }
            return
        }
        let prefsJSON = String(decoding: (try? JSONSerialization.data(withJSONObject: ["defMeter": prefs.defMeter])) ?? Data("{}".utf8), as: UTF8.self)
        engine.ideaFromTake(take.json(), prefs: prefsJSON) { [weak self] json in
            guard let self else { return }
            var final = json ?? self.fallbackIdea(take)
            guard var obj = (try? JSONSerialization.jsonObject(with: Data(final.utf8))) as? [String: Any], let id = obj["id"] as? String else { return }
            // due idee nello stesso minuto e nella stessa tonalità non devono sembrare uguali
            if let name = obj["name"] as? String {
                let unique = self.store.uniqueName(name)
                if unique != name, let data = try? JSONSerialization.data(withJSONObject: obj.merging(["name": unique]) { $1 }) {
                    obj["name"] = unique
                    final = String(decoding: data, as: UTF8.self)
                }
            }
            self.store.save(id: id, json: final)
            self.flashSaved()
            self.toNotebook(["type": "ideaAdded", "idea": obj])
            if self.prefs.askSave && !manual { self.askAbout(obj, id: id) }
        }
    }

    /// "Idea finita: la salvo?" con durata, note, tonalità e metro, per riconoscerla al volo
    private func askAbout(_ obj: [String: Any], id: String) {
        var parts: [String] = []
        if let d = (obj["duration"] as? NSNumber)?.doubleValue { parts.append(duration(d)) }
        if let n = obj["notes"] as? [Any] { parts.append("\(n.count) note") }
        if let k = ((obj["analysis"] as? [String: Any])?["key"] as? [String: Any])?["name"] as? String { parts.append(k) }
        if let m = (obj["settings"] as? [String: Any])?["meter"] as? String { parts.append(m) }
        question.ask(id: id, name: obj["name"] as? String ?? "Nuova idea", detail: parts.joined(separator: " · "))
        if args.dataDir != nil { print("DOMANDA salvare: \(id) · \(parts.joined(separator: " · ")) · notifiche: \(question.allowed.map { $0 ? "consentite" : "negate" } ?? "da chiedere")") }
    }

    /// "Non salvare" (o Sposta nel Cestino): l'idea va nel Cestino, recuperabile; il quaderno la toglie dall'elenco
    private func discardIdea(_ id: String) {
        if playingID == id { sound.stop(); playingID = nil }
        store.trash(id)
        question.withdraw(id: id)
        toNotebook(["type": "ideaRemoved", "id": id])
    }

    private func idOf(_ json: String) -> String? {
        ((try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any])?["id"] as? String
    }

    /// Idea grezza (senza analisi), se il motore non fosse disponibile: nessuna nota va persa
    private func fallbackIdea(_ take: Take) -> String {
        let idf = DateFormatter()
        idf.dateFormat = "yyyyMMdd-HHmmss"
        let nf = DateFormatter()
        nf.locale = Locale(identifier: "it_IT")
        nf.dateFormat = "d MMM HH:mm"
        var o = ((try? JSONSerialization.jsonObject(with: Data(take.json().utf8))) as? [String: Any]) ?? [:]
        o["id"] = idf.string(from: take.startedAt) + "-" + String(Int.random(in: 1000...9999))
        o["createdAt"] = (take.startedAt.timeIntervalSince1970 * 1000).rounded()
        o["name"] = "Idea · " + nf.string(from: take.startedAt)
        o["tags"] = [String]()
        o["favorite"] = false
        o["text"] = ""
        o["needsAnalysis"] = true
        o["settings"] = ["meter": prefs.defMeter == "auto" ? "4/4" : prefs.defMeter, "pickup": 0, "tempoSource": "automatico"] as [String: Any]
        return String(decoding: (try? JSONSerialization.data(withJSONObject: o)) ?? Data(), as: UTF8.self)
    }

    private func recState() -> String {
        if capture.recording { return "on" }
        if !prefs.capture { return "off" }
        if pausedByApp != nil { return "app" }
        return "idle"
    }

    // MARK: riproduzione e tap

    private func play(id: String, from: Double, rate: Double, preroll: Double, tap: Bool) {
        guard let o = store.loadObject(id), let raw = o["notes"] as? [[String: Any]] else {
            toNotebook(["type": "ended"]) // niente da suonare: il quaderno non deve restare "in ascolto"
            return
        }
        let notes = raw.compactMap { n -> (p: Int, v: Int, on: Double, off: Double)? in
            guard let p = (n["p"] as? NSNumber)?.intValue, let on = (n["on"] as? NSNumber)?.doubleValue,
                  let off = (n["off"] as? NSNumber)?.doubleValue else { return nil }
            return (p, (n["v"] as? NSNumber)?.intValue ?? 80, on, off)
        }
        let pedal = ((o["pedal"] as? [[String: Any]]) ?? []).compactMap { e -> (t: Double, down: Bool)? in
            guard let t = (e["t"] as? NSNumber)?.doubleValue else { return nil }
            return (t, (e["down"] as? Bool) ?? false)
        }
        tapping = tap
        playingID = id
        sound.play(notes: notes, pedal: pedal, from: from, rate: rate, preroll: preroll)
        if !sound.playing { playingID = nil; tapping = false; toNotebook(["type": "ended"]) }
    }

    private func playbackEnded() {
        playingID = nil
        tapping = false
        toNotebook(["type": "ended"])
    }

    private func registerTap(at t: Double) {
        guard tapping, let x = sound.ideaTime(at: t) else { return }
        toNotebook(["type": "tap", "t": x])
    }

    // MARK: comandi dal quaderno

    func handle(cmd: String, body: [String: Any]) {
        switch cmd {
        case "saveIdea":
            if let id = body["id"] as? String, let json = body["json"] as? String { store.save(id: id, json: json) }
        case "deleteIdea":
            if let id = body["id"] as? String {
                if playingID == id { sound.stop(); playingID = nil }
                store.trash(id)
                question.withdraw(id: id)
            }
        case "mode":
            let m = Mode(rawValue: body["mode"] as? String ?? "capture") ?? .capture
            if m != .capture && capture.recording { capture.finish() }
            mode = m
            if m != .tap { tapping = false }
        case "saveNow":
            if capture.recording { manualSave = true }
            capture.finish()
        case "play":
            guard let id = body["id"] as? String else { return }
            play(id: id, from: num(body["from"]) ?? 0, rate: num(body["rate"]) ?? 1, preroll: num(body["preroll"]) ?? 0,
                 tap: (body["tap"] as? Bool) ?? false)
        case "stop":
            tapping = false
            playingID = nil
            sound.stop()
        case "tap":
            registerTap(at: midi.now())
        case "prefs":
            if let p = body["prefs"] as? [String: Any] { applyPrefs(p) }
        case "inject":
            inject(body)
        default:
            break
        }
    }

    private func prefsDict() -> [String: Any] {
        ["silence": prefs.silence, "defMeter": prefs.defMeter, "monitor": prefs.monitor, "legato": prefs.legato, "ornaments": prefs.ornaments, "faithful": prefs.faithful, "rate": prefs.rate,
         "qwerty": prefs.qwerty, "pauseInApps": prefs.pauseInApps, "login": loginEnabled, "capture": prefs.capture, "askSave": prefs.askSave]
    }

    private func pushPrefs() { toNotebook(["type": "prefs", "prefs": prefsDict()]) }

    private func applyPrefs(_ p: [String: Any]) {
        if let v = num(p["silence"]) { prefs.silence = v; capture.silence = v }
        if let v = p["defMeter"] as? String { prefs.defMeter = v }
        if let v = p["monitor"] as? Bool, v != prefs.monitor { prefs.monitor = v; monitorOn = v; if v { sound.wake() } }
        if let v = p["legato"] as? Bool { prefs.legato = v }
        if let v = p["ornaments"] as? Bool { prefs.ornaments = v }
        if let v = p["faithful"] as? Bool { prefs.faithful = v }
        if let v = p["rate"] as? String { prefs.rate = v }
        if let v = p["qwerty"] as? Bool { prefs.qwerty = v }
        if let v = p["pauseInApps"] as? Bool, v != prefs.pauseInApps {
            prefs.pauseInApps = v
            if let front = NSWorkspace.shared.frontmostApplication { updatePause(for: front) }
        }
        if let v = p["login"] as? Bool, v != loginEnabled { setLogin(v) }
        if let v = p["askSave"] as? Bool, v != prefs.askSave { prefs.askSave = v; if v { question.requestPermission() } }
    }

    private func inject(_ b: [String: Any]) {
        let t = midi.now()
        switch b["kind"] as? String {
        case "on": if let p = num(b["p"]) { midiEvent(.noteOn(Int(p), Int(num(b["v"]) ?? 80), 0), t) }
        case "off": if let p = num(b["p"]) { midiEvent(.noteOff(Int(p), 0), t) }
        case "pedal": midiEvent(.pedal((b["down"] as? Bool) ?? false), t)
        default: break
        }
    }

    private func num(_ x: Any?) -> Double? { (x as? NSNumber)?.doubleValue }

    // MARK: programmi musicali in primo piano (per non registrare l'inserimento note in Dorico)

    @objc private func frontAppChanged(_ n: Notification) {
        if let app = n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication { updatePause(for: app) }
    }

    private func updatePause(for app: NSRunningApplication) {
        let id = (app.bundleIdentifier ?? "").lowercased()
        let isMusic = Self.musicApps.contains { id.hasPrefix($0) }
        let newValue: String? = (prefs.pauseInApps && isMusic) ? (app.localizedName ?? "un programma musicale") : nil
        guard newValue != pausedByApp else { return }
        pausedByApp = newValue
        updateIcon()
        toNotebook(["type": "rec", "state": recState(), "app": newValue ?? ""])
    }

    // MARK: avvio al login

    var loginEnabled: Bool { SMAppService.mainApp.status == .enabled }

    private func setLogin(_ on: Bool) {
        do {
            if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
        } catch {
            NSLog("Esecutore: avvio al login non modificato (\(error))")
            if on { SMAppService.openSystemSettingsLoginItems() }
        }
    }

    /// Alla prima apertura dalla cartella Applicazioni, Esecutore si aggiunge agli elementi di login
    private func configureLoginOnFirstRun() {
        guard args.dataDir == nil, !prefs.loginConfigured, Bundle.main.bundlePath.hasPrefix("/Applications/") else { return }
        prefs.loginConfigured = true
        setLogin(true)
    }

    // MARK: icona nella barra dei menu

    private func setupStatusItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusItem.button?.toolTip = "Esecutore — quaderno di idee musicali"
        let menu = NSMenu()
        menu.delegate = self
        menu.autoenablesItems = false
        statusItem.menu = menu
    }

    private func updateIcon() {
        guard let button = statusItem?.button else { return }
        if capture.recording { setIcon(button, "record.circle.fill", .systemRed) }
        else if !prefs.capture || pausedByApp != nil { setIcon(button, "pause.circle", nil) }
        else { setIcon(button, "music.note", nil) }
    }

    private func setIcon(_ button: NSStatusBarButton, _ symbol: String, _ tint: NSColor?) {
        let img = NSImage(systemSymbolName: symbol, accessibilityDescription: "Esecutore")?
            .withSymbolConfiguration(NSImage.SymbolConfiguration(pointSize: 15, weight: .regular))
        img?.isTemplate = true
        button.image = img
        button.contentTintColor = tint
    }

    private func flashSaved() {
        guard let button = statusItem?.button else { return }
        setIcon(button, "checkmark.circle.fill", .systemGreen)
        savedFlash?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.updateIcon() }
        savedFlash = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5, execute: work)
    }

    // MARK: menu

    func menuNeedsUpdate(_ menu: NSMenu) {
        question.refresh()
        guard menu === statusItem.menu else { return }
        if notebookConnected && !notebook.isAlive { notebookGone() }
        menu.removeAllItems()
        fill(menu)
    }

    private func item(_ title: String, _ action: Selector?, _ key: String = "", rep: Any? = nil) -> NSMenuItem {
        let it = NSMenuItem(title: title, action: action, keyEquivalent: key)
        it.target = self
        it.representedObject = rep
        return it
    }

    private func label(_ title: String) -> NSMenuItem {
        let it = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        it.isEnabled = false
        return it
    }

    private func fill(_ m: NSMenu) {
        if sound.playing {
            m.addItem(item("■ Ferma l'ascolto", #selector(stopPlayback), "."))
            m.addItem(.separator())
        }
        m.addItem(label(statusLine()))
        let keyboards = midi.devices.filter { !$0.daw && !MIDIManager.isThruPort($0.name) && $0.enabled && $0.online }
            .map { $0.name.replacingOccurrences(of: " MIDI", with: "") }
        if !keyboards.isEmpty { m.addItem(label("🎹 " + keyboards.joined(separator: ", "))) }
        m.addItem(.separator())

        let save = item("Salva adesso l'idea in corso", #selector(saveNowAction), "s")
        save.isEnabled = capture.recording
        m.addItem(save)
        let cap = item("Registra automaticamente", #selector(toggleCapture))
        cap.state = prefs.capture ? .on : .off
        m.addItem(cap)
        let mon = item("Ascolta mentre suono", #selector(toggleMonitor))
        mon.state = prefs.monitor ? .on : .off
        m.addItem(mon)
        m.addItem(.separator())

        let recent = store.recent(8)
        m.addItem(label(recent.isEmpty ? "Nessuna idea, per ora" : "Idee recenti"))
        for meta in recent {
            let it = NSMenuItem(title: (meta.favorite ? "★ " : "") + meta.name + "  ·  " + duration(meta.duration), action: nil, keyEquivalent: "")
            let sub = NSMenu()
            sub.autoenablesItems = false
            sub.addItem(item("Apri nel quaderno", #selector(openIdea(_:)), rep: meta.id))
            let isPlaying = sound.playing && playingID == meta.id
            sub.addItem(item(isPlaying ? "■ Ferma" : "▶︎ Ascolta", #selector(playIdea(_:)), rep: meta.id))
            sub.addItem(item(Dorico.url != nil ? "Apri in \(Dorico.name)" : "Apri lo spartito (MusicXML)", #selector(openInDorico(_:)), rep: meta.id))
            sub.addItem(item("Mostra nel Finder", #selector(revealIdea(_:)), rep: meta.id))
            sub.addItem(.separator())
            sub.addItem(item("Sposta nel Cestino", #selector(trashIdea(_:)), rep: meta.id))
            it.submenu = sub
            m.addItem(it)
        }
        m.addItem(.separator())
        let count = store.count
        m.addItem(item(count > 0 ? "Apri il quaderno (\(count) \(count == 1 ? "idea" : "idee"))…" : "Apri il quaderno…", #selector(openWindow), "o"))
        m.addItem(item("Mostra la cartella delle idee", #selector(revealFolder)))
        m.addItem(.separator())
        m.addItem(settingsMenu())
        m.addItem(.separator())
        m.addItem(item("Esci da Esecutore", #selector(quitApp), "q"))
    }

    private func statusLine() -> String {
        if capture.recording { return "● Sto registrando un'idea…" }
        if !prefs.capture { return "Registrazione automatica sospesa" }
        if let app = pausedByApp { return "In pausa mentre usi \(app)" }
        let ready = midi.devices.contains { !$0.daw && $0.enabled && $0.online }
        return ready ? "In ascolto: suona, l'idea si salva da sola" : "Collega la KeyLab per registrare"
    }

    private func duration(_ s: Double) -> String {
        let t = max(0, Int(s.rounded()))
        return String(format: "%d:%02d", t / 60, t % 60)
    }

    private func settingsMenu() -> NSMenuItem {
        let root = NSMenuItem(title: "Impostazioni", action: nil, keyEquivalent: "")
        let s = NSMenu()
        s.autoenablesItems = false

        let silence = NSMenuItem(title: "Salva dopo un silenzio di", action: nil, keyEquivalent: "")
        let ss = NSMenu()
        for v in [2.0, 3.0, 4.0, 6.0, 8.0, 12.0] {
            let i = item("\(Int(v)) secondi", #selector(setSilence(_:)), rep: v)
            i.state = abs(prefs.silence - v) < 0.01 ? .on : .off
            ss.addItem(i)
        }
        silence.submenu = ss
        s.addItem(silence)
        let ask = item(question.allowed == false ? "Chiedi se salvare ogni idea (notifiche non consentite)" : "Chiedi se salvare ogni idea",
                       #selector(toggleAskSave))
        ask.state = prefs.askSave ? .on : .off
        s.addItem(ask)

        let meter = NSMenuItem(title: "Metro delle nuove idee", action: nil, keyEquivalent: "")
        let ms = NSMenu()
        for (value, title) in [("auto", "Suggerito automaticamente"), ("3/4", "3/4"), ("4/4", "4/4"), ("6/8", "6/8"), ("libero", "Libero")] {
            let i = item(title, #selector(setMeter(_:)), rep: value)
            i.state = prefs.defMeter == value ? .on : .off
            ms.addItem(i)
        }
        meter.submenu = ms
        s.addItem(meter)

        let devices = NSMenuItem(title: "Dispositivi MIDI", action: nil, keyEquivalent: "")
        let ds = NSMenu()
        ds.autoenablesItems = false
        if midi.devices.isEmpty { ds.addItem(label("Nessun dispositivo collegato")) }
        for d in midi.devices {
            let i = item(d.name + (d.daw ? " (controlli)" : "") + (d.online ? "" : " · scollegato"), #selector(toggleDevice(_:)), rep: d.name)
            i.state = d.enabled ? .on : .off
            ds.addItem(i)
        }
        devices.submenu = ds
        s.addItem(devices)
        s.addItem(.separator())

        let pause = item("Pausa mentre uso Dorico, MuseScore o un DAW", #selector(togglePauseInApps))
        pause.state = prefs.pauseInApps ? .on : .off
        s.addItem(pause)
        let login = item("Avvia all'accensione del Mac", #selector(toggleLogin))
        login.state = loginEnabled ? .on : .off
        s.addItem(login)
        root.submenu = s
        return root
    }

    /// Test: costruisce il menu e ne stampa le voci (--menu-dump)
    private func dumpMenu() {
        let m = NSMenu()
        fill(m)
        func walk(_ menu: NSMenu, _ depth: Int) {
            for it in menu.items {
                let mark = it.state == .on ? "✓ " : ""
                print(String(repeating: "    ", count: depth) + (it.isSeparatorItem ? "────" : mark + it.title + (it.isEnabled ? "" : "  (testo)")))
                if let sub = it.submenu { walk(sub, depth + 1) }
            }
        }
        walk(m, 0)
    }

    // MARK: azioni del menu

    @objc private func saveNowAction() {
        if capture.recording { manualSave = true }
        capture.finish()
    }

    @objc private func stopPlayback() {
        sound.stop()
        playingID = nil
        tapping = false
    }

    @objc private func toggleCapture() {
        prefs.capture.toggle()
        if !prefs.capture { capture.finish() }
        updateIcon()
        toNotebook(["type": "rec", "state": recState(), "app": pausedByApp ?? ""])
        pushPrefs()
    }

    @objc private func toggleMonitor() {
        prefs.monitor.toggle()
        monitorOn = prefs.monitor
        if monitorOn { sound.wake() }
        pushPrefs()
    }

    @objc private func openIdea(_ sender: NSMenuItem) { openNotebook(select: sender.representedObject as? String) }

    @objc private func playIdea(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        if sound.playing && playingID == id { sound.stop(); playingID = nil } else { play(id: id, from: 0, rate: 1, preroll: 0, tap: false) }
    }

    @objc private func openInDorico(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String, let data = store.load(id) else { return }
        let name = Dorico.slug(store.meta(id)?.name ?? "idea")
        engine.musicXML(String(decoding: data, as: UTF8.self), legato: true, ornaments: prefs.ornaments, faithful: prefs.faithful) { [weak self] xml in
            guard let self else { return }
            guard let xml else {
                let a = NSAlert()
                a.messageText = "Non riesco a preparare lo spartito di questa idea."
                a.informativeText = "Aprila nel quaderno e riprova da lì."
                a.runModal()
                return
            }
            let url = self.store.exportsDir.appendingPathComponent(name + ".musicxml")
            do {
                try xml.write(to: url, atomically: true, encoding: .utf8)
                Dorico.open(url)
            } catch { NSLog("Esecutore: MusicXML non scritto (\(error))") }
        }
    }

    /// Nel Cestino (recuperabile); il quaderno, se aperto, la toglie dall'elenco
    @objc private func trashIdea(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        discardIdea(id)
    }

    @objc private func revealIdea(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        NSWorkspace.shared.activateFileViewerSelecting([store.url(for: id)])
    }

    @objc private func openWindow() { openNotebook() }
    @objc private func revealFolder() { NSWorkspace.shared.activateFileViewerSelecting([store.ideasDir]) }
    @objc private func quitApp() { NSApp.terminate(nil) }

    @objc private func setSilence(_ sender: NSMenuItem) {
        guard let v = sender.representedObject as? Double else { return }
        prefs.silence = v
        capture.silence = v
        pushPrefs()
    }

    @objc private func setMeter(_ sender: NSMenuItem) {
        guard let v = sender.representedObject as? String else { return }
        prefs.defMeter = v
        pushPrefs()
    }

    @objc private func toggleDevice(_ sender: NSMenuItem) {
        guard let name = sender.representedObject as? String else { return }
        prefs.setDevice(name, enabled: !prefs.deviceEnabled(name))
        midi.reconnect()
    }

    @objc private func togglePauseInApps() {
        prefs.pauseInApps.toggle()
        if let front = NSWorkspace.shared.frontmostApplication { updatePause(for: front) }
        pushPrefs()
    }

    @objc private func toggleLogin() {
        setLogin(!loginEnabled)
        pushPrefs()
    }

    @objc private func toggleAskSave() {
        prefs.askSave.toggle()
        if prefs.askSave {
            // se le notifiche sono state negate, si apre il pannello dove consentirle
            question.requestPermission { ok in
                if !ok, let url = URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension") { NSWorkspace.shared.open(url) }
            }
        }
        pushPrefs()
    }
}
