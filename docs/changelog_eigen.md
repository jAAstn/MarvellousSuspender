# Eigenes Changelog (changelog_eigen.md)

> **Zweck:** Alle Änderungen, die **wir** (dieser Fork, hier „(3)“ bis „(8)“) seit dem 19.09.2026 vorgenommen
> haben — getrennt vom Upstream-`CHANGELOG.md`, damit sofort klar ist, was von uns stammt und was nicht.
> Die Sektionen (1) und (2) sind ältere Fork-Änderungen aus demselben Zyklus und der Vollständigkeit halber
> mitaufgeführt (Details: [PERSOENLICHE_AENDERUNGEN.md](PERSOENLICHE_AENDERUNGEN.md)).
>
> **Bezugspunkte:**
> - Upstream-Basis: `upstream/master` (Commit `adebe431`, v9.1.0), Manifest **9.1.0.4**
> - Arbeitsbranch: `removing-stuff` (Merge-Ziel `master`, siehe
>   [UPSTREAM_UPDATE.md](UPSTREAM_UPDATE.md))
> - Upstream-`CHANGELOG.md`: unsere Einträge stehen dort zusätzlich gespiegelt am **Dateiende** unter
>   „Fork-Änderungen (jAAstn/MarvellousSuspender)“, nicht im Upstream-`[Unreleased]`.
>
> **Commit-Bezug:** Die älteren Sektionen (3)–(8) verweisen auf Commits vom 19.09.2026. Die Sektionen
> (9)–(10) vom 28.10.2026 tragen ihre Hashes direkt; Sektion (11) wird mit den Code- und Doku-Commits
> dieser Runde abgeschlossen.

---

## [Fork] 2026-12-02 (15) — Performance- und QoL-Welle 9.1.0.4

### Hinzugefügt
- Options-Suche, Status-Deep-Links, globale Auto-Suspend-Pause (60 min im Popup) und
  History-Filter; Custom-Times-Editor meldet verworfene Zeilen und listet im Testdialog die
  passenden Tabs. Tests: `gsOptionsSearch`, `gsStatusLinks`, `gsCustomSuspend.pause`,
  `tgs.autoSuspendPause`, `gsHistoryFilter`, `gsCustomSuspend.customTimesEditor`.

### Geändert
- WebP-Maskottchen (24,2/34,4 KiB statt 199/283 KiB SVG), Session-Snapshot-Cache,
  CSS-Split (`base.css`), Hotkey-Flag als Modulzustand, synchroner beforeunload-Fokus und
  I5-Modulgraph (20 → 14 Module, 488,1 → 219,0 KiB). Tests: `assets.mascotImages`,
  `gsIndexedDb.updateSession`, `suspendedStyles.baseSplit`, `tgs.hotkeyTrigger`,
  `suspendedPage.unloadFocus`, `npm run measure:graph`.

### Behoben
- Fehlende WebP-Quelldateien; History-Migration überspringt Tabs ohne URL
  (`gsHistoryMigration`).

### Verifikation
- `npm test`: **57 Dateien / 668 Tests**, alle grün; `npm run lint:ci` grün (842 Baseline);
  `npx grunt zip` baut `build/zip/tms-9.1.0.4.zip` (1.807.455 B). E2E 42/42.

### Wellen-Checkpoints

Jeder Commit wurde einzeln mit `git checkout <sha>` ausgecheckt und dort mit `npm test` und
`npx grunt zip` geprüft (jeweils Exit 0, sauberer Arbeitsbaum):

| Welle | Commit | Schritte | Tests |
|---|---|---|---|
| 0 – WebP | `ccc7ac06` | 0 | 46 Dateien / 610 Tests |
| 1 – Grundlage | `1dac27c0` | 1–3 | 49 Dateien / 629 Tests |
| 2 – Auffindbarkeit/Hot Paths | `137ded6d` | 4–6 | 54 Dateien / 652 Tests |
| 3 – Pause/History | `a024dc20` | 7–8 | 57 Dateien / 667 Tests |
| 4 – I5 | `a014412b` | 9 | 57 Dateien / 668 Tests |

