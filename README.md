# Mzakrati (مذاكرتي)

An offline-first Arabic study tracker. It records time per subject, session by session, and shows where the time went. No framework, no build step, no server, and nothing leaves the device.

**[Open the app](https://ibrahay-04.github.io/mzakerati/)**

## Install it on your device

The app is a PWA, so it installs from the browser and runs from the home screen like any other app.

- **iPhone**: open the link in Safari, tap the share button, and choose "Add to Home Screen".
- **Android**: open the link in Chrome, and from the menu choose "Install app" or "Add to Home Screen".

After that it opens from its icon like any app, and it works with no internet.

## What it does

- **Sessions**: start a session from a subject, stop it and save it. A session can carry a short note and an optional target in minutes; when the target is reached the app chimes once and, if notifications are allowed, posts one. If you forget to stop it, edit the end time later.
- **Breaks**: counted next to study time, and reported as rest per hour of study.
- **Goals**: a daily goal, a weekly goal, and per subject a session goal and a weekly target, each with its own progress bar.
- **Subjects**: each one has a colour, a goal and a weekly target; archiving a subject keeps its history.
- **Stats**: day, week, month and all time, each compared with the previous period; a daily chart for the last 14 or 30 days, an hours heatmap, the day streak, the best day, and a breakdown by subject.
- **Assistant**: answers questions about your own numbers, offline.
- **Summary image**: 1080×1920 or 1080×1080, drawn on the device from the same numbers on screen, to save or share.
- **Backup**: a JSON backup with a checksum, a CSV export, and snapshots you can restore.
- **Overlap check**: the data card says when two records share minutes, because that is the one way to inflate your own history without noticing.

## How it is served

GitHub Pages serves the root of `main` at https://ibrahay-04.github.io/mzakerati/. There is no build step and no CI: the files in the repository are the files the site serves. Every path in the app is relative (`./...`), so it runs unchanged from the `/mzakerati/` subpath, and the service worker's scope is `./`.

Open it over http(s). On `file://` the app still runs, but the service worker does not register, so there is no offline shell.

## The five files that ship

- `index.html` (about 555 KB): the shell, the CSS, every screen (home, sessions, subjects, stats and the sheets), the statistics, the export and import, and the service-worker registration. It still owns the app's live state.
- `storage.js`: `window.MZK_STORAGE(deps)`. The database handle and the schema: open, get, put, delete, get all, the record validators, the state normaliser, the migration and the stamp helpers. It does not own the live state.
- `ui.js`: `window.MZK_UI_FACTORY()`. The assistant sheet wiring: messages, chips, the input, the transcript log and its replay, and the `window.MZK_BOT` handle the diagnostics use.
- `assistant.js`: `window.MZK_ASSIST_FACTORY(deps)`. The assistant. A pure function of the state snapshot: no DOM, no storage, no network.
- `sw.js`: the service worker. The precache list, network-first navigation with a 2.5 second cap, stale-while-revalidate for static assets, and a cache name that every release bumps.

No modules and no bundler: each script publishes one name on `window`, and the app calls the factory once and keeps the result. The code is ES5 on purpose (no arrow functions, no `let`/`const`, no template literals), because it has to run on the browsers these phones actually have.

The rest of the repository is assets: `manifest.webmanifest` (install metadata, one shortcut to the stats screen, splash colours), eight `ibm-plex-arabic-*.woff2` files (weights 400, 500, 600 and 700, Arabic and Latin subsets, served from this origin rather than another site), the icons (`icon.svg`, `icon-180.png`, `icon-192.png`, `icon-512.png`, `icon-maskable.svg`, `icon-maskable-512.png`), `screenshot-home.png` for the install prompt, and `docs/` with the screen images.

## Storage

One IndexedDB database, `mzakerati_db`, at version 3. Records live one per key, so a write costs the change rather than the history.

Object stores:

- `subjects`: keyPath `id`.
- `sessions`: keyPath `id`, index `byStart` on `s`.
- `breaks`: keyPath `id`, index `byStart` on `s`.
- `meta`: three out-of-line keys. `main` holds `{v, active, clearedAt}`, the small object that describes the running timer and the schema number. `rollup` holds `{v, updatedAt}`, the rollup's version and freshness. `settings` holds the settings record: the two goals, mute, snooze, last export, the change counter, the backup-banner flags and the persisted flag.
- `rollup`: keyPath `k`, one record per local day: `{k, studyMs, brkMs, byHour[24], bySubj{sid: ms}, sessBySubj{sid: count}, sessions, breaks, longest, longestFull}`.
- `snapshots`: autoIncrement `id`, `{label, at, state}`: a whole pre-mutation copy of the state.
- `logs`: autoIncrement `id`: the error ring, written out so the error that blanked a screen survives a reload.
- `state`: the v1 whole-state record, out-of-line key. Nothing writes it any more. It stays as the fallback for a build still open in another tab, and nothing deletes it.

The stored state, schema 3:

```js
{
  v: 3,
  subjects: [{ id, name, color: '#rrggbb', goal: 1..1440|null,
               weeklyGoal: 1..10080|null, archived: bool, upd }],
  sessions: [{ id, sid, s, e, upd, note? }],
  breaks:   [{ id, sid: string|null, s, e, upd, note? }],
  active:   { type: 'study'|'break', sid, s,
              target?: 1..600, targetHit?: bool, note? } | null,
  clearedAt: number
}
```

`s` and `e` are epoch milliseconds, `note` is capped at 40 characters, and `upd` is the per-record last-write stamp. `upd` is what settles a collision between two copies of the same record: the higher stamp wins, whatever the change was.

What the storage layer enforces:

- **Schema 3, migrated at read time.** A v1 record becomes v2 and then v3. The v3 step adds `upd` to every record: a session or a break takes its own end time as the stamp, a subject takes 0 so any later edit beats it.
- **A newer record is read-only.** If the stored `v` is higher than this build's `SCHEMA`, the page reads it, never writes it, and says so on screen. It does not rebuild a newer record in the older shape and stamp it with the older number.
- **A record is kept only if it is a real interval**: end after start, no longer than 24 hours, starting after 2000, not in the future. A session whose subject is gone keeps its minutes on one archived subject called مادة قديمة (`id: 'old-subject'`). A duplicated id gets a fresh one. The caps (500 subjects, 250,000 records, newest kept) bound what a hostile file can ask for; the app itself cannot reach them.
- **Writes are deltas.** A write compares the live state against a stamp map of what is already on disk, then writes only the records that changed, only the days those records touch, and the `meta` record when the timer changed. A save never rewrites the history.
- **The rollup is derived data, written in the same transaction as the records it describes.** It is rebuilt from the records at boot when it is missing, when its stored version is below `ROLLUP_V` (2), or when its `updatedAt` is older than the newest record, so a crash between a record write and a rollup write cannot leave a rollup that disagrees with the records. Day and all-time answers read the rollup instead of scanning the history.
- **The first frame comes from a small mirror.** `localStorage['study.boot.v2']` holds the running timer, the subject list, the two goals, the mute flag and a revision, which is enough for the home cards to paint before IndexedDB answers; the totals wait for the database. The old `study.v1` key is still read, and `study.migrated.v2` records that the one-time move happened. Settings have their own mirror, `study.settings.v1`, holding the three values the first paint needs.
- **One-time v1 move.** On the first boot with the new shape, the old whole-state record is read, normalised and written into the per-record stores, and the old record is left exactly as it was.
- **A slow database does not hold the app hostage.** If the open has not answered in 2.5 seconds, the page paints from the mirror and marks itself late; when the open lands it reads the stored history, unions it with what the page already has, writes the union once, and only then lets writes through.
- **One write per burst of taps.** The persist timer coalesces at 140 ms, so holding a button does not cost a transaction per frame.

## Backup, import and snapshots

- **JSON backup** (`mzakerati-YYYY-MM-DD.json`): `{app: 'mzakerati', v: 1, schema, appVersion, exportedAt, counts, subjects, sessions, breaks, active, dayGoal, weekGoal, settings, integrity}`. `integrity` is `sha256-<hex>` over a canonical form of the data (fixed field order, normalised values), not over the file bytes, so export, import and export again always agree. It is an unkeyed checksum: it catches a truncated or edited file, not a deliberate forgery. A file with no `integrity` field imports as it always did, and the v11.1 canonical form, which carries no weekly fields, is still accepted.
- **Import** refuses a file whose `schema` is newer than the build's, verifies the checksum before it touches anything, takes an `import` snapshot of the state it is about to replace, and replaces rather than merges.
- **CSV export** of sessions and breaks: date, kind, subject, from, to, minutes, the same duration string the app shows, and the note. A cell that starts with `=`, `+`, `-`, `@`, tab or carriage return is prefixed with `'`, so a spreadsheet cannot run it.
- **Snapshots** are taken before every delete and every import, labelled `delete-interval`, `delete-subject`, `import` and `pre-restore`. Six are kept, or two once the store passes 20,000 records. They are listed, restored and deleted from the data card.
- **The backup nudge is not assumed.** Exporting asks whether the file actually landed, and only a yes records the date.

## The assistant

`assistant.js` is a factory. `window.MZK_ASSIST_FACTORY(deps)` returns `{answer, knowledge, html, plain, corpus, fx, methods, period, markNames, S, coverage, version, owner, routeKey, knowledgeBuilds}`. It reads nothing from the DOM, writes nothing to storage and calls nothing on the network; everything it needs from the app arrives in `deps`. If the file is missing the app still boots and still tracks; only the assistant is gone.

A question goes through three stages: normalise, extract, score. One knowledge snapshot is built per question and shared by the router, both engines and the provenance lines.

Two engines answer, and the ownership is declared rather than implied:

- `BOT_OWNER` maps each intent to `new` or `legacy`. `new` is the reasoning engine; `legacy` is the older path, kept for the questions it already answers correctly.
- One intent is split by reading: `total` over all time belongs to `new` as `total:all`, and `total` over a named period stays on `legacy`.
- Every reply carries `r.engine`, so any answer can be traced to the engine that produced it.

The assistant also carries:

- `BOT_METHODS`: ten study methods (Pomodoro, spaced repetition, active recall, Feynman, interleaving, Leitner boxes, sleep, exam triage, focus, summarising notes), each with its steps, the reason behind it, and the data point it ties its advice to.
- `BOT_CORPUS`: 61 cases, 60 questions and one three-turn sequence, each with the intent, the facts the answer must contain and the fixture state it runs against. One case is recorded as a known failure: the tags answer reads items the knowledge snapshot never collects, so it reports empty.

## When something goes wrong

- `?safe=1` opens the subjects screen, and with it the data card with export, import and snapshots, without going through the home screen. It is the way in when the home render is what broke.
- `?debug=1` exposes `window.APP`, the hooks the diagnostics use. Without it the live page exposes nothing.
- The diagnostics suite ships inside `index.html` and runs from `window.APP.runDiagnostics()`. It runs in its own scratch database (`mzakerati_diag`), puts `localStorage` back to exactly what it held, and nothing it does lands in the real store.
- Save health is tracked as `ok`, `degraded` or `failed`. A failed write retries with backoff and tells the user to take a backup, instead of failing silently while the timer keeps running.
- Errors go to an in-memory ring and to the `logs` store, so the one that blanked a screen is still readable after a reload.
- A new service worker parks in the waiting state and the page offers an update bar; the swap happens on a tap, never under the user's hands.

## Release rule

One release touches four literals in one commit, so they cannot disagree:

- `APP_VERSION` in `index.html`
- `CACHE` in `sw.js`
- `version` in `assistant.js`
- the release entry in this file

The app compares the assistant's `version` against `APP_VERSION` at boot and logs a mismatch. The data card prints `APP_VERSION` only; it does not print a cache name it cannot verify from the page.

**Log rule**: every release gets a `### vN` heading, its first bullet is always the cache name, and after it a bullet for each change the user sees or feels. No bullet without code that changes with it.

## Try it locally

```sh
python3 -m http.server 8000
```

Then open `http://localhost:8000`. Use a server rather than opening the file directly if you want the offline shell: the service worker only registers on http(s).

## Changelog

Latest release **v24.6.3**.

### v24.6.5: a break counts as a break
- Cache `mzakerati-v24.6.5`: a break's minutes go to the break total instead of the study total. Recording one used to add its length to the day's study time and to the day's session count, and to the all-time figures, until the day's totals were rebuilt; deleting one took the minutes off study instead.
- The all-time session count no longer counts each subject as a session, and the app stops writing a day that is not a date.
- A database that throws while being read is treated as a failed read: the app keeps the warning up and writes nothing, instead of opening as a new install.

### v24.6.4: eleven defects, fixed where they live
- Cache `mzakerati-v24.6.4`: activating the new worker deletes only this app's own caches, so the other apps published on the same account keep their offline copy.
- A save that fails now says so, retries, and never counts the same session twice: before, a failed write either hung forever or left the day's total with a session that was never stored.
- After an import or a snapshot restore the all-time totals and the streak describe the data you just restored, without a reload; a second tab follows the first.
- A read that does not answer is retried instead of being shown as an empty history, and nothing is written over a history the app has not read.
- Restoring a snapshot or importing a backup says it worked only after the write lands.
- The assistant lists your activities again instead of answering that there are none.
- A session whose end time you type stores the instant you typed, on the two days a year the clock changes.
- Cancelling a session, closing it from the end-time sheet, or switching to a break on a page that opened a newer build's data is refused instead of reporting a change that was never saved.
- A backup from a newer build says so, instead of being called an invalid file.
- Deleting a session no longer reads the whole history back to prune the snapshots, and the sessions screen no longer sorts every record to show thirty days.

### v24.6.3: the hardening branch goes live
- Cache `mzakerati-v24.6.3`: the per-subject session count is read from each day's own count. A day with two subjects used to add that day's sessions to each subject studying it, so 22 sessions could read as 42 on the subjects screen and in the data card.
- Storage is one record per key with a per-day rollup, so a save costs the change and not the history, and the history stops being rewritten on every tap.
- The database and the assistant sheet wiring moved out to `storage.js` and `ui.js`; `index.html` keeps the screens, the stats and the export.
- A database that does not answer within 2.5 seconds no longer leaves a blank screen: the app paints from the mirror and merges the stored history when the open lands.
- The error that blanked a screen survives a reload: errors are written to the `logs` store as well as the in-memory ring.
- A save that fails says so and retries with backoff, instead of the timer running on with nothing recorded.
- The diagnostics run in a scratch database and put the real one back, so a check can no longer leave a fixture in the real data.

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
- 32 items closing the gap between what the app says and what it does: editing a subject sticks, windows are calendar-based and not 24 hours, there are no future minutes, and every button is 44×44.

Releases from v2 through v16.1 are recorded in their commit messages.
