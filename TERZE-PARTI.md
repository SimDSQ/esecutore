# Componenti di terze parti

Esecutore è distribuito con la licenza GPL-3.0 (file `LICENSE`). Include questi componenti, ciascuno con la propria licenza:

| Componente | Dove | Licenza | Testo |
|---|---|---|---|
| [Verovio](https://www.verovio.org) 6.4.1, incisione musicale (RISM Digital Center e contributori) | `web/vendor/verovio/` | LGPL-3.0-only | `web/vendor/verovio/COPYING.LESSER` + `LICENSE`; note in `LICENZA-VEROVIO.txt` |
| Carattere musicale Bravura (Steinberg), incluso in Verovio | dentro `verovio-module.mjs` | SIL Open Font License 1.1 | [scripts.sil.org/OFL](https://openfontlicense.org) |
| [OpenSheetMusicDisplay](https://opensheetmusicdisplay.org) 1.9.0 (PhonicScore), visualizzatore di riserva | `web/vendor/opensheetmusicdisplay.min.js` | BSD-3-Clause | `web/vendor/LICENSE-opensheetmusicdisplay.txt` |
| Caratteri [IBM Plex](https://www.ibm.com/plex/) Sans e Mono (IBM) | `web/fonts/` | SIL Open Font License 1.1 | `web/fonts/OFL-IBM-Plex.txt` |

I file di Verovio non sono modificati e vengono caricati come libreria separata: si possono sostituire con un'altra versione
o con una propria compilazione di Verovio.

Il suono del pianoforte per l'ascolto è la banca di suoni General MIDI di macOS
(`gs_instruments.dls`), letta dal sistema e **non** inclusa in questo progetto.
