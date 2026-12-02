# Performance-Audit & Optimierungspotenzial

> **Stand:** 02.12.2026 · Manifest 9.1.0.4 · Branch `removing-stuff`
> Grundlage: Code-Analyse plus lokale Mikrobenchmarks der Cache-Pfade, seit 01.12.2026 auch ein
> kleiner Chromium-Messlauf für H1/I3 (**N**). **Kein** Profiling der ganzen Extension: die Zahlen
> gelten für den genannten Arbeitsschritt, nicht als Laufzeitversprechen für jeden Rechner.
>
> **Nachtrag 02.12.2026 (9.1.0.4):** Wellen 0–3 sind vollständig, Welle 4 (I5) ist
> teilweise umgesetzt. Neu erledigt: I1 (WebP),
> J1 (Snapshot-Cache), I3 (CSS-Split), H7 (Hotkey-Flag), K4/K5 (History/beforeunload) und
> I5 (Modulgraph: 20 → 14 Module, 488,1 → 219,0 KiB). I4 bleibt offen (Legacy-Bildsatz),
> der Rest von I5 (weitere `gsUtils`/`gsFavicon`-Auflösung) ist als Folgeschritt dokumentiert.
> H9 entfällt: Die Battery-Unterstützung wurde entfernt. Schritt 10 (Idle-Suspend) ist bewusst
> **nicht** umgesetzt, weil die neue `idle`-Permission laut CONTRIBUTING.md ein Issue braucht.
> `npm test` 668/668 (57 Dateien), E2E 42/42, `npm run lint:ci` grün (842 Baseline-Einträge),
> `npx grunt zip` baut `tms-9.1.0.4.zip` (1,81 MB statt 2,41 MB).
>
> **Nachtrag 01.12.2026:** zweiter vollständiger Durchgang über `src/js` und die Assets
> (Abschnitte **H–M**). Damals: 591/591 Tests, 43 Dateien.
> Die Abschnitte H–K sind Befunde aus diesem Durchgang; J ergänzt D, L listet Feature-Ideen,
> M hält fest, was bewusst unverändert bleibt.

Legende: **Wo umsetzen?** · 🅵 im Fork (konfliktarm) · 🅄 upstream als PR vorschlagen · ⛔ nicht anfassen

---

## A. Settings-Zugriff ohne Cache — **erledigt (09.11.2026)**

**Befund (alt):** `gsStorage.getOption(key)` → `getSettings()` → `readSettings()` →
`chrome.storage.local.get('gsSettings')`. Jeder Options-Zugriff war ein voller asynchroner
Storage-Read plus Default-Backfill **und** ein `structuredClone` des ganzen Objekts. In
`calculateTabStatus()`, `resetAutoSuspendTimerForTab()` und `checkTabEligibilityForSuspension()`
summierte sich das auf zweistellig viele Reads pro Tab-Wechsel.

**Umgesetzt:**
- `settingsPromise` in `gsStorage.js` teilt den geladenen Zustand pro Kontext.
  `chrome.storage.onChanged` (Key `gsSettings`) setzt ihn auf `null`.
- `getOption()` liest direkt aus dem Cache; nur echte Objektwerte werden geklont, damit kein
  Aufrufer den Cache mutiert. `getSettings()` behält seinen Klon für mutierende Aufrufer.
- Unabhängige Options-/Schutz-Prüfungen laufen per `Promise.all` parallel, ohne die
  Auswertungsreihenfolge (und damit den gemeldeten Status) zu ändern.
- `gsUtils` cacht Listen-Splits, kompilierte Regexe, den zuletzt geparsten URL-Hash und die
  Chrome-Version.

**Was bleibt:** Der Cache ist pro Kontext; Popup und Service Worker lesen weiterhin getrennt.
Das ist Absicht (Chrome bleibt Quelle der Wahrheit, ADR-012). Ein kontextübergreifender Cache
wäre ein Konsistenzrisiko ohne klaren Gewinn.

---

## B. Startup mit vielen suspendierten Tabs

**Befund:** Beim Browserstart feuert `onUpdated(status='complete')` für jeden suspendierten Tab →
`handleSuspendedTabStateChanged` → `initialiseSuspendedTab` (Concurrency-Limit 5) →
`suspended.js initTab()` mit IndexedDB-Reads (Favicon-Cache, Preview) pro Tab.

- 🅵 Der Fork löscht zusätzlich `chrome.history.deleteUrl(tab.url)` pro Tab. Ein einzelner,
  nicht blockierender API-Call; bei 200 Tabs 200 History-Deletes beim Start. Unkritisch, aber
  im SW-Log sichtbar. **Option:** Retry nur für Tabs, die in dieser Session frisch suspendiert
  wurden (Marker in `chrome.storage.session`). Kostet eine Session-Read pro Tab – erst messen.
- ✅ `initTab()` holt `getSettings()` **einmal** und liest `APPEND_URL_TO_TITLE` und
  `RELOAD_UNSUSPEND_BACKGROUND` daraus, statt zwei weitere `getOption()`-Reads zu machen.
- ✅ Unabhängige Reads (Settings, Favicon, Preview, Suspend-Grund) laufen parallel, wo die
  Reihenfolge es erlaubt.

---

## C. Favicon-Passthrough vergrößert Suspended-URLs (🅵, Trade-off bewusst)

**Befund:** Bis 16 KB `data:`-URL im Hash → größere Einträge in `gsCurrentSessions`/
`gsSavedSessions` (IndexedDB) und in Backups, plus `chrome.tabs.update` mit langer URL.

**Einordnung:** Betrifft nur Tabs mit JS-injizierten `data:`-Favicons (selten). Ein typisches
16×16-PNG-Favicon als data-URL liegt bei 0,5–2 KB. Bei 1 000 gespeicherten Tabs wäre der
Worst Case ~16 MB, realistisch < 1 MB.

**Optionen, falls es stört:**
1. Limit auf 4 KB senken (`FAVICON_MAX_LENGTH`, heute in `gsFaviconHash.js`) – deckt fast
alle echten Favicons ab.
2. Favicon in `gsIndexedDb.DB_FAVICON_META` unter der Original-URL ablegen statt in der URL.
   Nachteil: ein IndexedDB-Write pro Suspend im SW und ein Hook mehr. **Erst sinnvoll, wenn
   Upstream `getHashVariable`/`generateSuspendedUrl` ohnehin umbaut.**

---

## D. Session-Snapshot-Frequenz (🅄)

**Befund:** `tgs.queueSessionTimer()` (1 s Debounce) wird aus sechs `background.js`-Listenern
getriggert. `updateCurrentSession()` → `buildCurrentSession()` fragt alle Fenster/Tabs ab und
schreibt die komplette Session in IndexedDB. Bei aktiver Nutzung also ca. 1 Write/s mit
O(n Tabs) Payload.

**Vorschlag:** Debounce auf 3–5 s erhöhen **oder** einen Änderungs-Hash vergleichen und den
Write überspringen, wenn identisch. Crash-Recovery verliert dadurch höchstens wenige Sekunden.
Unverändert offen.

---

## E. Bundle-/Asset-Größe (niedrige Priorität)

| Asset | Größe | Bewertung |
|---|---|---|
| `js/snapdom.js` | ~250 KB | Ersetzt `html2canvas.min.js` (199 KB) für Screenshots. Wird nur bei Bedarf per `scripting.executeScript` in den Tab injiziert; im SW nur als Dateireferenz gebunden. Höhere Größe, dafür moderner und ohne Fremd-Canvas-Abhängigkeit. |
| `font/*.woff2` | 48 + 40 KB | Variable Fonts, nur in Extension-Pages. OK. |
| `js/tgs.js` | 111,8 KiB / 2 596 Zeilen | Wartbarkeit; die Laufzeitkosten pro Dokument stehen in I5. ⛔ (Upstream-Struktur) |
| Assets der Suspended-Seite | – | `snoozy_tab*.svg`, `suspendy-guy.webp`, `style.css`: siehe **I1–I3**. Diese Tabelle bewertet nur, was dort nicht steht. |

