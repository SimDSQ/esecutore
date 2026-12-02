// Disegna l'icona dell'app (pentagramma con chiave di violino) e crea l'iconset per iconutil.
// Uso: make-icon <cartella.iconset>
import AppKit

let out = URL(fileURLWithPath: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "AppIcon.iconset", isDirectory: true)
try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)

func draw(_ px: Int) -> Data? {
    guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4,
                                     hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return nil }
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let s = CGFloat(px)
    let inset = s * 0.09
    let body = NSRect(x: inset, y: inset, width: s - 2 * inset, height: s - 2 * inset)
    let path = NSBezierPath(roundedRect: body, xRadius: body.width * 0.225, yRadius: body.width * 0.225)
    // ombra leggera
    let shadow = NSShadow()
    shadow.shadowColor = NSColor.black.withAlphaComponent(0.28)
    shadow.shadowBlurRadius = s * 0.025
    shadow.shadowOffset = NSSize(width: 0, height: -s * 0.012)
    NSGraphicsContext.saveGraphicsState()
    shadow.set()
    NSColor(calibratedRed: 0.98, green: 0.96, blue: 0.92, alpha: 1).setFill()
    path.fill()
    NSGraphicsContext.restoreGraphicsState()
    // carta
    let paper = NSGradient(colors: [NSColor(calibratedRed: 1.0, green: 0.992, blue: 0.972, alpha: 1),
                                    NSColor(calibratedRed: 0.925, green: 0.890, blue: 0.820, alpha: 1)])
    paper?.draw(in: path, angle: -90)
    // pentagramma
    NSGraphicsContext.saveGraphicsState()
    path.addClip()
    let ink = NSColor(calibratedRed: 0.36, green: 0.33, blue: 0.29, alpha: 0.85)
    ink.setStroke()
    let gap = body.height * 0.085
    let mid = body.midY
    for k in -2...2 {
        let y = mid + CGFloat(k) * gap
        let line = NSBezierPath()
        line.lineWidth = max(1, s * 0.0085)
        line.move(to: NSPoint(x: body.minX + body.width * 0.08, y: y))
        line.line(to: NSPoint(x: body.maxX - body.width * 0.08, y: y))
        line.stroke()
    }
    // chiave di violino dorata
    let gold = NSColor(calibratedRed: 0.62, green: 0.46, blue: 0.18, alpha: 1)
    let font = NSFont(name: "Apple Symbols", size: gap * 7.2) ?? NSFont.systemFont(ofSize: gap * 7.2)
    let clef = NSAttributedString(string: "𝄞", attributes: [.font: font, .foregroundColor: gold])
    let size = clef.size()
    clef.draw(at: NSPoint(x: body.minX + body.width * 0.13, y: mid - size.height * 0.56))
    // due note (testa piena + gambo) in inchiostro
    let note = NSColor(calibratedRed: 0.14, green: 0.27, blue: 0.48, alpha: 1)
    note.setFill()
    note.setStroke()
    for (i, step) in [(0, 1), (1, 3)] {
        let x = body.minX + body.width * (0.60 + CGFloat(i) * 0.17)
        let y = mid + CGFloat(step - 2) * gap / 2
        let head = NSBezierPath(ovalIn: NSRect(x: x - gap * 0.62, y: y - gap * 0.45, width: gap * 1.24, height: gap * 0.9))
        var t = AffineTransform()
        t.translate(x: x, y: y); t.rotate(byDegrees: -20); t.translate(x: -x, y: -y)
        head.transform(using: t)
        head.fill()
        let stem = NSBezierPath()
        stem.lineWidth = max(1, s * 0.012)
        stem.move(to: NSPoint(x: x + gap * 0.55, y: y + gap * 0.1))
        stem.line(to: NSPoint(x: x + gap * 0.55, y: y + gap * 3.1))
        stem.stroke()
    }
    // travatura tra le due note
    let beam = NSBezierPath()
    let x1 = body.minX + body.width * 0.60 + gap * 0.55, x2 = body.minX + body.width * 0.77 + gap * 0.55
    let y1 = mid + CGFloat(-1) * gap / 2 + gap * 3.1, y2 = mid + CGFloat(1) * gap / 2 + gap * 3.1
    beam.move(to: NSPoint(x: x1 - s * 0.006, y: y1))
    beam.line(to: NSPoint(x: x2 + s * 0.006, y: y2))
    beam.line(to: NSPoint(x: x2 + s * 0.006, y: y2 - gap * 0.55))
    beam.line(to: NSPoint(x: x1 - s * 0.006, y: y1 - gap * 0.55))
    beam.close()
    beam.fill()
    NSGraphicsContext.restoreGraphicsState()
    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])
}

for (name, px) in [("16x16", 16), ("16x16@2x", 32), ("32x32", 32), ("32x32@2x", 64), ("128x128", 128), ("128x128@2x", 256),
                   ("256x256", 256), ("256x256@2x", 512), ("512x512", 512), ("512x512@2x", 1024)] {
    if let png = draw(px) { try? png.write(to: out.appendingPathComponent("icon_\(name).png")) }
}
print("icona: \(out.path)")