Der finale 9.1.0.4-Stand hat 57 Dateien / 668 Tests. Schritt 10 bleibt
unimplementiert (Permission-Issue); die fünf Wellen-Commits enthalten nur die Änderungen
iher jeweiligen Schritte.

---

## [Fork] 2026-12-02 (14) — Battery-Unterstützung entfernt

### Entfernt
- **Battery komplett** (`background.js`, `manifest.json`, `offscreen.html`, `js/offscreen.js`,
  `gsStorage.js`, `tgs.js`, `gsTabSuspendManager.js`, `gsUtils.js`, `gsCustomSuspend.js`,
  `popup.js`, `options.html`, `options.js`, `debug.html`, `debug.js`, `img/icons.svg`):
  Offscreen-Dokument, `offscreen`-Permission, `SUSPEND_TIME_ON_BATTERY`,
  `IGNORE_WHEN_CHARGING`, `isCharging()`/`setCharging()`, der Charging-Status im Popup und
  die Power-Source-Zeile im Debug-Page sind weg. Auf einem Desktop ohne Akku gibt es damit
  keinen Pfad mehr, der `charging: true` als dauerhaften Zustand interpretiert und die
  automatische Suspension blockiert oder den AC-Timeout überschreibt. Alte Sync-Werte werden
  ignoriert, weil `getSettingsDefaults()` sie nicht mehr listet.
- **Tests angepasst** (`gsTabSuspendManager.eligibility`, `gsTabSuspendManager.flow`,
  `gsTabSuspendManager.preview`, `tgs.resetAllTimers`, `tgs.promiseLintPaths`,
  `gsStorage.getOption`): Battery-Fälle und `isCharging`-Stubs entfernt; der Batch-Test prüft
  jetzt die Custom-0-Regel gegen den normalen Timeout.

### Doku
- `docs/performance-audit.md`: H9 als entfallen markiert; I4 auf die gemessenen **913 KiB**
  korrigiert; I5 nennt **acht** von `suspended.js` genutzte `tgs`-Symbole und hält fest, dass
  die Stufen 1–2 allein **0 KiB** bringen; die Untergrenze von 8 Modulen / 121,4 KiB gilt
  für einen vollständigen Schnitt, nicht für die Stufen 1–4 (realistisch 9–10 Module /
  ~140–160 KiB).
- `architecture.md`, `DECISIONS.md`, `TESTING.md`, `PERSOENLICHE_AENDERUNGEN.md`,
  `roadmap.md`: Battery-Erwähnungen und Statuslisten bereinigt.

### Verifikation
- `npm test`: **45 Dateien / 602 Tests**, alle grün.
- E2E: **42/42** in Chrome for Testing 157.
- `npm run lint:ci` grün; `npx grunt zip` baut `build/zip/tms-9.1.0.3.zip`.

---

## [Fork] 2026-12-02 (13) — Reload-History und Hot-Path-Welle 3

### Behoben
- **History beim Reload-Unsuspend** (`c68a8110`): Der neueste Original-URL-Visit wird beim
  Suspend im Tab-State festgehalten und nach `chrome.tabs.update` gezielt per `deleteRange`
  entfernt; alte Zustände fallen auf den neuesten Visit zurück. Der neue E2E-Test
  (`1f28386a`) prüft Suspend → Reload → Unsuspend und beobachtet den Platzhalter-Eintrag per
  `onVisited` + `getVisits`, bevor der Cleanup ihn entfernt.

### Geändert
- **H4 – Timer-Sweep** (`tgs.js`): Charging, Fokusfenster, Fokus-Map und die relevanten
  Optionen werden einmal pro Sweep gelesen statt pro Tab; der Einzelpfad bleibt unverändert.
  Die Schutzsemantik liegt jetzt in `gsUtils.isProtectedActiveTab()` (optionaler Snapshot),
  damit Einzel- und Sammelpfad nicht auseinanderlaufen. Test: `tests/tgs.resetAllTimers.test.js`
  (Read-Zahl plus Fokus-/Aktiv-Schutz, Battery-Timeout und Custom-0).
