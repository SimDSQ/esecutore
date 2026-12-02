// Tastiera MIDI virtuale per i test: crea la sorgente "Test KeyLab" e suona una frase con rubato e pedale.
// Uso: virtual-keylab [attesa iniziale in secondi]
// ATTENZIONE: una sorgente MIDI virtuale arriva a TUTTI i programmi aperti (Dorico compreso), che la suonano.
// Chiudi Dorico e gli altri programmi musicali prima di usarla. Uscendo (anche se interrotta) spegne
// tutte le note e alza il pedale, così nessun programma resta con suoni bloccati.
import CoreMIDI
import Foundation

var client = MIDIClientRef()
MIDIClientCreate("Test KeyLab" as CFString, nil, nil, &client)
var source = MIDIEndpointRef()
let status = MIDISourceCreateWithProtocol(client, "Test KeyLab" as CFString, ._1_0, &source)
guard status == noErr else { print("sorgente non creata: \(status)"); exit(1) }

func send(_ st: UInt8, _ d1: UInt8, _ d2: UInt8) {
    var list = MIDIEventList()
    let packet = MIDIEventListInit(&list, ._1_0)
    var word = UInt32(0x2000_0000) | UInt32(st) << 16 | UInt32(d1) << 8 | UInt32(d2)
    _ = MIDIEventListAdd(&list, MemoryLayout<MIDIEventList>.size, packet, 0, 1, &word)
    MIDIReceivedEventList(source, &list)
}

/// Spegne tutto su tutti i canali: pedale su, note spente
func panic() {
    for ch in 0..<16 {
        let cc = UInt8(0xB0 | ch)
        send(cc, 64, 0); send(cc, 123, 0); send(cc, 120, 0)
        for p in 0..<128 { send(UInt8(0x80 | ch), UInt8(p), 0) }
    }
}
var signalSources: [DispatchSourceSignal] = []
for sig in [SIGINT, SIGTERM, SIGHUP] {
    signal(sig, SIG_IGN)
    let src = DispatchSource.makeSignalSource(signal: sig, queue: .global())
    src.setEventHandler { panic(); Thread.sleep(forTimeInterval: 0.2); exit(0) }
    src.resume()
    signalSources.append(src)
}

let wait = CommandLine.arguments.count > 1 ? Double(CommandLine.arguments[1]) ?? 2 : 2
Thread.sleep(forTimeInterval: wait)

// Frase in 4/4, do maggiore: basso + accordo alla sinistra, melodia alla destra, con un piccolo rallentando
struct Ev { let beat: Double; let dur: Double; let p: UInt8; let v: UInt8 }
var evs: [Ev] = []
let bars: [[UInt8]] = [[48, 55, 64], [45, 52, 60], [41, 48, 57], [43, 50, 59]]
let melody: [[(UInt8, Double)]] = [[(76, 1), (74, 1), (72, 2)], [(72, 1.5), (71, 0.5), (69, 2)], [(69, 1), (72, 1), (77, 2)], [(74, 3), (67, 1)]]
for (b, chord) in bars.enumerated() {
    for (k, p) in chord.enumerated() { evs.append(Ev(beat: Double(b * 4), dur: 3.6, p: p, v: k == 0 ? 72 : 58)) }
    var beat = Double(b * 4)
    for (p, d) in melody[b] { evs.append(Ev(beat: beat, dur: d * 0.95, p: p, v: 80)); beat += d }
}
// tempo: 84 bpm che rallenta verso la fine
func time(_ beat: Double) -> Double {
    var t = 0.0, x = 0.0
    while x < beat { let bpm = 84 - max(0, x - 10) * 3; t += min(0.01, beat - x) * 60 / bpm; x += 0.01 }
    return t
}
var timeline: [(Double, UInt8, UInt8, UInt8)] = []
for e in evs {
    timeline.append((time(e.beat) + Double.random(in: -0.015...0.015), 0x90, e.p, e.v))
    timeline.append((time(e.beat + e.dur), 0x80, e.p, 0))
}
for b in 0..<4 {
    timeline.append((time(Double(b * 4)) + 0.05, 0xB0, 64, 127))
    timeline.append((time(Double(b * 4 + 4)) - 0.04, 0xB0, 64, 0))
}
timeline.sort { $0.0 < $1.0 }
let start = Date()
for (t, st, d1, d2) in timeline {
    let delay = t - Date().timeIntervalSince(start)
    if delay > 0 { Thread.sleep(forTimeInterval: delay) }
    send(st, d1, d2)
}
panic()
print("suonate \(evs.count) note in \(String(format: "%.1f", time(16))) s")
Thread.sleep(forTimeInterval: 1)