---

## F. Kleine Upstream-Beobachtungen (🅄, nur melden)

1. `removeTabHistoryForUnsuspendedTab()` (tgs.js) löschte per `getVisits().pop()`-Heuristik den
   vorletzten Besuch der Original-URL – der Kommentar im Code gibt selbst zu, dass das bei
   Mehrfachbesuchen falsch löscht. **Behoben am 01.12.2026:** Der neueste `visitTime` für die
   URL wird beim Suspend im Tab-State festgehalten und nach `chrome.tabs.update` gezielt per
   `deleteRange` entfernt; alte Zustände fallen auf den neuesten Visit beim Unsuspend zurück.
   Chrome verbindet keinen Visit mit einem Tab, daher kann ein Besuch eines anderen Tabs
   zwischen Seitenladen und Suspend weiterhin der aufgezeichnete sein. Der E2E-Test prüft
   Scroll, `autoDiscardable`, alten und neuen Visit sowie einen zweiten Tab auf derselben URL.
2. `options.js` referenzierte früher `setAutoBackupOptionsVisibility`,
   `setDriveDestinationVisibility`, `updateDriveAuthUI` ohne Definition (ESLint `no-undef`).
   **Status unklar/nicht erneut geprüft** – bei der nächsten Runde gegen den aktuellen Code
   verifizieren, bevor es als Finding gemeldet wird.
3. `popup.js setStatus()` ist `async` und wird bei jedem Retry von `getTabStatus()` komplett neu
   ausgeführt (innerHTML-Write). Für den Fork bedeutet das: `getSuspendTimeDetail()` läuft bei
   jedem Retry mit. Vernachlässigbar (Popup), aber ein Grund, dort nichts Schwereres einzuhängen.

---

## G. Was der Fork bewusst **nicht** optimiert

Zusammengeführt mit **M** (01.12.2026). Die Liste steht nur noch dort, damit sie nicht an zwei
Stellen auseinanderläuft.

---

## H. Hot Paths & IPC (01.12.2026)

### H1. Favicon-Validierung baut pro Cache-Treffer zwei Bilder neu

**Ort:** `gsFavicon.js` (`isFaviconMetaValid`, `createImageFingerprint`), Aufrufer im
Cache-Hit-Pfad (`getFaviconMetaFromCache`) und nach jedem Neuaufbau
(`buildFaviconMetaFromChrome` / `buildFaviconMetaFromTab`).

**Befund:** Jeder Cache-Treffer lädt `normalisedDataUrl` und `transparentDataUrl` in je ein
`Image`, zeichnet 16×16 auf ein Canvas, liest `getImageData` und kodiert zwei PNGs per
`toDataURL()` – nur um zu prüfen, ob das Icon ein Chrome-/Extension-Standardicon ist. Das läuft
beim `initTab()` **jedes** suspendierten Tabs (`suspended.js` → `gsFavicon.getFaviconMeta()`),
also bei Fokus, Startup und jedem Repair-Durchlauf. Ein Cache-Miss zahlt die Prüfung sogar
mehrfach (Cache-Pfad, Chrome-Pfad, Tab-Pfad).

**Vorschlag:** Fingerprints beim Schreiben berechnen und im Datensatz ablegen (`fp`,
`fpTransparent`); `isFaviconMetaValid()` vergleicht dann nur noch Strings.
`FAVICON_META_VERSION` auf 3 erhöhen – der dort dokumentierte Selbstheilungsmechanismus baut
alte Einträge einmalig neu. Kein neuer Store, keine Migration; pro Zeile kommen zwei
Fingerprint-Felder dazu (zusammen rund 320 B bei 16×16-Monochrom-Fingerprints).

**Wirkung:** Nach dem Fix **null** Bild-Decodes und -Encodes pro Cache-Treffer, sobald die
Default-Fingerprints geladen sind (der erste Treffer einer Sitzung baut sie bei leerem
Session-Cache einmalig auf): die beiden Fingerprints entstehen einmal beim Aufbau des Eintrags
und werden danach nur noch verglichen.
**Messlauf (01.12.2026):** siehe **N**.

**Status:** umgesetzt am 01.12.2026 (`gsFavicon.js`, `health.js`). Der explizite
`buildFaviconMetaForCache()` legt `fp` / `fpTransparent` auf den Cache- und Default-Pfaden an
und wird auch von `health.js` und dem E2E-Test verwendet; `buildFaviconMeta()` bleibt für die
Favicon-Durchreichung (`suspended.js`) fingerprint-frei, damit dieser Pfad nicht zwei
zusätzliche Encodes zahlt. `saveFaviconMetaToCache()` schreibt keinen Datensatz ohne beide
Fingerprints. `isFaviconMetaValid()` vergleicht nur noch diese Strings. `FAVICON_META_VERSION`
ist jetzt 3: Einträge aus Version 2 werden beim nächsten Besuch einmalig neu gebaut und dabei
mit Fingerprints gespeichert. (Mit der Kontrast-Korrektur und dem Seiten-Icon beim
Suspendieren vom 02.12.2026 ist die Version 5; Version-2-, -3- und -4-Einträge werden aus
demselben Grund einmalig neu gebaut.) `tests/gsFavicon.fingerprintCache.test.js` prüft String-Vergleich
ohne `Image`, fehlende/leere Fingerprints und Data-URLs, den Versionsmismatch, beide
Fingerprint-Felder am erzeugten Datensatz, den vollständigen Cache-Miss → Speichern →
Cache-Hit-Pfad (der zweite Aufruf baut kein `Image` mehr) sowie `onerror`, Canvas-Ausnahmen im
Fingerprint- und im Quell-Builder und den 5-Sekunden-Timeout der Fingerprint-Erzeugung.
`tests/gsFavicon.defaults.test.js` prüft, dass die Default-Pfade 16 Fingerprints (8 Icons × 2)
speichern und ein Default-Match abgelehnt wird; der Save-Guard ist im Fingerprint-Cache-Test
für fehlende, nur normale und nur transparente Fingerprints abgedeckt. Der E2E-Favicon-Test baut seinen Datensatz ebenfalls über
`buildFaviconMetaForCache()`.

**Risiko/Tests:** Der Version-Bump invalidiert vorhandene Cache-Einträge einmalig; das ist der
dokumentierte Selbstheilungspfad, kein Migrationsschritt. Der Test prüft außerdem, dass ein
Cache-Treffer kein `Image` mehr konstruiert.

### H2. `handleUnsuspendedTabStateChanged()` liest den Tab-State vier Mal einzeln

**Ort:** `tgs.js:1142` (`handleUnsuspendedTabStateChanged`), `1229-1237` (einmaliger Read);
`getTabStatePropForTabId` (`tgs.js:1006-1010`) → `getTabStateForTabId` (`tgs.js:1046`) →
`gsStorage.getTabState` → `chrome.storage.session.get`.

**Befund:** Bei jedem `status === 'complete'` eines normalen Tabs werden vier Properties aus
derselben Zelle `gsTab<id>` sequentiell gelesen, danach wird die Zelle gelöscht – vier Reads und
ein `remove`, wo ein Read und ein `remove` reichen. Das passiert auf **jedem** Seitenaufruf
**jedes** Tabs.

**Vorschlag:** Einmal `getTabStateForTabId(tab.id)`, die vier Props aus dem Objekt lesen, dann
löschen.

