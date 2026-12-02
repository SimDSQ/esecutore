import Foundation

/// Nomi delle porte tra l'app nella barra dei menu e il quaderno (processo separato).
enum IPCName {
    static func main(_ suffix: String) -> String { "it.esecutore.app.main" + suffix }
    static func notebook(_ suffix: String) -> String { "it.esecutore.app.quaderno" + suffix }
}

/// Porta locale: riceve messaggi JSON (msgid 1) e richieste che aspettano una risposta (msgid 2).
final class IPCServer {
    private var port: CFMessagePort?
    private var source: CFRunLoopSource?
    var onMessage: (([String: Any]) -> Void)?
    var onRequest: (([String: Any]) -> Data?)?

    init?(name: String) {
        var ctx = CFMessagePortContext(version: 0, info: nil, retain: nil, release: nil, copyDescription: nil)
        ctx.info = Unmanaged.passUnretained(self).toOpaque()
        var shouldFree: DarwinBoolean = false
        guard let p = CFMessagePortCreateLocal(kCFAllocatorDefault, name as CFString, ipcCallback, &ctx, &shouldFree) else { return nil }
        port = p
        source = CFMessagePortCreateRunLoopSource(kCFAllocatorDefault, p, 0)
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
    }

    func invalidate() {
        if let p = port { CFMessagePortInvalidate(p) }
        port = nil
    }

    fileprivate func handle(_ msgid: Int32, _ data: Data) -> Data? {
        guard let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
        if msgid == 2 { return onRequest?(obj) }
        onMessage?(obj)
        return nil
    }
}

private func ipcCallback(_ port: CFMessagePort?, _ msgid: Int32, _ data: CFData?, _ info: UnsafeMutableRawPointer?) -> Unmanaged<CFData>? {
    guard let info else { return nil }
    let server = Unmanaged<IPCServer>.fromOpaque(info).takeUnretainedValue()
    guard let reply = server.handle(msgid, (data as Data?) ?? Data()) else { return nil }
    return Unmanaged.passRetained(reply as CFData)
}

/// Porta remota (l'altro processo). I messaggi partono in ordine da una coda in sottofondo:
/// chi invia non resta mai bloccato, anche se l'altro processo è occupato.
final class IPCClient {
    let name: String
    /// Chiamato (sul thread principale) solo quando l'altro processo non esiste più
    var onGone: (() -> Void)?
    private let queue: DispatchQueue
    private var remote: CFMessagePort?      // usato solo dalla coda
    private var droppableInFlight = false   // usato solo dal thread principale

    init(name: String) {
        self.name = name
        queue = DispatchQueue(label: "it.esecutore.ipc." + name, qos: .userInitiated)
    }

    /// L'altro processo è in ascolto?
    var isAlive: Bool {
        guard let p = CFMessagePortCreateRemote(kCFAllocatorDefault, name as CFString) else { return false }
        CFMessagePortInvalidate(p)
        return true
    }

    /// Invio asincrono. `droppable`: si può saltare se il precedente non è ancora arrivato (posizioni di riproduzione).
    func send(_ msg: [String: Any], droppable: Bool = false) {
        guard JSONSerialization.isValidJSONObject(msg), let data = try? JSONSerialization.data(withJSONObject: msg) else { return }
        if droppable {
            if droppableInFlight { return }
            droppableInFlight = true
        }
        queue.async {
            let gone = !self.deliver(data)
            DispatchQueue.main.async {
                if droppable { self.droppableInFlight = false }
                if gone { self.onGone?() }
            }
        }
    }

    /// Invio immediato sul thread chiamante (per l'ultimo messaggio prima di uscire)
    func sendNow(_ msg: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: msg),
              let p = CFMessagePortCreateRemote(kCFAllocatorDefault, name as CFString) else { return }
        _ = CFMessagePortSendRequest(p, 1, data as CFData, 0.5, 0, nil, nil)
        CFMessagePortInvalidate(p)
    }

    /// false solo se l'altro processo non c'è più (un ritardo non conta come assenza)
    private func deliver(_ data: Data) -> Bool {
        for _ in 0..<2 {
            if remote == nil || !CFMessagePortIsValid(remote!) {
                remote = CFMessagePortCreateRemote(kCFAllocatorDefault, name as CFString)
            }
            guard let p = remote else { return false }
            let status = CFMessagePortSendRequest(p, 1, data as CFData, 3.0, 0, nil, nil)
            if status == kCFMessagePortSuccess || status == kCFMessagePortSendTimeout { return true }
            remote = nil
        }
        return false
    }

    /// Richiesta con risposta (sincrona, sul thread chiamante)
    func request(_ msg: [String: Any], timeout: Double = 3) -> Data? {
        guard let data = try? JSONSerialization.data(withJSONObject: msg),
              let p = CFMessagePortCreateRemote(kCFAllocatorDefault, name as CFString) else { return nil }
        defer { CFMessagePortInvalidate(p) }
        var reply: Unmanaged<CFData>?
        let status = CFMessagePortSendRequest(p, 2, data as CFData, timeout, timeout, CFRunLoopMode.defaultMode.rawValue, &reply)
        guard status == kCFMessagePortSuccess, let r = reply else { return nil }
        return r.takeRetainedValue() as Data
    }
}
