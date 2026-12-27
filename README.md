<div align="center">

# مذاكرتي · Mzakrati

<div dir="rtl">

**متتبّع وقت مذاكرة عربي، بيشتغل من غير إنترنت، وكل أرقامه على موبايلك انت.**

بتدوس على المادة، بتذاكر، وبتوقف. التطبيق بيحسب النهاردة والأسبوع والسلسلة والإحصائيات، ومساعد جوّه التطبيق بيجاوب من أرقامك انت.

**لمن هذا التطبيق؟** لطالب بيمسك موبايله بإيد واحدة وعايز يعرف وقته راح فين، من غير حساب ولا سيرفر ولا تحليلات.

**تركيبه في 30 ثانية:** آيفون — افتح الرابط في Safari، دوس على زرار المشاركة، واختار «إضافة إلى الشاشة الرئيسية». أندرويد — افتحه في Chrome، ومن القائمة اختار «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية». بعد أول فتحة تكتمل فيها عملية التثبيت بيشتغل من غير نت خالص.

</div>

**A study timer that keeps your own record: every session, every subject, every hour, on your phone, offline.**

Arabic, right to left, installs from the browser like an app. Sessions, breaks, goals, detailed statistics, and an assistant that answers from your own numbers.

[Open the app](https://ibrahay-04.github.io/mzakerati/) · [Where it stands](#where-it-stands-now) · [For developers](#for-developers) · [Changelog](#changelog)

<img src="docs/home.png" width="300" alt="The home screen: a session running, today's total, the day goal and the streak">

</div>

## Contents

**For students**

- [Who it is for](#who-it-is-for)
- [Install it in 30 seconds](#install-it-in-30-seconds)
- [What it does](#what-it-does)
- [Privacy, security and offline guarantees](#privacy-security-and-offline-guarantees)
- [Known limits, by design](#known-limits-by-design)

**For developers**

- [Where it stands now](#where-it-stands-now)
- [How it was built](#how-it-was-built)
- [For developers](#for-developers)
- [Changelog](#changelog)

## Who it is for

Mzakrati (مذاكرتي, "my studying") records study time per subject, session by session, and shows where the hours went.

لمن هذا التطبيق؟ لطالب عايز يعرف وقته راح فين، بيدوس على المادة وبيذاكر وبيوقف، ومش عايز يفتح إكسل ولا يدفع اشتراك.

- A student who wants the record to be true: every session with its start and end, and every hour of it accounted for.
- Someone who studies in short bursts between lectures and wants a session logged in one tap, and fixed later if they forget to stop it.
- Anyone who wants their history to stay on their own phone, with no account to make and nothing sent anywhere.
- It is not built for a group: there is no sharing, no class dashboard, and nothing to sign in to.

It is built for a phone held in one hand. Start a session with one tap, stop it with another, and read the day's total without opening anything else. It was written for one student's real study routine and is used daily, so it favours a fast tap over a settings screen. The interface is Arabic and right to left only.

## Install it in 30 seconds

The app is a PWA. It installs from the browser and then opens from its icon like any other app.

- **iPhone**: open the link in Safari, tap the share button, then "Add to Home Screen".
- **Android**: open the link in Chrome, then from the menu "Install app" or "Add to Home Screen".

After the first load in which the service worker finishes installing, it works with no internet at all. The installed icon also carries a shortcut straight to the statistics screen.

**First session**: open the app, add a subject from «المواد» (a name and a colour are enough), tap that subject on the home screen to start, and tap stop when you are done. The session is saved with its start and end; the day's total, the streak and the statistics screen fill in from there. If you forget to stop it, fix the end time afterwards instead of losing the session.

## What it does

### Tracking

- **One tap to start, one to save.** The subject you studied last is always one tap away, so the common case costs nothing.
- **A session can carry a note and a target.** Notes have quick chips (review, problem solving, lecture, summary, practice). A target in minutes chimes once when it is reached and posts a notification if notifications are allowed; a one-shot timer is armed for the target instant, but if the phone is locked or the app is closed the alert can still be delayed until you return, depending on the device — no web app can promise otherwise. The screen is kept awake while a session runs. Taking a break does not end the sitting: resume restores the lesson, the note and the target (the target restarts per segment).
- **Forgot to stop it?** Fix the end time afterwards from the end-time sheet, or log the whole session after the fact with its start and end. Nothing is lost, and nothing is guessed.
- **A clash is caught before it is saved.** A manually entered or edited interval is checked against every record and the running timer, and saving over a clash takes a second, deliberate press. Imported overlaps are reported on the data card instead of being silently summed.
- **Breaks are measured, not guessed.** Break minutes are tracked beside study time and reported as rest per hour of study, so a long day is not mistaken for a long day of work.

<p align="center"><img src="docs/sessions.png" width="330" alt="The sessions screen: the running session at the top, then each day with its total and its breaks"></p>

### Goals

- A **daily total** and a **weekly total**, each with its own progress bar.
- Per subject, a **daily goal** and a **weekly target**, so a neglected subject shows up before the exam does.
- The **streak** counts days in a row with study, and the home screen shows the last seven days as a strip you can tap.
- No guilt banners. A missed goal is shown as a number, not as a notification.

### Statistics

<p align="center"><img src="docs/stats.png" width="330" alt="Statistics: the week against the previous week, the streak, and the split by subject"></p>

- **Day, week, month and all time**, each compared with the period before it.
- A **daily chart** for the last 14 or 30 days, an **hours heatmap**, the **streak** (current and best), the **best day**, and the **share of each subject**.
- An **activity breakdown** built from your own notes, so "review" and "problem solving" can be compared.
- Every chart is tappable: tap a bar or a cell to see the records behind it.

### Lessons, spaced review and exams

- **Lessons per subject**, in order, each `todo` / `doing` / `done` / needs-review. A session can be linked to a lesson; the link rides breaks and resumes, and a dangling link (lesson deleted) is shown as kept, not silently dropped.
- **Spaced review** on a done lesson: +1/+3/+7/+14/+30 calendar days. The reviews card appears only when something is due — a missed review is a number, not a nag. Snoozing never moves a due day earlier, and a manually logged lesson session links its minutes without moving the ladder.
- **Exams** with a countdown and a plan (target minutes, weekly-goal-derived, or lessons-left), several per subject, past exams kept as history. Exam and review days carry their calendar day beside the epoch, so a timezone move past 12 hours does not shift the day.

### The offline assistant

<p align="center"><img src="docs/assistant.png" width="330" alt="The assistant answering from the device's own numbers"></p>

- Ask in Arabic about your own data: today, a named period, a subject, the busiest hour, the plan for the rest of the day.
- It is **offline and deterministic**. It reads nothing from the network and computes from the same numbers on screen.
- It carries **ten study methods** (Pomodoro, spaced repetition, active recall, Feynman, interleaving, Leitner boxes, sleep, exam triage, focus, summarising notes), each tied to the data point that justifies it.
- If the assistant file is missing or fails to start, the app still boots and still tracks; the assistant button is disabled, labelled as unavailable, and explains itself instead of doing nothing.

### On the phone

<p align="center"><img src="docs/subjects.png" width="330" alt="Subjects with their goals and weekly progress"></p>

- **Responsive, CSS only**: phone, tablet and desktop layouts from the same markup.
- **Installable and offline**: a service worker precaches the shell and serves navigation cache-first from the current version's cache, so a page is never assembled from two releases; the network is used only when the shell is not cached yet.
- **Updates never happen under your hands**: a new version parks in the waiting state and the page offers a bar that swaps it when you tap.
- **Every control is at least 44×44** — chart columns and heatmap cells included, in rows that scroll sideways on a narrow phone — with haptics, reduced-motion and forced-colors support. The diagnostics hit-test controls in every sheet (lessons, exams, reviews included) with `elementFromPoint`, not just pseudo-element arithmetic; device hit areas at 320/360/390px are still to be confirmed on a phone.

## Privacy, security and offline guarantees

These are properties of the design, not settings: there is nothing to switch on, and nothing to switch off.

**Nothing leaves the device.**

- The history lives in the browser's own database on the phone. There is no account, no sync, no server, no analytics, and no request to any other site.
- The content security policy says the same thing in code: `default-src 'self'`, `font-src 'self'`, `connect-src 'self'`, `img-src 'self' data: blob:` (the summary image and its embedded font), `object-src 'none'`, `base-uri 'self'`, `form-action 'none'`, `frame-src 'none'`, `worker-src 'self'` (the service worker itself; `'none'` would block its registration), `manifest-src 'self'`. `script-src` is `'self'` only since v24.8.16 moved every script block out of `index.html`; `style-src` still carries `'unsafe-inline'` because rows carry generated style attributes. There are no inline event handlers, and no other origin is allowed anywhere in the app.
- The fonts are eight `woff2` files (weights 400, 500, 600 and 700, Arabic and Latin subsets) served from the app's own origin, so a page load fetches nothing from a font CDN.
- The backup file is the only way data leaves the phone, and it leaves because you exported it.

**It works with no internet.**

- The service worker precaches the shell on the first visit, bypassing the HTTP cache so a deploy visited inside the host's cache window cannot precache the previous release under the new name; once that install completes, the app opens offline. The core files (shell, stylesheet, scripts, manifest) must all cache or the install fails and the old cache stays; a non-core icon or font that fails is tolerated and filled in later, so the shell is guaranteed, not every asset. Navigation is cache-first from the current version's cache — an update parks in the waiting state and swaps only on a tap, the reload happens only when the new worker actually takes control, and a long visible session re-checks every 30 minutes. A first install claims the page immediately (there is no old worker to protect); an update never does.
- Navigation is one history entry per layer: home is the base entry, a sub-screen replaces the screen entry, and a sheet replaces the sheet entry — switching sheets or opening a confirm over a form never stacks dead entries, the in-app back arrow paints home itself, and Forward restores the screen or sheet Back left. Android Chrome and iOS Safari walks are still to be confirmed on devices.
- Every path is relative (`./...`), so the app runs unchanged from a subpath.

**The data can be checked and undone.**

- **A backup file you can check.** JSON with a SHA-256 checksum (`sha256-<hex>`) over a canonical form of the data, not over the file bytes, so export, import and export again always agree. It catches a truncated or edited file, not a deliberate forgery; a file with no `integrity` field still imports.
- **Import refuses a newer build** and verifies the checksum before touching anything, then replaces rather than merges.
- **Snapshots before anything destructive.** A whole-state copy is taken before every delete and every import, labelled `delete-interval`, `delete-subject`, `delete-lesson`, `delete-exam`, `import` and `pre-restore`. Six are kept, or two once the store passes 20,000 records, and they restore from the data card without reloading the page.
- **CSV export** of sessions and breaks, guarded against spreadsheet formula injection: a cell that starts with `=`, `+`, `-`, `@`, tab or carriage return is prefixed with `'`.
- **An overlap check.** The data card says when two records share minutes, because that is the one way to inflate your own history without noticing.
- **Save health is visible.** It is tracked as `ok`, `degraded` or `failed`; a failed write is retried with backoff and reported instead of failing silently while the timer keeps running.
- **Errors survive a reload.** They go to an in-memory ring and to the `logs` store, so the error that blanked a screen is still readable after a reload.

## Known limits, by design

- **Clearing the site's data wipes the history.** The backup file is the way back, and nothing else is.
- **There is no account**, so there is nothing to sign in to and nothing to sync. Moving to another phone is export, then import.
- **The record is per browser on that device.** A different browser, or a private window, starts empty.
- **Arabic only, right to left.** English was removed completely in v20.
- **The assistant answers only from the numbers it has.** With an empty store it says so instead of naming a figure.
- **A target alert is not guaranteed in the background.** It is armed with a timer for the target instant; where the operating system suspends the page, it fires on return instead. Locking the phone for one minute on a real device is the test that decides what a given phone does.
- **Clock jumps are corrected, sleep is not a jump.** The open timer slides with a wall-clock jump (and the correction is stamped so another tab cannot revert it); whether `performance.now()` pauses during sleep is device behaviour, re-anchored across every visibility edge.

## Where it stands now

- **This build is v24.8.41** (`APP_VERSION`, the service-worker cache name and the assistant's version all say so). GitHub Pages serves `main`; a build reaches it when its pull request merges.
- **Self-checks run in a scratch database** via `APP.runDiagnostics()`, which proves purity by hashing the real stores' content before and after (snapshot bodies are compared by key plus their metadata rows, not re-read whole); the same run puts the assistant through its 279-case corpus. Checks that cannot assert on the current device report **skip**, never a vacuous pass.
- **A shell, a stylesheet, six scripts and a service worker**: `index.html` (227 lines, 20,127 bytes on disk), `styles.css` (1,702 lines, 107,174 bytes), `app.js` (18,646 lines, 1,020,112 bytes), `assistant.js` (4,821 lines, 369,203 bytes), `storage.js` (915 lines, 49,854 bytes), `ui.js` (392 lines, 22,205 bytes), `pwa.js` (106 lines, 4,476 bytes), `lang.js` (15 lines, 614 bytes), `sw.js` (199 lines, 9,185 bytes). No dependencies, no build step, no CI: the files in the repository are the files the site serves.
- **Arabic only, right to left, ES5 JavaScript on purpose**, so it runs on the browsers these phones actually have.
- **One student's app in daily use.** The first commit is from 15 December 2026 and v24.7 landed on 19 December 2026; every release since came from that use.

## How it was built

Five stages, and the pivots that survived them:

| Stage | Releases | What changed | What survived it |
| --- | --- | --- | --- |
| 1. One file | v1, 15 December 2026 | A single `index.html` PWA with a timer, subjects and sessions. No framework, no build step, no dependencies. | It still ships as plain files and still has none. |
| 2. The design pass | v2–v10 | The cases that hurt first (live-tick sync, clash checks, mis-tap discard, notes and targets, the streak badge), then the look: IBM Plex Sans Arabic cached for offline use, haptics, then Obsidian Black and Royal Gold, squircle dials, capsule charts, the seven-day strip, and icons redrawn to match, maskable ones included. | The palette and the geometry are still the app's identity. |
| 3. The storage rewrite | v11 | Records moved to IndexedDB, one per key, with aggregates computed once instead of scanning the history. The service worker and a content security policy were hardened in the same pass. | A save costs the change, not the history. |
| 4. The assistant, and subtraction | v12–v23.5 | Break targets, system notifications, weekly goals, the activity breakdown, period navigation, then the local study assistant and its corpus. An English toggle arrived in v14 and v20 removed it completely (Arabic only, right to left). v15 moved the font onto the app's own origin, v18 closed a 32-item contract pass that made the app do what it says, v21 added the summary image, v22 removed the backup banner, v23 did responsive sizes in CSS alone, and v23.5 made the assistant compute from the device's own numbers instead of asking an API anything. | The assistant answers offline, and the page no longer carries a layer nobody used. |
| 5. The split, and the hardening | v24–v24.7, 19 December 2026 | The assistant moved to `assistant.js` so `index.html` stays under its 620 KB ceiling, the version and the cache name started reporting the real build, and the assistant became a floating button; v24.5 was sixteen fixes, mostly around deletes that came back and answers that guessed. Then v24.6's infrastructure rewrite was rolled back to v24.5, and v24.6.3 landed the same rewrite properly with `storage.js` and a per-day rollup, followed by the defect rounds of v24.6.4 to v24.6.8, the assistant's dayparts in v24.6.9 and v24.6.10, the chart gutter in v24.6.11, and the reading direction of the time range in v24.7. | The rewrite is only good if the history and the streak survive it. |

**The v24.6 lesson.** v24.6 shipped an infrastructure rewrite and the history and the streak stopped showing. Two hotfixes did not settle it, so the whole thing was reverted to v24.5, which is what `Revert to v24.5` in the history is. The same rewrite came back in v24.6.3 with the storage layer moved out, a per-day rollup written in the same transaction as the records it describes, and a check that reads a day window through the live rollup and compares it with the same records scanned, which is the path the sixteen defects of v24.6.6 had hidden in.

## For developers

The whole app is a shell, a stylesheet, six scripts and a service worker. There is no build step and no CI: the files in the repository are the files the site serves.

### Start here

Read these in this order and the rest follows. The structure below is the one that ships in v24.8.41. Line numbers are deliberately left out: they move with every release, and the names do not.

1. **`boot()` in `app.js`**: what happens on load, in the order it happens: mirror paint, hydrate from IndexedDB, first render, ticker.
2. **`render()`**: one function paints the current screen from the live state. If you want to know how a screen is built, start here.
3. **`persist()`, `flushPersist()` and `writeDelta()`**: how a tap becomes a stored record. The write is a delta, never a rewrite of the history.
4. **`hydrateState()` and `loadAll()`**: how the stored history becomes the live state, including what happens when the read fails.
5. **`renderStats()` with `periodStats()`**: how the numbers on the statistics screen are computed.
6. **`runDiagnosticsInner()`**: the checks. If you change something, this is where you prove it still works.
7. **`assistant.js`**, then **`storage.js`**, then **`ui.js`**, then **`sw.js`**: each has a header that states what it owns and what it deliberately does not.

### The repository

| File | Size | What it owns |
| --- | --- | --- |
| `index.html` | 227 lines (20,127 bytes) | The shell: head metadata, the sheet markup, and the script tags in load order. |
| `styles.css` | 1,702 lines (107,174 bytes) | The whole stylesheet, moved out of `index.html` verbatim in v24.8.16. |
| `app.js` | 18,639 lines (1,019,488 bytes) | Every screen, the statistics, export and import, and the diagnostics. It owns the live app state. |
| `pwa.js` | 106 lines (4,476 bytes) | Service-worker registration and the update bar. |
| `lang.js` | 15 lines (614 bytes) | The `window.MZK_LANG` pass-through stub left by the removed English layer. |
| `storage.js` | 915 lines (49,854 bytes) | `window.MZK_STORAGE(deps)`: the database handle, the schema, the record validators, the state normaliser, migrations and stamps. It does not own the live state. |
| `ui.js` | 392 lines (22,205 bytes) | `window.MZK_UI_FACTORY()`: the assistant sheet wiring, messages, chips, input and transcript replay. |
| `assistant.js` | 4,821 lines (369,203 bytes) | `window.MZK_ASSIST_FACTORY(deps)`: the assistant, as a pure function of a state snapshot. No DOM, no storage, no network. |
| `sw.js` | 199 lines (9,185 bytes) | The precache list, cache-first navigation and assets from the current version's cache only, and the cache name. |
| `manifest.webmanifest` | 33 lines (1,286 bytes) | Install metadata, the statistics shortcut, splash colours, and the install screenshot below. |
| `screenshot-home.png` | 132,632 bytes | The manifest install screenshot (390×844). Deliberately not precached: the offline shell does not need it. |
| `README.md` | — | This page. Its own size is deliberately not stated: it changes with this table. |
| `ibm-plex-arabic-*.woff2` | 8 files | Weights 400, 500, 600 and 700, Arabic and Latin subsets, served from this origin. |
| `icon*.svg`, `icon-*.png` | 6 files | Icons, including maskable ones. |
| `docs/` | 5 images | The screen images this page uses, taken from a development build with demo data. |

No modules and no bundler: each script publishes one name on `window`, the app calls the factory once and keeps the result. The code is ES5 on purpose (no arrow functions, no `let`/`const`, no template literals), because it has to run on the browsers these phones actually have.

### How a tap becomes a stored record

1. A control calls `save(state)` with the state it just changed.
2. `save` bumps a revision, writes a small mirror to `localStorage` so the next cold start can paint before IndexedDB answers, and schedules a write.
3. The write coalesces at 140 ms (`PERSIST_MS`), so holding a button does not cost a transaction per frame.
4. `writeDelta` compares the live state against a stamp map of what is already on disk, and writes only the records that changed, only the days those records touch, and the `meta` record when the timer changed.
5. Each touched day's rollup and the all-time aggregate are updated in the same transaction as the records they describe.

### How it is served

GitHub Pages serves the root of `main`. Every path in the app is relative (`./...`), so it runs unchanged from the `/mzakerati/` subpath, and the service worker's scope is `./`. Open it over http(s): on `file://` the app still runs, but the service worker does not register, so there is no offline shell.

### The stored state

One IndexedDB database, `mzakerati_db`, at version 4. Records live one per key, so a write costs the change rather than the history.

Object stores:

- `subjects`: keyPath `id`.
- `sessions`: keyPath `id`, index `byStart` on `s`.
- `breaks`: keyPath `id`, index `byStart` on `s`.
- `meta`: seven out-of-line keys. `main` holds `{v, active, clearedAt}`. `rollup` holds the rollup's own `{v, updatedAt}`. `settings` holds the two goals, mute, snooze, last export, the change counter, the backup-banner flags and the persisted flag. `tomb` holds the ids deleted on this device (`{v, ids}`), so a second tab cannot bring one back. `epoch` holds the replace counter (`{v, n}`), which only ever moves forward and makes a tab that knows an older value replace instead of merging its history back. `lessons` holds the lesson list (`{v: 1, items}`) and `exams` the exam list (`{v: 1, items}`), each written in the same transaction as the records it travels with and diffed by signature, so no database version bump was needed for either.
- `rollup`: keyPath `k`, one record per local day: `{k, studyMs, brkMs, byHour[24], brkByHour[24], bySubj{sid: ms}, sessBySubj{sid: count}, brkBySubj{sid: ms}, brkSessBySubj{sid: count}, sessions, breaks, startedSessions, startedBreaks, longest, longestFull, longestBreak, longestBreakFull}`. `sessions`/`breaks` count a record's slices on that day, so a session that crosses midnight is one slice on each; `startedSessions`/`startedBreaks` count the records that began on it, which is the number a person reads as "how many sessions". The shape version is `ROLLUP_V = 7` (7 added the break by-hour/per-subject buckets, so break figures from the rollup equal a scan).
- `snapshots`: autoIncrement `id`, `{label, at, counts, state}`.
- `snapshotMeta`: keyPath `id`, `{id, label, at, counts}` — written in the same transaction as its snapshot, so listing snapshots reads only these small rows and never clones a whole state. Snapshots written before DB v4 are backfilled into it on first listing.
- `logs`: autoIncrement `id`, the error ring, written out so the error that blanked a screen survives a reload.
- `state`: the v1 whole-state record. Nothing writes it any more; it stays as the fallback for a build still open in another tab.

The state, schema 5:

```js
{
  v: 5,
  subjects: [{ id, name, color: '#rrggbb', goal: 1..1440|null,
               weeklyGoal: 1..10080|null, archived: bool, upd }],
  sessions: [{ id, sid, s, e, upd, note?, lid? }],
  breaks:   [{ id, sid: string|null, s, e, upd, note? }],
  lessons:  [{ id, sid, title, status: 'todo'|'doing'|'done'|'review',
               ord, createdAt, upd, doneAt: number|null,
               revStep: 0..5, revDue: number|null, revDueDay?: 'YYYY-MM-DD', revLast: number|null }],
  exams:    [{ id, sid, date, dateDay?: 'YYYY-MM-DD', title, targetMins: 1..100000|null,
               planStart, createdAt, upd }],
  active:   { type: 'study'|'break', sid, s, upd?, iid?,
              target?: 1..600, targetHit?: bool, note?, lid?, rev?: 1, revAt?,
              rlid?, rnote?, rtarget?: 1..600, rrev?: 1 } | null,
  clearedAt: number
}
```

A lesson belongs to one subject; `lid` on a session or the running timer says which lesson it was for, and a `lid` that no longer resolves (deleted lesson, another subject's lesson) reads as no lesson while staying in storage, so undoing a lesson delete re-links its history. Lessons contribute no minutes anywhere. A done lesson carries a spaced-review ladder (`revStep`/`revDue`/`revLast`, +1/+3/+7/+14/+30 calendar days); `rev: 1` on the running timer marks a review session, so stopping it after a reload still advances the ladder, and `revAt` records when a running session was marked as a review partway through, so the ladder measures the review from the marking, never retroactively. A manually logged lesson session links its minutes to the lesson but does not move its status or ladder — it may be backdated, and only a live review session (or «عملتها») advances the ladder. Exam dates and review due days also carry their calendar day (`dateDay`/`revDueDay`, `YYYY-MM-DD`) beside the local-midnight epoch: after a timezone move past 12 hours (Cairo to Honolulu, say) the calendar day wins and the epoch is re-derived, instead of the day silently shifting; records written before the field existed keep the nearest-midnight snap and gain the field from the snapped day. Schema stayed 4 for that: the review fields are optional, so a v24.8.17 build reading that data drops the scheduling but keeps every lesson — losing review dates on a downgrade is acceptable, losing lessons would not be. An exam is a date (local-midnight epoch ms plus its `dateDay` calendar day) on one subject, with an optional title (≤60 chars) and an optional study target in minutes; `planStart` is when its plan window opened and only moves when the user explicitly restarts the plan. Several exams per subject are normal, past exams stay as history, and exams contribute no minutes anywhere.

`s` and `e` are epoch milliseconds, `note` is capped at 40 characters, and `upd` is the per-record last-write stamp, which settles a collision between two copies of the same record: the higher stamp wins.

What the storage layer enforces:

- **Schema 5, migrated at read time.** A v1 record becomes v2, then v3, which adds `upd` (a session or a break takes its own end time, a subject takes 0 so any later edit beats it), then v4 and v5, which only stamp: normalisation defaults the `lessons` and `exams` arrays and the optional `lid`, and the stamp is what makes an older build go read-only instead of writing lessons or exams away. There is no `DB_VERSION` bump: lessons and exams each live in one `meta` record (`meta/lessons`, `meta/exams`) written in the same transaction as the records around them, so an old tab still opens the database and simply reads newer data read-only. Lesson titles are 1–60 characters, capped at 500 per subject and 2,000 in total; exams are capped at 200, an exam whose subject does not resolve (or is مادة قديمة) or whose date is outside 2000 to five years out is dropped; a date that is not a local midnight (written in another timezone) snaps to the nearest local midnight, and when the file carries `dateDay` that calendar day wins over the snap; and ids are unique across subjects, sessions, breaks, lessons and exams.
- **A newer record is read-only.** If the stored `v` is higher than this build's `SCHEMA`, the page reads it, never writes it, and says so on screen.
- **A record is kept only if it is a real interval**: end after start, no longer than 24 hours, starting after 2000, and ending no later than a day after the moment of import — a record that ends in the future is not a record of something that happened. A session whose subject is gone keeps its minutes on one archived subject, مادة قديمة (`id: 'old-subject'`). A duplicated id gets a fresh one. The caps (500 subjects, and 250,000 records in total across sessions and breaks, newest kept) bound what a hostile file can ask for.
- **Tombstones are never evicted by age** — a stale tab could resurrect anything they forgot. Their bound is the replace epoch: an import/restore (epoch move) resets the map, so it holds only deletions since the last replace, one `meta/tomb` record of id→stamp pairs. Error signatures in memory are FIFO-capped at 200.
- **The rollup is derived data, written with the records it describes.** It is rebuilt at boot when it is missing, when its stored version is below `ROLLUP_V`, or when its `updatedAt` is older than the newest record, so a crash between a record write and a rollup write cannot leave the two disagreeing.
- **The first frame comes from a small mirror.** `localStorage['study.boot.v2']` holds the running timer, the subject list, the two goals, the mute flag and a revision, which is enough for the home cards to paint before IndexedDB answers.
- **A slow database does not hold the app hostage.** If the open has not answered in 2.5 seconds, the page paints from the mirror, marks itself late, and merges the stored history when the open lands.

### Backup, import and snapshots

- **JSON backup** (`mzakerati-YYYY-MM-DD.json`): `{app, v: 1, canon: 5, schema, appVersion, exportedAt, counts, subjects, sessions, breaks, lessons, exams, active, clearedAt, dayGoal, weekGoal, settings, integrity?}`. `integrity` is `sha256-<hex>` over the canonical form declared by `canon`, not over the file bytes; it is present whenever WebCrypto is available, and its absence is announced at export time rather than silent. It catches a truncated or edited file, not a deliberate forgery. Canon 5 covers lessons (including the review fields whenever they carry anything — a default is omitted, which is exactly the v24.8.17 canonical form, so its files still verify), `lid`, the review marker and its `revAt` marking instant when present, exams in a fixed field order including `upd`, the `dateDay`/`revDueDay` calendar days when present (absent means the older canonical form, so pre-field files still verify; editing a carried day is refused), and the extended counts. Array lengths are pre-capped before normalisation (far past anything the app can produce), so a hostile file of millions of tiny lesson/exam objects is refused instead of freezing the import; the device timing of that refusal is not yet measured on a phone. The `exams` array was reserved empty in v24.8.17/v24.8.18 files, so a backup from those builds (canon 5, schema 4, `exams: []`) imports here unchanged, while a tampered exam date, title, target or count is refused like any other edited record; older canon 2/3/4 files and files with no `integrity` field still import, and a declared canon edited down to a weaker shape is refused. The door is one-way: a backup written by this build will not import into an older build.
- **Import** refuses a newer `schema`, verifies the checksum before touching anything, takes an `import` snapshot of the state it is about to replace, and replaces rather than merges.
- **CSV export** of sessions and breaks: date, kind, subject, lesson, from, to, end date (overnight rows), minutes (two decimals, rounded), the readable duration and the note; times are device-local, and the export toast counts sessions and breaks separately and says so. A cell that starts with `=`, `+`, `-`, `@`, tab or carriage return is prefixed with `'`.
- **Snapshots** are taken before every delete and every import, labelled `delete-interval`, `delete-subject`, `delete-lesson`, `delete-exam`, `import` and `pre-restore`. Six are kept, or two once sessions plus breaks pass 20,000 records; the data card prints the number that applies to the current store.
- **The backup nudge is not assumed.** Exporting asks whether the file actually landed, and only a yes records the date.

### The assistant module

`assistant.js` is a factory. `window.MZK_ASSIST_FACTORY(deps)` returns `{answer, knowledge, html, plain, corpus, fx, methods, period, windowFor, provenance, markNames, S, coverage, version, owner, routeKey, examPlan, knowledgeBuilds}`.

A question goes through three stages: normalise, extract, score. One knowledge snapshot is built per question and shared by the router, both engines and the provenance lines.

Two engines answer, and the ownership is declared rather than implied:

- `BOT_OWNER` maps each intent to `new` (the reasoning engine) or `legacy` (the older path, kept for the questions it already answers correctly).
- One intent is split by reading: `total` over all time belongs to `new` as `total:all`, and `total` over a named period stays on `legacy`.
- Every reply carries `r.engine`, so any answer can be traced to the engine that produced it.

`BOT_CORPUS` holds 279 cases. Every case — and every turn of a sequence — declares intent, period, subject (null asserts none) and the exact chips as `{op, sid, mins, lid?, q?}`, plus the fixture it runs against; most cases also declare facts the answer must contain. The diagnostics' `assistant-corpus` check runs it at a fixed Saturday 23:30 and prints the count; a missing field, an unknown fixture, or any xfail fails the check.

### Diagnostics and safe mode

- `?safe=1` opens the subjects screen and its data card, with export, import and snapshots, without going through the home screen. It is the way in when the home render is what broke.
- `?debug=1` exposes `window.APP`, the hooks the diagnostics use. Without it the live page exposes nothing.
- The diagnostics ship inside `app.js` and run from `window.APP.runDiagnostics()` in their own scratch database (`mzakerati_diag`), with `localStorage` put back exactly as it was. No check count is claimed here: the count is whatever the last live-browser run printed, and it is only written down from such a run.
- Save health is tracked as `ok`, `degraded` or `failed`. A failed write retries with backoff and tells the user to take a backup.
- Errors go to an in-memory ring and to the `logs` store, so the error that blanked a screen is still readable after a reload.
- A new service worker parks in the waiting state and the page offers an update bar; the swap happens on a tap.

### Release rules

One release touches four literals in one commit, so they cannot disagree:

- `APP_VERSION` in `app.js`
- `CACHE` in `sw.js`
- `version` in `assistant.js`
- the release entry in this file

The app compares the assistant's `version` against `APP_VERSION` at boot and logs a mismatch. The data card prints `APP_VERSION + ' · بناء ' + APP_VERSION`.

**Log rule**: every release gets a `### vN` heading, its first bullet is always the cache name, and after it a bullet for each change the user sees or feels. No bullet without code that changes with it.

**Where the log lives**: this page keeps the v24.8.x and v24.7 releases open and folds v24.6.9 and older by series, newest first, so the history stays searchable in one place.

### Run it locally

```sh
python3 -m http.server 8000
```

Then open `http://localhost:8000`. Use a server rather than opening the file directly if you want the offline shell: the service worker only registers on http(s).

## Changelog

Latest release **v24.8.41**. The v24.8.x and v24.7 releases are open; v24.6.9 and older are folded by series. Every release has its own entry, newest first, and from v23 on the first bullet is the cache name it shipped with.

### v24.8.41: locked-phone time stays in the timer

- Cache `mzakerati-v24.8.41`: a bug reported from real use — locking the phone while a timer ran erased the locked stretch from the session on unlock, as if the timer had paused. The clock guard compared the wall clock against a `performance.now()` anchor on the visibility-return edge; sleep pauses `performance.now()` on real phones while `Date.now()` advances, so every lock over a minute read as a device-clock jump and the open session's start was slid forward by the locked duration. The visibility handler now re-anchors the guard across every hidden stretch without comparing drift, so locked time counts as real elapsed session time (the stored start timestamp never moves). Clock-jump protection while the page is visible is unchanged — the ticker and the timer actions still slide the start on a genuine jump. Accepted trade-off, documented in the code: a manual device-clock change made specifically while the screen is locked is indistinguishable from sleep and is no longer detected; that is preferable to erasing real study time on every lock. Verified with a headless harness simulating sleep (wall clock +30 min, monotonic paused): before the fix the session start slid +30 min and elapsed stayed at 10 min; after, the start is unchanged and elapsed includes the locked 30 min, a visible +1 h jump still slides, and sub-minute drift is still ignored. No DB/schema/canon/CSP/Arabic-copy change; old backups still import.

### v24.8.40: round-2 audit follow-up; diagnostics read failures are honest

- Cache `mzakerati-v24.8.40`: a round-2 follow-up to the v24.8.39 audit was verified item by item. Confirmed and fixed: three diagnostics callers still treated a failed `dbGet` read (`{__error:true}`) as "no record" — the snapshot-id-type check now names a failed read instead of calling it found, the replace-epoch check reads a failed epoch as -1 (never a real epoch, so the check fails honestly; a genuinely missing record still reads 0), and the fallback-reconcile check fails instead of stamping its fixture with a made-up epoch 0. The v24.8.39 entry below claimed every caller already checked `__error`; that was too strong for these diagnostics callers and is corrected there. Two round-2 proposals were verified and deliberately not taken, with the reasoning now in code comments: clearing the cached open promise on `onblocked` (a fake-IndexedDB harness showed it starts a second parallel open that cannot succeed while the blocker holds, and when both later succeed there are two handles and the late-open merge runs twice; a blocked request recovers by itself when the other connection lets go), and setting `dbState='blocked'` while a diagnostics scratch-delete waits (no UI reads it during a swap, and it would divert writes in the wait to the localStorage fallback mirror). The remaining round-2 items (mass renames, commenting empty catches, removing unused declarations, regex-escape churn) stay deliberately left alone. No behaviour change outside diagnostics honesty. Corpus unchanged at 279. DB v4, schema/canon 5 unchanged; old backups still import.

### v24.8.39: storage open failures recover; audit cleanup (MZK-01/02/04-09/13/14)

- Cache `mzakerati-v24.8.39`: an external audit of v24.8.38 (17 items) was verified item by item; the confirmed important-and-safe subset ships here and the rest (mass renames, commenting 161 empty catches, removing unused declarations, deleting the English paths, regex-escape churn, adding build/test tooling, splitting `app.js`) was deliberately left alone. `dbGet` now reports an unavailable database as `{__error:true}` instead of `null`, so a failed read can never be read as "no record" (every app caller already checked `__error`; three diagnostics callers did not and were fixed in v24.8.40); a failed database open is no longer cached for the life of the page — the next caller retries, and a retry that succeeds merges like a late open instead of silently becoming the write handle, while a blocked open that later succeeds keeps its existing recovery. An abandoned diagnostics scratch-database swap deletes its scratch copy. Small safe items: a dead duplicate declaration and a duplicate diagnostics hook key removed, the intentional XML control-character strip documented, assistant/service-worker failures now `console.warn` the error name only (no user data), the diagnostics-only `MZK_BOT` global documented, and social-preview images use the absolute live URL. Corpus unchanged at 279. DB v4, schema/canon 5 unchanged; old backups still import.

### v24.8.38: self-comparison statistics (no social layer)

- Cache `mzakerati-v24.8.38`: a new screen, «مقارنة مع نفسك», opens from a card at the top of the statistics screen and comes back to it at the same scroll offset. Ten cards: best day/week/month, longest session, longest streak; today's position among his own last 90 days with the +10/+30/+60-minute percentiles; the distribution of his own days; week streaks and qualifying weeks; his average start time, start curve, best and most-used start window; a month heat calendar that follows the month tab; this month against last month and against his best month; per-weekday averages; each subject's best day; and rest against his own habit. Every comparison is inside his own history: no students, no groups, no ranks, no sharing, no network. Figures come from the existing records only: DB v4, schema/canon 5, the existing cards, the copied summary and the infographic are unchanged, and old backups still import. The screen is computed once per minute per revision and cached, so the 30-second statistics repaint while a timer runs stays cheap and never moves the reader. Additions beyond the brief: a median "usual day" with the studied-day average, a consistency percentage measured from the first recorded day in the window, current-week progress toward the 3-day rule, the minutes left to reach the best month, the top five subjects instead of three, a heat legend, roving keyboard focus with arrow keys on the calendar, and the running session counted in the longest-session, subject and start-time figures. The assistant version literal moves with `APP_VERSION` and the cache name, as the boot check requires. No new diagnostics check; the cross-checks live in the release notes of the implementing branch, not in the suite.

### v24.8.37: diagnostics: honest checks at any hour

- Cache `mzakerati-v24.8.37`: The two canon checks compared the chunked parts array with the sync string and could never pass; they now compare the joined parts. Fixtures that used today 08:00-10:00 failed before that hour; they use past days, so results no longer depend on the time of day. Hit tests look past the diagnostics lock overlay only for the synchronous test (the user stays locked out), sheet hit areas wait for the sheet animation, and history-depth normalizes leftover sheet state before measuring. Diagnostics also wait (bounded) for boot hydration and refuse honestly if the read failed, instead of running against a half-read store. No check was weakened. DB v4, schema/canon 5 unchanged.

### v24.8.36: assistant: exclusion, unknown subjects, relative periods, follow-up



- Cache `mzakerati-v24.8.36`: «من غير رياضيات ولا فيزياء» now excludes and names every named subject, not only the first; an excluded or asked subject that does not exist («تاريخ» with no such subject) is answered honestly with the subjects that do exist instead of the all-subjects total, and «كيمياء» matches an existing «كيميا»; «من 3 ايام» clarifies however many filler words surround it, «من اسبوع/شهر/شهرين» clarifies instead of silently answering the current week/month («الشهرين اللي فاتوا» unchanged), and «واللي قبله؟» after «امبارح» moves to the day before instead of repeating yesterday. Corpus 270 to 279 cases, all passing in the Node harness (Africa/Cairo). DB v4, schema/canon 5 unchanged; old backups still import.

### v24.8.35: durability: an immediate reload no longer loses the last change

- Cache `mzakerati-v24.8.35`: boot now merges the synchronously-written mirror (subjects, lessons, exams, active timer) into the disk state through the upd-gated, tombstone-aware mergeStates, so starting a timer or adding/editing a subject, lesson or exam followed by an immediate reload or kill inside the 140ms persist debounce survives; a stale mirror cannot undo another tab's newer edit, delete or timer clear. Just-closed records already survived via pendingClosed. Residue, stated plainly: editing or deleting an old session inside that sub-140ms window can still be lost, because the mirror does not carry session history. New cloud-mirror-boot-merge diagnostics check. Corpus unchanged at 270. DB v4, schema/canon 5 unchanged; old backups still import.

### v24.8.34: clock safety: a backwards clock no longer deletes the timer or shrinks the backup

- Cache `mzakerati-v24.8.34`: a running timer whose start is ahead of the device clock is kept untouched with an honest clock warning instead of being quarantined and deleted, and export (plus the mirror, legacy, fallback and snapshot paths) normalises this device's own data with keepFuture so a backup made while the clock is set back still carries every stored record; import verification of foreign files keeps the strict future filter, so tamper checks are unchanged. New cloud-clock-keep-future diagnostics check. Corpus unchanged at 270. DB v4, schema/canon 5 and statistics definitions unchanged; old backups still import.

### v24.8.33: no fallback flash on load or refresh

- Cache `mzakerati-v24.8.33`: the static Arabic fallback inside `#app` (the «مذاكرتي بيفتح…» explanation shown if a module never arrives) is now invisible for the first second and fades in only if the first render has not replaced it by then, so a normal load or refresh no longer flashes that text for a fraction of a second. The fallback text, its never-clear-site-data warning and the `noscript` message are unchanged; the delay is a small inline style block in `index.html`, so it still applies if `styles.css` itself is the file that fails. Corpus unchanged at 270. DB v4, schema/canon 5 and statistics definitions unchanged; old backups still import.

### v24.8.32: performance at cap, diagnostics honesty and README truth (audit of v24.8.26, batch 6 of 6)

- Cache `mzakerati-v24.8.32`: the cap-scale paths stop paying whole-history costs for bounded answers. Overlap reporting is a sweep instead of a quadratic pair loop (20,000 mutually overlapping records: ~103 s → ~40 ms on the audit VM; double-counted minutes, participating records and the exact pair count stay exact, the listed pairs stay capped at 500 and labelled). A persist with nothing pending no longer builds a 250k-entry id map to ack it (bucket lookup, edited-start fallback). The future-record memo accounts retained cost like the accumulator cache (150,000 bound; an oversized window is answered, not retained). The assistant's knowledge cache hit on the live store is identity+revision+minute, no full-history hash per question (~0.9 s → ~0 ms measured; foreign fixtures still hash, and the hash now covers break notes, colours, lesson/exam stamps and targetHit). The sessions screen's numeric pass is filter-independent and cached per revision, so a filter click derives its groups instead of rescanning (~1.3 s → ~25 ms at 250k on the VM; first render still builds the pass). Exam plans read a per-subject prefix index built once per revision (200 exams with planStart 0 over 250k records: ~115 ms total on the VM, figures identical to the scan). Snapshots clone in chunks with yields and prune excess snapshots before the put, so a quota full of old snapshots no longer makes the safety snapshot fail first. Export, CSV and import verification stream parts to Blob/the chunked encoder — no joined multi-megabyte strings, CSV is chunked and merged from the two sorted lists, every canon shape verifies through its chunked builder, and the export checksum is taken over the already-normalised body instead of normalising twice. Error signatures are FIFO-capped at 200; tombstones' bound (deletions since the last replace epoch) is documented. Diagnostics: purity hashing is incremental per row and snapshot bodies compare by key+metadata; globals clone a shared store once with flat record copies; vacuous passes became honest skips or assertions (install state, storage persistence, reduced motion unemulated, percentage isolation with none found, empty snapshot lists, range-arrow geometry, focus-visible behaviour over rule-counting, wider no-third-party scan); dead English check bodies removed; goal/backup fixtures inject their own values; tap targets measure a seeded fixture with populated lessons/exams/reviews sheets; the archived row is activated; `idb-roundtrip` compares the full canon-5 signature; nine `b6-*` checks lock the new bounds. README numbers re-derived: file sizes, `ROLLUP_V = 7` and its shape, seven meta keys including exams, schema 5 heading and active fields, exam-date snap wording, CSP `img-src`, snapshot labels, lessons/reviews/exams in the feature list, changelog folding, the data-card version line, and the v24.8.26 diagnostics count labelled as the pre-fix run it was; no current diagnostics count is claimed without a live run. Honest limits: no browser, device or real-data diagnostics run for this batch — offline cold start, update-bar flow, first-install claim, Android Back, focus trap, Space activation, screen-reader names, screenshot dimensions, 320/360/390 hit areas and phone timings remain unproven on a device; the measurements above are desktop Node on a shared-CPU VM, a lower bound for a phone. Corpus unchanged at 270. DB v4, schema/canon 5 and statistics definitions unchanged; old backups still import.

### v24.8.31: UI, navigation, accessibility and PWA batch (audit of v24.8.26, batch 5 of 6)

- Cache `mzakerati-v24.8.31`: history is one entry per UI layer — the in-app back arrows paint home themselves instead of relying on a swallowed popstate (they were dead), switching sheets/screens and confirm-over-form replace the layer's entry instead of stacking dead ones, close-then-open in one tick reuses the vacated entry instead of racing a queued `history.back()` against a push, and Forward restores the screen (or the sheet a user Back closed) instead of desyncing. Dismissing a confirm by scrim/×/swipe is its «رجوع» answer, exactly like Escape/Back, so typed input survives. Dirty means unsaved form state: shot size, bot text and applied-immediately sheets never prompt, note chips/exam subject/target presets/exam-restart now do, and a successful lesson add clears it. Focus survives subjects re-renders, sheet close refreshes before restoring focus (by key if the trigger was replaced), screen changes land on the back control or brand heading, bot chips hand focus to the first new chip or the input, and stop/discard/deleted rows have successors. The undo toast is in the sheet focus trap (and lives 8s above a sheet), expiry no longer yanks focus, and a plain toast clears a pending undo. Subject rows have one edit control with the metadata in its accessible name. The update bar hides while a sheet is open and the toast stacks clear of it and the FAB; interactive boundaries, selected fills, bars and tracks are strengthened toward 3:1 and disabled lesson-move buttons look disabled; the header height derives safe-top once and sheets/toast/update bar/FAB carry inline safe areas; install dismissal keeps the row, prompt rejection is caught, and the iOS hint distinguishes Safari from other iOS browsers; reduced motion drops active scale transforms and a forced-colors block keeps bars/heat/selected states non-colour-only; error toasts are rate-limited (once a minute, five a session) instead of once-ever, and boot/module failures and assistant version mismatch toast honestly. The service worker precaches with `cache: 'reload'`, answers only document requests with the shell (a `fetch()` for an evicted font now errors instead of embedding HTML), reloads only on `controllerchange` (no timed safety reload), re-checks in long visible sessions, and names a cross-tab claim instead of silently mixing releases. A static Arabic fallback inside `#app` (plus `noscript`) covers a missing module, and the storage-failure screen carries its own background, heading and reload button. Tap targets are real 44px (chip/filter rows, snapshot buttons, landscape note input, no-target pill) with overlapping pseudo areas removed; font sizes are rem and text controls use min-height so 200% text grows instead of clipping. ARIA: ring legend `aria-pressed` initialised, bot chips are plain actions, confirm is described by its body, labelled SVGs/bars are `role="img"`, home has an `h1`, card titles are `h2`, the tools footer is a `nav`, the sessions total announces debounced, only assistant replies are live-announced, `examsLive` is written, chart/heat/ring are one Tab stop each with arrow-key roving, and Enter saves from every sheet field. CSP gains explicit `frame-src 'none'`, `manifest-src 'self'` and `worker-src 'self'` (not `'none'`, which would block the service worker's own registration). Seven `b5-*` diagnostics checks added; `history-depth` now asserts the painted screen and `tap-targets-all` covers lessons/exams/exam-edit/reviews sheets. Corpus unchanged at 270. Honest limits: no browser, device, screen-reader or real-data diagnostics run for this batch — Android/iOS history walks, 320/360/390 hit areas, 200% text, notched safe areas, forced-colors emulation, update-race timing and request-blocking are implemented in code and asserted where diagnostics can reach, but not device-proven. DB v4, schema/canon 5 and statistics definitions unchanged; old backups still import.

### v24.8.30: lessons, spaced review, exams and backup/export batch (audit of v24.8.26, batch 4 of 6)

- Cache `mzakerati-v24.8.30`: a review timer owns its review — «عملتها»/«تخطّي»/«أجّل لبكرة», a status change and lesson delete are refused while that lesson's session runs, so stopping advances the ladder exactly once instead of twice (or a snooze being overwritten, or a dangling link whose review could never advance); marking a running session as a review records `revAt` and the ladder measures from the marking, with an honest toast when it was marked too late to count. Exam dates and review due days carry their calendar day (`dateDay`/`revDueDay`) beside the epoch, inside canon 5 whenever present: a Jun 15 exam written in Cairo is still Jun 15 in Honolulu/Niue after reload and import, editing the carried day is refused, and pre-field canon-5 files verify byte-identically (their day still snaps, so a >12h move can shift a day in an old file — the field is what fixes it, and the next export carries it). Snooze never moves a due day earlier (a future due day is kept and named); a graduated lesson flagged «محتاج مراجعة» is one consistent re-opened ladder on the card, the sheet line and the assistant, and «عملتها» on a never-done flagged lesson starts at +1 instead of skipping to +3. The summary image rebuilds when the live minute has moved since the preview, copy-summary recomputes at click time, series/streak labels name what they show («آخر 30 يوم من الفترة», «إجمالي اليوم», «سلسلة الأيام دلوقتي» on a past period), name truncation is grapheme-safe, and the save toast no longer claims a fire-and-forget download landed. Undo restores lessons/exams with a fresh `upd` and rechecks cap and subject existence, and every undo toast tells the truth when the record is already present or gone. The session sheet's lesson picker shows the state save will keep («درس محذوف (الرابط محفوظ)» lit instead of «من غير درس» over a kept link; changing subject relights «من غير درس» at once), a manually logged lesson session is documented as linking minutes without moving status or ladder, and the assistant's next-lesson chip starts a flagged lesson as a review session. Bulk lesson add is one undoable action with disjoint added/skipped/truncated counts and named duplicates; reorder stamps only the moved lesson (a concurrent edit elsewhere in the subject survives), and an unchanged rename stamps nothing. Cancelling a lesson/exam delete returns to the sheet as it was, typed text intact; subject delete/archive recounts at execution and re-warns if another tab changed the numbers. The assistant's exam plan is an exact mirror of the app's, locked by a parity diagnostic over upcoming/today/past/restart fixtures (past weekly/lessons plans are null on both sides, never negative). CSV gains a lesson column and an overnight end date, minutes round to two decimals instead of flooring to 0.1, and the toast counts sessions and breaks separately with the device-local scope stated. Oversized import arrays are pre-capped before normalisation with a named refusal (device timing unmeasured — no phone run claimed for this batch, and no browser or real-data diagnostics run either). Corpus 269 → 270 cases; seven `b4-*` diagnostics checks added. DB v4 and schema/canon 5 unchanged; old backups still import, and a backup carrying calendar days or `revAt` is refused by older builds (the one-way door).

### v24.8.29: offline-assistant batch (audit of v24.8.26, batch 3 of 6)

- Cache `mzakerati-v24.8.29`: follow-ups keep the topic they follow — «واللي فات؟» moves to the previous week/month, «والنهارده؟» returns to today keeping the subject, top/least, lessons and exam follow-ups stay on their topic, and attached-و forms («والاسبوع؟», «وكيميا؟») parse. Negated commands («اوعى تبدا», «مش عايز استراحة», «لا توقف», «متبداش/متوقفش») acknowledge and change nothing; «وقف رياضيات وابدأ فيزياء» starts the last-named subject. Two-subject sums, exclusions («من غير/ما عدا») and compound tracked+untracked questions answer both parts; comparisons name both windows with figures; «متوسط مذاكرتي في اليوم» is the all-time daily rate. Weekday answers aggregate all time unless a window is named, and weekday/worst-day/top-subject ties name every tied side. Dates: named months and month numbers resolve to their own month («شهر 12 اللي فات» in December is December of the previous year), named and numeric ranges keep both endpoints, reversed ranges and future dates are refused plainly, «يوم السبت اللي فات» on a Saturday is the Saturday before, «يوم الحد» is Sunday, ISO dates parse, and «من يومين/من 3 ايام» asks which meaning instead of guessing. Night is one definition everywhere in the assistant: the evening it started on, 17:00–04:00, so a 23:00–01:00 session belongs to last night; calendar totals beside it are labelled as calendar. Subject scope is honoured or declared all-subjects for peak hours, best day, rest ratio, records, activities, break count and median. Possessive grades/pages/sleep forms still refuse, a sleep plan refuses as untracked, and a compound sleep+study question answers the study part while declaring the sleep part unrecorded. «هراجع…» verb forms, tomorrow's reviews (including carried-over due items), exam/lesson/review list phrasings answer, and a stated exam countdown that disagrees with the registered exam is named, with the plan computed on the registered date. On an empty store the plan commands no work step, methods are labelled a default suggestion, and «ابدا» points at adding a subject. New answers: streak-break timing, consecutive days, longest break, monthly average (total over calendar months since the first record, defined in the answer), daily median, shortest session, and subject-weekly/daily goal projection labelled as projection. Provenance traces every figure: distribution percentages, exam dates/countdowns and goal remainders derive from their sources, and a value with several sources keeps them all. Starting a session/break/review from a chip announces the displaced session and whether it was saved; closing and reopening the assistant keeps transcript, chips and context together (context preservation is fixed in code; chip-click and reopen behaviour were not browser-verified for this batch). Corpus grown 197 → 269 cases with every batch-3 acceptance question verbatim; three `b3-*` diagnostics checks added (provenance, night attribution, context follow-ups). Statistics definitions, storage, DB v4 and schema/canon 5 unchanged; old backups still import.

### v24.8.28: statistics, calendar, timer and live-UI batch (audit of v24.8.26, batch 2 of 6)

- Cache `mzakerati-v24.8.28`: future records no longer leak into derived figures — the streak's best/days come from the same now-clipped day map as current (and the five-minute threshold cache bit reads clipped today, so crossing it live moves the streak even with a future record tonight); sessions rows, search totals and day headers cap slices at now, so a future-ending record shows only its elapsed part and a tomorrow-only record does not appear today; the overlap report clips every record at now and drops future-only ones (the pair list is capped at 500 and labelled, the minutes/records figures stay exact). Sessions count by start day like statistics (minutes still slice across midnight), the running row obeys the subject/day/overlap filter and search, and its minutes tick inside the screen total and day header. A break keeps the sitting: lesson link, note and target ride on the break timer (`rlid`/`rnote`/`rtarget`, inside canon 5 whenever present; the target restarts per segment, and the review marker crosses only when the segment was too short to have advanced the ladder) and resume restores them, including after a reload or a backup round-trip. The target alert is armed with a one-shot timeout for the target instant, with the background limitation stated in the sheet and above; the statistics hero ticks on الكل and on past periods the live session overlaps; fixed-clock callers (diagnostics, corpus) get live minutes as of their own `now`, and accumulator items carry `lid`. Target/goal numbers are strict integers with field-associated errors (`40.5`, `-5`, Arabic-Indic digits and `1e3` are refused and the existing value is untouched), an already-passed target announces itself, and fixing an end time refuses a future end and confirms a sub-15-second record explicitly. A clock-slide correction stamps `upd`; the wake lock is synced from every screen render and re-acquired after a system release; the live note flushes on pagehide/hidden. Eight `b2-*` diagnostics checks added. Statistics definitions, DB v4 and schema/canon 5 unchanged; old backups still import, and a backup carrying a resume stash is refused by older builds (the one-way door).

### v24.8.27: data-integrity batch (audit of v24.8.26, batch 1 of 6)

- Cache `mzakerati-v24.8.27`: closed records carried in the boot mirror now merge into the hydrated state and are written (ack-dropped only after the confirming write), on boot, retry, late reopen and pull; edits made while IndexedDB was blocked (`study.v1` fallback) reconcile against IndexedDB when it answers — union by stamp with tombstone gates, epoch-ahead adopts, pre-replace payloads discarded — and the payload is consumed only after a confirming write. A stale tab can no longer overwrite a newer stored edit: `writeDelta` fetches every written record's stored stamp, skips older/equal-losing writes and deletes edited after their tombstone, makes same-id inserts idempotent in the rollup, gates the running-timer meta put by stamp, and pulls to reconcile. Replace is fenced (flush/persist refuse during it, the epoch guard is actually passed, another tab's edit is snapshotted from disk before a replace or the replace refuses) and replace intent is bound to one state object. Undo in another tab clears the local tombstone; the epoch gate applies to an empty disk too. Rollup v7 adds break by-hour/per-subject buckets so break all-time/window figures match a scan, a longest shrink recomputes from stored records inside the write transaction, and a delta never seals a rebuild that did not land. Prototype-named ids (`__proto__` etc.) survive every id map. Two tabs closing the same timer mint the same record id (timer instance id); a concurrent-start loser is preserved as a record. Diagnostics lock the UI, restore view/filter globals and null-prototype maps, and leave a kill-safety marker for the next boot. Import: old-canon files carrying lessons/exams/lid are refused as injection (unhashed old fields stripped and reported), clock-ahead files verify by fingerprinting raw stamps while applying capped ones, canon 5 is a closed shape (unknown keys, break lid, fractional instants refused; `exportedAt`/`appVersion` are validated unhashed metadata, never trusted), «مادة قديمة» is canonical and permanent, the import head names subjects/sessions/breaks/lessons/exams and what is being replaced, and the dirty counter moves by one per bump. Fifteen `b1-*` diagnostics checks added. DB v4, schema/canon 5 and statistics definitions unchanged; old backups still import, new backups are refused by older builds (the one-way door).

### v24.8.26: real-data diagnostics round (160 pass / 3 fail / 2 skip, as reported on the previous build before this release's fixes — not a current count)

- Cache `mzakerati-v24.8.26`: subject rows on the subjects screen are now real buttons (`.subMain`, named «تعديل المادة …» / «رجّع المادة …») instead of bare divs a keyboard could never reach, with the lessons/edit buttons as siblings, never nested; the «تعديل ‹»/«رجّع ‹» buttons get a real 44px height instead of a 21px text line. Diagnostics isolation: a scratch check now closes any sheet it leaked before restoring the page, so a rejected interval sheet no longer covers later rows' hit-tests; `row-reachability` accepts native button semantics, proves focus actually lands before activating, covers an archived row, and names the blocking element when a centre hit-test fails. `f3-normalize-review-fields` expectation corrected to the L08 rule it predated: a `revDue` one hour off midnight snaps to that day instead of dropping (paused ladder fields still kept verbatim). Storage, DB v4, schema/canon 5 and statistics definitions unchanged.

### v24.8.25: backup/PWA/diagnostics batch (Arena 13/14 + Q01-Q16)

- Cache `mzakerati-v24.8.25`: infographic top-subject names truncate at 18 characters instead of overflowing the card (13-ح), and the summary canvas is tied to a facts key (size, period, revision, day) so a failed or stale build can never be saved as the current picture (13-ط); navigation preload is disabled because navigation is cache-first and the preload response was never consumed (14-و). Diagnostics: `idb-roundtrip` compares content signatures (subjects, sessions, breaks, lessons, exams, active) and fails when the read-back is empty (Q01); `snapshot-restore` asserts id/time shape and newest-first order, with content restore asserted in `snapshot-id-type` (Q02); the literal `4 > 3` simulation is gone (Q08); tap-target and input-font checks require at least one measured control, so an empty screen cannot pass (Q10); the English-layer checks report an explicit skip instead of running dead bodies and discarding the result, since the layer was removed in v20 (Q13); row reachability now hit-tests each visible row's centre with `elementFromPoint` (Q15); results carry a pass/fail/skip status and the returned counts exclude skips from both pass and fail (Q16). Documented, not changed: sessions render-all happens only on the explicit «عرض الكل» tap (15-د), the stamp scan and bounded memo are design/false as classified (15-ب/15-ج), and section-16 accessibility sizes need a live device to prove. Storage, DB v4, schema/canon 5 and statistics definitions unchanged.

### v24.8.24: assistant batch (Arena A01-A24 + S10)

- Cache `mzakerati-v24.8.24`: one true-median definition everywhere, future records excluded and the running session clipped (A01/A02); night windows belong to the evening they started on, calendar-hour bounds, clipped to the asked window so 01:00-03:00 counts and a midnight-crossing session is counted once per asked day (A03/A04); morning/afternoon/night comparison reads the named subject and period (A05); break count excludes future breaks and counts the running one (A06); activities answer on the named window including all time and this month (A07); daily average divides by calendar days with study days shown beside it (A08); past goals say there is no goal history instead of dressing today's goal as that period's (A09); empty days are arithmetic, no silent 400 cap (A10); conversation context carries the exact named window, so «أكتوبر 2026» then «واللي فات؟» is September 2026 (A11/A22); lesson lookup is subject-constrained and token-sequence matched, archived lessons offer the subjects sheet (A12/A13); exam plan falls back to createdAt like the app (A14); weekly projection no longer double-counts today (A15); plan's last session is only the remainder and an achieved goal gets no work step (A16); list heads render their value in HTML, so the top subject's name is no longer lost (A17); target chips land only on their own subject's study session, never a foreign session or a break (A18); stop chip announces only what happened, including sub-15s discards (A19); knowledge cache key hashes record content, not just edges (A20); keyword matching is whole-token/phrase, so «درست/منوم» no longer steal «درس/نوم» (A21); corpus chips compare lid and q exactly, corpus grown to 197 cases (A23); an unnamed method is labelled a suggestion with alternative method chips (A24, main form was already asking). Trend compares the same elapsed slice of the previous period (S10). Statistics definitions, storage, DB v4 and schema/canon 5 unchanged.

### v24.8.23: UI, navigation and lessons batch (Arena U/L)

- Cache `mzakerati-v24.8.23`: sessions button no longer passes the click event as keepFilter (U01); end-cancel no longer passes it as fromPop (U02); stats bottom back consumes its history entry (U03); self-popstate recognition fixed — the landed generation is recorded, not the popped one (U04); dirty-form detection covers clearing, date/time and pick buttons (U05); Android Back asks before discarding and confirm onNo fires (U06); --glow-3 circular variable and undefined --r-md fixed (U08/U13); safe-area padding no longer overwritten by shorthand (U09); heat hit area no longer overlaps neighbours (U10); subject row is not a role=button wrapping a button (U11); selected colour swatch compares case-insensitively (U12); copy summary reports failure honestly (U14); install button appears when beforeinstallprompt arrives after render (U15); goal numbers are strict integers (U16); interval preview preserves endpoint seconds like save, and the repeated-hour confirm no longer skips the clash check (U17). Lessons: paused review line says so instead of a past date (L04), undo toast reachable above a sheet (L05), parent screen refreshes after lessons/exams/reviews sheets (L06), duplicate exam warning is same subject+day (L07), bulk add counts once and reports truncation/cap honestly (L09/L10), move focus survives disabling at list ends (L11), lesson aggregate cached per revision (L12). L03 remains the documented design choice.

### v24.8.22: statistics and timer batch (Arena S/T)

- Cache `mzakerati-v24.8.22`: longest shrinks after an edit/delete instead of merging by max forever (S01); per-subject break minutes in the rollup, ROLLUP_V 6 rebuilds once (S02); accAll honours wantItems and keeps the live interval beside a future record (S03/S04); calendarDays exact with no 4000-day cap (S08); every overlapping pair reported, union minutes unchanged (S09); sessions list clips the future part (S11); futureMemo bounded (S13); activity aggregates by note without per-record objects (S14). Timer: clock-shift close keeps the session open (T01), quick-resume button bound after reload (T02), header goal % ticks during a session (T03), subject goal bar ticks (T04), live summary ticks (T05), stats tiles refresh on a 30s cadence while running (T06), live interval carries note/lid (T07), long-session warning appears without hijacking another screen/sheet (T09), duplicate target handler removed (T11), wake-lock release rejection caught (T12). Statistics definitions unchanged.

### v24.8.21: data-integrity batch from the Arena audit verification

- Cache `mzakerati-v24.8.21`: cross-tab pending edits can no longer wipe another tab's records (flush-before-pull + pending rebind); delta writes carry an in-transaction epoch/tombstone gate, so a stale tab cannot resurrect replaced history, lessons/exams included, nor rewrite a record another tab deleted; tombstones are written as a diff against the last stored map, so an undo in another tab is not re-deleted. Late recovery and boot union-merges are epoch-gated via the mirror, so replaced history stays replaced. Exam dates and review due dates snap to the nearest local midnight instead of being dropped after a device timezone change, and a backup exported in another timezone verifies against its original checksum and imports on the intended day (moves under 12 hours; exactly 12 is ambiguous and floors). All just-closed records are kept in the mirror until their own write confirms them. Settings read-modify-write is one transaction; the dirty counter moves by delta and export subtracts only what the file carried. The migration flag is written only after the migration commits; the fallback replace epoch advances only after a successful write; snapshot-metadata backfill writes each snapshot's own metadata; an empty/newer retry read hydrates instead of parking saves forever; loadAll publishes globals only on transaction complete and a newer schema makes the tab read-only without quarantine. Lesson/exam deletes ask first and take a safety snapshot like every other delete; a dangling lesson link survives a note edit; the dirty counter now counts subject/goal/rename/unarchive/undo changes. Diagnostics snapshot/restore only the app's own localStorage keys. DB stays v4, schema/canon stay 5, statistics definitions unchanged.

### v24.8.20: two diagnostics checks stop judging session state

- Cache `mzakerati-v24.8.20`: the first diagnostics run on v24.8.19 left two failures, both checks judging the wrong thing. `error-ring` required the session's first-error toast flag to still be false and the identical probe to grow the ring — so any real error earlier in the session, a second diagnostics run inside the 60-second dedupe window, or a full ring failed it. The probe now isolates itself (unique message, known flag, ring restored exactly) and prints actuals. `f1-countdown-math` expected «فاضل 3 يوم» while `dayCount`'s plural rules — and the assistant corpus — say «فاضل 3 أيام»; the expectation now matches the shipped label and each sub-case (today/tomorrow/DST spring-forward/leap) is named with its actual value in the detail. No app behaviour changes; statistics, storage and backup are untouched.

### v24.8.19: exams and countdown planner

- Cache `mzakerati-v24.8.19`: «الامتحانات» is reachable from the home screen and from every subject sheet — add an exam with its subject, day, an optional title and an optional study target in minutes, and the list counts down in calendar days («النهاردة» / «بكرة» / «فاضل N يوم», correct across daylight-saving changes). Several exams per subject are fine, a duplicate on the same day warns before it doubles, deleting is undoable, and exams that have passed stay in a collapsed «امتحانات عدّت» history with studied-versus-target, never auto-deleted. The home screen stays quiet: a compact card appears only when an exam is within 14 days (soonest, plus «وN كمان»), and a subject card mentions its exam only within 30 days.
- The plan is one definition shared by the sheet and the assistant: with a target, remaining minutes are the target minus what was studied since the plan started, shown as «محتاج حوالي X في اليوم» with «ماشي على الخطة» / «متقدم» / «متأخر شوية» at ±10% — factual, never a notification and never a scolding; on exam day only the remaining is shown. Without a target it derives from the subject's weekly goal and says so, else from lessons left in lessons, else it is a countdown only. Editing an exam keeps its plan window unless «ابدأ الخطة من النهاردة» is chosen. Archived subjects' exams stay hidden unless asked for by name, and deleting a subject warns with its lesson and exam counts.
- Storage and backup: schema 5 is a stamp-only migration with no database-version bump (exams live in a `meta/exams` record, like lessons), so a v24.8.18 build meeting this data goes read-only instead of writing exams away, and every older backup still imports. Canon 5 now carries the exams it reserved empty in v24.8.17/v24.8.18 — those files import unchanged, a tampered exam is refused, and the door stays one-way for backups written by this build. The assistant answers «امتحاني امتى؟», «ايه اقرب امتحان؟» (ties named), «فاضل قد ايه على امتحان فيزياء؟» and a saved-exam «امتحان كيميا بعد اسبوع اعمل ايه؟» from the same plan numbers; with nothing saved it says «لسه مسجلتش امتحانات» and offers the add chip, and grades/pages/sleep questions are still refused. The corpus is 184 cases and diagnostics gain `f1-exam-normalize`, `f1-countdown-math`, `f1-plan-math` and `f1-backup-canon5-exams`. Statistics definitions are untouched.

### v24.8.18: spaced-review queue

- Cache `mzakerati-v24.8.18`: finishing a lesson now schedules its reviews at +1, +3, +7, +14 and +30 days, and «مراجعات النهاردة» appears on the home screen only when something is actually due — overdue lessons stay once each with a factual «من 3 أيام», never a badge, a notification or a scolding, and an empty queue shows no card at all. Each row can start the review (an ordinary session tied to the lesson, note «مراجعة»), mark it «عملتها», snooze it «أجّل لبكرة» as often as needed, or «تخطّي» it; every one of those is undoable to the exact previous scheduling. Lessons finished before this build are not scheduled retroactively, and a lesson flagged «محتاج مراجعة» joins the queue until its review happens.
- The ladder is calendar days through the app's own midnight helpers, so a review due on the spring-forward day lands on that day's real start; a late review shifts the rest of the ladder instead of compressing it, leaving «خلص» pauses it, and after the +30 review the lesson is simply «خلصت مراجعاته». Schema stays 4 on purpose: the review fields are optional on the lesson, so going back to v24.8.17 would drop the scheduling but keep every lesson. Backup canon 5 covers the review fields and the review marker on a running timer, while a v24.8.17 backup without them still imports exactly as before.
- The assistant answers «عندي مراجعات ايه النهاردة؟» from the same queue the home card shows (with a chip that starts the first review, never one that completes it for you) and «امتى مراجعة درس الاحتمالات؟» with the next due day, the graduated state, or the honest paused answer; the spaced-repetition method answer mentions the real queue size only when there is one. The corpus is 175 cases and diagnostics gain `f3-ladder-schedule`, `f3-queue-membership`, `f3-review-session` and `f3-normalize-review-fields`. Statistics definitions are untouched: a review session is a normal session.

### v24.8.17: lessons per subject

- Cache `mzakerati-v24.8.17`: every subject can carry its own lesson list — add one at a time or a block of lines, rename, reorder, and mark each «لسه» / «بذاكره» / «خلص» / «محتاج مراجعة». Progress («خلصت 7 من 10») shows on the home card, the subjects screen and in the lesson sheet, and the assistant answers «خلصت كام درس فيزياء؟», «ايه اللي فاضل في كيميا؟» and «دروسي وصلت لفين؟» from the same list. Starting a lesson runs the ordinary timer tied to it, stopping may ask «خلصت الدرس؟» without ever blocking the stop, and sessions show and search by their lesson's title. One warning in plain words: backups are a one-way door from this build — a backup file written by v24.8.17 will not import into an older build, while every older backup still imports here.
- Storage without a database bump: lessons live in a `meta/lessons` record written in the same transaction as the records around them, schema 4 is a stamp-only migration, and deleting a lesson tombstones it like any record, so undo restores the exact lesson and its sessions re-link. Deleting a subject warns with its lesson count and tombstones them with it; archiving keeps them hidden until the subject returns. Statistics definitions are untouched and lessons add no minutes.
- Backup canon 5 covers lessons, `lid` and the extended counts, chunked and unchunked byte-identical; tampered or downgraded files are refused and canon 2/3/4 files still import. The assistant corpus is 168 cases, including lesson progress, remaining, summary, the empty answer, numbered-subject ambiguity, and the duration question that must not be stolen.
- Diagnostics on a real device (138/145 on v24.8.16) found checks judging the wrong thing, fixed here without weakening them: corpus fixtures now carry their own zero general goals instead of leaking the device settings into fixture answers, the two source checks read the shipped functions instead of inline script text that the v24.8.16 split emptied, the average label gutter is reserved outside the scrolling chart so overflowing columns cannot slide under it, and the purity dump reads the real database at its actual version (marking stores an older database does not have yet) instead of reporting null when an upgrade is blocked.

### v24.8.16: the shell is a shell

- Cache `mzakerati-v24.8.16`: `index.html` went from 13,677 lines to 166 by moving its inline blocks out verbatim — the stylesheet to `styles.css`, the app to `app.js`, service-worker registration to `pwa.js`, and the `MZK_LANG` stub to `lang.js` — in the same load order, with no code changed in the move. The new files are in the precache and the core list, so an install that cannot cache one of them fails and keeps the healthy old cache. With no inline script left, `script-src` is now `'self'` only; `style-src` keeps `'unsafe-inline'` for generated style attributes.

### v24.8.15: reachable by keyboard, honest at 250,000 records, and a README that measures true

- Cache `mzakerati-v24.8.15`: an accessibility, performance, robustness and documentation round (S4). Modal focus returns to the control that opened the sheet and Tab/Shift+Tab stay inside it, including from the sheet container; a hidden toast's undo is no longer tabbable and never steals focus over a modal; pressed states are announced on swatches, note chips, assistant chips, heat scope, chart span, statistics tabs, session filters, chart columns, heat cells and ring rows; the subject form's error is an alert tied to the field that caused it; snapshot buttons name their snapshot; the goal day/week switch is an honest toggle group with arrow keys; chart and heat readouts are live regions; focus survives statistics/home re-renders. Small-text contrast is at least 4.5:1 (`--muted-2` lightened, heat numbers stepped, opacity dimming removed), every target is a real 44×44 (chart and heat rows scroll sideways instead of overlapping insets), reduced motion drops the sheet's visibility delay, sticky day headers sit below the app header, and text sizes are `rem`-based so 200% text scaling grows the layout instead of clipping it.
- Performance at the 250,000-record cap, measured in desktop Node on a shared-CPU VM (not a phone): the statistics screen no longer requests per-record items, so period totals take the rollup/all-time shortcuts and the activity breakdown scans only its window — the all-time tab went from about 2.6 s to about 0.23 s on that fixture, the week tab from 25 ms to 3 ms. The accumulator cache accounts what entries retain and evicts oldest-first instead of wiping itself; the sessions screen builds slice objects only for the day-groups shown (about 2.0 s to 1.7 s for the full build on the fixture, with far less retained); cross-tab pulls are single-flight with a trailing pull; snapshot listing reads a new `snapshotMeta` store (DB v4, backfilled for older snapshots) instead of cloning whole states; one future-ending record no longer makes every repeated total rescan; export builds its canonical text and file JSON in chunks with yields, byte-identical checksum, compact instead of indented. The write diff still scans stamps (about 60 ms at 200,000 sessions on the fixture, debounced and queued): dirty-id tracking was deliberately not adopted, because a missed mutation site would lose data silently.
- Robustness: a missing or throwing assistant/ui leaves a disabled, labelled button that explains itself and a recorded error, instead of a dead button or a dropped boot block; tick errors are recorded rate-limited; a snapshot list with no database says the read failed; WakeLock requests are single-flight with a generation guard and a visibility recheck; a closed AudioContext is recreated and resume failures are recorded; confirm and history entries carry generation ids so a late answer or a close-then-reopen cannot fire the wrong thing; stored subject colours are cleaned before they reach a style attribute. The CSP still carries `unsafe-inline` for script and style, and the page and this README now say precisely why.
- Documentation measured true: file sizes and line counts below are from this build, the repository table lists every shipped file including `screenshot-home.png` (the manifest install screenshot, deliberately not precached — the offline shell does not need its ~130 KiB), `ROLLUP_V` is 5, the backup shape documents `canon: 4`, `clearedAt` and the conditional `integrity`, the navigation promise is cache-first with no 2.5-second timer, the sessions search names its real scope, the clash promise names manual entry and the second press, and no diagnostics count is claimed without a live-browser run.

### v24.8.14: one definition per figure, on every screen

- Cache `mzakerati-v24.8.14`: a statistics/screens round (S3). One count/average/longest semantics across the rollup, the direct scan, the statistics and sessions screens, and the assistant: minutes clipped to the window split at midnight, the session count a person reads is by start day, the average divides clipped minutes by sessions overlapping the window, and the longest is the longest clipped contribution. A 23:00–01:00 session plus 30 minutes today averages 45 minutes everywhere, and a week holding that session names 2 hours as its longest, rollup included — the boundary records are looked up at query time, so no rollup rebuild is needed.
- The daily average divides by elapsed calendar days including today (the total includes today's minutes), and period comparison is wall-clock like-for-like across DST: noon on 24 April compares to 12:00 yesterday, not 11:00.
- The subjects screen ticks its live total, a midnight repaint waits for an open sheet instead of painting behind it, the streak's current run never exceeds its best and crosses the threshold live, and the running timer carries a revision stamp so the newer edit — not the later start — wins a cross-tab merge.
- Sessions headers, filters and search all sum the same clipped slices: a crossing session appears on both days with each day's part, day+subject totals name both, search counts distinct records, says it searches what is shown, and clearing it restores the exact filtered total.
- Editing: a 45-second record saves, a nonexistent local time (spring-forward gap) is refused with an explanation instead of silently shifted, a repeated hour keeps the occurrence the record already had, an archived subject stays selectable with its pressed state, old records stay editable and deletable with no live subjects, ending a timer warns on overlap like any save, and the overlap report covers breaks and the running timer. The summary image waits for the chosen size, never delivers the previous picture, and its size buttons carry `aria-pressed`.

### v24.8.13: the assistant answers the question that was asked

- Cache `mzakerati-v24.8.13`: an assistant round (S2). A single named window is no longer read as a comparison («اكتر ماده الشهر اللي فات» names the top subject inside last month), dates keep explicit years, invalid dates ask instead of rolling over, a year-less year-crossing range resolves to the past with its years labelled, «اكتوبر 2026» and «الشهرين اللي فاتوا» answer, «اخر 0 يوم» clarifies, and «وسيط الجلسات كام؟» answers the median.
- One subject matcher for total, count, goal, start and trend: two-letter names, «رياضيات» finding «الرياضيات», the longest name winning, and numbered subjects resolving exactly, with ambiguity chips carrying the subject id instead of re-asking by name. Conversation context comes from the reply's slots exactly, so a general question clears the subject and dated answers keep their window.
- The plan honours the general weekly goal, an achieved goal says so and suggests rest instead of more minutes, a new subject's session length is labelled a default, rest is counted between sessions from one source, a horizon longer than the week explains how the weekly goal renews, projection uses the actual rate including today and answers yes or no, «وقف» during a break names the break, and sleep guidance is reachable without inventing sleep data.
- One statistics definition inside the assistant: minutes clipped to the window, count by start, average over overlapping sessions, longest as the longest clipped contribution, the running session counted and future records never «last time». Empty stores say no data instead of inventing a weekday or a percentage, ties name everyone tied, trend respects subject and period, distribution rows reconcile with the total (archived marked, the rest in «أخرى», percentages shown), the streak break is the first missed day, «اكبر فجوه» answers, and tags/records respect and label their window. Aligning the statistics screen and rollup to the same definitions is the next round (S3).

### v24.8.12: diagnostics cannot harm live data, and every write shares one queue

- Cache `mzakerati-v24.8.12`: a data-integrity round (S1). Diagnostics flush a pending edit instead of cancelling it, drain every write queue before and after the scratch-database swap, restore every live global, and prove purity by hashing the real stores' content — snapshots, logs and settings included — instead of counting records. `swapDb` carries a generation token: a blocked delete is never opened over, and a late scratch open closes itself instead of running the app against the scratch database.
- Undo before commit survives a cross-tab pull, tombstones are no longer evicted at 2,000, commit handlers clear only what they committed, and `writeAll` merges stored tombstones in-transaction. The localStorage fallback carries its replace epoch and tombstones inside `study.v1`, so a fallback import cannot be resurrected by another tab. `lastWritten` is built only from on-disk records on every path, CSV export refuses before hydration, and an emptied database no longer reacquires the mirror's subjects.
- One queue for records, rollup, tombstones, epoch, snapshots and settings; snapshots are cloned at gate time; settings read-modify-write is one queued task, syncs cross-tab in BroadcastChannel browsers, and a pre-hydration patch rides in the mirror; `flushPersist` awaits the in-flight write; same-day rollup rows merge in-transaction; the mirror carries the just-closed session until its write confirms; read-only unarchive/undo refuse instead of reporting success.
- The backup checksum enforces its declared `canon` version and rejects applied values that only verify after clamping; import/restore change live memory only after the replace commits, with the dirty/banner reset winning over the file. Normalisation keeps long-id and reserved-id subjects' sessions, clamps future stamps to now, and the 250,000-record cap keeps the newest by start time. Stored subjects/active are validated on load and rejected records are quarantined with a visible note. Discard is clock-guarded, an unsigned export is never written silently, the summary image waits for the chosen size, and service-worker fallbacks stay inside the current version's cache.

### v24.8.11: a failed snapshot read says so, and the README says what the code does

- Cache `mzakerati-v24.8.11`: a snapshot list that could not be read used to be shown as «مفيش نسخ سابقة لسه» — the same message as a device with no snapshots — so a user could believe their safety copies were gone. The card says the read failed and what to try instead.
- README corrected from measurement: the real file sizes and line counts (`index.html` is 12,385 lines / 657 KB, past the 620 KB target the v24 split was made against, and the page says so instead of claiming the ceiling is met), the assistant corpus at 121 cases, the snapshot record documented with its `counts`, and `meta/tomb` and `meta/epoch` documented next to the rest of the store.

### v24.8.10: a session belongs to the day it started, in every count

- Cache `mzakerati-v24.8.10`: a 23:00–01:00 session used to be counted twice over — «كام جلسه النهارده؟» said 0 while «كام مره ذاكرت رياضيات النهارده؟» said 1 for the same minutes. A session belongs to the day it started, in every count, and the answer says where minutes from an earlier session came from. The stored rollup is rebuilt once (v5) so a rollup that counted a crossing subject session on both days is corrected on the next open.

### v24.8.9: one definition per figure, and names that cannot break the markup

- Cache `mzakerati-v24.8.9`: the assistant answers the question's own window and subject everywhere — «اطول جلسه في رياضيات» is about رياضيات, «كام مره ذاكرت النهارده؟» is a count and not a total, «ايه ترند المذاكرة؟» reaches the trend, and «اسوا يوم» reaches the smallest day. The trend and the projection count their days the same way the plan does.
- The assistant corpus is 121 cases and every one of them asserts intent, period and subject, not only the words in the answer.

### v24.8.8: the plan spends a weekly goal inside the week, and the start hour is one pass

- Cache `mzakerati-v24.8.8`: a weekly subject goal is no longer spread over a two-month exam deadline — «امتحان فيزياء بعد شهرين» was telling him «4 د في اليوم» — and «بعد اسبوعين» / «بعد شهرين» / «بعد 3 اسابيع» are 14, 60 and 21 days. A break carries the length that was asked for («استراحه 20 دقيقه» is 20 minutes, and its chip says so), «ابدا استراحه» is a break instead of a clarification question, «متوسط جلسه كام؟» answers the average session, and «اسوا يوم» reaches the smallest day.
- The projection («لو كملت بالمعدل هوصل؟») counts the days left the same way the plan does, uses the subjects' weekly goals when there is no general one, and answers yes or no at the rate he actually keeps instead of only printing a number.
- `start-hour` walked every session once per day — quadratic, 52.2 s at 73,020 sessions — and is one pass now: **47 ms** in Chrome on the same 73,020-session fixture. A new check asserts the median and the earliest start it reports.
- A diagnostics fixture that used the wall clock changed its answer at midnight (one of its records ended in the future); it is anchored in the past and the memo and the brute-force totals agree to the millisecond.

### v24.8.7: the assistant answers the question that was asked

- Cache `mzakerati-v24.8.7`: a tie is a state, not a winner — «قارن بين رياضيات وفيزياء النهارده» at 60 minutes each rendered `[object Object]` and now says «متعادلين» / «زي بعض» in both the HTML and the plain text. A plan for tomorrow is a plan: «اقترح خطه لبكره» and «امتحان الرياضيات بكره، اعمل ايه؟» get a one-day plan with «فاضل 1 يوم», while «ذاكرت قد ايه بكره؟» still refuses a future figure. The «امتى» guard no longer sends «كسرت السلسله امتى؟» to the peak hour and «امتى افضل يوم؟» to a clarification question. The refusal for what the app does not track needs the sentence to actually ask about it, so «ذاكرت درس الرياضيات قد ايه النهارده؟», «فهمت الدرس، ذاكرت قد ايه؟» and «ذاكرت رياضيات قد ايه عشان الدرجات؟» answer the total, and «ازاي انام كويس قبل الامتحان؟» reaches the study advice.
- One subject matcher for both engines: a two-letter name («AI») answers a question about itself, an archived subject is no longer invisible («ذاكرت كيميا قد ايه النهارده؟» agrees with «كام مره ذاكرت كيميا؟»), and a bare «ابدا» asks which subject instead of starting the most-studied one, while «ابدا كيميا» says the subject is archived.
- A named window is answered inside that window: «ايه اكتر ماده ذاكرتها الشهر اللي فات؟» is about last month, «افضل يوم الاسبوع اللي فات» is about last week, and an empty window says so instead of answering all time. Two windows joined by «ولا» are compared («انهارده ولا امبارح اكتر؟»). Month and weekday names match as whole words, so «ممارسه» is not March and «الاحداث» is not Sunday; Persian digits read as numbers; «من 28/12 لـ3/1» crosses the year; a fraction with a time word is a duration, not a date; naming today's weekday means today; and «20 اكتوبر 2025» keeps its year.
- The corpus now asserts `period` and `subject`, not only the words in the answer, and it grew from 97 cases to 110.

### v24.8.6: the data layer holds its own under a reload, a second tab and a clock change

- Cache `mzakerati-v24.8.6`: a data-integrity round, and the app now opens from the cache of the version it is running instead of assembling itself from two releases. Undo after a delete marks the tombstone dirty, so the record it brought back is no longer deleted again by the next reload. The replace counter reads the stored value inside the write transaction and only moves forward, so a fresh tab importing over an old history replaces it instead of merging the old records back. A record added or edited before the first read finishes now reaches the store: the write diff is measured against what was read from disk, not against the merged copy. The import waits for the write's real result, the retry writes the current state instead of the one it captured when it was scheduled, and a tombstone stays dirty until the transaction commits. Restoring a snapshot asks first, like every other destructive operation, and a page reading a newer record deletes nothing. A cancelled import confirmation gives the file input back, and the import cap is the app's own ceiling (64 MiB) instead of a 25 MiB limit that refused the app's own backups.
- The backup's checksum now covers the record stamps, the applied settings, the counts and the schema (`canon: 4`), and the file carries those stamps; every older shape is still verified, so a file from any earlier build imports. A file whose week goal lived only inside `settings` is no longer erased on import.
- A subject whose id was one of the app's own sentinels was dropped whole and its sessions landed on «مادة قديمة»; it keeps its name, colour and goals under a new deterministic id, and its sessions follow it. Regenerated ids are derived from the record, so reading the same file twice gives the same state. The synthetic «مادة قديمة» subject has a stamp, a clear stamp from the future is refused, and the 250,000-record cap is one merge-walk instead of a `shift()` per record: 21 ms instead of over 45 seconds on a 500,000-record file.
- A clock that moved while the tab was hidden is caught before the anchor is reset, and a session that ends with no time says so instead of vanishing. The summary image cannot be saved under the wrong size after a resize during a build. The service worker serves the whole shell from its own version's cache, matches assets only in that cache, and answers only the app's own root.

### v24.8.5: the copied summary compares like the screen, and the assistant stops calling a median an average

- Cache `mzakerati-v24.8.5`: the copied summary compares a running period against the same elapsed part of the previous one, exactly as the screen does, and its range stops at today like the image. It compared against the whole previous period, so the same numbers disagreed with the screen they were copied from.
- A settings write that failed is no longer invisible: one retry, then the failure is in the error ring. The ring records the same error at most once a minute instead of once a second when a ticker throws.
- The assistant calls a median a median («وسيط») in the plan and the method answer, where it printed «متوسط» over a median, and a break that runs into the window counts as one break there instead of zero while its time was counted.

### v24.8.4: Escape keeps the form, a missing module is a screen, and the thumb gets its 44 pixels

- Cache `mzakerati-v24.8.4`: Escape over the «تسيبه من غير ما تحفظ؟» question used to close the question and the form under it, throwing away what was typed; it now takes the «رجوع» branch, exactly like the button.
- A missing `storage.js` is a screen that says what happened and what to do, not a blank page. The app can read nothing without it, and the old failure said nothing at all.
- The snapshot buttons in the data card keep their 30px look and get a 44px hit area, the same pattern the card's other buttons already use; the column reserves the left and right safe-area insets, so landscape on a notched phone no longer runs text under the notch.

### v24.8.3: focus stays where the user is, and the current period stops at today

- Cache `mzakerati-v24.8.3`: filtering, deleting or editing on the sessions screen no longer drops keyboard focus back to the top of the page — the control the user was on is found again after the re-render and focused. A failed read of the snapshot list says so instead of leaving the card on «بيتحمّل…» for ever.
- The summary image and its range stop at today: the current week or month used to draw its remaining days as zero bars and name them in the range.
- The assistant's conversation in the sheet keeps its last 40 bubbles instead of growing for the life of the page, and its answer cache now keys on the two goals, so a goal change is not served from the previous minute's answer.

### v24.8.2: selection states, announced errors, and text that cannot break the image

- Cache `mzakerati-v24.8.2`: the choices in the session, target and filter rows now carry their pressed state (`aria-pressed`), not only a colour, so a screen reader says which one is chosen; the two error lines are `role="alert"` regions and the sessions total announces itself when it changes.
- The copied summary carries no markup: it printed a literal `<span>` around the rest percentage, and the same number now goes through the plain-text helper the rest of the text uses.
- A control character or a lone surrogate in a subject name is removed before anything renders it. It used to reach the SVG/PNG builder and break the summary image outright.

### v24.8.1: the sessions screen, the comparisons, and the branches that ignored a period

- Cache `mzakerati-v24.8.1`: opening a day from the week strip prints that day's own figure. The header read a total only the subject filter ever filled, so it said «0د · 0 جلسة» above rows that were right there; it is now counted from the part of each record that falls inside the day, and a session that runs past midnight appears on both days it covers instead of only the day it started. The search box says what it searches (the loaded window, not the whole history).
- A comparison declares a tie: two subjects with the same minutes say «متعادلين» instead of naming the first as the one studied more, two windows with the same total say «زي بعض» instead of «أكتر بـ0د», «قارن بين رياضيات وفيزياء» compares the two subjects in one window instead of today against yesterday, and «قارن رياضيات الاسبوع ده باللي فات» stays inside that subject.
- Branches that ignored the period now read it: the peak hour is measured over the week or month the question named and says so, a question about a past week's goal gets «مفيش سجل» instead of the current goal dressed as that week's, the rest ratio names the window it measured, and «عايز ارتاح», «اشرحلي» and «شجعني» reach the break, method and encouragement answers instead of «مش فاهم».
- A subject no longer carries into a general question or a plan: «ذاكرت رياضيات امبارح؟» then «ذاكرت قد ايه النهارده؟» answers today's total, and «اقترح خطة» is not a mathematics plan.

### v24.8: the data layer stops losing and inventing records

- Cache `mzakerati-v24.8`: a data-integrity round. Snapshots can be restored and deleted again — the store keys them by number and the buttons carried the id as text, so both buttons did nothing while the screen said they worked; the id is converted and validated once, and a delete reports success only when the store said so. A delete is now written with the data as a tombstone, so a second tab can no longer bring a deleted record back, and an import or a restore moves a replace counter that makes the other tab replace instead of merging the old history back. Writes go through one queue with a sequence number, so two writes can no longer double the rollup or let an old result cancel a newer retry. An import cannot start before the history has been read, cannot run without a safety copy unless the user says so, and a file whose verification throws is refused instead of imported. An intentionally empty database no longer resurrects the old `study.v1` copy, and a missing header with records behind it is rebuilt instead of erased. The backup's checksum now covers the clear stamp (`canon: 3`, older shapes still verified), the settings a file carries are applied through a whitelist with bounds, and a signed file is refused on a browser without WebCrypto instead of being accepted unchecked. The app's own sentinel ids are reserved, every id-keyed map is null-prototype, and a record that ends in the future is dropped at import.
- The assistant stops answering a different question: a topic it does not track (exam dates, sleep, pages, grades) is refused instead of answered with a peak hour or a total; a named day and a named date are their own window; «كل الوقت» is a window, not the answer to «اقل مادة كل الوقت»; a greeting is a greeting and «الليلة» is today's night; «اول امبارح» is two days ago and «بكره» has no figure; and a start never guesses — a short name like «AI», an unrecognised name, an archived subject or a negated sentence asks instead of starting whatever subject is first.
- The weekly plan spreads the rest of the goal over the days actually left in a week that starts on Saturday, so Saturday is no longer nine hours a day.
- Reaching a session target is written with the running record, so it no longer rings again after a reload; the frame keeps updating the target and the goal rows on every screen, and a day change under a running timer repaints the day-dependent screen. Editing a session no longer drops its seconds.
- The offline shell installs atomically: a core file that cannot be cached fails the install and leaves the healthy cache alone, a 404 or a 500 falls back to the cached shell, only the app's own address is stored as the shell, and scripts are served from one version until the update is accepted.

### v24.7: the time range points the way the line is read
- Cache `mzakerati-v24.7`: the separator between a session's start and end time points in the direction the line is read. The page is right to left, so the start sits on the right, and U+2192 between the two times is a neutral that never mirrors: «8:08 ص → 8:33 ص» laid out with 8:08 on the right and the arrow aimed back at it, so the row read as «8:33 → 8:08» — the end leading back to the start. The two times keep their logical order; the arrow is ← in this direction and → in a left-to-right one, from one helper that every range goes through.
- The clash warning and the delete confirmation print the same range, so they use the same helper and read the same way.
- A new self-check, `range-arrow`, measures a rendered row instead of trusting the string: the start time has to sit on the side the line starts from, and the arrow has to point away from it. Either one alone would have passed the old build. The suite is 104 checks, 0 failures.

### v24.6.11: the chart's gutter is measured from its own label
- Cache `mzakerati-v24.6.11`: the «المتوسط» label on the statistics chart reserves its own width instead of `4ch`. `4ch` is the width of a digit in the bars' font, not the width of that label in its own font at 11px, so the reserve was 45.6px for a 46px label: it cleared the last column by 0.4px with IBM Plex loaded, and the label was 6.3px wider than the reserve while the fallback font was still painting (`font-display:swap`), which put it on top of a column. The gutter is now measured from the label at paint time and re-measured once the web font has loaded, so the label cannot reach a column in any font or language.

### v24.6.10: the daypart answer covers the afternoon
- Cache `mzakerati-v24.6.10`: «الصبح ولا بالليل» counts three windows, not two. The afternoon, 12 م-5 م, was in neither side, so study that sits between 3 and 5 ع was invisible to the answer and a store with study only in those hours was told «مفيش بيانات». Morning 4 ص-12 م, afternoon 12 م-5 م and night 5 م-4 ص now tile the day with no gap and no overlap, one table of bounds drives the sums, the labels and the winner, and each line prints the bounds its total is counted from.
- «بالليل» on its own counts the same night window. It stopped at 11 م, so a question about the night read less than the comparison beside it; both count 5 م to 4 ص now.
- The answer still claims no side when it has none to claim: an empty store says «مفيش بيانات», a shared top says «النوافذ زي بعض», and both print the all-study total beside the three windows.

<details>
<summary><b>v24.6.9 → v24.6.3 — the numbers, checked against the records</b></summary>

### v24.6.9: the night window runs past midnight
- Cache `mzakerati-v24.6.9`: «الصبح ولا بالليل» counts the hours after midnight. The night window stopped at 11 م, so a session at 1-3 ص fell in neither window and the answer still named a side: «بالليل · 0د · 0د», with both lines reading zero. The night window is 5 م to 4 ص now, and each line prints the same bounds its total is counted from.
- The answer claims no side when there is nothing to compare. An empty store, or study that sits only in the afternoon, says «مفيش بيانات» with the all-study total beside it, and two equal windows say «زي بعض» instead of handing the night the win.

### v24.6.8: eighteen questions answer, and the peak hour stops inventing itself
- Cache `mzakerati-v24.6.8`: eighteen ordinary questions answer instead of «مش فاهم السؤال ده». The assistant's newer engine already built the answer, but the router's ownership map did not list those intents, so the reply was thrown away and the older engine answered that it did not understand the question. «عدد الجلسات», «بتحسن؟», «منتظم؟», «اطول جلسة», «اقل يوم», «كام استراحة», «متوسط في اليوم» and eleven more now answer.
- «الانشطة بتاعتي» shows each activity's time and share again: the row's value was a string built out of a text object, so the sheet printed the activity name with an empty value beside it, and a copy of the answer carried «[object Object]».
- A store with no sessions is no longer told its peak hour is «12 ص». The peak loop always landed on an hour, so the "no data yet" guards were unreachable, and every empty answer named midnight; the focus answer and the plan step that name an hour now stay quiet until there is one.
- The streak card no longer contradicts itself: «بداية السلسلة · 7 أيام متواصلة» sat above «سلسلة الأيام الحالية يومين». The line names the meter now — «دورة الأسبوع · 7 أيام» — which is what the seven segments measure.

### v24.6.7: a backup that imports, and counts that stop at now
- Cache `mzakerati-v24.6.7`: a backup this app exported is importable again. Any subject whose colour was written in capitals made the file's own checksum disagree with the reader, and the app called its own file «الملف متغيّر أو ناقص». Files exported before this build import too, so a backup taken on v24.6.6 is not lost.
- «ازاي اركز اكتر؟» answers the focus method — «سيب الموبايل في أوضة تانية» — instead of advice about switching subjects. It was the app's only failing self-check, and the diagnostics are green now: 103 pass, 0 fail, on every run.
- Time that has not happened yet is no longer counted. A record that ends in the future (a backup made on a device whose clock was wrong) was counted in full by the day, week and all-time totals and only up to now by the statistics screen, so the two screens disagreed about the same day.
- «أطول جلسة» is the longest session again, not the longest break: a 2-hour break no longer reads as a 2-hour session, and the all-time figure no longer changes by itself on a reload.
- The diagnostics can be run more than once: the second run used to report a new failure that the first run had passed.

### v24.6.6: sixteen defects, from the break total to the backup hash
- Cache `mzakerati-v24.6.6`: breaks count in the day, week and month windows again. They read 0د everywhere except all time, so «راحة اليوم», the focus/break bar, «وقت الراحة» and «راحة لكل ساعة» were wrong on every screen that was not all-time.
- A session that crosses midnight is one session, not two: the count, the average and "longest session" now agree whichever way the app reaches them, and "longest session" no longer drops from 2س to 1س on a reload.
- Deleting or shortening a session lowers "longest session" straight away instead of at the next reload.
- A daily or weekly goal you change stays changed, and clearing it sticks: the old per-value keys are read once, at migration, and never again.
- A backup's checksum now covers the running timer and the settings, so a file whose timer or goal was edited by hand is refused instead of imported.
- A backup that holds only settings, goals or a running timer imports instead of being called an invalid file, and it says so: «مفيش جلسات في النسخة — رجعت الإعدادات بس».
- An import applies the file's goals and settings only after the records have been replaced, and says so when the replace fails instead of leaving the old history under new goals.
- A slow database no longer costs the session: the history is read when the open finally lands, saving starts again, and a read that fails leaves the warning up instead of declaring the app healthy.
- A running timer whose subject was deleted keeps running and stops into «مادة قديمة», like a saved session would.
- A subject with no colour imports instead of stopping the import in silence, and a file that cannot be read says «الملف مش صالح» rather than nothing at all.
- A failed read is no longer read as an empty one: the stored settings record is not overwritten from the mirror, and the migration does not replace the history with the legacy key.
- Exporting while the data has not been read says «مش قادر أقرأ بياناتك دلوقتي» instead of doing nothing.
- The assistant sheet can no longer take the app down with it: a missing element is reported in the error ring and the tracker boots normally.
- The first load now claims the offline shell immediately; an update still waits for the "new version" bar.
- The diagnostics gained a check that reads a day window through the live rollup and compares it with the same records scanned, which is the path the sixteen defects hid in.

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

</details>

<details>
<summary><b>v24.5 → v24.1 — the split, and the assistant moves out</b></summary>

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

</details>

<details>
<summary><b>v23.5 → v18 — fit, subtraction, the correction</b></summary>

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

</details>

Releases from v2 through v16.1 are recorded in their commit messages.
