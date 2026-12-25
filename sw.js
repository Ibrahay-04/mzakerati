/* مذاكرتي — offline shell (v17; CACHE name now carries the app version).

   v24 added ./assistant.js to the shell and narrowed the non-navigate
   fallback so a script request is never answered with the HTML shell;
   v24.1 changed answers only, but every cached asset change still needs
   the bump below.
   Bump CACHE on every change.

   v15 rules:
   - nothing is fetched from another origin any more: the font is served from
     this same origin, so the font branch and its two hosts are gone;
   - navigation is cache-first from THIS version's cache (D04: the old
     network-first-with-2.5s rule described here was replaced so a page is
     never assembled from two releases); the network is used only when the
     shell is not cached yet, and a bad response is not the app;
   - a response that is not a 200 is never cached;
   - install caches each asset on its own, so one flaky icon can never abort the
     whole install the way cache.addAll() does;
   - local static assets are cache-first from this version's cache only, with
     no background revalidation into it;
   - install does not call skipWaiting(): a fresh worker parks in the waiting
     state so the page can offer the update bar and swap only on a tap;
   - activate drops every older cache by name. */
var CACHE = 'mzakerati-v24.8.39';
var ASSETS = [
  './',
  './index.html',
  './styles.css',
  './storage.js',
  './assistant.js',
  './ui.js',
  './app.js',
  './pwa.js',
  './lang.js',
  './manifest.webmanifest',
  './icon.svg',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './icon-maskable.svg',
  './ibm-plex-arabic-400-arabic.woff2',
  './ibm-plex-arabic-400-latin.woff2',
  './ibm-plex-arabic-500-arabic.woff2',
  './ibm-plex-arabic-500-latin.woff2',
  './ibm-plex-arabic-600-arabic.woff2',
  './ibm-plex-arabic-600-latin.woff2',
  './ibm-plex-arabic-700-arabic.woff2',
  './ibm-plex-arabic-700-latin.woff2'
];

// A13: the files without which there is no app. If one of them cannot be
// cached, the install fails and the healthy old cache stays exactly where it is.
var CORE = ['./index.html', './styles.css', './storage.js', './assistant.js', './ui.js', './app.js', './pwa.js', './lang.js', './manifest.webmanifest'];
// A13: the shell is only ever stored for the app's own navigation target. A 200
// from some other page inside the scope used to overwrite ./index.html.
// R1.8: the scope root and its index only. Any other path ending in a slash is
// a page this app does not own, and answering it with the shell is a wrong page.
function isShellNav(url){
  var scope = new URL(self.registration.scope).pathname;
  var p = url.pathname;
  return p === scope || p === scope + 'index.html';
}


self.addEventListener('install', function(e){
  // D-11: on a first visit nothing controls the page, so a worker that waits
  // intercepts nothing and the first session has no offline shell at all — the
  // README promised one after the first load. Claim only when there is no
  // active worker: an UPDATE still waits for the "new version" bar, untouched.
  if(!self.registration.active){ try{ self.skipWaiting(); }catch(err){} }
  e.waitUntil(
    caches.open(CACHE).then(function(c){
      // one asset at a time: a transient 404 or a dropped connection on a
      // single icon leaves that icon to be filled in later instead of killing
      // the worker install and leaving the app with no offline shell at all
      return Promise.all(ASSETS.map(function(url){
        // UI-17: bypass the HTTP cache. GitHub Pages serves max-age=600, so
        // a plain c.add() within ~10 minutes of a deploy could precache the
        // PREVIOUS release's app.js/styles.css under the new cache name and
        // cache-first would pin that mix until the next bump.
        return c.add(new Request(url, { cache: 'reload' })).catch(function(){
          if(CORE.indexOf(url) >= 0) throw new Error('install: ' + url);
          return null;
        });
      }));
    })
  );
});

