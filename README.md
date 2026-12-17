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

## Files

- `index.html`: the app shell, HTML, CSS and the interface logic.
- `assistant.js`: the assistant in its own file, kept separate so `index.html` stays under the 620 KB ceiling.
- `sw.js`: the service worker, and the current cache is `mzakerati-v24.5`.
- `manifest.webmanifest`: install metadata, shortcuts, and splash screen colors.
- `ibm-plex-arabic-*.woff2`: 8 font files (4 weights × Arabic/Latin), hosted with the app instead of another site.
- `icon.svg` / `icon-180.png` / `icon-192.png` / `icon-512.png`: the app icons.
- `icon-maskable.svg` / `icon-maskable-512.png`: the Android maskable version.
- `screenshot-home.png`: the install image the browser uses.
- `docs/`: screen images.
- No framework, no build step, and no dependency on any external library.

To try it locally: `python3 -m http.server 8000` and then open `http://localhost:8000`.

## Changelog

**Log rule**: every release gets a `### vN` heading, its first bullet is always the cache name, and after it a bullet for each change the user sees or feels. No bullet without code that changes with it.

**Release rule**: one release touches `APP_VERSION` (index.html), `CACHE` (sw.js) and this file, and
the three numbers are written in one commit so they can never disagree. The data card prints
`APP_VERSION` only; it does not print a cache name it cannot verify.

Latest release **v24.5**.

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
