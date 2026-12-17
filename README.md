# Mzakrati (مذاكرتي)

An offline-first Arabic study tracker: it logs time per subject and shows you where your time went. No dependencies, no server.

**[Open the app](https://ibrahay-04.github.io/mzakerati/)**

## Install it on your device

The app is a PWA, so it installs from the browser and runs from the home screen like any other app.

- **iPhone**: open the link in Safari, tap the share button, and choose "Add to Home Screen".
- **Android**: open the link in Chrome, and from the menu choose "Install app" or "Add to Home Screen".

After that it opens from its icon like any app, and it works with no internet.

## What it does

- **Sessions**: start a session from a subject, stop it and save it. If you forget to stop it, edit the end time later.
- **Breaks** next to study time, counted in the ratio between them.
- **Goals** for the session, the day and the week in minutes, each with a progress bar.
- **Subjects**: each one has a color and a goal, and you can archive a subject without losing its history.
- **Stats**: daily, weekly and monthly, compared with the previous period, a chart, an hours heatmap, and a day streak.
- **Assistant** that answers from your own data, without sending anything anywhere.
- **Summary image** for the period, a 1080×1920 story or a 1080×1080 square, to download or share.
- **Backup**: a signed JSON backup, a CSV export of sessions, and saved snapshots you can restore to.

## Your data

- Everything is stored on your device in IndexedDB, with a fast mirror in `localStorage` so it opens quickly.
- No server receives your data, and there is no analytics and no tracking.
- A service worker caches the app itself after the first visit, so it works offline.
- **Take a backup from «تصدير نسخة» now and then**. If you clear your browser data, the backup is what brings you back.

## The files that ship

| File | What it owns |
| --- | --- |
| `index.html` | The shell: HTML, CSS, the screens, the ticker, the sheets, and the inline boot block that builds the factories in order. |
| `storage.js` | The database layer and the shape of a record: `idbOpen`, `dbGet`, `dbPut`, `dbDelete`, `dbAll`, and the normalisers (`normalize`, `normalizeState`, `migrateState`, `emptyState`). It owns the `db` handle, `dbState` and `dbPutCalls`, exposed as `STORAGE.state.*`. |
| `assistant.js` | The assistant, as pure functions: one entry point, the intent table, the corpus, the replies. It touches no DOM. |
| `ui.js` | The assistant sheet's DOM wiring (`wireBot`), moved out of `assistant.js` so that file can keep its promise. |
| `sw.js` | The service worker, the cache name and the offline `ASSETS` list. |
| `manifest.webmanifest` | Install metadata, shortcuts, splash colours. |
| `ibm-plex-arabic-*.woff2` | 8 font files (4 weights × Arabic/Latin), hosted with the app rather than another site. |
| `icon*.svg` / `icon-*.png` | The app icons, including the Android maskable set. |
| `screenshot-home.png`, `docs/` | The install image and the screen images. |

No framework, no build step, no bundler, and no dependency on any external
library. The scripts load in order with plain `<script>` tags — `storage.js`,
`assistant.js`, `ui.js` — and then one inline block builds the factories and
boots. There is no bundler, so the order in `index.html` is the dependency
order.

The split is partial on purpose: `calc.js`, `export.js` and `diagnostics.js` are
still inside `index.html`. The calculation functions are entangled with the
render loop and with a diagnostics block that reads the app's own source text,
so moving them is a separate job with its own proof.

To try it locally: `python3 -m http.server 8000` and then open
`http://localhost:8000`.

## Storage

- **IndexedDB** `mzakerati_db`, version **3**. Stores: `state` (the v1 fallback),
  `snapshots` (`id`), `meta` (key/value), `subjects` (`id`), `sessions` (`id`,
  index `byStart`), `breaks` (`id`, index `byStart`), `rollup` (`k`, one record
  per day), `logs` (`id`, autoIncrement, the error log, capped at 50).
- **The schema number** is `SCHEMA = 3`, and a record with a higher one puts the
  page in read-only mode rather than migrating it backwards.
- **Settings** are one record at `meta/'settings'`: `dayGoal`, `weekGoal`,
  `mute`, `snooze`, `lastExport`, `dirtyCount`, `bannerDismiss`, `persisted`.
  One adapter reads and writes it, and nothing else touches `localStorage`
  except the mirror below.
- **The mirror** is `study.boot.v2` (the whole state, for the first paint) plus
  `study.settings.v1` (the two goals and mute, the three settings the first
  paint needs before IndexedDB answers). `study.v1` is the v1 record, kept as a
  fallback for one version; `study.migrated.v2` stamps the migration.

### Migration rules

- A v1 record is read, normalised, written into the per-record stores, and left
  in place: a downgrade still finds it.
- Settings migrate once, after hydration, from the eight old keys into the one
  record. The old keys stay for one version.
- A page that opened a record from a newer build writes nothing at all,
  migration included.
- Two tabs merge by record id, and a collision is settled by the record's own
  `upd` stamp: the copy written last wins.

### Backup rules

- The export is a JSON file signed with a SHA-256 over the canonical state, so a
  truncated or edited file is refused on import instead of landing.
- It carries the settings record as an additive `settings` field. `dayGoal` and
  `weekGoal` stay where they were so an older build still reads the file.
- Import applies `settings` when the file has it, and falls back to the old two
  fields when it does not.
- Six rolling snapshots are kept, taken before a mutation that can lose data
  (import, delete, restore).

## The assistant contract

- **One entry point.** `botAnswer(raw, st, now, ctx)` decides which engine
  answers, and every reply carries `engine` (`new` or `legacy`).
- **Ownership is declared, not implied.** `BOT_OWNER` maps a key to an engine:
  25 keys, 4 owned by the new engine and 21 by the legacy one. One intent is
  split by reading — `total:all` is the new engine's, `total` every other
  window — and a check requires a split key to declare its plain reading too.
- **The corpus is the specification.** 61 cases, each asserting intent, content,
  `slots.period` and `slots.subject` where the reply carries them, and a
  `notContains` holding the figure the same question gives on another fixture.
  The suite reports `PASS 60 FAIL 0 XFAIL 1 UNEXPECTED 0`: the one marked
  failure is the tags answer, whose reason is in the check and in `REPORT.md`.
- **Every keyword is reachable.** `coverage()` reports all 163 keyword entries
  and whether each can reach its own intent; 163 of 163 can, and none scores
  for another intent except the words two intents share, which are listed.

## Release

Three literals carry the version and must move together:

- `APP_VERSION` in `index.html`.
- `version` in the object returned at the tail of `assistant.js`.
- `CACHE` in `sw.js` (`mzakerati-<APP_VERSION>`).

Then add any new file the page loads to `sw.js`'s `ASSETS`, run
`node tests/run.js --all`, and publish. `versions-agree` fails when the three
disagree, and `shell-complete` fails when a file the page loads is missing from
`ASSETS` or an `ASSETS` entry does not exist.

## Tests

```
node tests/run.js --all           # every check, one process per check
node tests/run.js --unit U-16     # one unit
node tests/run.js --check c07     # one check
node tests/run.js --list          # what exists
```

The harness boots `index.html` in a stand-in DOM with a fake clock and a
shimmed IndexedDB, so a check can be about behaviour rather than timing. The
fixtures are the four synthetic stores in `tests/fixtures.js` (S to XL, up to
73,000 records) and the corpus in `assistant.js`. `tests/expected/` holds the
golden answers the corpus is compared against.

## Changelog

**Log rule**: every release gets a `### vN` heading, its first bullet is always the cache name, and after it a bullet for each change the user sees or feels. No bullet without code that changes with it.

**Release rule**: one release touches `APP_VERSION` (index.html), `CACHE` (sw.js) and this file, and
the three numbers are written in one commit so they can never disagree. The data card prints
`APP_VERSION` only; it does not print a cache name it cannot verify.

Latest release **v24.6.2**.

### v24.6.2: The longest streak and the study-day count show again
- Cache `mzakerati-v24.6.2`: a start that read the history back from the saved daily totals reported the longest streak as 0 and the study-day count as 0 while the current streak was right. The day set is now built from the same totals.

### v24.6.1: The history shows again
- Cache `mzakerati-v24.6.1`: v24.6 opened with an empty history on a real browser even though every record was still stored, because the database read asked for a result before the browser had finished the request. It reads it after the read completes, and the test database now fails the same way a browser does so this cannot hide again.

### v24.6: The infrastructure rewrite
- Cache `mzakerati-v24.6`: one record per record in the database instead of one giant value, so a write costs what changed rather than the whole history, and the 60,000-record cap is gone (250,000, and the oldest records are the ones trimmed).
- Saving failure is now visible within two seconds instead of disappearing, and `?safe=1` opens straight onto the data card when a screen does not paint.
- The assistant answers 6 ms at 82,000 records instead of 369 ms, and every answer says which engine produced it.
- «أطول سلسلة» reported zero next to a current streak of eleven; it now reads the state it was asked about.
- Quotes in a note are escaped again: the stricter `esc` was dead code behind a duplicate.
- The eight settings travel in the backup, and the ticker stops while the page is hidden.
- `index.html` is 10,455 lines instead of 10,771, with `storage.js` and `ui.js` split out.

### v24.5: Deletes stay deleted, and the assistant stops guessing
- Cache `mzakerati-v24.5`: a deleted subject no longer comes back on the next save or reload, and «تراجع» after deleting a session now keeps the record after a reload too.
- The assistant answers a study sentence with a study answer: «راح اذاكر مقدمة في الحاسوب» no longer gets a rest card.
- A daypart question («ذاكرت الصبح النهارده قد ايه؟») is answered for the period you named instead of all time.
- A tie between two intents asks which one you meant instead of picking one silently.
- Manual session times are correct on the two days a year the clock changes.
- An edit made in a second tab repaints the first one, and the floating assistant button is inert while a sheet is open.

### v24.4: The assistant is a floating button
- Cache `mzakerati-v24.4`: the assistant trigger is a round gold button at the bottom right on every screen, clear of the content and of the footer links, and it opens the same assistant sheet.

### v24.3: The fill is a full circle on today's disc
- Cache `mzakerati-v24.3`: the gold gradient is covered once on the disc, so the fill is now round.

### v24.2: Version and cache report the real build
- Cache `mzakerati-v24.2`: `APP_VERSION` and the cache are both `v24.2`, so the data card and the backup file show the build that is actually installed.

### v24.1: The assistant moved to `assistant.js`
- Cache `mzakerati-v24.1`: the assistant moved to `assistant.js` behind `window.MZK_ASSIST_FACTORY` so `index.html` stays under the 620 KB ceiling, and two answers stopped making up numbers: the busiest hour window and the day plan.

### v23.5: The assistant computes from the device's own numbers
- Cache `mzakerati-v23.5`: the assistant now works things out from the device's own data, offline and with no API.

### v23.4: One center for the disc and its label
- Cache `mzakerati-v23.4`: the big disc ring and the label inside it are now on the same center at every size.

### v23.3: The full-width bar is a fixed layer
- Cache `mzakerati-v23.3`: the bar that spans the screen width is now a fixed layer and does not cross the screen edges.

### v23.2: Idle state display and size limits
- Cache `mzakerati-v23.2`: the idle state display was fixed, the full-width bar was removed, and size limits were set.

### v23.1: The session card in landscape
- Cache `mzakerati-v23.1`: the running session card in landscape now fits a 390 px window, and the stop button is visible on screen.

### v23: Responsive sizes
- Cache `mzakerati-v23`: responsive sizes for phone, tablet and desktop, CSS only with no JavaScript.

### v22: Backup notice removed
- The "you have N changes since your last backup" notice no longer appears on the home screen at any count. The backup itself, its button, the last backup line and the snapshots all stay as they are in the data card.

### v21: Summary image
- The "capture the period summary" button produces an image of the period, a 1080×1920 story or a 1080×1080 square, drawn on the device from the same numbers on screen.

### v20: Arabic only
- English was removed completely: the dictionary, the switcher, the language button, and the direction is now fixed right to left.

### v18: Full correction against the contract
- 32 items closing the gap between what the app says and what it does, and 108 tests that prove each item: editing a subject sticks, windows are calendar-based and not 24 hours, there are no future minutes, and every button is 44×44.

Releases from v2 through v16.1 are recorded in their commit messages.

## Hardening

The contracts the app enforces are written down in
[ARCHITECTURE.md](ARCHITECTURE.md), and `tests/checks/u02.js` fails if an
invariant there has no check behind it.

The infrastructure work itself is on branch `hardening/v25`: 34 commits, 117
checks green, the storage rewritten to one record per record, the settings in
one record, the error log surviving a reload, `?safe=1` as a way in when a
screen does not paint, and the first two files split out of `index.html`.
`REPORT.md` on that branch carries the numbers and the units that are not done.
