# Esecutore

**Quaderno di idee musicali per Mac.** Suoni sulla tastiera MIDI ed Esecutore registra ogni idea da solo, la mette in archivio
e la trascrive sul pentagramma **come la scriverebbe un copista**, anche se suoni con molto rubato: è la griglia del tempo che segue te,
non il contrario. Poi la apri in Dorico (o la esporti in MusicXML e MIDI) e la finisci lì.

*English: Esecutore is a lightweight macOS menu-bar app for composers and pianists. It captures every musical idea you play on a MIDI
keyboard, keeps a searchable archive, and engraves a clean, "copyist-style" score with an elastic tempo map that follows your rubato.
Scores are engraved with Verovio and open in Dorico, MuseScore or Sibelius via MusicXML.*

[![Test](https://github.com/SimDSQ/esecutore/actions/workflows/test.yml/badge.svg)](https://github.com/SimDSQ/esecutore/actions/workflows/test.yml)
![macOS 13+](https://img.shields.io/badge/macOS-13%2B-black)
![Licenza GPL-3.0](https://img.shields.io/badge/licenza-GPL--3.0-black)

![Il quaderno di Esecutore con lo spartito di un valzer di prova](docs/quaderno.png)

## Cosa fa

- **Cattura automatica.** L'idea inizia alla prima nota e si salva da sola dopo qualche secondo di silenzio (tasti e pedale rilasciati).
  Una **notifica** chiede subito "Salva" o "Non salvare" (che la sposta nel Cestino); se non rispondi, resta salvata.
  Vive nella **barra dei menu**: circa 13 MB di memoria e 0% di CPU a riposo.
- **Il tempo segue te.** I battiti vengono trovati da soli; puoi batterli a mano (*Batti il tempo*) o trascinarli sulla griglia.
- **Scrittura da copista.** Ritmi semplici e coerenti, melodia e basso allineati, un solo tempo, dinamiche di frase, "con Ped." una volta.
  Il rubato lo fa chi suona, non chi scrive. Se vuoi ogni sfumatura c'è *Scrittura fedele all'esecuzione*.
  - andatura ternaria riconosciuta: 6/8 · 9/8 · 12/8 (sei note per movimento diventano semicrome, non sestine);
  - passaggi veloci in semicrome, biscrome e semibiscrome, sempre note in fila e mai accordi;
  - due o quattro note in un movimento composto scritte puntate; note suonate a distanze uguali restano uguali sulla carta;
  - **due voci nello stesso pentagramma** dove tieni una nota col dito mentre il resto della mano si muove;
  - arpeggiati e acciaccature riconosciuti con soglie calibrate su come suoni;
  - alterazioni come in una partitura stampata.
- **Spartito inciso con [Verovio](https://www.verovio.org)** nel carattere Bravura (lo stesso di Dorico): durante l'ascolto la nota che suona
  si accende, e un clic su una nota fa ripartire l'ascolto da lì.
- **Modifichi quello che hai suonato**: nella griglia, *Battiti | Note* → sposta, allunga, aggiungi, togli le note (con annulla).
- **Dorico in un clic**: *Apri in Dorico* crea il MusicXML e lo apre; oppure esporta MusicXML o MIDI.
- Mentre usi Dorico, MuseScore o un DAW la registrazione va in pausa da sola, così l'inserimento note non diventa un'idea.

## Installazione

1. Scarica `Esecutore-macOS.zip` dall'ultima [versione pubblicata](https://github.com/SimDSQ/esecutore/releases/latest) e aprilo.
2. Sposta **Esecutore.app** nella cartella Applicazioni.
3. **La prima volta macOS la blocca**, perché l'app non è ancora firmata da uno sviluppatore Apple: compare
   "Esecutore non è stata aperta". Premi **Fine** (non "Sposta nel Cestino"), poi apri **Impostazioni di Sistema → Privacy e sicurezza**,
   scorri fino alla sezione *Sicurezza* e accanto a "Esecutore è stata bloccata…" premi **Apri comunque**; conferma con password o Touch ID.
   Basta farlo una volta. (Su macOS 13 e 14 funziona anche clic destro sull'app → Apri.)
   In alternativa, nel Terminale: `xattr -dr com.apple.quarantine /Applications/Esecutore.app`
4. Collega la tastiera MIDI (per esempio via USB): la notina nella barra dei menu indica che Esecutore è in ascolto.

Serve macOS 13 o successivo su Mac con chip Apple (M1 e seguenti).

## Come si usa

- **Suona.** Mentre registra, la notina diventa un pallino rosso; quando salva, una spunta.
- **Salva o Non salvare.** Alla fine di ogni idea una notifica chiede se tenerla: *Non salvare* la sposta nel Cestino, un clic sulla notifica
  la apre nel quaderno, e se non rispondi resta salvata. La prima volta macOS chiede il permesso per le notifiche: *Consenti*.
  Per avere i pulsanti sempre in vista: Impostazioni di Sistema → Notifiche → Esecutore → stile **Avvisi**.
  Si spegne in Impostazioni (*Chiedi se salvare ogni idea*); con *Salva adesso* non chiede nulla.
- **Menu della notina**: idee recenti (ascolta, apri, *Apri in Dorico*, mostra nel Finder, sposta nel Cestino), *Salva adesso*,
  *Ascolta mentre suoni* (per tastiere senza suoni propri), *Registra automaticamente*, impostazioni.
- **Il quaderno** (*Apri il quaderno…*, oppure apri Esecutore da Spotlight): lo spartito al centro, come una pagina stampata.
  - **Idee ▾** (in alto a sinistra): l'archivio, con ricerca, *Cerca suonando*, preferite, tag, *Seleziona* per eliminarne più d'una.
  - La **barretta nera** in basso: ascolta e ferma (anche con la barra spaziatrice), velocità, *Batti il tempo*,
    *Griglia* (la tua esecuzione con i battiti da trascinare; tasto G), annulla e ripeti (⌘Z).
  - Nella **Griglia**, *Battiti | Note*. Con *Note*: clic sceglie una nota (⇧ per aggiungerne, trascina sul vuoto per sceglierne tante),
    trascinala per spostarla (si aggancia a righi e spazi della tonalità), trascina la fine per allungarla, doppio clic ne aggiunge una,
    ⌫ toglie, ↑↓ semitono, ⌥↑↓ ottava, ←→ sposta di poco, ⌘Z annulla.
  - *Automatico* (nella Griglia) fa ricalcolare battiti, metro e anacrusi.
  - **…** (in alto a destra): esporta MusicXML o MIDI, preferita, *Dividi nel punto segnato*, *Salva adesso*, impostazioni, *Sposta nel Cestino*.
- ⌘Q nel quaderno chiude solo la finestra: Esecutore resta in ascolto. Per uscire davvero: menu della notina › *Esci*.

**Dove stanno le idee:** `~/Musica/Esecutore/Idee/` (un file per idea, sul disco interno) e `~/Musica/Esecutore/Per Dorico/`
(i MusicXML creati con *Apri in Dorico*). Le idee eliminate finiscono nel Cestino.

## Come è fatto

- `mac/App` — l'app nella barra dei menu in Swift: CoreMIDI, registrazione, archivio, ascolto (AVAudioEngine con i suoni General MIDI di macOS).
  Non carica mai WebKit, per restare leggera.
- `mac/Quaderno` — la finestra del quaderno, un processo separato (WKWebView) che restituisce tutta la memoria quando la chiudi.
  `mac/Shared` — archivio e comunicazione tra i due processi.
- `web/` — l'interfaccia del quaderno e il **motore musicale** in JavaScript, senza dipendenze:
  `tempo.js` (battiti, metro, andatura), `quantize.js` (il copista), `ornaments.js`, `musicxml.js`, `midifile.js`, `engine.js`.
  L'app per Mac esegue lo stesso motore con JavaScriptCore (`tools/build-engine.mjs` lo impacchetta in un file solo).
- `web/vendor/` — Verovio (incisione) e OpenSheetMusicDisplay (riserva), file non modificati. `web/fonts/` — IBM Plex.

## Sviluppo

Servono gli Strumenti da riga di comando di Xcode e Node.js 20 o successivo.

```bash
npm test                 # i test del motore musicale
mac/build.sh             # compila build/Esecutore.app
mac/build.sh --install   # la installa in /Applicazioni e la avvia
npm start                # versione per browser su http://localhost:5173 (base per il tablet)
```

I test (`tests/`) usano esecuzioni sintetiche di cui si conosce il ritmo inteso: valzer con rubato, andatura ternaria, passaggi
veloci fino alle semibiscrome, due voci, arpeggiati e acciaccature, il pacchetto del motore per l'app. GitHub li ripete a ogni modifica;
con un'etichetta di versione (`v0.2.0` …) compila anche l'app per Mac e la allega alla versione pubblicata.

Per provare l'app senza toccare il tuo archivio: `build/Esecutore.app/Contents/MacOS/Esecutore --data <cartella> --mute`
(archivio separato, audio muto).

## Licenza

Esecutore è software libero: puoi ridistribuirlo e modificarlo secondo i termini della
[GNU General Public License](LICENSE), versione 3 o (a tua scelta) successiva.
Include componenti di terze parti con le loro licenze, elencati in [TERZE-PARTI.md](TERZE-PARTI.md):
Verovio (LGPL-3.0), il carattere Bravura e i caratteri IBM Plex (SIL OFL 1.1), OpenSheetMusicDisplay (BSD-3-Clause).