**Wirkung:** Vier Storage-Reads weniger pro Seitenaufruf, im häufigsten Pfad des ganzen SW.
**Status:** umgesetzt am 01.12.2026 (`tgs.js`). `tests/tgs.unsuspendedTabState.test.js`
reproduzierte vorher vier `getTabState`-Aufrufe und prüft jetzt genau einen; alle vier
Eigenschaften werden weiterhin angewendet, inklusive des History-Löschens.

### H3. Alarm-Sweep in `resetAutoSuspendTimerForAllTabs()` ist nicht sequenziert – und kann frische Timer löschen

**Ort:** `tgs.js:933-1000`.

**Befund:** Der `chrome.alarms.getAll()`-Callback löscht alle numerischen Alarme, *parallel*
läuft `chrome.tabs.query()` und ruft pro Tab `resetAutoSuspendTimerForTab()` → dort erneut
`alarms.clear(String(tab.id))` und danach `alarms.create()`. Zwei Folgen:

1. **Doppelter Alarm-IPC pro Tab** (Clear, obwohl der Sweep ihn schon entfernt hat).
2. **Race:** Sweep und Create sind nicht geordnet. Ein Clear kann nach dem Create desselben
   Namens laufen und den frisch gesetzten Timer entfernen – der Tab suspensiert dann bis zum
   nächsten Reset nicht mehr automatisch. Das ist ein möglicher Korrektheitsfehler; der Fix
   gehört mit einem reproduzierenden Test abgesichert, nicht nur mit einem Ordnungstest.

**Vorschlag:** Funktion async machen, den Sweep (`Promise.all(alarms.map(a => clear(a.name)))`)
abwarten, erst dann die Tabs abarbeiten und im Sammelpfad den per-Tab-Clear überspringen.

**Status:** umgesetzt am 01.12.2026 (`tgs.js`). Der Sweep läuft über `Promise.allSettled` und
muss fertig sein, bevor der erste Timer gesetzt wird; `resetAutoSuspendTimerForTab()` bekommt
`{ clearExistingTimer: false }` aus dem Sammelpfad. `tests/tgs.resetAllTimers.test.js` lässt den
Sweep-Clear zeitlich nach dem Create landen und prüft, dass am Ende für jeden Tab ein Alarm
existiert; im alten Code fehlt er. Benannte Alarme bleiben unberührt, und jeder numerische Alarm
wird genau einmal gelöscht.

### H4. Unveränderliche Werte werden pro Tab neu gelesen

**Ort:** `tgs.js:879-932` (`resetAutoSuspendTimerForTab`), `103-111` (`isCurrentFocusedTab`),
`933-1000` (`resetAutoSuspendTimerForAllTabs`).

**Befund:** Im Sammelpfad ist die Fokus-Map (zwei session-Reads) für alle Tabs identisch,
wird aber pro Tab erneut gelesen. Bei 100 Tabs sind das rund 200 Storage-Reads pro Reset; der
Reset läuft bei Browserstart, Settings-Änderung und Online-/Offline-Wechsel. (Der frühere
Charging-Read ist mit der Battery-Unterstützung am 02.12.2026 entfallen.)

**Vorschlag:** Optionale Parameter (`suspendTime`, `focusedWindowId`,
`focusedTabIdByWindow`) durchreichen, wenn der Sammelpfad sie schon hat; der Einzelpfad bleibt
unverändert.

**Status:** umgesetzt am 02.12.2026 (`tgs.js`). `resetAutoSuspendTimerForAllTabs()` liest
Suspend-Timeout, `IGNORE_ACTIVE_TABS`, das fokussierte Fenster und die Fokus-Map einmal und
reicht sie an jeden Tab weiter; der Einzelpfad bleibt bei den bisherigen Reads. Der
Fokus-Snapshot wird wie die Tab-Liste als Momentaufnahme behandelt; ein Fokuswechsel während
des Sweeps läuft weiter über den normalen `onActivated`-Pfad.
`tests/tgs.resetAllTimers.test.js` prüft, dass der Sammelpfad genau die zwei Session-Werte
(`gsCurrentFocusedWindowId`, `gsCurrentFocusedTabIdByWindowId`) einmal liest und die zwei Tabs
danach keine weiteren Fokus-Reads auslösen. Zusätzlich deckt es den Schutz fokussierter/aktiver
Tabs und eine Custom-Regel `0` im Sammelpfad ab. Die Fokus-/Active-Semantik liegt jetzt in
`gsUtils.isProtectedActiveTab()` (optionaler Snapshot), damit Einzel- und Sammelpfad nicht
auseinanderlaufen.

### H5. Tab-State: Read-Modify-Write pro Property, Write nicht abgewartet

**Ort:** `tgs.js:1013-1022` (`updateTabState`/`setTabStatePropForTabId`), `1063-1114`
(`unsuspendTab`), `gsStorage.js:496-503` (`saveTabState`).

**Befund:** `saveTabState()` startet `saveStorage()` ohne `await` und ohne Rückgabe; der
Aufrufer wartet also nur auf den Read, nicht auf den Write. `unsuspendTab()` macht drei solche
Updates (Scroll-Position, History-URL, autoDiscardable): 3 Reads + 3 nicht abgewartete Writes.
Zwei echte Defekte: (a) der Write ist nicht abgewartet, ein Reject bleibt also unbehandelt und
niemand kann auf die Persistenz warten; (b) das Read-Modify-Write läuft **über Kontexte** – die
Suspended-Seite schreibt die Scroll-Position, während der Service Worker für denselben Tab
`loading`/`autodiscardable` schreibt. Beide lesen denselben Ausgangsstand, der letzte Write
überschreibt den anderen; ein Lock gibt es nur pro Kontext (`gsAsyncLock.js`).

**Vorschlag:** `tgs.updateTabState(tabId, patch)` als ein Read + ein awaited Write; in
`unsuspendTab()` und im `loading`-Zweig von `handleUnsuspendedTabStateChanged()` nutzen.
`saveTabState()` awaiten und die Promise zurückgeben.

**Wirkung:** Drei Read-Modify-Write-Zyklen werden zu einem (ein Drittel der Session-Operationen
auf dem Unsuspend-Pfad), plus Determinismus innerhalb eines Kontexts.
**Risiko:** kritischer Pfad – Handcheck „Tab unsuspendieren, Scroll-Position prüfen“ nötig.

**Status:** teilweise umgesetzt am 01.12.2026 (`tgs.js`, `gsStorage.js`). `saveTabState()` wartet den
Session-Write ab und gibt seine Promise zurück; `tgs.updateTabState(tabId, patch)` macht einen
Read und einen awaited Write; `setTabStatePropForTabId()` delegiert daran und behandelt den
Legacy-Fehlerfall best-effort. `unsuspendTab()`
schreibt Scroll-Position, History-URL und autoDiscardable in einem Patch statt in drei
Read-Modify-Write-Zyklen, und der `loading`-Zweig nutzt denselben Helper. Das entfernt die
verlierenden Writes innerhalb eines Kontexts; der ursprüngliche Defekt (b), der Race **zwischen**
Kontexten, bleibt bestehen, weil es weiterhin kein kontextübergreifendes Lock gibt. H5 ist damit
bewusst auf den innerhalb eines Kontexts lösbaren Teil (a) begrenzt. Ein abgelehnter State-Write
wird geloggt und blockiert weder Unsuspendieren noch Suspendieren oder den `loading`-Pfad; der alte
Property-Helper gibt dabei `null` zurück. Die Tests decken den ausstehenden Write, den
Ablehnungsfall des Property-Helpers, des Unsuspend-Pfads und von `executeTabSuspension()` sowie
Erfolg und Fehler beider `loading`-Zweige ab. Tests: `gsStorage.saveTabState`,
`tgs.updateTabState` und `gsTabSuspendManager.execute` (die H5-Fälle waren vor der
Implementierung rot). Der Handcheck steht aus.

