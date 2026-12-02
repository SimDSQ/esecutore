import AppKit

/// Opzioni passate dall'app nella barra dei menu.
struct NotebookArgs {
    var dataDir: String?
    var suffix = ""
    var select: String?
    var snapshot: String?
    var demo = false
    var closeAfter: Double?
    var snapshotDelay = 3.0
    var clickTest = false
    var snapshotTarget = "#editCanvas"
    var snapshotJS: String?
    var evalJS: String?

    init(_ a: [String]) {
        var i = 1
        while i < a.count {
            switch a[i] {
            case "--data": i += 1; if i < a.count { dataDir = a[i] }
            case "--ipc-suffix": i += 1; if i < a.count { suffix = a[i] }
            case "--select": i += 1; if i < a.count { select = a[i] }
            case "--snapshot": i += 1; if i < a.count { snapshot = a[i] }
            case "--demo": demo = true
            case "--close-after": i += 1; if i < a.count { closeAfter = Double(a[i]) }
            case "--click-test": clickTest = true
            case "--snapshot-target": i += 1; if i < a.count { snapshotTarget = a[i] }
            case "--snapshot-js": i += 1; if i < a.count { snapshotJS = a[i] }
            case "--eval": i += 1; if i < a.count { evalJS = a[i] }
            case "--snapshot-delay": i += 1; if i < a.count { snapshotDelay = Double(a[i]) ?? 3 }
            default: break
            }
            i += 1
        }
    }
}

