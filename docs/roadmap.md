# Roadmap (Fork)

Priorität: 🔴 bald · 🟡 sinnvoll · 🟢 nice-to-have · ⚪ Idee
Stand 02.12.2026 · Manifest 9.1.0.3 · Branch `testing-bevor-merging-zu-eigen-+-mast`

## Offen aus dem aktuellen Stand

- 🔴 **Fehlenden Upstream-Commit einmergen:** `upstream/master` steht auf `adebe431`
  (12.11.2026); der Arbeitsbranch ist 133 Commits voraus, aber einen Upstream-Commit dahinter.
  Vor dem nächsten Release den Merge nach [UPSTREAM_UPDATE.md](UPSTREAM_UPDATE.md) fahren.
- 🟡 **Manueller Handtest im Unpacked-Profil** nach [TESTING.md](TESTING.md) für die UI-Punkte,
  die der E2E-Lauf nicht abdeckt (Custom-Times, Favicon, ZeroRAM, Kontextmenü, I3 sobald
  umgesetzt).
- 🟡 **`externally_connectable` im Manifest festlegen**: `onMessageExternal` akzeptiert aktuell
  Messages von jeder anderen Extension. Entweder gewünschte Sender-IDs whitelisten oder den
  Listener entfernen, falls keine externe Nutzung geplant ist.
- 🟡 **„Test list“-Button für Custom-Times** analog zu Whitelist/Always-Suspend
  (`testWhitelistBtn`-Pattern in `options.js`): zeigt, welche offenen Tabs von welcher Regel mit
  welchen Minuten getroffen werden. Rein additiv.
- 🟡 **Performance-Audit-Welle 3 fortsetzen**: H7 (Hotkey-Trigger), I1 (Snoozy-Bilder),
  I3 (`style.css` für die Suspended-Seite schneiden), J1 (Session-Snapshots), K4/K5.
  Details und Messungen: [performance-audit.md](performance-audit.md).
- 🟢 **I5-Modulgraph entkoppeln** (Stufen 1–5, eigene PRs): größter Hebel bei vielen
  suspendierten Tabs, aber erst nach den kleineren Hot-Path-Fixes. Stufen 1–2 allein bringen
  auf der Suspended-Seite messbar nichts (0 KiB); die Entkopplung beginnt mit Stufe 3.

## Erledigt

- ✅ **Battery-Unterstützung komplett entfernt** – Offscreen-Dokument, `offscreen`-Permission,
  beide Battery-Optionen, `isCharging`-Pfade in Tabs/Popup/Debug und die zugehörigen Tests;
  auf einem Desktop ohne Akku gibt es damit keine battery-bedingte Blockade der automatischen
  Suspension mehr (02.12.2026).
- ✅ **QoL: Popup markiert eine Custom-Regel `0`** – „Automatic tab suspension disabled.“
  bekommt den bestehenden `(custom)`-Suffix, wenn eine URL-Regel (nicht die globale
  Einstellung) das Suspendieren verhindert (02.12.2026, `gsCustomSuspend.isCustomNever()`,
  `tests/gsCustomSuspend.popupDetail.test.js`).
- ✅ **History-Cleanup beim Unsuspend** – der Original-Visit wird beim Suspend im Tab-State
  festgehalten und nach `chrome.tabs.update` gezielt gelöscht; der Platzhalter-Visit bleibt
  ebenfalls draußen. E2E prüft Suspend → Reload → Unsuspend und die Existenz des
  Platzhalter-Eintrags vor dem Cleanup (02.12.2026, `c68a8110`/`1f28386a`).
- ✅ **Performance-Welle H4/H6/H8** – Timer-Sweep liest Fokus und aktive-Schutz-Option
  einmal statt pro Tab; Browser-URL-Regex wird gecacht; App-Fenster-Typ wird pro Fenster
  gecacht und bei `windows.onRemoved` invalidiert (02.12.2026).
- ✅ **Performance-Welle H1/H2/H3/H5(a)/K3** – Fingerprint-Cache, ein Tab-State-Read,
  sequenzierter Alarm-Sweep, gebatchte/awaited Tab-State-Writes und korrigierter `debounce()`
  (01.12.2026).
- ✅ **`innerHTML`-Datenpfade geschlossen** – `setUrl`, `sessionTitle`, `setTitle`, `setReason`
  und `createEl` schreiben Text; Bewertung und Restfälle in
  [ISSUE-innerhtml.md](ISSUE-innerhtml.md).