- **H6 – Browser-URL-Regex** (`gsUtils.js`): Default-Schema ist eine Modul-Konstante, das
  `://extensions/shortcuts`-Suffix wird einmal kompiliert; `.test()` statt `.match()`.
- **H8 – App-Fenster-Cache** (`gsUtils.js`, `background.js`): Der Fenstertyp wird pro Window
  gecacht und bei `windows.onRemoved` invalidiert; Fehlschläge werden nicht gecacht. Eine
  Generationsnummer verhindert, dass ein spätes `chrome.windows.get()` den Typ nach dem Remove
  wieder einträgt. Der Cache ist nur im Service Worker aktiv; Seitenkontexte (Options, Backup,
  Popup) cachen nicht, weil sie keinen `windows.onRemoved`-Listener haben. Tests:
  `tests/gsUtils.hotpathCaches.test.js`, `tests/background.externalMessage.test.js`.
- **QoL – Custom-0 im Popup** (`popup.js`, `gsCustomSuspend.js`): Eine URL-Regel `0` hängt
  ` (custom)` an „Automatic tab suspension disabled.“; die globale Never-Einstellung bleibt
  unmarkiert. Tests: `tests/gsCustomSuspend.popupDetail.test.js`.
- **Lint-Gate** (`eslint.config.mjs`, `lint-baseline.json`): `tests/e2e/.tools` wird ignoriert;
  Baseline auf 849 Einträge aktualisiert, `npm run lint:ci` wieder grün.
- **Doku-Refresh:** Roadmap, Architektur, Kontext, Testing, Performance-Audit, Katalog und
  README auf Branch/Manifest/Testzahlen gezogen.

### Verifikation
- `npm test`: **45 Dateien / 612 Tests**, alle grün.
- E2E: **42/42** in Chrome for Testing 157.
- `npm run lint:ci`: grün; `npx grunt zip`: `build/zip/tms-9.1.0.3.zip`.

---

## [Fork] 2026-11-09 (12) — Neuaufbau auf Upstream 9.1.0

### Geändert
- **Sauberer Neuaufbau statt manuellem Merge:** `eigen-9.1.0-neu` wurde von `upstream/master`
  (`e71b4ba9`, v9.1.0) angelegt und der persönliche Stand `7aeb8e45..eigen-+-mast` als
  3-Wege-Patch angewendet. Die 9.1.0-Release- und Security-Commits sind damit vollständig
  enthalten; der alte Branch war als `backup/vor-neuaufbau-9.1.0.2` gesichert und existiert
  heute nur noch in der Git-Historie.
