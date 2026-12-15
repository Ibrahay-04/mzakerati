/* مذاكرتي — offline shell. Bump CACHE on every change. */
var CACHE = 'mzakerati-v10';
// The Arabic face lives on Google Fonts; these origins get their own
// cache-first branch so the font survives an offline reload.
var FONT_ORIGINS = ['https://fonts.googleapis.com', 'https://fonts.gstatic.com'];
var ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './icon-maskable.svg'
];

self.addEventListener('install', function(e){
  e.waitUntil(
    caches.open(CACHE).then(function(c){ return c.addAll(ASSETS); }).then(function(){ return self.skipWaiting(); })
  );
});

// A page can ask a waiting worker to take over (used by the update bar).
self.addEventListener('message', function(e){
  if(e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', function(e){
  e.waitUntil(
    caches.keys().then(function(keys){
      return Promise.all(keys.map(function(k){ return k === CACHE ? null : caches.delete(k); }));
    }).then(function(){ return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function(e){
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  var isFont = FONT_ORIGINS.indexOf(url.origin) !== -1;
  if (url.origin !== self.location.origin && !isFont) return;

  // Web font stylesheet + font files: cache-first. The first online load stores
  // them, and every later load (including offline) is served from CACHE.
  if (isFont) {
    e.respondWith(
      caches.match(req).then(function(hit){
        if (hit) return hit;
        return fetch(req).then(function(res){
          if (res && (res.ok || res.type === 'opaque')) {
            var copy = res.clone();
            caches.open(CACHE).then(function(c){ c.put(req, copy); }).catch(function(){});
          }
          return res;
        }).catch(function(){
          return caches.match(req).then(function(hit2){ return hit2 || Response.error(); });
        });
      })
    );
    return;
  }

  // Opening the app: network first, so a new version lands on the next open
  // instead of being pinned by the cache. Offline falls back to the shell.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then(function(res){
        if (res && res.status === 200 && res.type === 'basic') {
          var copy = res.clone();
          caches.open(CACHE).then(function(c){ c.put('./index.html', copy); }).catch(function(){});
        }
        return res;
      }).catch(function(){
        return caches.match(req, { ignoreSearch: true }).then(function(hit){
          return hit || caches.match('./index.html');
        });
      })
    );
    return;
  }

  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(function(hit){
      if (hit) return hit;
      return fetch(req).then(function(res){
        if (res && res.status === 200 && res.type === 'basic') {
          var copy = res.clone();
          caches.open(CACHE).then(function(c){ c.put(req, copy); }).catch(function(){});
        }
        return res;
      }).catch(function(){
        return caches.match('./index.html');
      });
    })
  );
});