- ✅ **Unit-Tests** – Vitest-Suite mit **45 Dateien/602 Tests, alle grün** (02.12.2026); die
  frühere Numeric-0-Erwartung ist geschlossen.
- ✅ **E2E-Suite** – **42/42** in Chrome for Testing 157, inklusive Reload-Unsuspend,
  Platzhalter-History, Scroll-Restore, `autoDiscardable`, Popup und Security-Fällen.
- ✅ **CI + Lint-Baseline** – `npm run lint:ci` grün; Baseline am 02.12.2026 auf **841**
  Einträge aktualisiert, `tests/e2e/.tools` ausgenommen. Der rohe `npm run lint` bleibt mit
  **115 Errors/753 Warnungen** als Upstream-Backlog rot.
- ✅ **Promise-Executoren** – alle 12 `new Promise(async …)`-Stellen eliminiert (19.09.2026).
- ✅ **Tab-Strip-Kontextmenü** – wieder aktiv, Chrome-<150-Guard per `try/catch`
  (28.10.2026, `f95d6b11`).
- ✅ **Branch-Situation** – `testing-bevor-merging-zu-eigen-+-mast` ist der aktive Branch;
  `eigen-9.1.0-neu` bleibt als Referenz. Ältere Arbeitsstände existieren nur noch in der
  Git-Historie, nicht mehr als lokale Branches.
- ✅ **Neuaufbau auf Upstream 9.1.0** – alter Merge verworfen, Branch von `upstream/master`
  aufgebaut, Fork-Patch 3-Wege angewendet (09.11.2026).

## Ideen für weitere Fork-Features

- 🟡 **Custom-Times-Regel per Kontextmenü anlegen** („Diesen Tab nach X min suspendieren“ →
  fügt `<host> : X` an).
- 🟡 **Regel-Validierung in den Optionen**: ungültige Zeilen (kein `:`, negative Zahl, kaputte
  Regex) inline markieren statt stillschweigend zu ignorieren.
- 🟢 **Export/Import der Fork-Settings** getrennt vom Upstream-Backup (nur
  `gsCustomSuspendTimes`), um bei einem Upstream-Storage-Umbau nichts zu verlieren.
- 🟢 **Favicon-Passthrough auch für `blob:`/`chrome://favicon`-Fälle** prüfen – aktuell nur `data:`.
- ⚪ **Regel-Typ „Zeitfenster“** (z. B. `youtube.com : 120 @ 18-23`) – nur wenn wirklich gebraucht.
- ⚪ **Migration weiterer Suspender-Formate** (UnaSuspender, Tab Suspender) nach dem
  ZeroRAM-Muster in `convertForeignSuspendedUrl()`.

## Upstream beobachten

- `upstream/master` trägt v9.1.0 (`adebe431`, 12.11.2026); der Arbeitsbranch ist einen Commit
  dahinter. Vor jedem Merge prüfen, welche Linie den gewünschten Stand trägt.
- Upstream-`[Unreleased]`-Block lesen – neue Options-Keys oder ein Umbau von
  `calculateTabStatus()` sind die wahrscheinlichsten Konfliktquellen.
- Sollte Upstream die Executor-Stellen (Katalog §12) selbst anfassen: deren Version gewinnen
  (semantisch identisch erwartet) – Details ADR-010.
- Upstream #551 (Tab Health) ist gemergt; der Fork-Hook `shouldIgnoreDiscardedGroupedTabs()`
  bleibt für den Discard-Fall aktiv (drei `[FORK]`-Stellen in `health.js`) und ist beim Merge zu prüfen.

## Lint & CI-Pflege

- 🟢 **Lint-Backlog abbauen** (841 eingefrorene Verstöße): die Warnungen sind großteils
  `--fix`-bar; nach jeder Fix-Runde die Baseline per `npm run lint:baseline` schrumpfen lassen.
- 🟢 **`no-floating-promises` / `no-misused-promises` reaktivieren**: in `eslint.config.mjs` als
  TODO markiert; mit der Baseline-Mechanik gefahrlos einschaltbar.
- 🟢 **`check-locales` zum harten Gate machen**, sobald der Crowdin-Sync die 16 pending Locales
  nachzieht (`continue-on-error` aus dem Workflow entfernen).

## Bewusst NICHT geplant

- Kein eigener Build-Step / Bundler (Upstream lädt `src/` direkt).
- Keine Verteilung über den Chrome Web Store (privater Fork, „Load unpacked“).
- Keine Übersetzung der Fork-Strings über `en`+`de` hinaus.