### H6. `isBrowserInternalURL()` kompiliert pro Aufruf eine RegExp

**Ort:** `gsUtils.js:583-603`; Aufrufer u. a. `tgs.js:1136` (`checkForTriggerUrls`, bei jedem
URL-Wechsel) und `handleTabFocusChanged()`.

**Vorschlag:** Zwei Modul-Konstanten für die zwei verwendeten `afterScheme`-Werte (oder eine
genannte Map), `.test()` statt `.match()`.

**Wirkung:** Keine RegExp-Kompilierung und kein Match-Array pro Navigation.

**Status:** umgesetzt am 02.12.2026 (`gsUtils.js`). Der Default (`:`) ist eine Modul-Konstante;
benötigte Suffixe wie `://extensions/shortcuts` werden einmal kompiliert und in einer kleinen
Map gehalten. `.test()` ersetzt `.match()`, sodass pro Navigation kein Match-Array mehr
entsteht. `tests/gsUtils.hotpathCaches.test.js` deckt Default, Suffix, Ungültiges und die
Unabhängigkeit beider Pfade ab.

### H7. Fokus-Wechsel: sechs bis acht Storage-/IPC-Hops pro Tab-Wechsel

**Ort:** `tgs.js:1763-1877` (`handleTabFocusChanged`).

**Befund:** `tabsGet`, Fokus-Map-Read + Write, `gsTriggerHotkeyUpdate`-Read (fast immer
`false`), `getContentScriptStatus` (Message-Roundtrip), `calculateTabStatus` (u. a.
`windows.get` für App-Fenster, weitere Reads), ein zweiter Fokus-Map-Read und
`getOption(DISCARD_AFTER_SUSPEND)`.

**Vorschlag (klein):** den Hotkey-Trigger als Modulvariable führen, die `checkForTriggerUrls()`
setzt – das spart einen Read pro Wechsel. Der zweite Fokus-Map-Read bleibt: der Code prüft dort
bewusst, ob der Tab noch fokussiert ist, bevor er das Icon aktualisiert; ihn durch den eben
geschriebenen Wert zu ersetzen würde das Icon eines inzwischen unfokussierten Tabs setzen.

**Status (02.12.2026):** umgesetzt in `tgs.js`. `gsTriggerHotkeyUpdate` wird beim ersten
Fokuswechsel lazy aus `chrome.storage.session` hydratisiert und danach als Modulvariable
gelesen/geschrieben; `checkForTriggerUrls()` setzt sie direkt. Die Hydration ist bewusst lazy,
weil ein Modul-IIFE beim Laden über den Importzyklus auf ein noch nicht initialisiertes
`gsUtils.warning` traf. `tests/tgs.hotkeyTrigger.test.js` prüft genau einen Storage-Read und
den Modulzustand im Fokuspfad.

### H8. App-Fenster-Prüfung kostet ein `chrome.windows.get` pro Kandidat

**Ort:** `gsUtils.js:698-724` (`isTabInAppWindow`), Aufruf in
`gsTabSuspendManager.js:528-540`.

**Befund:** `IGNORE_APP_WINDOWS` ist standardmäßig an, also fragt jeder Eligibility-Check den
Fenstertyp per IPC ab – bei „alle Tabs suspendieren“ einmal pro Tab.

**Vorschlag:** `windowId → type` für die Lebensdauer des Workers cachen, invalidiert bei
`windows.onRemoved`; Fehlschläge nicht cachen.

**Status:** umgesetzt am 02.12.2026 (`gsUtils.js`, `background.js`). `isTabInAppWindow()`
speichert den Fenstertyp nach dem ersten erfolgreichen `chrome.windows.get()`;
`gsUtils.clearWindowTypeCache(windowId)` leert den Eintrag aus dem bestehenden
`windows.onRemoved`-Listener, damit eine wiederverwendete Window-ID nicht den alten Typ erbt.
Eine Generationsnummer verhindert außerdem, dass ein während des Entfernens eintreffendes
`chrome.windows.get()` den alten Typ wieder in den Cache schreibt. Fehlschläge werden nicht
gecacht. Der Cache ist ausdrücklich **nur im Service Worker** aktiv
(`gsUtils.enableWindowTypeCaching()`); Options-, Backup- und Popup-Kontexte haben keinen
`windows.onRemoved`-Listener und würden sonst einen entfernten Fenstertyp behalten.
`tests/gsUtils.hotpathCaches.test.js` prüft Cache-Treffer, Invalidierung, den Fehlerpfad und
den In-Flight-Race; `tests/background.externalMessage.test.js` prüft den tatsächlichen
`windows.onRemoved`-Listener des Service Workers.

### H9. entfällt — Battery-Unterstützung wurde entfernt

**Ort (historisch):** `background.js` (`ensureOffscreenDocument()`), `offscreen.html`, `offscreen.js`.

**Befund (historisch):** Das Offscreen-Dokument existierte nur für `navigator.getBattery()` und
lief dauerhaft, obwohl `IGNORE_WHEN_CHARGING` (Default `false`) und `SUSPEND_TIME_ON_BATTERY`
(Default `''`) standardmäßig aus waren.

**Erledigt am 02.12.2026:** Die Battery-Unterstützung ist vollständig entfernt – Offscreen-Dokument,
`offscreen`-Permission, beide Optionen, `tgs.isCharging()`/`setCharging()`, Popup-Status und
Debug-Anzeige. Damit existiert weder das Dokument noch ein zusätzlicher Extension-Renderer; die
Maßnahme ist obsolet statt umgesetzt.

---

## I. Speicher pro suspendiertem Tab / Assets

### I1. `snoozy_tab.svg` (199 KiB) und `snoozy_tab_awake.svg` (283 KiB) sind SVG-Hüllen um ein base64-PNG

**Ort:** `src/img/snoozy_tab.svg`, `src/img/snoozy_tab_awake.svg` – beide enthalten genau ein
`<image href="data:image/png;base64,…">` in 512×512, sonst nichts. Geladen von
`suspended.html:68` und `suspended.js:22`.

**Befund:** 199 KiB Text pro Tab-Dokument plus base64-Decode eines 512×512-PNG; beim Unsuspend
zusätzlich 283 KiB. Der SVG-Anteil bringt keinen Vektorvorteil, weil der Inhalt ein Bitmap ist.
Angezeigt wird das Bild mit 180 px Höhe (`.suspendedMsg img`, `suspended.css:165`), die Quelle
ist also deutlich größer als die Anzeige – ob Chrome das eingebettete Bitmap herunterskaliert,
ist ohne Profiling offen, der base64-Text und der Decode-Aufwand bleiben aber in jedem Fall.

**Vorschlag:** Die Zielgröße ist bekannt: 180×180 CSS-px, für 2× also 360×360. Eine WebP/PNG in
dieser Größe ersetzt die 512×512-Quelle (1 MiB RGBA gegenüber ~127 KiB bei 180², falls nicht
ohnehin skaliert wird); die Dateigröße hängt vom Motiv ab und ist erst nach der Konvertierung
messbar. `img/legacy/` analog.

**Wirkung:** Weniger Lesen, Parsen und Decodieren pro suspendiertem Tab. **Risiko:** rein
visuell, Handcheck nötig.

**Status (02.12.2026):** umgesetzt. `src/img/snoozy_tab.webp` (24.182 B) und
`snoozy_tab_awake.webp` (34.414 B) ersetzen die vier SVGs (inklusive `legacy/`);
`gsMascot.LEGACY_MAP`, `suspended.html` und `suspended.js` zeigen auf WebP. Das Zip schrumpft
von 2,41 MB auf 1,81 MB. `tests/assets.mascotImages.test.js` prüft, dass die Quellen existieren
und HTML/JS nur noch WebP referenzieren. Ein visueller Handcheck im Unpacked-Profil steht aus,
weil die Dateien 1:1 aus dem zuvor gebauten Zip übernommen wurden.