- **Konflikte bewusst gelöst:** Upstream-Struktur gewinnt, Fork-Hooks bleiben erhalten.
  Nicht übernommen wurden die nicht gemergte Missing-Tabs-Funktion (#455), der Tab-Health-Flag
  (#551 ist upstream; der Hook ist inzwischen wieder aktiv, siehe Katalog §7), die alten
  `style.css`-Hacks, `fr-FR` und die Security-Helfer, die 9.1.0 selbst mitbringt.
- **BOM entfernt:** `src/_locales/en/messages.json` begann mit `EF BB BF`; das ist eine
  plausible Ursache für den Chrome-Ladefehler des alten Stamms.
- **Sichere Ausgabe:** Popup-Zeitdetail läuft über `textContent` und ein echtes
  `statusTimeDetail`-Span; `cleanUrl()` in `suspended.js` ist wiederhergestellt;
  `options.js` nutzt `replaceChildren()` statt `innerHTML = ''`.
- **Doku und Tests:** Hook-Zahlen auf 37/39 korrigiert, Testzahlen auf 28 Dateien/496 Tests,
  Lint-Baseline auf 857 Einträge neu erzeugt, E2E 39/39 in Chrome for Testing 157.

### Bekannt / akzeptiert
- `npm run check-locales` bleibt rot, weil die 11 Fork-Keys in 15 Locales auf den Crowdin-Sync
  warten (dokumentiert, nicht blockierend).
- `npm run lint` bleibt mit 128 Errors/756 Warnungen als Upstream-Backlog rot;
  `npm run lint:ci` ist grün.

---
## [Fork] 2026-10-28 (11) — URL-Anzeige, Session-Titel, Issue, Doku-Refresh

### Geändert
- **`suspended.js setUrl()`** schreibt die gekürzte Original-URL mit `textContent` statt `innerHTML`.
  Die Kürzung ist als `gsUtils.cleanUrlForDisplay()` herausgezogen und mit 15 Fällen in
  `tests/gsUtils.cleanUrl.test.js` abgedeckt (Scheme, Query, Fragment, Port, Trailing Slash, leere
  Eingabe, Markup-Zeichen bleiben Text). Schutz gegen Markup-Injection aus dem frei wählbaren
  `uri`-Hash; siehe [ISSUE-innerhtml.md](ISSUE-innerhtml.md).
- **`suspended.js` Titel-Anzeige** läuft über `gsUtils.setSuspendedPageTitle()` und
  `textContent`; der `htmlEncode`-Block in `initTab()` ist entfernt. Ein Titel mit `<` bleibt
  literal `<` (nicht `&lt;`). Test: `tests/gsUtils.suspendedTitle.test.js` (4 Fälle).
- **`historyItems.js` Session-Titel** baut den Namen jetzt als Textknoten und die Zählerzeile
  als echtes `<small>`-Element, statt beides als Template-String durch `innerHTML` zu schicken.
  Das geschützte Leerzeichen ist ein echtes `\u00A0`, nicht `&nbsp;`. Test:
  `tests/historyItems.sessionTitle.test.js` mit minimalem DOM-Double (5 Fälle: Plural,
  Singular, Markup im Namen, Entity bleibt Text, Label ohne Markup).
- **`suspended.js setReason()`** schreibt den Suspend-Grund (Locale-String aus Crowdin) über
  `gsUtils.setSuspendedPageReason()` und `textContent`. Test:
  `tests/gsUtils.suspendedReason.test.js` (4 Fälle).
- **`historyItems.createEl()`** setzt seinen Text per `textContent` statt
  `innerHTML = gsUtils.htmlEncode(text)`; damit ist der letzte encodierende Pfad der
  History-Seite weg. Der Session-Test lässt `innerHTML` werfen.
- **`docs/ISSUE-innerhtml.md`** neu: verbleibende `innerHTML`-Datenpfade mit Datenquelle,
  Erreichbarkeit, CSP-Wirkung, Priorität und Fix-Reihenfolge. Bewusst kein öffentliches GitHub-Issue
  (`SECURITY.md`).
- **`docs/` komplett auf 9.1.0.1 gezogen**: Architektur (SnapDOM, Precapture, IndexedDB v5,
  Settings-Cache, Test-Suite), Hook-Zahlen (40 außerhalb des Moduls), Test-/Lint-Realität,
  Branch- und Upstream-Basis, Roadmap und Performance-Audit.
- **`.gitignore`-Konfliktmarker aufgelöst** (Fund bei der Doku-Prüfung): Der Merge hatte
  `<<<<<<<`/`=======`/`>>>>>>>` hinterlassen, dadurch war `docs/` trotz `!/docs` ignoriert und
  `docs/ISSUE-innerhtml.md` wäre nie versioniert worden. Jetzt: Upstream-Ignores übernommen,
  `!/docs` am Dateiende aktiv.

### Bekannt / akzeptiert
- `npm test`: 513/514 grün; offen bleibt die dokumentierte Numeric-0-Oddity.
- `npm run lint:ci` ist rot, weil einige neuere Testzeilen nicht in der 1.061er-Baseline stehen.
- Kein Browser-Handtest in dieser Runde (kein Chrome auf dem Dev-Rechner).

---

## [Fork] 2026-10-28 (10) — Tab-Strip-Menü zurück, CHANGELOG entwirrt

### Behoben
- **Tab-Strip-Kontextmenü wieder aktiv** (`f95d6b11`): `d8ec67d3` hatte den Block auskommentiert,
  weil der Stand davor doppelte `const tabStripItems`-/`let lastCreate`-Deklarationen enthielt und
  nicht mehr parste. Wiederhergestellt wurde nicht der Kommentarblock, sondern die letzte valide
  Struktur aus `97436179`: 16 Einträge, Erzeugung aktiv, Fortführung der `lastCreate`-Kette,
  Chrome-<150-Guard per `try/catch` um den ersten Eintrag. Alle 12 Kontextmenü-Tests grün.
- **`CHANGELOG.md`** (`f6434a7f`): Merge-Konfliktmarker entfernt. Zwei der drei eingeschobenen
  Einträge („What’s new“-Modal, Debug-Reset) standen bereits unter 9.0.3 — Duplikate, keine neuen
  Features. Der Missing-Tabs-Eintrag (#455) steht jetzt unter 9.1.0/`Added`; Performance und
  Kontextmenü sind unter `Changed`/`Fixed` ergänzt.

---

## [Fork] 2026-10-28 (9) — Performance-Pass

### Geändert
- **`1cd52c41` – `perf: cut repeated settings reads on tab checks`** (14 Dateien): Caches für
  Listen-Splits und Regex-Kompilierung, Hash-Parsing einmal statt viermal, `getOption()` ohne
  `structuredClone` des ganzen Settings-Objekts, parallele unabhängige Options-/Schutz-Reads in
  `tgs.js` und `gsTabSuspendManager.js`, `isCharging()` einmal pro Prüfung, 10er-Blöcke beim
  Timer-Reset aller Tabs, SnapDOM-Canvas-Sampling 32×32, Session-ID/Device-ID/Favicon-Reads
  memoisiert bzw. parallel, rAF-gebündelter Scroll-Handler in `options.js`.
- **`tests/setup/chrome-stub.js`**: `chrome.history` ergänzt, damit die neuen History-Pfade
  überhaupt importierbar sind.
- Neue Tests: `tests/gsUtils.lookupCaches.test.js`, `tests/gsStorage.getOption.test.js`.

---

## [Fork] 2026-09-19 (8) — Dokumentation

### Hinzugefügt
- **`docs/changelog_eigen.md` (diese Datei)** als separater, gebündelter Verlauf unserer eigenen Änderungen —
  getrennt vom Upstream-Verlauf, damit bei jedem Upstream-Merge oder -Blick sofort trennbar ist, was wem gehört.

### Geändert
- **`[FORK]`-Marker-Nachzug für bereits committete Fix-Hooks** (`tgs.js`: `isTabStripContextSupported()` +
  `buildContextMenu()`-Gating; `background.js`: `externalMessageRequestListener`): die beiden älteren Fix-Commits
  (`65ae5988`, `273b44cb`) waren vor der Konvention entstanden und trugen keine Marker — damit hätte
  `grep -rn "\[FORK\]" src` (die Merge-Checkliste, siehe [UPSTREAM_UPDATE.md](UPSTREAM_UPDATE.md)) die Stellen
  übersehen. Nachgezogen; wegen Datei-Überlappung mit dem Executor-Refactor im selben Commit eingecheckt
  (Commit-Tabelle unten). Die Marker-Anzahl (jetzt 30) ist in [PERSOENLICHE_AENDERUNGEN.md](PERSOENLICHE_AENDERUNGEN.md)
  und den Pflicht-Checks nachgeführt.
- `CHANGELOG.md`: unsere zwei versehentlich im Upstream-`[Unreleased]`-Block gelandeten Einträge (CI,
  Promise-Executor) sind in den Fork-Abschnitt am **Dateiende** umgezogen (Konvention laut ADR-005: Fork-Einträge
  niemals im Upstream-Block, da dort jeder Upstream-Merge konfligiert). Ein Verweistext am Block-Ende erklärt,
  wo die Fork-Ergänzungen stehen.
- `docs/DECISIONS.md`: ADR-008 (Chromium-Fähigkeitsprobe statt User-Agent-Sniffing), ADR-009 (detached-IIFE-Muster
  für Message-Listener) neu; ADR-007 („kein CI“) durch die CI-Einführung **ersetzt** — bleibt zur Historie
  erhalten, ist aber mit (7) obsolet geworden.
- `docs/TESTING.md`: Lint-Sektion von „ad-hoc-Dateiliste“ auf die neue Baseline-Mechanik (`npm run lint:ci` /
  `npm run lint:baseline`) umgestellt; neue manuelle Checklisten-Punkte für Tab-Strip-Kontextmenü (Brave < 150
  und Chromium 150+) und externen Message-Listener ergänzt.
- `docs/roadmap.md`: erledigte Punkte (CI, Promise-Executoren) abgehakt; neue offene Punkte aus der
  Optimierungs-Analyse aufgenommen (Probe-Memoisierung, `externally_connectable`, Unit-Tests für die Queue).
- `docs/PERSOENLICHE_AENDERUNGEN.md`: Sektionen 10–12 (Tab-Strip-Probe, Listener-Fix, CI/Baseline) ergänzt.
- `docs/README.md`: `changelog_eigen.md` in den Index aufgenommen.

---

## [Fork] 2026-09-19 (7) — CI & Lint-Baseline

### Hinzugefügt
- **GitHub-Actions-Workflow** (`.github/workflows/ci.yml`): Lint-Gate bei jedem Push und jeder PR
  (`npm run lint:ci`), `npm run check-locales` non-blocking mit `continue-on-error` (bis der Crowdin-Sync die
  16 pending Locales liefert — Umschalten auf hart dokumentiert im Workflow-Kommentar).
- **Lint-Baseline-Mechanik** (`scripts/lint-baseline.js`, `lint-baseline.json`, npm-Scripts `lint:ci`/`lint:baseline`):
  friert die ~1.060 Bestandsverstöße als `file:line:rule`-Keys ein. `--check` (CI) scheitert nur an Verstößen,
  die eine Änderung **neu** einführt; `--update` regeneriert die Baseline (Absicht: Backlog inkrementell
  abbauen, verschwundene Einträge schrumpfen beim nächsten `--update`-Lauf).

### Geändert
- `eslint.config.mjs`: `eslint-plugin-promise` (`flat/recommended`) aktiviert, kuratiert — die Callback-Mixing-
  und await-to-Regeln bleiben aus (die `chrome.*`-APIs sind callback-basiert), die echten Promise-Vertragsregeln
  (`always-return`, `catch-or-return`, `param-names`, `no-return-in-finally`, `valid-params`) greifen auf
  neuem Code. **Fund dabei:** `no-async-promise-executor` ist **keine** Plugin-Regel, sondern eine Core-ESLint-
  Regel — die erste Config-Version scheiterte daran; jetzt explizit auf `error` mit Kommentar dokumentiert.
- `package.json`: `lint:ci` / `lint:baseline` Scripts.

### Bekannt / akzeptiert
- Die Baseline enthält auch die ~110 Befunde, die die Promise-Preset-Regeln auf Legacy-Code werfen — eingefroren
  wie der Rest. Neuer Code misst sich daran.
- `check-locales` bleibt im CI non-blocking, bis der Crowdin-Sync die 16 pending Locales nachzieht.

---

## [Fork] 2026-09-19 (6) — Promise-Executoren (12 Stellen in 8 Dateien)

### Behoben
- **`new Promise(async (resolve, reject) => …)`-Antipattern eliminiert** (`background.js`, `gsChrome.js`,
  `gsFavicon.js`, `gsSession.js`, `gsTabSuspendManager.js` ×2, `gsUtils.js` ×3, `suspended.js`, `tgs.js` ×2):
  ein async-Executor kann das äußere Promise per `throw` **nie** settle'n — der Fehler versickert im
  verworfenen Executor-Promise, alles Wartende hängt ewig. Jede Stelle ist jetzt eine `async function`, deren
  Rejection der Aufrufer bereits behandelt (verifiziert: `gsTabQueue` fängt Executor-Fehler über
  `Promise.resolve().then(executorFn).catch(exceptionFn)`), bzw. ein synchroner Executor, der per Callback
  settle't — der `calculateTabStatus`-Wrapper in `tgs.js` blieb bewusst synchron, weil das callback-basierte
  Subjekt **keinen** Rückgabewert liefert (ein `(s) => s`-Rewrite hätte `undefined` geliefert).
- Erfolgspfade unverändert; einziger beobachtbarer Unterschied: ein echter Fehler führt jetzt zu einer
  Rejection statt ewigem Schweigen. Die Core-Regel `no-async-promise-executor` ist jetzt `error`, damit das
  Muster nicht zurückkommt.

---

## [Fork] 2026-09-19 (5) — Externer Message-Kanal

### Behoben
- **`externalMessageRequestListener` antwortete nie auf `await`-Pfaden** (`background.js`, Commit `273b44cb`):
  die Funktion war `async` und rief `sendResponse()` nach `await`-Punkten (`gsChrome.tabsGet`, `tgs.unsuspendTab`)
  auf. Chrome hält den Message-Kanal aber nur offen, wenn der Listener **synchron** `true` zurückgibt — ein
  zurückgegebenes Promise wird ignoriert, der Kanal schloss sofort, und jede Antwort nach dem ersten `await`
  ging still verloren (externe Caller warteten bis zum Timeout). Umgestellt auf das Muster des internen
  `messageRequestListener`: synchroner Listener mit `return true`, gesamte Async-Arbeit in einer detached IIFE,
  ergänzender `catch`, damit auch eine Exception dem Sender eine (leere) Antwort liefert statt ewigem Hängen.
  Nebenbei bereinigt: `sendResponse('Error: …', x)` übergab zwei Argumente (das zweite wird von Chrome
  verworfen) und ist jetzt korrekte Template-Literal-Konkatenation; das unerreichbare `return true` im
  async-Body entfiel, der Durchfall-Pfad antwortet jetzt mit `sendResponse()` statt gar nicht.

---

## [Fork] 2026-09-19 (4) — Tab-Strip-Kontextmenü auf alten Chromium-Versionen

### Behoben
- **Extension-Kontextmenü erschien auf Chromium < 150 gar nicht** (`tgs.js`, Commit `65ae5988`): der
  `tab`-Context-Typ für `chrome.contextMenus` (Tab-Leiste rechtsklick) ist eine Chromium-150-API
  ([PSA der Chromium-Extensions-Gruppe](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/RReE8dtY4Ok/m/hOQaYDNYAwAJ)).
  Auf älteren Engines (z. B. Brave 1.84 / Chromium 142) warf jeder der 17 `tab_*`-`create()`-Aufrufe einen
  TypeError und brach den kompletten Menü-Aufbau ab — auch das normale Seiten-Kontextmenü fehlte
  (Uncaught-in-promise-Fehler im `brave://extensions`-Errors-Tab, Screenshot-Report).
  `buildContextMenu()` fragt jetzt vorab per Wegwerf-Probe-Item (`tab_context_support_probe`, unsichtbar,
  `contexts: ['tab']`) die Unterstützung ab (`isTabStripContextSupported()`): deckt sowohl den **synchronen**
  TypeError (Argument-Check vor dem IPC-Versand → `try/catch`) als auch den **asynchronen**
  `runtime.lastError`-Pfad ab; das Probe-Item wird wieder entfernt, das Ergebnis entscheidet, ob die
  Tab-Strip-Sektion registriert wird. Auf Chromium 149+ (API nimmt Registrierung an, UI-Rendering noch nicht
  shipped) erscheinen die Items automatisch, sobald der Browser das Feature ausrollt — `onInstalled` feuert
  auch bei Browser-Updates, kein Extension-Update nötig.

### Bekannt / akzeptiert
- Das Probe-Ergebnis ist nicht memoisiert — der Probe läuft bei jedem Rebuild (Installation, Extension-Update,
  jede Änderung der Kontextmenü-Einstellung). Die Unterstützung ist pro Browser-Prozess konstant, eine
  Modul-Variable würde den IPC-Round-Trip sparen und nebenbei ein kleines Doppel-Registrierungs-Race
  entschärfen. Offen in [roadmap.md](roadmap.md) (🟡).

---

## [Fork] 2026-09-19 (3) — Unfälle unterwegs (fürs Protokoll)

### Behoben
- **Baseline-Skript-Null-Dereferenz**: die erste Version von `scripts/lint-baseline.js` berechnete
  `newViolations`/`resolved` vor dem `--update`-Early-Return — bei `--update` wäre `null.has(k)` gecrasht.
  Behoben, bevor die Baseline erzeugt wurde.
- **Zwischenzeitliche ESLint-Verstöße durch eigene Konkatenation**: bei der Listener-Umstellung erzeugten
  `+`-Konkatenationen zwei neue `prefer-template`-Warnungen — korrigiert, Baseline (0 Errors / 1 Warning)
  wiederhergestellt, bevor committet wurde.

### Entdeckt (nicht behoben, upgestreamt auf die Roadmap)
- `write_todos`-Loop-Falle im Verlauf: dasselbe unveränderte Todo-Liste wiederholt ohne Fortschritt —
  Reihenfolge der eigentlichen Arbeit unbeeinträchtigt, aber dokumentiert als Verhaltensnotiz.
- `git status`-Missverständnis: die two „getrennten Commits“-Anfrage war bereits zur Hälfte erledigt
  (Tab-Strip-Fix war schon als `65ae5988` eingecheckt) — ein leerer zweiter Commit wäre falsch gewesen.

---

## Übersicht der Commits dieser Session

| # | Commit | Inhalt |
|---|---|---|
| (9) | `1cd52c41` — *perf: cut repeated settings reads on tab checks* | 14 Dateien inkl. Tests/Stub |
| (10) | `f95d6b11` — *fix(context-menu): restore the tab strip menu* | `tgs.js` |
| (10) | `f6434a7f` — *docs(changelog): resolve 9.1.0 conflict and log this cycle* | `CHANGELOG.md` |
| (11) | *(offen)* — URL-Anzeige + Issue + Doku-Refresh | `suspended.js`, `gsUtils.js`, neuer Test, `docs/` |
| (4) | `65ae5988` — *Probe 'tab' context before registering menu* | `tgs.js` + `CHANGELOG.md` (vom Nutzer committet, Copilot-Co-Author) |
| (5) | `273b44cb` — *fix(fork): reply reliably on the external message channel* | `background.js` |
| (6) | *refactor(fork): replace async promise executors with settled-safe functions* | 8 Dateien in `src/js` (inkl. `[FORK]`-Marker-Nachzug für (4)/(5) — liegt in denselben Dateien) |
| (7) | *ci(fork): add lint-baseline gate and enable eslint-plugin-promise* | `eslint.config.mjs`, `package.json`, `scripts/lint-baseline.js`, `lint-baseline.json`, `.github/workflows/ci.yml` |
| (8) | *docs(fork): session docs, changelog_eigen, CHANGELOG fork-section restructure* | `docs/*`, `CHANGELOG.md` |
