import AppKit

let app = NSApplication.shared
let delegate = NotebookApp()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
