import AppKit
import WebKit

/// La pagina risponde al primo clic anche quando la finestra non è in primo piano
/// (come i tasti di trasporto dei programmi musicali: "Ferma" deve fermare subito).
final class NotebookWebView: WKWebView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

/// Evita il ciclo di riferimenti tra WKUserContentController e la finestra.
final class WeakScriptHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        target?.userContentController(c, didReceive: m)
    }
}

/// Chi ospita la finestra: riceve i comandi della pagina e risponde alla sua piccola API.
protocol NotebookHost: AnyObject {
    func handle(cmd: String, body: [String: Any])
    func api(_ path: String) -> Data?
    func windowDidClose()
}

/// Il quaderno: l'interfaccia web (web/) dentro una finestra nativa.
final class NotebookWindow: NSObject, NSWindowDelegate, WKScriptMessageHandler, WKURLSchemeHandler, WKUIDelegate, WKNavigationDelegate {
    weak var host: NotebookHost?
    private(set) var window: NSWindow?
    private(set) var web: WKWebView?
    private(set) var isReady = false
    private var queue: [[String: Any]] = []
    private var pendingSelect: String?
    let webRoot: URL
    private static let frameName = "EsecutoreQuaderno"

    init(webRoot: URL) { self.webRoot = webRoot }

    var isOpen: Bool { window != nil }

    func show(select id: String? = nil) {
        if let w = window {
            if let id {
                if isReady { send(["type": "select", "id": id]) } else { pendingSelect = id }
            }
            bringToFront(w)
            return
        }
        pendingSelect = id
        let cfg = WKWebViewConfiguration()
        cfg.setURLSchemeHandler(self, forURLScheme: "esecutore")
        cfg.userContentController.add(WeakScriptHandler(self), name: "esecutore")
        let rect = NSRect(x: 0, y: 0, width: 1240, height: 860)
        let wv = NotebookWebView(frame: rect, configuration: cfg)
        wv.uiDelegate = self
        wv.navigationDelegate = self
        wv.underPageBackgroundColor = NSColor(calibratedRed: 0.933, green: 0.933, blue: 0.925, alpha: 1)
        if #available(macOS 13.3, *) { wv.isInspectable = true }
        let w = NSWindow(contentRect: rect, styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        w.title = "Esecutore"
        w.minSize = NSSize(width: 760, height: 560)
        w.isReleasedWhenClosed = false
        w.appearance = NSAppearance(named: .aqua)
        w.backgroundColor = .white                 // la barra del titolo si fonde con la barra bianca della pagina
        w.titlebarAppearsTransparent = true
        w.contentView = wv
        w.delegate = self
        if !w.setFrameUsingName(Self.frameName) { w.center() }
        w.setFrameAutosaveName(Self.frameName)
        window = w
        web = wv
        isReady = false
        queue = []
        wv.load(URLRequest(url: URL(string: "esecutore://app/index.html")!))
        bringToFront(w)
        w.makeFirstResponder(wv)
    }

    private func bringToFront(_ w: NSWindow) {
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
        w.makeKeyAndOrderFront(nil)
    }

    func close() { window?.performClose(nil) }

    func windowWillClose(_ notification: Notification) {
        web?.configuration.userContentController.removeScriptMessageHandler(forName: "esecutore")
        web?.navigationDelegate = nil
        web?.uiDelegate = nil
        web?.stopLoading()
        window?.contentView = nil
        web = nil
        window?.delegate = nil
        window = nil
        isReady = false
        queue = []
        NSApp.setActivationPolicy(.accessory)
        host?.windowDidClose()
    }

    /// Messaggio verso la pagina (se la finestra è aperta)
    func send(_ msg: [String: Any]) {
        guard let web else { return }
        guard isReady else { queue.append(msg); return }
        guard JSONSerialization.isValidJSONObject(msg),
              let data = try? JSONSerialization.data(withJSONObject: msg),
              let s = String(data: data, encoding: .utf8) else { return }
        web.evaluateJavaScript("window.native&&window.native.receive(\(s))", completionHandler: nil)
    }

    func evaluate(_ js: String, done: (() -> Void)? = nil) {
        web?.evaluateJavaScript(js) { _, _ in done?() }
    }

    /// Fotografia della finestra (usata dai test automatici)
    func snapshot(to path: String, done: @escaping () -> Void) {
        guard let web else { done(); return }
        web.takeSnapshot(with: WKSnapshotConfiguration()) { img, _ in
            if let img, let tiff = img.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
               let png = rep.representation(using: .png, properties: [:]) {
                try? png.write(to: URL(fileURLWithPath: path))
            }
            done()
        }
    }

    // MARK: pagina → app

    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        guard let body = m.body as? [String: Any], let cmd = body["cmd"] as? String else { return }
        if cmd == "ready" {
            isReady = true
            let pending = queue
            queue = []
            for msg in pending { send(msg) }
            if let id = pendingSelect { pendingSelect = nil; send(["type": "select", "id": id]) }
        }
        host?.handle(cmd: cmd, body: body)
    }

    // MARK: file della pagina e piccola API (esecutore://app/...)

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { task.didFailWithError(URLError(.badURL)); return }
        var path = url.path
        if path.isEmpty || path == "/" { path = "/index.html" }
        var body: Data?
        var mime = "application/octet-stream"
        if path.hasPrefix("/api/") {
            body = host?.api(path)
            mime = "application/json; charset=utf-8"
        } else {
            let file = webRoot.appendingPathComponent(String(path.dropFirst())).standardizedFileURL
            if file.path.hasPrefix(webRoot.standardizedFileURL.path + "/") { body = try? Data(contentsOf: file) }
            mime = Self.mime(file.pathExtension)
        }
        guard let data = body,
              let ok = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                                       headerFields: ["Content-Type": mime, "Content-Length": String(data.count), "Cache-Control": "no-store"]) else {
            if let notFound = HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: [:]) {
                task.didReceive(notFound)
                task.didReceive(Data())
                task.didFinish()
            }
            return
        }
        task.didReceive(ok)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    static func mime(_ ext: String) -> String {
        [
            "html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "mjs": "text/javascript; charset=utf-8",
            "css": "text/css; charset=utf-8", "json": "application/json", "svg": "image/svg+xml", "png": "image/png",
            "woff2": "font/woff2",
        ][ext.lowercased()] ?? "application/octet-stream"
    }

    // MARK: navigazione: la pagina non esce mai dal quaderno

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = action.request.url, url.scheme != "esecutore", url.scheme != "about", url.scheme != "blob" {
            if url.scheme == "http" || url.scheme == "https" { NSWorkspace.shared.open(url) }
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        isReady = false
        webView.reload()
    }

    // MARK: finestre di dialogo della pagina

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = NSAlert()
        a.messageText = message
        a.addButton(withTitle: "OK")
        if let w = window { a.beginSheetModal(for: w) { _ in completionHandler() } } else { a.runModal(); completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = NSAlert()
        a.messageText = message
        a.addButton(withTitle: "OK")
        a.addButton(withTitle: "Annulla")
        if let w = window {
            a.beginSheetModal(for: w) { completionHandler($0 == .alertFirstButtonReturn) }
        } else {
            completionHandler(a.runModal() == .alertFirstButtonReturn)
        }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = false
        panel.canChooseFiles = true
        if let w = window {
            panel.beginSheetModal(for: w) { completionHandler($0 == .OK ? panel.urls : nil) }
        } else {
            completionHandler(panel.runModal() == .OK ? panel.urls : nil)
        }
    }
}