### I2. Toter Update-Banner kostet einen zusätzlichen Bild-Fetch pro suspendiertem Tab

**Ort:** Der frühere Block `#tmsUpdateAvailable` und `setUpdateBanner()` wurden entfernt;
`#suspendedMsg` steht heute in `suspended.html:66-77`. Die alten CSS-Regeln und das
`update-available`-Flag existieren nicht mehr.

**Vorschlag:** Block samt totem `setUpdateBanner()`, `setGoToUpdateHandler()`/`gotoUpdatePage`
(einziger Aufrufer ist `setUpdateBanner()`), CSS und dem `getElementById(...).onclick`
entfernen (`setUnsuspendTabHandlers` null-sicher machen).

**Wirkung:** Ein Ressourcen-Fetch weniger pro Tab-Dokument, toter Code weg. (Dekodiert wird
das Bild ohnehin nie, weil der Container `display:none` ist – der Posten ist I/O und
Speicher für die Ressource, kein Decode.)

**Status:** umgesetzt am 01.12.2026. Markup, `setUpdateBanner()`, `setGoToUpdateHandler()`,
der `getElementById(...).onclick` und fünf CSS-Regeln (drei in `suspended.css`, zwei in
`style.css`) sind entfernt; `tests/suspendedPage.updateBanner.test.js` hält sie draußen.

### I3. `style.css` (49 KB, gemessen 278 Top-Level-Regeln) wird von jedem suspendierten Tab geladen

**Ort:** `suspended.html:32`; `suspended.css` importiert zusätzlich `tokens.css` (7 KB), das
zwei Variable Fonts deklariert. Geladen wird nur eine tatsächlich genutzte Familie (bis zu
88 KB), nicht beide.

**Befund:** Die Datei enthält Regeln für Options-, History-, Popup- und Debug-Seiten, die auf
der Suspended-Seite nie greifen – Parse- und Speicherkosten pro Tab-Dokument. Die frühere
Schätzung „~304“ zählte anders; die Messung in **N** findet 278 Top-Level-Regeln, von denen 9
die Seite in einem von sieben modellierten Zuständen treffen.

**Vorschlag:** Gemeinsame Basis (Tokens, Typo, Buttons) von seitenspezifischen Regeln trennen;
`suspended.html` lädt nur Basis + `suspended.css`. Manuell schneiden, kein Build-Schritt
(„Load unpacked“ bleibt).

**Risiko:** mittel (visuelle Regression), Aufwand mittel.
**Messlauf (01.12.2026):** siehe **N**.
**Status (02.12.2026):** umgesetzt. `css/base.css` (3.356 B) enthält Reset, Typografie,
Buttons und Utilities; `style.css` (45.664 B) importiert sie für die übrigen Seiten, und
`suspended.html` lädt nur `critical.css` + `suspended.css` + `base.css`. `suspended.css`
importiert `tokens.css` nicht mehr doppelt. `tests/suspendedStyles.baseSplit.test.js` hält
die Trennung und die Lade-Reihenfolge fest.

### I4. `img/legacy/` dupliziert 913 KiB

**Befund:** Kompletter zweiter Bildsatz inklusive der beiden SVGs (284 + 200 KB) für die
Legacy-Maskottchen-Option; beides landet im Zip.

**Vorschlag:** Nach I1 beide Varianten aus derselben optimierten Quelle erzeugen (Legacy nur als
WebP). **Wirkung:** Download-/Update-Größe, nicht Laufzeit.

### I5. Jedes suspendierte Tab-Dokument zieht den kompletten Modulgraphen

**Ort:** `suspended.js` importiert `tgs.js`; nach Auflösung der Imports sind es **18 Module mit
477,8 KiB Quelltext** (u. a. `tgs.js` 111,8 KiB, `gsUtils.js` 75,7 KiB, `gsSession.js` 47,8 KiB,
`gsTabSuspendManager.js` 36,7 KiB) pro Dokument. Der Graph ist zyklisch: `gsStorage → gsSession →
tgs → gsStorage`, `gsIndexedDb → gsSession`, und `gsUtils` importiert `tgs`,
`gsTabSuspendManager`, `gsTabDiscardManager`, `gsSession` und `gsIndexedDb` (`gsUtils.js:2-11`).

**Befund:** Chrome kann Parse/Compile pro Prozess cachen, aber jedes Dokument führt die
Modulrumpfe erneut aus und legt eigene Caches an. Dazu kommen Seiteneffekte pro Tab:
`chrome.storage.local.get` plus `onChanged`-Listener in `gsUtils.js:1829-1842`, ein weiterer Listener
in `gsStorage.js:10`, einer in `gsPrecapture.js:230` und die Permission-Kette in
`gsSession.js:35`/`186` (`extension.isAllowedFileSchemeAccess`, `permissions.contains`). Bei
50–200 suspendierten Tabs ist das nach Einschätzung der größte Posten dieses Abschnitts –
größer als I1 und I3 zusammen (Messung steht aus, wie überall hier).

Wichtig: **das bloße Verschieben der acht von `suspended.js` genutzten `tgs`-Symbole bringt
nichts.** Gemessen bleibt es bei 18 Modulen / 477,8 KiB, weil `gsUtils` über
`gsTabDiscardManager`/`gsTabSuspendManager` und `gsSession` wieder zu `tgs` zurückführt.

Die Stufen 1–2 allein ändern auf der Suspended-Seite **nichts** (0 KiB, weiterhin 18 Module):
Sie lösen zwar zwei Zyklen, aber `gsUtils` zieht über `gsTabSuspendManager` und
`gsTabDiscardManager` weiterhin `tgs` in den Graphen. Auch die in den Stufen 1–3 genannten
Kanten reichen für sich genommen nicht, weil `gsUtils` weiterhin `tgs` importiert und
`gsFavicon`/`suspended.js` weiterhin an `gsUtils` hängen. Die gemessene Untergrenze von 8 Modulen / 121,4 KiB (realistisch 9–10 Module /
~140–160 KiB) gilt deshalb für einen vollständigen Schnitt, der die Seite auch von
`gsUtils`/`gsFavicon` und den verbleibenden `tgs`-Importen löst – nicht für die Stufen 1–4
dieses Plans.

**Vorschlag, in Stufen (jede eine eigene PR, in dieser Reihenfolge):**
1. `getSessionId()` (heute `gsSession.js:131`) in ein eigenes Modul ziehen, das nur `gsStorage`
   braucht; `gsIndexedDb.js:501` dort hin zeigen lassen → Kante `gsIndexedDb → gsSession` weg.
2. `gsStorage.js:186` (`gsSession.setSynchedSettingsOnInit`) invertieren oder lazy importieren
   → Kante `gsStorage → gsSession` weg.
3. `log`/`error`/`warning` samt Log-Puffer aus `gsUtils` in ein `gsLog.js` ziehen. `gsStorage`
   nutzt `gsUtils` heute dafür an 21 Stellen; die eine verbleibende
   `performPostSaveUpdates`-Stelle (`gsStorage.js:324`) wandert in die Aufrufer, die sie
   ohnehin schon rufen (`options.js:386`, `backup.js:666`) → Kante `gsStorage → gsUtils` weg.
4. Die reinen URL-/String-Helfer, die die Suspended-Seite braucht, aus `gsUtils` in ein
   `gsUrlUtils.js` ohne Imports ziehen; `suspended.js` und `gsStorage` nutzen dieses Modul.
