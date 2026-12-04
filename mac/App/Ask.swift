import Foundation
import UserNotifications

/// Dopo ogni idea una notifica chiede se tenerla: "Salva" o "Non salvare" (che la sposta nel Cestino).
/// Quando compare la domanda l'idea è già salvata: se non rispondi, o chiudi la notifica, resta.
/// Un'idea non va mai persa per distrazione.
final class SaveQuestion: NSObject, UNUserNotificationCenterDelegate {
    static let category = "esecutore.nuova-idea"
    private static let keep = "salva", discard = "non-salvare"

    var onKeep: ((String) -> Void)?
    var onDiscard: ((String) -> Void)?
    var onOpen: ((String) -> Void)?
    /// Le notifiche sono consentite? (nil: non lo sappiamo ancora; il Mac lo chiede la prima volta)
    private(set) var allowed: Bool?

    private var center: UNUserNotificationCenter { UNUserNotificationCenter.current() }

    /// Da chiamare all'avvio: senza delegato le risposte arrivate ad app chiusa andrebbero perse.
    func setUp() {
        center.delegate = self
        let keep = UNNotificationAction(identifier: Self.keep, title: "Salva", options: [])
        let discard = UNNotificationAction(identifier: Self.discard, title: "Non salvare", options: [.destructive])
        center.setNotificationCategories([UNNotificationCategory(identifier: Self.category, actions: [keep, discard],
                                                                 intentIdentifiers: [], options: [])])
        refresh()
    }

    /// La prima volta il Mac chiede il permesso; le volte dopo risponde da solo.
    func requestPermission(_ done: ((Bool) -> Void)? = nil) {
        center.requestAuthorization(options: [.alert]) { [weak self] ok, _ in
            DispatchQueue.main.async { self?.allowed = ok; done?(ok) }
        }
    }

    func refresh() {
        center.getNotificationSettings { [weak self] s in
            let state: Bool? = s.authorizationStatus == .notDetermined ? nil : (s.authorizationStatus == .authorized || s.authorizationStatus == .provisional)
            DispatchQueue.main.async { self?.allowed = state }
        }
    }

    /// Chiede se tenere l'idea appena salvata (senza suono: stai ancora suonando, forse)
    func ask(id: String, name: String, detail: String) {
        let c = UNMutableNotificationContent()
        c.title = "Idea finita: la salvo?"
        c.subtitle = name
        c.body = detail + " · se non rispondi resta salvata"
        c.categoryIdentifier = Self.category
        c.userInfo = ["id": id]
        c.threadIdentifier = "nuove-idee"
        center.add(UNNotificationRequest(identifier: "idea-" + id, content: c, trigger: nil))
    }

    /// Toglie la domanda (per esempio se l'idea è stata eliminata in un altro modo)
    func withdraw(id: String) {
        center.removeDeliveredNotifications(withIdentifiers: ["idea-" + id])
        center.removePendingNotificationRequests(withIdentifiers: ["idea-" + id])
    }

    // MARK: UNUserNotificationCenterDelegate

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let id = response.notification.request.content.userInfo["id"] as? String
        let action = response.actionIdentifier
        DispatchQueue.main.async { [weak self] in
            if let id, let self {
                switch action {
                case Self.keep: self.onKeep?(id)
                case Self.discard: self.onDiscard?(id)
                case UNNotificationDefaultActionIdentifier: self.onOpen?(id)   // clic sulla notifica: apre l'idea
                default: break                                                // chiusa senza scegliere: resta salvata
                }
            }
            completionHandler()
        }
    }
}