/// Il quaderno vive in un processo suo: parte quando lo apri, si chiude del tutto con la finestra
/// e restituisce tutta la memoria. L'app nella barra dei menu resta leggerissima.
final class NotebookApp: NSObject, NSApplicationDelegate, NotebookHost {
    let args = NotebookArgs(CommandLine.arguments)
    lazy var store = Store(root: args.dataDir.map { URL(fileURLWithPath: $0, isDirectory: true) } ?? Store.defaultRoot())
    lazy var toMain = IPCClient(name: IPCName.main(args.suffix))
    private var server: IPCServer?
    lazy var window: NotebookWindow = {
        let w = NotebookWindow(webRoot: Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true))
        w.host = self
        return w
    }()

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMainMenu()
        server = IPCServer(name: IPCName.notebook(args.suffix))
        server?.onMessage = { [weak self] m in self?.fromMain(m) }
        if !toMain.isAlive && args.dataDir == nil { launchMenuBarApp() }
        window.show(select: args.select)
        toMain.send(["cmd": "hello"])
        if let s = args.closeAfter { DispatchQueue.main.asyncAfter(deadline: .now() + s) { self.window.close() } }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        window.show()
        return true
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationWillTerminate(_ notification: Notification) {
        toMain.sendNow(["cmd": "bye"])
        server?.invalidate()
    }

    /// Aperto da solo (per esempio da Spotlight): si assicura che l'app nella barra dei menu sia accesa
    private func launchMenuBarApp() {
        let mainApp = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        guard mainApp.pathExtension == "app" else { return }
        let cfg = NSWorkspace.OpenConfiguration()
        cfg.activates = false
        NSWorkspace.shared.openApplication(at: mainApp, configuration: cfg, completionHandler: nil)
    }

    private func fromMain(_ m: [String: Any]) {
        if m["type"] as? String == "activate" {
            window.show(select: m["id"] as? String)
            return
        }
        window.send(m)
    }

    // MARK: NotebookHost

    func handle(cmd: String, body: [String: Any]) {
        switch cmd {
        case "export": export(body)
        case "revealFolder": NSWorkspace.shared.activateFileViewerSelecting([store.ideasDir])
        default:
            toMain.send(body)
            if cmd == "ready" && args.snapshot != nil { runSnapshotScenario() }
            if cmd == "ready" && args.clickTest { runClickTest() }
            if cmd == "ready" && args.evalJS != nil { runEval() }
        }
    }

    func api(_ path: String) -> Data? {
        switch path {
        case "/api/ideas":
            return store.allJSON()
        case "/api/state":
            var state = (toMain.request(["cmd": "state"]).flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] }) ?? [
                "prefs": [String: Any](), "devices": [Any](), "rec": "idle",
            ]
            state["features"] = ["dorico": Dorico.url != nil, "doricoName": Dorico.name]
            return try? JSONSerialization.data(withJSONObject: state)
        default:
            return nil
        }
    }

    func windowDidClose() {}

    // MARK: esportazione (MusicXML, MIDI, backup, Apri in Dorico)

    private func export(_ b: [String: Any]) {
        let reqID = b["id"] ?? 0
        let kind = b["kind"] as? String ?? "musicxml"
        let name = (b["name"] as? String ?? "idea").replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-")
        let data: Data
        if let bytes = b["bytes"] as? [NSNumber] { data = Data(bytes.map { $0.uint8Value }) } else { data = Data((b["text"] as? String ?? "").utf8) }
        let reply: (Bool, String) -> Void = { [weak self] ok, place in
            self?.window.send(["type": "reply", "id": reqID, "value": ["ok": ok, "where": place]])
        }
        if (b["open"] as? String) == "dorico" {
            let url = store.exportsDir.appendingPathComponent(name)
            do {
                try data.write(to: url, options: .atomic)
                Dorico.open(url)
                reply(true, "Per Dorico")
            } catch { reply(false, error.localizedDescription) }
            return
        }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = name
        panel.directoryURL = kind == "backup" ? store.root : store.exportsDir
        panel.canCreateDirectories = true
        let done: (NSApplication.ModalResponse) -> Void = { r in
            guard r == .OK, let url = panel.url else { reply(false, ""); return }
            do {
                try data.write(to: url, options: .atomic)
                reply(true, url.deletingLastPathComponent().lastPathComponent)
            } catch { reply(false, error.localizedDescription) }
        }
        if let w = window.window { panel.beginSheetModal(for: w, completionHandler: done) } else { done(panel.runModal()) }
    }

    // MARK: menu (barra dei menu del Mac mentre il quaderno è aperto)

    @objc private func closeNotebook() { window.close() }

    @objc private func quitEverything() {
        toMain.sendNow(["cmd": "quit"])
        NSApp.terminate(nil)
    }

    private func buildMainMenu() {
        let main = NSMenu()

        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Informazioni su Esecutore", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Nascondi Esecutore", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(.separator())
        // ⌘Q chiude solo il quaderno: Esecutore resta in ascolto nella barra dei menu
        let close = NSMenuItem(title: "Chiudi il quaderno (Esecutore resta in ascolto)", action: #selector(closeNotebook), keyEquivalent: "q")
        close.target = self
        appMenu.addItem(close)
        let quit = NSMenuItem(title: "Esci completamente da Esecutore", action: #selector(quitEverything), keyEquivalent: "q")
        quit.keyEquivalentModifierMask = [.command, .option]
        quit.target = self
        appMenu.addItem(quit)
        appItem.submenu = appMenu
        main.addItem(appItem)

        let editItem = NSMenuItem()
        let edit = NSMenu(title: "Composizione")
        edit.addItem(withTitle: "Annulla", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = edit.addItem(withTitle: "Ripeti", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        edit.addItem(.separator())
        edit.addItem(withTitle: "Taglia", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copia", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Incolla", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Seleziona tutto", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = edit
        main.addItem(editItem)

        let windowItem = NSMenuItem()
        let wm = NSMenu(title: "Finestra")
        wm.addItem(withTitle: "Riduci a icona", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        wm.addItem(withTitle: "Chiudi", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        windowItem.submenu = wm
        main.addItem(windowItem)
        NSApp.windowsMenu = wm

        NSApp.mainMenu = main
    }

    // MARK: test automatico: esegue uno script nella pagina e stampa il risultato (--eval)

    private func runEval() {
        guard let js = args.evalJS else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
            self.window.web?.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { result in
                switch result {
                case .success(let v): print("RISULTATO: \(v ?? "nessuno")")
                case .failure(let e): print("ERRORE: \(e)")
                }
                fflush(stdout)
                self.window.close()
            }
        }
    }

    // MARK: test automatico con clic veri (--click-test)

    private func realClick(on selector: String, then: @escaping () -> Void) {
        window.web?.evaluateJavaScript("(() => { const r = document.querySelector('\(selector)').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()") { value, _ in
            guard let xy = value as? [Double], let wv = self.window.web, let w = self.window.window else { then(); return }
            let inView = NSPoint(x: xy[0], y: wv.isFlipped ? xy[1] : wv.bounds.height - xy[1])
            let p = wv.convert(inView, to: nil)
            func ev(_ type: NSEvent.EventType) -> NSEvent? {
                NSEvent.mouseEvent(with: type, location: p, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                   windowNumber: w.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)
            }
            if let d = ev(.leftMouseDown) { w.sendEvent(d) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) {
                if let u = ev(.leftMouseUp) { w.sendEvent(u) }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.6, execute: then)
            }
        }
    }

    private func runClickTest() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
            self.window.evaluate("document.getElementById('playBtn').click()") {      // avvio (come prima)
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
                    if CommandLine.arguments.contains("--inactive") { NSApp.deactivate() } // come quando lavori in un altro programma
                    self.realClick(on: "#playBtn") {                                   // "Ferma" cliccato col mouse
                        self.window.web?.evaluateJavaScript("[window.esecutore.P.playing, document.getElementById('playBtn').textContent]") { v, _ in
                            let r = v as? [Any] ?? []
                            print("dopo il clic su Ferma → in ascolto: \(r.first ?? "?") · finestra in primo piano: \(self.window.window?.isKeyWindow == true ? "sì" : "no")")
                            fflush(stdout)
                            self.window.close()
                        }
                    }
                }
            }
        }
    }

    // MARK: test automatico (--snapshot)

    private func runSnapshotScenario() {
        guard let prefix = args.snapshot else { return }
        let js = args.snapshotJS ?? (args.demo ? "document.getElementById('demoBtn').click()" : "0")
        window.evaluate(js) {
            DispatchQueue.main.asyncAfter(deadline: .now() + self.args.snapshotDelay) {
                self.window.snapshot(to: prefix + "-1.png") {
                    self.window.evaluate("window.scrollTo(0, document.querySelector('\(self.args.snapshotTarget)').getBoundingClientRect().top + window.scrollY - 90)") {
                        DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
                            self.window.snapshot(to: prefix + "-2.png") { self.window.close() }
                        }
                    }
                }
            }
        }
    }
}