5. Erst jetzt `unsuspendTab()`, `getTabStatePropForTabId()`, `isCurrentFocusedTab()`,
   `getSuspensionToggleHotkey()` und die `STATE_*`-Konstanten in ein `gsTabState.js` ziehen
   (`gsStorage`, `gsChrome`, `gsUrlUtils`, `gsLog`); `tgs.js` re-exportiert für bestehende
   Aufrufer. `unsuspendTab()` eignet sich dafür: es benutzt nur diese Helfer und
   `chrome.tabs.update`.

Die 8 Module / 121,4 KiB sind die gemessene Untergrenze eines vollständigen Schnitts, nicht
der hier skizzierten Stufen 1–4; realistisch bleiben 9–10 Module / ~140–160 KiB. Stufe 5
allein bringt weiterhin nichts. Ohne Stufe 3 bleibt `gsTabState.js` über
`gsStorage → gsUtils` wieder am alten Graphen hängen – deshalb die Reihenfolge.

**Status (02.12.2026, 9.1.0.4):** Die Kanten aus den Stufen 1, 2 und 5 sind gelöst, dazu die
`gsUtils`-Kanten zu `tgs`/den Tab-Managern/`gsSession` und die Favicon-Hash-Kante. Gemessen mit
`npm run measure:graph` (`scripts/measure-module-graph.mjs`):

| Stand | Module | Quelltext |
|---|---:|---:|
| vorher (18-Modul-Zählung aus diesem Audit, nach Asset-/Refactor-Zwischenständen 20) | 20 | 488,1 KiB |
| nachher | **14** | **219,0 KiB** |
| Differenz | **−6** | **−55,1 %** |

Verschwunden sind `tgs.js` (116,9 KiB), `gsSession.js` (45,1 KiB), `gsTabSuspendManager.js`
(37,6 KiB), `gsTabCheckManager.js` (32,9 KiB), `gsTabQueue.js` (22,9 KiB) und
`gsPrecapture.js` (10,5 KiB). Neu im Graphen sind die kleinen Helfer `gsTabState.js` (7,5 KiB),
`gsFileAccess.js` (2,8 KiB), `gsFaviconHash.js` (1,3 KiB) und `gsSessionId.js` (0,9 KiB).
Größte verbleibende Posten: `gsUtils.js` (78,8 KiB), `gsIndexedDb.js` (30,6 KiB),
`gsStorage.js` (23,8 KiB) und `gsFavicon.js` (21,7 KiB). Ein weiterer Schnitt müsste die
URL-/String-Helfer aus `gsUtils` und die Favicon-Aufrufe der Seite aus `gsFavicon` lösen; das
ist bewusst ein eigener Folgeschritt, weil er die Suspended-Seite und `gsStorage` gemeinsam
berührt. Die 8-Modul-Untergrenze bleibt daher unerreicht, aber der größte Hebel ist gehoben.

**Wirkung:** Deutlich kleinerer Modul-Payload (20 → 14 Module, 488,1 → 219,0 KiB). Die
Extension-API-Aufrufe und Listener aus `gsFileAccess` bleiben pro Kontext bestehen: der
State wird weiterhin beim Laden aufgelöst, damit `isBlockedFileTab()` synchron antworten
kann. Der Gewinn dieser Runde ist der Modul-Payload, nicht eine reduzierte API-Zahl; ein
lazy Start wäre ein eigener, sorgfältig zu testender Schritt.
**Aufwand/Risiko:** groß – mehrere PRs, Stufe 4 allein bringt nichts und gehört erst nach 1–3.
Jede Stufe hält das Verhalten gleich und läuft gegen die bestehenden Tests.

---

## J. Session-Snapshots (ergänzt Abschnitt D)

**Ort:** `tgs.js:868-874` (1 s Debounce, sechs Auslöser in `background.js`), `gsSession.js:163-168`,
`gsIndexedDb.js:402-425`.

**Befund:** `updateSession()` ruft zuerst `fetchSessionBySessionId()` (Index-Read der ganzen
Session) und schreibt sie danach erneut – pro Snapshot also Read **und** Write des vollen
Tab-Arrays. `buildCurrentSession()` nutzt `windows.getAll({populate:true})`; die Tab-Objekte
enthalten `favIconUrl` (im Fork bis 16 KB `data:`-URL). Bei aktivem Surfen ist das etwa ein
O(n)-Snapshot pro Sekunde mit doppelter I/O.

**Vorschlag, aufsteigend:**
1. Zeilen-`id` pro `sessionId` im Worker cachen → `put` ohne vorgelagerten Read.
2. Signatur (Fenster-Ids, Tab-Ids, URLs, Titel) vergleichen und unveränderte Snapshots
   überspringen.
3. Debounce auf 3–5 s (wie in D vorgeschlagen).

**Wirkung:** (1) halbiert die I/O pro Snapshot, (2) entfernt die meisten Snapshots bei ruhigem
Browser, (3) senkt die Frequenz bei Tab-Gewitter. Crash-Recovery verliert weiterhin höchstens
Sekunden.

**Status (02.12.2026):** Stufe 1 und 2 sind umgesetzt (`gsIndexedDb.updateSession`): die
Row-ID und eine Signatur ohne `id`/`date` werden pro Session gecacht. Unveränderte
**Current-Session**-Snapshots (die der Background besitzt) überspringen Read und Write;
gespeicherte Sessions (`_`-Präfix) werden immer geschrieben, weil die History-Seite sie in
einem anderen Kontext bearbeitet. Delete, Clear, Trim und ein fehlgeschlagener Write
invalidieren den Cache. Stufe 3 (Debounce 3–5 s) bleibt bewusst offen, weil sie die
Crash-Recovery weiter verzögert und nicht Teil dieser Welle war.
`tests/gsIndexedDb.updateSession.test.js` deckt den unveränderten Snapshot, die
Änderungssignatur, den immer schreibenden Saved-Session-Pfad und alle Invalidierungspfade ab.

**Bekannte Grenze:** Der Skip gilt nur für Current-Session-Snapshots, die der Background
schreibt; die Row-ID wird auch für gespeicherte Sessions weiterverwendet. Ein
kontextübergreifendes Revisionssignal für alle Session-Zeilen wäre ein weiterer Ausbau,
kostet aber einen Storage-Read pro Snapshot und wurde bewusst nicht in diese Welle gelegt.

**Nebenposten (optional):** `trimLogEntries()` öffnet IndexedDB bei jedem SW-Wake nur für einen
`count()` (`background.js:1060-1066`). Trim nur per Alarm oder bei Session-Flag laufen lassen.

---

## K. Weitere Korrektheitsbefunde (K3–K5)

Die beiden anderen Bugs dieses Durchgangs stehen bei **H3** (Alarm-Sweep) und **H5**
(unabgewarteter Tab-State-Write), damit sie nur an einer Stelle gepflegt werden.

- **K3: `gsUtils.debounce()` nutzt `arguments` in einer Arrow-Funktion** (`gsUtils.js:1780-1794`,
  Aufrufer `options.js:508` für Textareas). In einer Arrow zeigt `arguments` auf
  `debounce(func, wait)`, `this` auf das Modul; es funktioniert nur, weil der Handler seine
  Argumente ignoriert. Fix mit Rest-Parameter und explizitem `thisArg`, dazu ein Unit-Test.
  **Status:** umgesetzt am 01.12.2026 (`gsUtils.js`); `tests/gsUtils.debounce.test.js` prüft
  die zuletzt übergebenen Argumente, den `this` des Aufrufers und das Zusammenfassen einer
  Rufserie.
