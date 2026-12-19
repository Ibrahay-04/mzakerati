/* مذاكرتي — offline shell (v17; CACHE name now carries the app version).

   v24 added ./assistant.js to the shell and narrowed the non-navigate
   fallback so a script request is never answered with the HTML shell;
   v24.1 changed answers only, but every cached asset change still needs
   the bump below.
   Bump CACHE on every change.

   v15 rules:
   - nothing is fetched from another origin any more: the font is served from
     this same origin, so the font branch and its two hosts are gone;
   - navigation is network-first, but the network gets 2.5 seconds. A connection
     that hangs (captive portal, one bar, a tunnel) does not reject, it waits —
     and the installed app showed a blank screen while a complete shell sat in
     the cache. If the timer wins, the cached shell paints immediately and the
     network response still lands in the cache for the next open;
   - a response that is not a 200 is never cached;
   - install caches each asset on its own, so one flaky icon can never abort the
     whole install the way cache.addAll() does;
   - local static assets are stale-while-revalidate: instant from cache, then
     refreshed in the background;
   - install does not call skipWaiting(): a fresh worker parks in the waiting
     state so the page can offer the update bar and swap only on a tap;
   - activate drops every older cache by name. */
var CACHE = 'mzakerati-v24.8.2';
var ASSETS = [
  './',
  './index.html',
  './storage.js',
  './assistant.js',
  './ui.js',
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
var CORE = ['./index.html', './storage.js', './assistant.js', './ui.js', './manifest.webmanifest'];
// A13: the shell is only ever stored for the app's own navigation target. A 200
// from some other page inside the scope used to overwrite ./index.html.
function isShellNav(url){
  var p = url.pathname;
  return /\/$/.test(p) || /\/index\.html$/.test(p);
}

function putInCache(req, res){
  if(!res) return Promise.resolve();
  if(!(res.status === 200 || res.type === 'opaque')) return Promise.resolve();
  var copy = res.clone();
  return caches.open(CACHE).then(function(c){ return c.put(req, copy); }).catch(function(){});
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
        return c.add(url).catch(function(){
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
    if(self.registration.navigationPreload && self.registration.navigationPreload.enable){
      preload = self.registration.navigationPreload.enable().catch(function(){});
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

  // Opening the app: network first, but never for longer than 2.5 seconds.
  if (req.mode === 'navigate') {
    e.respondWith(new Promise(function(resolve){
      var settled = false;
      function use(res){
        if(settled || !res) return;
        settled = true;
        resolve(res);
      }
      var timer = setTimeout(function(){
        caches.match('./index.html').then(function(hit){
          if(hit) use(hit);
        }).catch(function(){});
      }, 2500);
      Promise.resolve(e.preloadResponse).catch(function(){ return null; }).then(function(pre){
        if(pre && pre.status === 200 && isShellNav(url)) putInCache('./index.html', pre.clone());
        return pre || fetch(req);
      }).then(function(res){
        if(res && res.status === 200 && res.type === 'basic' && isShellNav(url)) putInCache('./index.html', res.clone());
        clearTimeout(timer);
        // A13: a 500 or a 404 from the network is not the app. The cached shell
        // is, and it used to be ignored because only a thrown fetch reached the
        // fallback below.
        if(!res || res.status !== 200){
          return caches.match('./index.html').then(function(hit){
            use(hit || res || Response.error());
          });
        }
        // The cached shell may already have won the race: the response still
        // lands in the cache above, which is the point of letting it finish.
        use(res);
      }).catch(function(){
        clearTimeout(timer);
        return caches.match(req, { ignoreSearch: true }).then(function(hit){
          return caches.match('./index.html').then(function(shell){
            use(hit || shell || Response.error());
          });
        }).catch(function(){ use(Response.error()); });
      });
    }));
    return;
  }

  // Local static assets: cache-first, one version at a time. The old rule was
  // stale-while-revalidate, which quietly pulled a NEW script into a page still
  // running the OLD one — the mixed versions the update bar exists to prevent.
  // A release changes CACHE, so the new files arrive with the new worker, and
  // the page keeps its own version until the user accepts the update.
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(function(hit){
      if(hit) return hit;
      return fetch(req).then(function(res){
        putInCache(req, res);
        return res;
      }).catch(function(){
        // v24: a script request is never answered with the HTML shell. The
        // shell would parse as JavaScript and throw; Response.error() lets the
        // page's own guard deal with a module that did not arrive.
        return req.destination === 'script' ? Response.error() : caches.match('./index.html');
      });
    })
  );
});