// A page can ask a waiting worker to take over (used by the update bar).
self.addEventListener('message', function(e){
  if(e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

// v12: a target notification belongs to the app, not to a second copy of it.
// Tapping it closes the notification and brings an open window forward, or
// opens the app when there is none.
self.addEventListener('notificationclick', function(e){
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(list){
      for(var i = 0; i < list.length; i++){
        var c = list[i];
        if(c.url.indexOf(self.registration.scope) === 0 && c.focus){
          return c.focus().catch(function(){ return null; });
        }
      }
      if(self.clients.openWindow) return self.clients.openWindow('./');
      return null;
    }).catch(function(){})
  );
});

self.addEventListener('activate', function(e){
  var preload = Promise.resolve();
  try{
    // Navigation is cache-first from this version's cache, so a preload
    // response would never be consumed; disable it instead of wasting
    // a network request on every navigation.
    if(self.registration.navigationPreload && self.registration.navigationPreload.disable){
      preload = self.registration.navigationPreload.disable().catch(function(){});
    }
  }catch(err){}
  e.waitUntil(
    Promise.all([
      caches.keys().then(function(keys){
        // D-04: CacheStorage is scoped to the origin, and this app is served from
        // a subpath of ibrahay-04.github.io. "Delete everything that is not this
        // exact name" therefore deleted the caches of every other app published
        // on the same origin, the dev deployment included. Only the names this
        // app has published - mzakerati-v<version> - are this app's to delete.
        return Promise.all(keys.map(function(k){ return (k !== CACHE && /^mzakerati-v\d/.test(k)) ? caches.delete(k) : null; }));
      }),
      preload
    ]).then(function(){ return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function(e){
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  // v15: this worker only ever answers for its own origin. Anything else is
  // left to the browser, because the app asks for nothing else.
  if (url.origin !== self.location.origin) return;

  // R1.8: one version at a time. Opening the app serves the shell this worker
  // installed, and a page is never assembled from two releases. The old handler
  // fetched the network HTML first and wrote it into this worker's cache, so a
  // visitor who had not accepted the update ran the old scripts against the new
  // HTML. A new release arrives as a new worker with its own cache, and the
  // page swaps only when the user taps the update bar.
  if (req.mode === 'navigate') {
    if(!isShellNav(url)) return;          // a page this app does not own
    e.respondWith(
      caches.open(CACHE).then(function(c){ return c.match('./index.html'); }).then(function(hit){
        if(hit) return hit;
        // nothing cached yet (first visit, or a cache that was cleared): the
        // network is the only source, and a bad response is not the app.
        return fetch(req).then(function(res){
          if(res && res.status === 200 && res.type === 'basic') return res;
          return res || Response.error();
        }).catch(function(){
          // S1.6: never answer from another version's cache. A shell from a
          // different release paired with this worker's scripts is exactly
          // the mixed-version page the cache-first rule exists to prevent.
          return Response.error();
        });
      })
    );
    return;
  }

  // Local static assets: cache-first, and only from THIS version's cache. The
  // old rule matched across every cache, so a page could be handed a script
  // from another release that happened to still be on the device.
  e.respondWith(
    caches.open(CACHE).then(function(c){ return c.match(req, { ignoreSearch: true }); }).then(function(hit){
      if(hit) return hit;
      return fetch(req).then(function(res){
        // Do not write a network answer into this version's cache: after a
        // deploy it may belong to the next release, and caching it here
        // would pair it with this shell on the next load.
        return res;
      }).catch(function(){
        // v24: a script request is never answered with the HTML shell. The
        // shell would parse as JavaScript and throw; Response.error() lets the
        // page's own guard deal with a module that did not arrive.
        // UI-18: fetch() has destination '' — it must not get the shell
        // either (an evicted font received 200 HTML and was embedded as a
        // "font"). Only a document request may fall back to the shell.
        if(req.destination !== 'document') return Response.error();
        return caches.open(CACHE).then(function(c){ return c.match('./index.html'); })
          .then(function(shell){ return shell || Response.error(); });
      });
    })
  );
});