- **K4: `history.js:427` bricht bei einem Tab ohne URL ab** – `new URL(tab.url || '')` wirft
  (`TypeError`). Die Liste und die Handler für Import/Migrate sind zu diesem Zeitpunkt schon
  verdrahtet, die Seite bleibt also bedienbar; es bleiben eine unbehandelte Rejection und eine
  leere Migrate-Liste. Fix: Tabs ohne `url` überspringen, Parsen in `try/catch`. Sauber testbar,
  wenn das Sammeln in einen Helfer (`collectForeignSuspenders(tabs)`) wandert.
  **Status (02.12.2026):** umgesetzt. `gsHistoryMigration.collectForeignSuspenders()` sammelt
  die Tabs, überspringt fehlende/leere URLs und parst in `try/catch`; `history.js` nutzt nur
  noch diesen Helfer. `tests/gsHistoryMigration.test.js` deckt fehlende URL, kaputte URL,
  ZeroRAM-Erkennung, bekannte Fremd-IDs und die eigene Extension-ID ab.
- **K5: `beforeunload` macht wieder zwei Storage-Reads** (`suspended.js:242-273`); der Kommentar
  darüber behauptet „~4 → 1 Hop“. Im Default (`_reloadUnsuspendBackground === false`) läuft
  `await tgs.isCurrentFocusedTab(tab)` – zwei `chrome.storage.session.get` genau in dem Handler,
  der laut Kommentar keine Hops mehr machen darf und in dem bei Reload-Bursts Unsuspends
  verloren gingen. Fix: Fokus beim `initTab()` einmal auflösen und als Modulzustand führen (wie
  `_reloadUnsuspendBackground`) oder `tab.active` aus dem mitgegebenen Snapshot nutzen.
  **Status (02.12.2026):** umgesetzt. `_tabIsVisible` wird beim Laden aus `document.hidden`
  gesetzt und bei `visibilitychange` synchron aktualisiert; der Unload-Handler macht nur noch
  den einen `setTabStatePropForTabId()`-Write. `tests/suspendedPage.unloadFocus.test.js` prüft,
  dass kein `isCurrentFocusedTab` und kein zusätzlicher Storage-Await im Handler steht.

---

## L. Feature-Ideen (brauchen Issue/Freigabe nach CONTRIBUTING.md)

1. **Idle-/Lock-Suspend über `chrome.idle`.** Nach X Minuten System-Idle (oder Bildschirmsperre)
   alle normalen Tabs suspendieren; beim Zurückkommen nichts automatisch wecken. Neue Permission
   `idle` → Issue nötig. Größter Memory-Effekt für AFK-Situationen, technisch klein (ein Listener
   + `suspendAllTabs`-Pfad).
2. **„Dieses Fenster nie suspendieren“** als Session-Regel pro `windowId` (analog zu
   Never-Suspend-Gruppen, kein neues Recht).
3. **Options-Suche und Deep-Link aus dem Popup** („Warum wird dieser Tab nicht suspendiert?“
   springt auf die verantwortliche Einstellung). Bei ~40 Optionen ist die Textwüste heute der
   größte Bedienaufwand.
4. **History-Seite: Filter nach Titel/URL und Lazy-Rendering.** Heute wird jede Session sofort
   vollständig aufgebaut, auch wenn nur die letzte interessiert.
5. **Testfeld für Custom-Regeln** (wie der vorhandene Whitelist-Test), damit
   `MUSTER : MINUTEN` ohne Tab-Wechsel prüfbar ist – reine Fork-UI.
6. **Zip-Größe:** Legacy-Bildsatz zusammenlegen (I4).

---

## M. Was bewusst **nicht** geändert wird

