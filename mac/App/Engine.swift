import Foundation
import JavaScriptCore

/// Esegue lo stesso motore della finestra (web/js) con JavaScriptCore, anche a finestra chiusa.
/// Il contesto JavaScript si crea al bisogno e si libera da solo dopo 30 secondi di inattività.
final class Engine {
    private let queue = DispatchQueue(label: "it.esecutore.engine", qos: .userInitiated)
    private var context: JSContext?
    private var releaseWork: DispatchWorkItem?
    private let scriptURL: URL?

    init(scriptURL: URL?) { self.scriptURL = scriptURL }

    private func engine() -> JSValue? {
        if context == nil {
            guard let url = scriptURL, let src = try? String(contentsOf: url, encoding: .utf8), let c = JSContext() else { return nil }
            c.name = "Esecutore"
            c.exceptionHandler = { ctx, exc in
                NSLog("Esecutore, motore: \(exc?.toString() ?? "errore sconosciuto")")
                ctx?.exception = exc
            }
            c.evaluateScript(src, withSourceURL: url)
            context = c
        }
        guard let e = context?.objectForKeyedSubscript("EsecutoreEngine"), !e.isUndefined else { return nil }
        return e
    }

    private func call<T>(_ body: @escaping (JSValue) -> T?, done: @escaping (T?) -> Void) {
        queue.async {
            let result: T? = autoreleasepool {
                guard let e = self.engine() else { return nil }
                self.context?.exception = nil
                let r = body(e)
                if self.context?.exception != nil { self.context?.exception = nil; return nil }
                return r
            }
            self.scheduleRelease()
            DispatchQueue.main.async { done(result) }
        }
    }

    private func scheduleRelease() {
        releaseWork?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.context = nil }
        releaseWork = work
        queue.asyncAfter(deadline: .now() + 30, execute: work)
    }

    func ideaFromTake(_ take: String, prefs: String, done: @escaping (String?) -> Void) {
        call({ $0.invokeMethod("ideaFromTake", withArguments: [take, prefs])?.toString() }, done: done)
    }

    func musicXML(_ idea: String, legato: Bool, ornaments: Bool, faithful: Bool, done: @escaping (String?) -> Void) {
        call({ $0.invokeMethod("musicXML", withArguments: [idea, legato, ornaments, faithful])?.toString() }, done: done)
    }

    func midi(_ idea: String, done: @escaping (Data?) -> Void) {
        call({ v -> Data? in
            guard let arr = v.invokeMethod("midiBytes", withArguments: [idea])?.toArray() as? [NSNumber] else { return nil }
            return Data(arr.map { $0.uint8Value })
        }, done: done)
    }
}
