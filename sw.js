/* مذاكرتي — offline shell (v12).
   Bump CACHE on every change.

   v11 rules:
   - install caches each asset on its own, so one flaky icon can never abort
     the whole install the way cache.addAll() does;
   - navigation is network-first with navigation preload, so the shell opens
     while the worker is still booting and a new build lands on the next open;
   - local static assets are stale-while-revalidate: instant from cache, then
     refreshed in the background;
   - the Google Fonts face is cache-first and survives an offline reload;
   - install does not call skipWaiting(): a fresh worker parks in the waiting
     state so the page can offer the update bar and swap only on a tap;
   - activate drops every older cache by name. */
var CACHE = 'mzakerati-v12';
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

function putInCache(req, res){
  if(!res) return Promise.resolve();
  if(!(res.status === 200 || res.type === 'opaque')) return Promise.resolve();
  var copy = res.clone();
  return caches.open(CACHE).then(function(c){ return c.put(req, copy); }).catch(function(){});
}

self.addEventListener('install', function(e){
  e.waitUntil(
    caches.open(CACHE).then(function(c){
      // one asset at a time: a transient 404 or a dropped connection on a
      // single icon leaves that icon to be filled in later instead of killing
      // the worker install and leaving the app with no offline shell at all
      return Promise.all(ASSETS.map(function(url){
        return c.add(url).catch(function(){ return null; });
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
        return Promise.all(keys.map(function(k){ return k === CACHE ? null : caches.delete(k); }));
      }),
      preload
    ]).then(function(){ return self.clients.claim(); })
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
          putInCache(req, res);
          return res;
        }).catch(function(){
          return caches.match(req).then(function(hit2){ return hit2 || Response.error(); });
        });
      })
    );
    return;
  }

  // Opening the app: network first, so a new version lands on the next open
  // instead of being pinned by the cache. With navigation preload the request
  // already left while this worker was booting, so the shell is not delayed by
  // the worker's own startup.
  if (req.mode === 'navigate') {
    e.respondWith(
      Promise.resolve(e.preloadResponse).catch(function(){ return null; }).then(function(pre){
        if (pre) {
          putInCache('./index.html', pre.clone());
          return pre;
        }
        return fetch(req).then(function(res){
          if (res && res.status === 200 && res.type === 'basic') putInCache('./index.html', res.clone());
          return res;
        }).catch(function(){
          return caches.match(req, { ignoreSearch: true }).then(function(hit){
            return hit || caches.match('./index.html');
          });
        });
      })
    );
    return;
  }

  // Local static assets: stale-while-revalidate. The cached copy answers
  // instantly and the network copy quietly replaces it for the next load.
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(function(hit){
      var net = fetch(req).then(function(res){
        putInCache(req, res);
        return res;
      }).catch(function(){ return null; });
      if (hit) return hit;
      return net.then(function(res){
        return res || caches.match('./index.html');
      });
    })
  );
});