- **Queue-Parameter** (`concurrentExecutors`, `jobTimeout`, Requeue-Grenzen): in mehreren
  Upstream-Review-Runden justiert (#485, #502, #523).
- **Caches über Kontexte hinweg** (Popup ↔ SW): Chrome bleibt Quelle der Wahrheit (ADR-012).
- **Ein Alarm pro Tab:** ein einzelner Alarm + In-Memory-Deadlines wäre billiger, überlebt aber
  keinen SW-Recycle – der Preis wäre Zuverlässigkeit.
- **Log-Puffer-Design** (IndexedDB pro Eintrag, Trim per Alarm): direkte Folge des OOM-Crashs,
  in `gsUtils.js` und `gsIndexedDb.js` ausführlich begründet.
- **Kein Bundler/Minifier:** zerstört „Load unpacked“ und den Upstream-Merge-Workflow.
- **`forceLevel`-Semantik** und die Reihenfolge der Eligibility-Prüfungen: sicherheitsrelevant.

---

## N. Messlauf zu H1 und I3 (01.12.2026)

Gemessen im Freebuff-Chromium (Chrome/130.0.6723.191, Electron 33.4.11, Windows, 16 Kerne),
nicht mit dem DevTools-Profiler an der echten Extension. H1 lief über eine 1:1-Kopie von
`createImageFingerprint()` in einer Seite; I3 parst die echten Dateien aus `src/css/` synchron
über ein `<style>`-Element. Jede Zahl ist die Zeit für den genannten Arbeitsschritt, sofern
nicht ausdrücklich als Hochrechnung markiert, und keine Zusage für einen anderen Rechner.

| Messung | Ergebnis |
|---|---|
| H1: zwei Fingerprints pro Cache-Treffer, 32-px-Quellen | 2,48 ms im Mittel (p50 2,4; p95 2,8; n=200) |
| H1: dasselbe, 64-px-Quellen | 2,50 ms (p50 2,4; p95 3,4; n=200) |
| H1: dasselbe, 128-px-Quellen (Maximum aus `MAX_FAVICON_DIMENSION`) | 2,33 ms (p50 2,3; p95 2,7; n=100) |
| H1: String-Vergleich statt Neu-Encode (umgesetzt) | 200 000 Vergleiche in 3,2–11,2 ms, also < 0,0001 ms pro Treffer |
| I3: `style.css` | 49 127 B, 278 Top-Level-Regeln über `<style>` (277 über `CSSStyleSheet.replaceSync` im Coverage-Lauf; 292 Style-Regeln inkl. `@media`, 302 Regeln rekursiv), 0,90–1,01 ms Parse (zwei Läufe) |
| I3: `suspended.css` / `tokens.css` / `critical.css` | 6 604 / 6 981 / 1 842 B, 46 / 7 / 4 Regeln, 0,14 / ~0 / ~0 ms |
| I3: alle vier Stylesheets, wie die Seite sie lädt | 64 554 B, 335 Regeln (278 + 46 + 7 + 4), 1,26 ms Parse (p50 1,2; p95 1,9; n=40) |
| I3: nur relevante `style.css`-Regeln | 9 von 292 Style-Regeln, 824 von 34 761 Regel-Bytes (2,4 %) |
| I3: irrelevante `style.css`-Regeln | 283 Regeln, 33 937 B, 97,6 % der Regel-Bytes |
| I3: getrimmte `style.css` (relevante Regeln plus Gruppierung/at-rules) | 1 160 B Regeltext (97,6 % weniger als die 49 127 B Datei), 18 Regeln, Parse unter der Messauflösung (< 0,05 ms) |
| I3: 100 suspendierte Dokumente (Hochrechnung) | 6,46 MB CSS-Text, ~126 ms Parse |

Die Coverage-Zahl stammt aus einem zweiten Lauf: `suspended.html` wurde in ein Detached DOM
geparst, um die von `suspended.js` erzeugten Elemente (`#reasonMsg`, Preview, Toast) ergänzt und
in sieben Body-Zuständen geprüft (`visible`, `dark`, `img-preview-mode`, `waking`,
`preview-scrollable` und Kombinationen). Dynamische Pseudoklassen wie `:hover` und
Pseudo-Elemente wurden vor dem Match entfernt, damit ihre Regeln als relevant zählen. Das ist
eine **obere Schranke für den relevanten Anteil**: Elemente, die erst später entstehen, und
Zustände, die das Skript nicht modelliert, zählen als nötig, nicht als entfernbar.

**Reproduktion:** Der Mess-Harness war temporär und liegt nicht im Repo. H1 lässt sich mit einer
leeren Seite nachbauen, auf der `createImageFingerprint()` aus `gsFavicon.js` 1:1 kopiert und
zwei erzeugte 128×128-PNGs je einmal pro Iteration verarbeitet werden. Für I3 `src/css/*.css`
und `src/suspended.html` über einen statischen Server laden, das HTML per `DOMParser` parsen,
die Parse-Zeit über `<style>`-Elemente messen und die Regeln rekursiv sammeln; jeden Selektor
gegen das DOM in den genannten sieben Body-Zuständen prüfen.

**Einordnung:** H1 kostete vor dem Fix rund 2,3–2,5 ms pro Cache-Treffer, praktisch unabhängig
von der Quellgröße zwischen 32 und 128 px – der Löwenanteil war der PNG-Encode, nicht der
Decode. Der jetzt gespeicherte Fingerprint ersetzt das durch einen String-Vergleich, der nach
derselben Messung um fünf Größenordnungen billiger ist; die 2,3–2,5 ms sind der Vorher-Wert,
nicht die Kosten des neuen Pfads. I3 kostet heute rund 1 ms Parse pro Dokument; bei 100
suspendierten Tabs sind das ~0,13 s CPU und 6,5 MB CSS-Text, die jedes Dokument separat hält.
Der Split würde für die Suspended-Seite nach dieser Schätzung **mindestens 97 % der
`style.css`-Regel-Bytes** entfernen; der rekonstruierte Regeltext der getrimmten Fassung ist
1 160 B groß (ohne Kommentare und Formatierung der 49 127 B Datei) und ihr Parse liegt unter
der Messauflösung. Die 100-Dokument-Zeile ist eine Extrapolation, kein gemessener Lauf
mit 100 Tabs. Die Zahlen stützen die Struktur-Aussagen, ersetzen aber kein Profiling der ganzen
Extension: Netzwerk-/Disk-Latenz, Renderer-Start und Chrome-internes Caching sind nicht enthalten.

**Verifikation (02.12.2026, 9.1.0.4):** `npm test` 668/668 grün (57 Dateien), E2E 42/42,
`npm run lint:ci` grün (842 Baseline-Einträge), `npx grunt zip` baut
`build/zip/tms-9.1.0.4.zip` (1.807.455 B).

**Hinweis:** Ältere Verifikationsläufe vor dem 02.12.2026 sind überholt; maßgeblich ist der aktuelle Block oben.

---

## Priorisierte Liste

| # | Maßnahme | Wo | Aufwand | Nutzen | Status |
|---|---|---|---|---|---|
| 1 | Settings-Cache + parallele Reads | 🅄/🅵 | mittel | hoch | **erledigt** |
| 2 | `suspended.js initTab()` auf einen `getSettings()`-Read | 🅄 | klein | mittel | **erledigt** |
| 3 | **H2** Tab-State beim Seitenaufruf einmal lesen statt vier Mal | 🅄 | klein | hoch | **erledigt** |
| 4 | **H3** Alarm-Sweep sequenzieren, per-Tab-Clear sparen | 🅄 | klein | hoch | **erledigt** |
| 5 | **H5** Tab-State batchen und Writes awaiten | 🅄 | mittel | hoch | **teilweise** (a erledigt; b offen) |
| 6 | **H1** Favicon-Fingerprint im Cache statt Neu-Encode | 🅄 | klein–mittel | hoch | **erledigt** (01.12.2026); Messlauf **N** |
| 7 | **I1** Snoozy-SVGs durch WebP ersetzen | 🅵 | klein | mittel | **erledigt** (02.12.2026) |
| 8 | **I2** toten Update-Banner entfernen | 🅵 | klein | mittel | umgesetzt, Handcheck offen |
| 9 | **J1** Session-Snapshot: Read sparen, Signatur, Debounce | 🅄 | klein–mittel | mittel | **Stufen 1–2 erledigt**; Debounce offen |
| 10 | **I5** Modulgraph entkoppeln (Stufen 1–5, eigene PRs) | 🅄 | groß | hoch | **14 Module / 219,0 KiB** (02.12.2026); Rest offen |
| 11 | **H9** Offscreen-Dokument nur bei Bedarf erzeugen | 🅵 | mittel | mittel | entfällt (Battery entfernt) |
| 12 | **H4/H8** invariante Reads hoisten, Fenstertyp cachen | 🅄 | mittel | mittel | **H4/H8 erledigt** (02.12.2026) |
| 13 | **H6/H7** RegExp cachen, einen Fokus-Hop sparen | 🅄 | klein | mittel | **H6/H7 erledigt** (02.12.2026) |
| 14 | **I3** `style.css` für die Suspended-Seite schneiden | 🅵 | mittel | mittel | **erledigt** (02.12.2026); Messlauf **N** |
| 15 | **K3/K4/K5** Debounce, History-URL, beforeunload | 🅄/🅵 | klein | mittel | **alle erledigt** (02.12.2026) |
| 16 | `FAVICON_MAX_LENGTH` (`gsFaviconHash.js`) auf 4 KB oder Cache statt URL | 🅵 | klein | klein | offen |
| 17 | History-Retry nur für frisch suspendierte Tabs | 🅵 | klein | klein | offen, erst messen |
| 18 | **I4** Legacy-Bildsatz zusammenlegen | 🅵 | klein | klein | offen (neu) |
| 19 | `no-undef` in `options.js` gegen aktuellen Code prüfen | 🅄 Issue | – | Korrektheit | offen |

**Status „erledigt“** heißt: Code und Tests sind da. Der von AGENTS.md verlangte Handcheck der
Suspended-Seite (I1/I2/I3) und ein grüner roher `npm run lint`-Lauf stehen weiterhin aus; siehe
die Verifikation in **N**. `npm run lint:ci` ist grün.

### Empfohlene Wellen

- **Welle 1 (klein, gut abgrenzbar, hoher Hebel):** H2, H3, K3, I2, dazu H6 und I1.
  **Stand 02.12.2026:** H2, H3, K3, I2, H6 und I1 sind umgesetzt; I1 braucht noch den
  visuellen Handcheck in Chrome.
- **Welle 2 (Kernpfade):** H5, H1, J1. **Stand 02.12.2026:** H5 ist innerhalb eines Kontexts
  umgesetzt (der kontextübergreifende Race bleibt offen), H1 ist umgesetzt, J1 ist mit den
  Stufen 1–2 umgesetzt; nur der längere Debounce bleibt offen.
- **Welle 3 (Feinschliff):** H9, H4, H8, H7, I3, K4, K5. **Stand 02.12.2026:** H4, H8, H7,
  I3, K4 und K5 sind umgesetzt; H9 ist entfallen (Battery entfernt). I3 ist gemessen (**N**)
  und braucht noch den visuellen Handcheck.
- **Welle 4 (Refactor-Serie, eigene Issues):** I5 in den Stufen 1–5. **Stand 02.12.2026:**
  Stufen 1, 2, 5 sowie die `gsUtils`-/Favicon-Kanten sind umgesetzt und gemessen
  (20 → 14 Module, 488,1 → 219,0 KiB). Die restliche Auflösung von `gsUtils`/`gsFavicon`
  bleibt ein eigener Folgeschritt; Idle-Suspend (Schritt 10) ist wegen der fehlenden
  Issue-Freigabe für die `idle`-Permission nicht umgesetzt.

**Nicht vergessen:** jede verhaltensändernde Maßnahme braucht eine Zeile unter `## [Unreleased]`
in `CHANGELOG.md`; I1 und I2 sind nutzersichtbar, I3/I4 sind bei korrekter Umsetzung unsichtbar
(I3 braucht trotzdem den Handcheck), I5 ist ein interner Refactor ohne CHANGELOG-Zeile; H3 und
H5 sind Bugfixes und brauchen den Test zuerst.
