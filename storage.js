/* storage.js — the database and the shape of a record.

   U-18: moved out of index.html without being rewritten. What it owns is the
   database handle and the schema; what it does not own is the app's live state,
   which stays where it is until the state bindings can move on their own.

   A factory on the pattern assistant.js proved: it takes what it needs, returns
   its surface, and publishes one name on window. */
(function(){
  'use strict';
  window.MZK_STORAGE = function(deps){
    // The three bindings this file owns. They are properties rather than
    // closure variables so the app can read them where it already did
    // (STORAGE.state.db), which is the only shape of this move that is a move.
    var S = { db: null, dbState: 'idle', dbPutCalls: 0, dbPromise: null, normalizeCalls: 0, updSeq: 0, gen: 0, swapped: false, swapActive: false };
    // The one subject id the normaliser invents, shared with the check that
    // reads it.
    var OLD_SID = deps.OLD_SID;
    function idbOpen(){
      if(S.dbPromise) return S.dbPromise;
      var myGen = S.gen;
      // MZK-02: an open that follows a failed or blocked one is a recovery,
      // not a first open: the app already painted from the mirror, so a
      // success here must merge like a late open instead of silently
      // becoming the handle writes go to.
      var retryAfterFailure = (S.dbState === 'blocked' || S.dbState === 'late');
      S.dbState = 'pending';
      var syncFail = false;
      var promise = new Promise(function(res){
        var IDB = window.indexedDB;
        if(!IDB){ S.dbState = 'blocked'; syncFail = true; res(null); return; }
        var settled = false;
        function done(v){ if(!settled){ settled = true; res(v); } }
        var req;
        try{ req = IDB.open(deps.DB_NAME, deps.DB_VERSION); }catch(e){ S.dbState = 'blocked'; syncFail = true; done(null); return; }
        req.onupgradeneeded = function(){
          var d = req.result;
          try{
            // U-08: the v1 shape stays for one version, as a fallback for a build
            // that is still open in another tab. Nothing deletes it.
            if(!d.objectStoreNames.contains('state')) d.createObjectStore('state');
            if(!d.objectStoreNames.contains('snapshots')) d.createObjectStore('snapshots', { keyPath: 'id', autoIncrement: true });
            // v2: one record per record, plus the one small object that describes
            // the running timer and the schema.
            if(!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');
            if(!d.objectStoreNames.contains('subjects')) d.createObjectStore('subjects', { keyPath: 'id' });
            if(!d.objectStoreNames.contains('sessions')){
              var ss = d.createObjectStore('sessions', { keyPath: 'id' });
              ss.createIndex('byStart', 's');
            }
            if(!d.objectStoreNames.contains('breaks')){
              var bs = d.createObjectStore('breaks', { keyPath: 'id' });
              bs.createIndex('byStart', 's');
            }
            // U-11: one record per day. A write touches the days it changed, so
            // the rollup never makes a write cost the history again.
            if(!d.objectStoreNames.contains('rollup')) d.createObjectStore('rollup', { keyPath: 'k' });
            // U-20: the error ring is in memory and dies with the page, so the
            // one error that matters, the one that just blanked a screen, was
            // gone on reload. This is where it survives.
            if(!d.objectStoreNames.contains('logs')) d.createObjectStore('logs', { keyPath: 'id', autoIncrement: true });
            // D02 (DB v4): snapshot listing metadata, so listing never clones states.
            if(!d.objectStoreNames.contains('snapshotMeta')) d.createObjectStore('snapshotMeta', { keyPath: 'id' });
          }catch(e){}
        };
        req.onsuccess = function(){
          // S1.2: an open that answers after a swap superseded it belongs to
          // the old database name. It must never become the app's handle or
          // fire lateReopen against the scratch database.
          if(myGen !== S.gen){ try{ req.result.close(); }catch(e){} done(null); return; }
          S.db = req.result;
          // D-06: a second tab, or a browser that upgrades the schema under an
          // open connection, asks this one to let go. Without a handler the
          // other side waits in onblocked for ever and this side writes to a
          // connection the browser has already retired.
          try{
            var openedDb = S.db;
            openedDb.onversionchange = function(){
              try{ openedDb.close(); }catch(e){}
              if(S.db === openedDb){ S.db = null; S.dbPromise = null; S.dbState = 'idle'; }
            };
          }catch(e){}
          // A07: `blocked` is the same story as `late`. onblocked fired, the
          // promise answered null, and the open then succeeded a moment later
          // (the other tab closed). The old code cached that null for the life
          // of the page, so every read and every write after it failed until a
          // reload. A blocked open that later succeeds is a late open.
          if((S.dbState === 'late' || S.dbState === 'blocked' || retryAfterFailure) && !S.swapped){
            // D-06: the timeout answered `null` while this request was still
            // running, and that resolved promise used to outlive the real open:
            // every later idbOpen() handed the app null, so the read meant to
            // recover the history never saw a database and saving stayed off
            // until a reload. The real handle replaces it here.
            S.dbState = 'late';
            S.dbPromise = Promise.resolve(S.db);
            // The app already painted from the mirror. Nothing has been written
            // to this database yet (persistNow refuses while late), so reading it
            // now and merging is safe: the stored history wins over the mirror.
            deps.lateReopen();
          }else{
            S.dbState = 'open';
          }
          done(S.db);
        };
        req.onerror = function(){
          // MZK-02: a failed open is not cached for the life of the page.
          // Clearing the promise lets the next caller retry the open; the
          // success path above treats that retry as a late open and merges.
          // onblocked is deliberately not cleared (re-verified round 2 with
          // a fake-IndexedDB harness): a blocked request is still pending
          // and succeeds by itself when the other connection lets go, and
          // the late-open path above recovers it with one lateReopen.
          // Clearing the cache here would start a second parallel open
          // that cannot succeed while the blocker holds either, and when
          // both later succeed there are two handles and lateReopen runs
          // twice. Blocked is not failed; only onerror retries.
          if(myGen === S.gen){ S.dbState = 'blocked'; if(!S.db) S.dbPromise = null; }
          done(null);
        };
        req.onblocked = function(){ if(myGen === S.gen) S.dbState = 'blocked'; done(null); };
        // A wedged database must never hold the app hostage — but a late answer
        // must not be allowed to overwrite the record it was meant to read.
        setTimeout(function(){
          if(myGen !== S.gen){ done(null); return; }
          if(S.dbState === 'pending') S.dbState = 'late';
          done(S.db || null);
        }, 2500);
      });
      // A synchronous failure (no IndexedDB, open threw) settled before the
      // assignment below could run; do not cache it either (MZK-02).
      S.dbPromise = syncFail ? null : promise;
      return promise;
    }
    function dbGet(storeName, key){
      return idbOpen().then(function(d){
        // MZK-01: no database is a failed read, not a missing key (the same
        // rule dbAll already followed). Callers check __error before they
        // treat a value as "no record".
        if(!d) return { __error: true };
        return new Promise(function(res){
          try{
            var r = d.transaction(storeName, 'readonly').objectStore(storeName).get(key);
            r.onsuccess = function(){ res(r.result === undefined ? null : r.result); };
            // D-13: a read that failed and a key that is not there are different
            // answers. This resolved null for both, and settingsMigrate read the
            // failure as "no record" and overwrote the stored one from the mirror.
            r.onerror = function(){ res({ __error: true }); };
          }catch(e){ res({ __error: true }); }
        });
      });
    }
    function dbPut(storeName, value, key){
      S.dbPutCalls++;
      return idbOpen().then(function(d){
        if(!d) return false;
        return new Promise(function(res){
          try{
            var tx = d.transaction(storeName, 'readwrite');
            var os = tx.objectStore(storeName);
            if(key === undefined) os.put(value); else os.put(value, key);
            tx.oncomplete = function(){ res(true); };
            tx.onerror = function(){ res(false); };
            tx.onabort = function(){ res(false); };
          }catch(e){ res(false); }
        });
      });
    }
    // D11: read-modify-write in ONE readwrite transaction, so two tabs
    // updating different fields of the same record cannot lose each
    // other's field (readwrite transactions on one store serialise).
    // fn(remote) returns the value to store; resolves it, or null on failure.
    function dbUpdate(storeName, key, fn){
      S.dbPutCalls++;
      return idbOpen().then(function(d){
        if(!d) return null;
        return new Promise(function(res){
          var settled=false, out=null;
          function done(v){ if(!settled){ settled=true; res(v); } }
          try{
            var tx=d.transaction(storeName,'readwrite');
            var os=tx.objectStore(storeName);
            var r=os.get(key);
            r.onsuccess=function(){
              try{ out=fn(r.result===undefined?null:r.result); os.put(out,key); }
              catch(e){ try{ tx.abort(); }catch(e2){} done(null); }
            };
            r.onerror=function(){ done(null); };
            tx.oncomplete=function(){ done(out); };
            tx.onerror=function(){ done(null); };
            tx.onabort=function(){ done(null); };
          }catch(e){ done(null); }
        });
      });
    }
    function dbDelete(storeName, key){
      return idbOpen().then(function(d){
        if(!d) return false;
        return new Promise(function(res){
          try{
            var tx = d.transaction(storeName, 'readwrite');
            tx.objectStore(storeName).delete(key);
            tx.oncomplete = function(){ res(true); };
            tx.onerror = function(){ res(false); };
            // A06: an aborted transaction fires onabort, not onerror. Without
            // this the promise never settled and the caller waited for ever.
            tx.onabort = function(){ res(false); };
          }catch(e){ res(false); }
        });
      });
    }
    function dbAll(storeName){
      return idbOpen().then(function(d){
        // D03: no database is a failed read, not an empty store. Returning []
        // made the snapshot card claim «مفيش نسخ سابقة» exactly when
        // IndexedDB was blocked and snapshots mattered most.
        if(!d) return { __error: true };
        return new Promise(function(res){
          try{
            var r = d.transaction(storeName, 'readonly').objectStore(storeName).getAll();
            r.onsuccess = function(){ res(r.result || []); };
            // D-13: same rule as dbGet: a failed read says so.
            r.onerror = function(){ res({ __error: true }); };
          }catch(e){ res({ __error: true }); }
        });
      });
    }
    function cleanColor(c){
      if(typeof c !== 'string') return null;
      // U-06: the sixth palette entry used to be the literal 'var(--violet)',
      // which the swatch picker wrote verbatim and this function then refused.
      // The reader substituted a colour by position, so a violet subject came
      // back a different colour after every reload. The CSS declares
      // --violet:#C89BE0; an older record carrying the literal maps to that hex.
      if(c === 'var(--violet)') return '#c89be0';
      return /^#[0-9a-fA-F]{6}$/.test(c) ? c.toLowerCase() : null;
    }
    function numOrNull(v, min, max){
      if(typeof v !== 'number' || !isFinite(v)) return null;
      var n = Math.round(v);
      if(n < min || n > max) return null;
      return n;
    }
    // L08: an exam/review day is stored as the epoch of LOCAL midnight in
    // the timezone where it was created. After a timezone change that
    // instant is no longer local midnight; dropping it lost the exam.
    // Snap to the NEAREST local midnight (calendar components, DST-safe):
    // recovers the intended day whenever the zone moved <12h. Ties floor.
    function snapDay(ms){
      var d=new Date(ms);
      var lo=new Date(d.getFullYear(),d.getMonth(),d.getDate()).getTime();
      if(lo===ms) return ms;
      var hi=new Date(d.getFullYear(),d.getMonth(),d.getDate()+1).getTime();
      return (ms-lo<=hi-ms)?lo:hi;
    }
    // LE-3: snapDay recovers the intended day only while the zone moved
    // <12h; Cairo -> Honolulu/Niue silently moved a Jun 15 exam to Jun 14,
    // and the shifted date then persisted through re-export. The calendar
    // day now travels beside the epoch (`dateDay` / `revDueDay`,
    // YYYY-MM-DD) and wins whenever it is present and valid: the epoch is
    // re-derived as THIS zone's midnight of that day. Records written
    // before the field existed keep the snapDay behaviour, and gain the
    // field from the snapped day so the next export carries it.
    function dayKeyOf(ms){
      var d = new Date(ms);
      function p(n){ return n < 10 ? '0' + n : String(n); }
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    }
    function parseDayKey(str){
      if(typeof str !== 'string') return null;
      var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
      if(!m) return null;
      var y = +m[1], mo = +m[2], d = +m[3];
      if(mo < 1 || mo > 12 || d < 1 || d > 31) return null;
      var dt = new Date(y, mo - 1, d);
      if(dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
      return dt.getTime();
    }
    function normalize(raw, opts){
      // Cloud D-01/D-02: opts.keepFuture is for this device's own stored
      // data and its export. A clock set backwards must not turn the
      // user's own timer/records into corruption. Foreign files (import
      // verification) keep the strict future filter.
      var keepFuture = !!(opts && opts.keepFuture);
      S.normalizeCalls++;
      var report = {
        kept: { subjects: 0, sessions: 0, breaks: 0, lessons: 0, exams: 0 },
        dropped: { badShape: 0, before2000: 0, future: 0, endBeforeStart: 0, tooLong: 0, orphanSubject: 0, capped: 0, duplicate: 0, lessons: 0, exams: 0 }
      };
      if(!raw || typeof raw !== 'object') return null;
      var now = Date.now();
      var srcVer = (typeof raw.v === 'number' && isFinite(raw.v) && raw.v >= 1) ? Math.round(raw.v) : 1;
      // U-03: a record written by a newer build is not this build's to rewrite.
      // Rebuilding it from the fields this build recognises and stamping it with
      // the older schema number is silent, permanent loss of whatever the newer
      // shape added, and it happens whenever a second tab or an un-updated PWA
      // runs the previous build against the same database.
      if(srcVer > deps.SCHEMA) return { state: null, report: report, newer: true };

      // D-01: the palette is the app's, handed in through deps. A build that
      // does not pass one still colours a subject instead of throwing.
      var palette = (deps.COLORS && deps.COLORS.length) ? deps.COLORS : ['#D2AE62'];
      // A10: every map keyed by an id the file chose is a null-prototype object.
      // A plain object answers `toString` and `__proto__` with something that is
      // not a record, and a subject or session with one of those ids corrupted
      // the map and hid minutes.
      var subjects = [], seenIds = Object.create(null);
      var oldSubj = null;   // LE-5: the one canonical «مادة قديمة», if present/needed
      // A10: the ids the app keeps for itself, and the names a plain object
      // cannot hold. A file may not claim any of them.
      // Only the app's own sentinels are reserved. A name a plain object cannot
      // hold is fine now that every id-keyed map is a null-prototype object, and
      // renaming such a subject would orphan the sessions that point at it.
      // A10: a null-prototype map, because this one is asked about names like
      // `toString` and a plain object answers those from its own prototype.
      var RESERVED = Object.create(null);
      RESERVED['__none'] = 1;
      RESERVED['__live'] = 1;
      function isReservedId(x){ return !!RESERVED[x] || x === OLD_SID; }
      // R1.7: ids were regenerated with Math.random, so the same file read
      // twice produced two different states and a verify could disagree with the
      // import that followed it. The regeneration is derived from the record it
      // replaces now, so it is the same every time.
      function hash36(str){
        var h = 5381, i;
        for(i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0;
        return h.toString(36) + (str.length % 36).toString(36);
      }
      function freshId(base, seen){
        var n = 0, out = String(base).slice(0, 18);
        while(seen[out] || isReservedId(out)){
          n++;
          out = String(base).slice(0, 16) + '~' + n.toString(36);
          if(n > 5000) break;
        }
        return out;
      }
      // U-13: the cap is a guard against a hostile file, not a limit on what the
      // app can produce. 500 subjects is far past any real timetable.
      var renamedSid = Object.create(null);   // a repaired subject id -> its new id
      var srcSubj = Array.isArray(raw.subjects) ? raw.subjects.slice(0, 500) : [];
      if(Array.isArray(raw.subjects) && raw.subjects.length > 500) report.dropped.capped += raw.subjects.length - 500;
      for(var i = 0; i < srcSubj.length; i++){
        var s = srcSubj[i];
        if(!s || typeof s !== 'object'){ report.dropped.badShape++; continue; }
        var rawId = String(s.id === null || s.id === undefined ? '' : s.id);
        var id = rawId.slice(0, 24);
        // LE-5: exactly one canonical «مادة قديمة» keeps its reserved id and
        // canonical fields. Renaming it to a hash id made it a regular
        // archived subject after import (unarchivable, lesson/exam-eligible)
        // and a second orphan subject could then be created beside it.
        if(rawId === OLD_SID){
          if(oldSubj){ report.dropped.duplicate++; continue; }
          oldSubj = { id: OLD_SID, name: 'مادة قديمة', color: '#8b8778', goal: null, weeklyGoal: null, archived: true, upd: 0 };
          seenIds[OLD_SID] = 1;
          subjects.push(oldSubj);
          continue;
        }
        // R1.7: a subject whose id is a built-in object name ("constructor",
        // "__proto__") was dropped whole, and every session that pointed at it
        // then landed on «مادة قديمة». It keeps its name, colour and goals and
        // gets a deterministic id, and the sessions follow it there.
        var wasReserved = false;
        if(!id || isReservedId(id)){
          if(!id || !String(s.name || '').trim()){ report.dropped.badShape++; continue; }
          wasReserved = true;
          id = freshId('s' + hash36(String(s.name).trim() + '|' + i), seenIds);
          report.dropped.duplicate++;
        }
        if(seenIds[id] || rawId.length > 24){
          // A10: two ids that differ only after the 24th character collapsed into
          // one subject and the second was dropped in silence. It gets its own id.
          id = freshId(id, seenIds);
          report.dropped.duplicate++;
        }
        var name = String(s.name === null || s.name === undefined ? '' : s.name).trim().slice(0, 24);
        if(!name){ report.dropped.badShape++; continue; }
        seenIds[id] = 1;
        // S1.6: every repaired id is recorded, long ids included, so sessions
        // follow their subject instead of landing on the orphan. When two
        // subjects claim the same raw id the first repair wins the mapping:
        // sessions naming that id cannot be told apart, and silently sending
        // them to the last subject was the old behaviour.
        if((wasReserved || rawId.length > 24) && rawId && renamedSid[rawId] === undefined) renamedSid[rawId] = id;
        subjects.push({
          id: id,
          name: name,
          // D-01 (v24.6.7): the palette fallback is cleaned like every other
          // colour. A colour the reader lowercases and the writer stores raw is
          // a colour the export hashes one way and the import the other, and
          // the file is then refused as tampered.
          color: cleanColor(s.color) || cleanColor(palette[subjects.length % palette.length]) || '#d2ae62',
          goal: numOrNull(s.goal, 1, 1440),
          // v12: a weekly target per subject. A university week is not seven
          // identical days, so the fair target for a subject is per week.
          weeklyGoal: numOrNull(s.weeklyGoal, 1, 10080),
          archived: s.archived === true,
          upd: (function(u){ return u > now ? now : u; })(numStamp(s.upd, 0))
        });
      }
      function knownSid(sid){
        if(!sid) return null;
        // LE-5: only the canonical row itself resolves OLD_SID (for sessions);
        // lesson/exam callers drop lsid/esid === OLD_SID, so a lesson naming
        // «مادة قديمة» can never attach to it, explicit row or not.
        if(sid === OLD_SID) return seenIds[OLD_SID] ? OLD_SID : null;
        if(seenIds[sid]) return sid;
        // a subject whose id was repaired above keeps its sessions
        return renamedSid[sid] || null;
      }

      // v15: a session whose subject no longer exists keeps its minutes. They land
      // on one archived subject called مادة قديمة, created on the spot. Deleting
      // minutes silently is never acceptable.
      function orphanSubject(){
        if(!oldSubj){
          // S1.6: the synthetic subject carries no stamp of its own. Stamping
          // it with the moment of the read let it defeat an older legitimate
          // rename/archive in a merge; a real edit stamps it through updNow.
          oldSubj = { id: OLD_SID, name: 'مادة قديمة', color: '#8b8778', goal: null, weeklyGoal: null, archived: true, upd: 0 };
          seenIds[OLD_SID] = 1;
          subjects.push(oldSubj);
        }
        return OLD_SID;
      }

      // A record is only kept when it is a real interval: end after start, and not
      // longer than a day of study. Anything else would poison every total.
      // v15: ids are unique across sessions and breaks together (D-04) — a
      // duplicated id used to make edit and delete hit the wrong row.
      var seenRec = Object.create(null);
      // F2: ids are one space across subjects, sessions, breaks and lessons,
      // because one tombstone map guards all of them; a collision anywhere
      // would make a delete hit the wrong record.
      for(var si2 = 0; si2 < subjects.length; si2++) seenRec[subjects[si2].id] = 1;
      function cleanList(arr, allowNullSid, allowLid){
        var out = [];
        if(!Array.isArray(arr)) return out;
        // LE-18: bound the work before any per-record pass. The app itself
        // caps history at 250,000 records, so a longer list is hostile or
        // corrupt; scanning/sorting millions of tiny objects inside the
        // 64 MiB file cap froze the import before the confirm could show.
        // The tail is kept (exports are oldest-first) and the excess is
        // reported as capped, never silently swallowed.
        if(arr.length > 300000){
          report.dropped.capped += arr.length - 300000;
          arr = arr.slice(arr.length - 300000);
        }
        // U-13: bound the work a hostile file can ask for, at a number the app
        // itself cannot reach, and when a file is larger than that, keep the
        // newest records: they are the ones the user can still act on. The old
        // cap of 60,000 kept the OLDEST and dropped the recent months, and a
        // heavy user reaches 60,000 in a few years.
        var cap = Math.min(arr.length, 250000);
        if(arr.length > cap) report.dropped.capped += arr.length - cap;
        // S1.6: the cap keeps the newest records by start time, whatever
        // order the file listed them in. Taking the tail of the array kept
        // the oldest history of a newest-first file and dropped the recent.
        var order = null;
        if(arr.length > cap){
          order = arr.map(function(t, ix){ return [t && typeof t.s === 'number' && isFinite(t.s) ? t.s : -Infinity, ix]; });
          order.sort(function(a, b){ return (b[0] - a[0]) || (a[1] - b[1]); });
          order = order.slice(0, cap).map(function(x){ return x[1]; });
          order.sort(function(a, b){ return a - b; });
        }
        for(var jj = 0; jj < cap; jj++){
          var j = order ? order[jj] : jj;
          var t = arr[j];
          if(!t || typeof t !== 'object'){ report.dropped.badShape++; continue; }
          var st = typeof t.s === 'number' && isFinite(t.s) ? Math.round(t.s) : null;
          var en = typeof t.e === 'number' && isFinite(t.e) ? Math.round(t.e) : null;
          if(st === null || en === null){ report.dropped.badShape++; continue; }
          if(st < 946684800000){ report.dropped.before2000++; continue; }   // before 2000: a broken clock
          if(!keepFuture && st > now + deps.DAY){ report.dropped.future++; continue; }   // in the future
          if(en <= st){ report.dropped.endBeforeStart++; continue; }
          if(en - st > deps.MAX_KEEP){ report.dropped.tooLong++; continue; }
          // A10: a record that ends after the device's clock is not a record of
          // something that happened. It was accepted, and it then sat in every
          // total until that date arrived.
          if(!keepFuture && en > now + deps.DAY){ report.dropped.future++; continue; }
          var sid = knownSid(t.sid);
          if(!sid){
            if(allowNullSid) sid = null;                 // a general break has no subject
            else { sid = orphanSubject(); report.dropped.orphanSubject++; }
          }
          var rawRid = String(t.id || ('x' + hash36(st + '|' + en + '|' + j)));
          var rid = rawRid.slice(0, 24);
          if(!rid || isReservedId(rid)) rid = freshId('x' + hash36(st + '|' + en + '|' + j), seenRec);
          if(seenRec[rid] || rawRid.length > 24){
            // keep both records, give the second a fresh id, keep the order
            rid = freshId('x' + hash36(rawRid + '|' + st + '|' + en + '|' + j), seenRec);
            report.dropped.duplicate++;
          }
          seenRec[rid] = 1;
          // A10: a stamp from the future is not a stamp. It is capped at the
          // moment of import, so it cannot win every merge for ever.
          var up = numStamp(t.upd, en);
          if(up > now) up = now;
          var rec = { id: rid, sid: sid, s: st, e: en, upd: up };
          if(typeof t.note === 'string' && t.note.trim()) rec.note = t.note.trim().slice(0, 40);
          // F2: lid is a label only. A dangling or cross-subject lid is kept
          // in storage (undoing a lesson delete re-links history) and read as
          // null by every reader; only a malformed value is dropped here.
          if(allowLid && typeof t.lid === 'string' && t.lid && t.lid.length <= 24) rec.lid = t.lid;
          out.push(rec);
        }
        out.sort(function(a, b){ return a.s - b.s; });
        return out;
      }

      var sessions = cleanList(raw.sessions, false, true);
      var breaks = cleanList(raw.breaks, true);
      // A10: the cap is on the history, not on each list. Two lists of 250,000
      // were 500,000 records behind one "250,000" promise.
      var total = sessions.length + breaks.length;
      if(total > 250000){
        var over = total - 250000;
        report.dropped.capped += over;
        // R1.7: shift() in a loop is O(n) per removal — 17.0s on a 500k-record
        // file. Both lists are sorted by start, so dropping the earliest `over`
        // records is a merge-walk and two slices.
        var ci = 0, cj = 0, cd = 0;
        while(cd < over && (ci < sessions.length || cj < breaks.length)){
          if(ci < sessions.length && (cj >= breaks.length || sessions[ci].s <= breaks[cj].s)) ci++;
          else cj++;
          cd++;
        }
        sessions = sessions.slice(ci);
        breaks = breaks.slice(cj);
      }
      // F2: lessons. Unlike a session a lesson has no minutes to preserve, so
      // an unresolvable subject drops it; caps keep the first lessons in
      // stored order because the order is the user's, not recency.
      var lessons = [], renamedLid = Object.create(null);
      var perSubjLessons = Object.create(null), maxOrd = Object.create(null);
      var srcLessons = Array.isArray(raw.lessons) ? raw.lessons : [];
      // LE-18: pre-cap the loop itself (kept cap is 2,000; 20,000 leaves
      // room for invalid rows ahead of valid ones). The unexamined tail is
      // counted in the report, so the import confirm names it.
      if(srcLessons.length > 20000){
        report.dropped.lessons += srcLessons.length - 20000;
        report.dropped.capped += srcLessons.length - 20000;
        srcLessons = srcLessons.slice(0, 20000);
      }
      for(var li = 0; li < srcLessons.length; li++){
        var L0 = srcLessons[li];
        if(!L0 || typeof L0 !== 'object'){ report.dropped.lessons++; continue; }
        var lsid = knownSid(L0.sid);
        if(!lsid || lsid === OLD_SID){ report.dropped.lessons++; continue; }
        var ltitle = typeof L0.title === 'string' ? L0.title.trim().slice(0, 60) : '';
        if(!ltitle){ report.dropped.lessons++; continue; }
        if(lessons.length >= 2000 || (perSubjLessons[lsid] || 0) >= 500){
          report.dropped.lessons++; report.dropped.capped++; continue;
        }
        var rawLid = String(L0.id === null || L0.id === undefined ? '' : L0.id);
        var lid2 = rawLid.slice(0, 24);
        if(!lid2 || isReservedId(lid2) || seenRec[lid2] || rawLid.length > 24){
          lid2 = freshId('l' + hash36(rawLid + '|' + lsid + '|' + ltitle + '|' + li), seenRec);
          report.dropped.duplicate++;
          if(rawLid && renamedLid[rawLid] === undefined) renamedLid[rawLid] = lid2;
        }
        seenRec[lid2] = 1;
        var lstatus = (L0.status === 'todo' || L0.status === 'doing' || L0.status === 'done' || L0.status === 'review')
          ? L0.status : 'todo';
        var lupd = numStamp(L0.upd, 0); if(lupd > now) lupd = now;
        var lcreated = numStamp(L0.createdAt, lupd); if(lcreated > now) lcreated = now;
        if(!lupd) lupd = lcreated;
        var lord = (typeof L0.ord === 'number' && isFinite(L0.ord)) ? L0.ord : ((maxOrd[lsid] || 0) + 1024);
        if(maxOrd[lsid] === undefined || lord > maxOrd[lsid]) maxOrd[lsid] = lord;
        var ldone = null;
        if(lstatus === 'done'){
          ldone = numStamp(L0.doneAt, lupd || lcreated);
          if(ldone > now) ldone = now;
        }
        // F3: review fields. Garbage defaults safely and the lesson always
        // survives: a bad step is 0, a bad due day is no due day, a bad last
        // stamp is none. A paused ladder on a lesson that is not done keeps
        // its fields, so re-entering done can resume it. revDue must be a
        // local midnight (the normalised start of its day, which on a
        // spring-forward day is 01:00) inside [2000, now + 5 years].
        var lstep = (typeof L0.revStep === 'number' && isFinite(L0.revStep) &&
          Math.floor(L0.revStep) === L0.revStep && L0.revStep >= 0 && L0.revStep <= 5) ? L0.revStep : 0;
        var ldue = null, ldueDay = null;
        // LE-3: the declared calendar day wins over the epoch, so a due
        // day written in Cairo is the same calendar day in Honolulu.
        var ldayMs = parseDayKey(L0.revDueDay);
        if(ldayMs !== null && ldayMs >= 946684800000 && ldayMs <= now + 5 * 366 * 86400000){
          ldue = ldayMs;
          ldueDay = L0.revDueDay;
        }else if(typeof L0.revDue === 'number' && isFinite(L0.revDue) && Math.floor(L0.revDue) === L0.revDue &&
           L0.revDue >= 946684800000 && L0.revDue <= now + 5 * 366 * 86400000){
          ldue = snapDay(L0.revDue);   // L08: timezone move snaps, never drops
          // LE-17: recheck after the snap, like the exam date below. A due
          // day at the +5y cap could snap past it and the file this app
          // wrote then failed its own import.
          if(ldue < 946684800000 || ldue > now + 5 * 366 * 86400000) ldue = null;
          else ldueDay = dayKeyOf(ldue);
        }
        var llast = null;
        if(typeof L0.revLast === 'number' && isFinite(L0.revLast) && Math.floor(L0.revLast) === L0.revLast &&
           L0.revLast > 0) llast = Math.min(L0.revLast, now);   // LE-4: clock-ahead stamp caps, never refuses
        perSubjLessons[lsid] = (perSubjLessons[lsid] || 0) + 1;
        lessons.push({ id: lid2, sid: lsid, title: ltitle, status: lstatus, ord: lord,
          createdAt: lcreated, upd: lupd, doneAt: ldone,
          revStep: lstep, revDue: ldue, revDueDay: ldueDay, revLast: llast });
      }
      // F2: a repaired lesson id takes its session links with it.
      for(var sj = 0; sj < sessions.length; sj++){
        if(sessions[sj].lid && renamedLid[sessions[sj].lid]) sessions[sj].lid = renamedLid[sessions[sj].lid];
      }
      // F1: exams. Same discipline as lessons: an unresolvable subject
      // (including «مادة قديمة», which cannot gain exams) drops the exam,
      // and a date outside [2000, now + 5 years] drops it too. L08: a date
      // that is not local midnight here was local midnight in the timezone
      // where it was created; snap to the nearest local midnight instead
      // of deleting the exam after a timezone change.
      // Title/target/planStart are repaired to their defaults instead:
      // losing the exam over an optional field would be the bigger loss.
      var exams = [];
      var srcExams = Array.isArray(raw.exams) ? raw.exams : [];
      // LE-18: same pre-cap as lessons (kept cap is 200).
      if(srcExams.length > 2000){
        report.dropped.exams += srcExams.length - 2000;
        report.dropped.capped += srcExams.length - 2000;
        srcExams = srcExams.slice(0, 2000);
      }
      for(var ei = 0; ei < srcExams.length; ei++){
        var E0 = srcExams[ei];
        if(!E0 || typeof E0 !== 'object'){ report.dropped.exams++; continue; }
        var esid = knownSid(E0.sid);
        if(!esid || esid === OLD_SID){ report.dropped.exams++; continue; }
        // LE-3: the declared calendar day wins over the epoch (see
        // revDueDay above); the epoch is only the pre-field fallback.
        var edayMs = parseDayKey(E0.dateDay);
        var edate = E0.date, edateDay = null;
        if(edayMs !== null && edayMs >= 946684800000 && edayMs <= now + 5 * 366 * 86400000){
          edate = edayMs;
          edateDay = E0.dateDay;
        }else{
          if(typeof edate !== 'number' || !isFinite(edate) || Math.floor(edate) !== edate ||
             edate < 946684800000 || edate > now + 5 * 366 * 86400000){
            report.dropped.exams++; continue;
          }
          edate = snapDay(edate);
          if(edate < 946684800000 || edate > now + 5 * 366 * 86400000){
            report.dropped.exams++; continue;
          }
          edateDay = dayKeyOf(edate);
        }
        if(exams.length >= 200){ report.dropped.exams++; report.dropped.capped++; continue; }
        var rawEid = String(E0.id === null || E0.id === undefined ? '' : E0.id);
        var eid = rawEid.slice(0, 24);
        if(!eid || isReservedId(eid) || seenRec[eid] || rawEid.length > 24){
          eid = freshId('e' + hash36(rawEid + '|' + esid + '|' + edate + '|' + ei), seenRec);
          report.dropped.duplicate++;
        }
        seenRec[eid] = 1;
        var etitle = typeof E0.title === 'string' ? E0.title.trim().slice(0, 60) : '';
        var etarget = (typeof E0.targetMins === 'number' && isFinite(E0.targetMins) &&
          Math.floor(E0.targetMins) === E0.targetMins &&
          E0.targetMins >= 1 && E0.targetMins <= 100000) ? E0.targetMins : null;
        var eupd = numStamp(E0.upd, 0); if(eupd > now) eupd = now;
        var ecreated = numStamp(E0.createdAt, eupd); if(ecreated > now) ecreated = now;
        if(!eupd) eupd = ecreated;
        var eplan = (typeof E0.planStart === 'number' && isFinite(E0.planStart) &&
          Math.floor(E0.planStart) === E0.planStart &&
          E0.planStart > 0) ? Math.min(E0.planStart, now) : ecreated;   // LE-4: cap, like every other stamp
        exams.push({ id: eid, sid: esid, date: edate, dateDay: edateDay, title: etitle,
          targetMins: etarget, planStart: eplan, createdAt: ecreated, upd: eupd });
      }
      report.kept.exams = exams.length;
      report.kept.lessons = lessons.length;
      report.kept.subjects = subjects.length;
      report.kept.sessions = sessions.length;
      report.kept.breaks = breaks.length;

      var active = null;
      if(raw.active && typeof raw.active === 'object'){
        var a = raw.active;
        var at = (a.type === 'break') ? 'break' : 'study';
        var as = typeof a.s === 'number' && isFinite(a.s) ? Math.round(a.s) : null;
        if(as !== null && as > 946684800000 && (keepFuture || as <= now + 60000)){
          var asid = knownSid(a.sid);
          var live = null;
          // D-09: a running timer whose subject was deleted is the same case as
          // a saved session whose subject was deleted, and that one keeps its
          // minutes on «مادة قديمة». Dropping the timer threw the time away with
          // no record at all. orphanSubject() runs at most once per normalise.
          if(at === 'study') live = { type: 'study', sid: asid || orphanSubject(), s: as };
          if(at === 'break') live = { type: 'break', sid: asid, s: as };
          if(live){
            // additive only: the stored shape stays the study.v1 one, so old
            // backups and old versions keep reading the same object
            if(typeof a.note === 'string' && a.note.trim()) live.note = a.note.trim().slice(0, 40);
            var tg = numOrNull(a.target, 1, 600);
            if(tg) live.target = tg;
            if(a.targetHit === true) live.targetHit = true;
            var au2 = numStamp(a.upd, 0); if(au2) live.upd = au2 > now ? now : au2;
            if(at === 'study' && typeof a.lid === 'string' && a.lid && a.lid.length <= 24)
              live.lid = renamedLid[a.lid] || a.lid;
            // F3: the review marker rides the timer, so stopping a review
            // session after a reload still advances the ladder. It means
            // nothing without its lesson link.
            if(at === 'study' && live.lid && a.rev === 1) live.rev = 1;
            // LE-2: when a running session was marked as a review partway
            // through, revAt is the marking instant; the ladder measures
            // the review from there, not from the session start. It means
            // nothing without the marker, and never predates the start.
            if(live.rev === 1 && typeof a.revAt === 'number' && isFinite(a.revAt) &&
               Math.floor(a.revAt) === a.revAt && a.revAt >= live.s && a.revAt <= now + 60000)
              live.revAt = Math.min(a.revAt, now);
            // ST-7: a break carries the interrupted sitting's context.
            if(at === 'break'){
              if(typeof a.rlid === 'string' && a.rlid && a.rlid.length <= 24)
                live.rlid = renamedLid[a.rlid] || a.rlid;
              if(typeof a.rnote === 'string' && a.rnote.trim()) live.rnote = a.rnote.trim().slice(0, 40);
              var rtg2 = numOrNull(a.rtarget, 1, 600);
              if(rtg2) live.rtarget = rtg2;
              if(live.rlid && a.rrev === 1) live.rrev = 1;
            }
            // DI-15: the timer instance id rides the active record so two
            // tabs closing the same timer mint the same closed-record id.
            if(typeof a.iid === 'string' && a.iid && a.iid.length <= 24) live.iid = a.iid;
            // DI-15: a legacy timer with no instance id derives one from its
            // start, so two tabs closing it still mint the same record id.
            else live.iid = ('l' + Math.round(a.s).toString(36) + (a.sid || '')).slice(0, 24);
            active = live;
          }
        }
      }

      // R1.7: a clear stamp in the future is not a clear. It would sit ahead of
      // every record for years, so a restored timer or an old session could never
      // win a merge again.
      var clr = numStamp(raw.clearedAt, 0);
      if(clr > now) clr = now;
      var st = { v: deps.SCHEMA, subjects: subjects, sessions: sessions, breaks: breaks, lessons: lessons, exams: exams, active: active,
        clearedAt: clr };
      if(srcVer < deps.SCHEMA) st = migrateState(st, srcVer);
      return { state: st, report: report };
    }
    function normalizeState(raw, opts){
      var r = normalize(raw, opts);
      return r ? r.state : null;
    }
    function migrateState(st, fromVersion){
      var v = fromVersion;
      var out = st;
      var guard = 0;
      while(v < deps.SCHEMA && guard++ < 16){
        switch(v){
          case 1:
            out.v = 2;
            v = 2;
            break;
          case 2:
            // v18: schema 3 adds the per-record last-write stamp. A v2 record has
            // none, so its end time stands in for it; a subject gets 0, which
            // loses to any later edit and ties with another unstamped copy.
            for(var mi = 0; mi < out.subjects.length; mi++){
              if(!out.subjects[mi].upd) out.subjects[mi].upd = 0;
            }
            var lists = [out.sessions, out.breaks];
            for(var mq = 0; mq < lists.length; mq++){
              for(var mj = 0; mj < lists[mq].length; mj++){
                if(!lists[mq][mj].upd) lists[mq][mj].upd = lists[mq][mj].e || 0;
              }
            }
            out.v = 3;
            v = 3;
            break;
          case 3:
            // F2: schema 4 adds the lessons array and the optional lid. There
            // is nothing to transform — normalisation defaults both — so the
            // migration only stamps. The stamp is the protection: an old
            // build reading a v4 record goes read-only instead of writing
            // the lessons away.
            if(!Array.isArray(out.lessons)) out.lessons = [];
            out.v = 4;
            v = 4;
            break;
          case 4:
            // F1: schema 5 adds the exams array. Stamp only, like 3 -> 4:
            // normalisation defaults the array, and the stamp is what sends
            // a Stage-A/B build read-only instead of letting it write the
            // exams away. No DB_VERSION bump: exams persist as one meta
            // record, so an old tab still opens the database.
            if(!Array.isArray(out.exams)) out.exams = [];
            out.v = 5;
            v = 5;
            break;
          default:
            v = deps.SCHEMA;
            break;
        }
      }
      out.v = deps.SCHEMA;
      return out;
    }
    function emptyState(){ return { v: deps.SCHEMA, subjects: [], sessions: [], breaks: [], lessons: [], exams: [], active: null, clearedAt: 0 }; }
    function updNow(){
      var t = Date.now();
      if(t <= S.updSeq) t = S.updSeq + 1;
      S.updSeq = t;
      return t;
    }
    function numStamp(v, fb){
      var x = typeof v === 'number' && isFinite(v) ? Math.round(v) : 0;
      return x > 0 ? x : (fb || 0);
    }
    function recStamp(r){ return r ? numStamp(r.upd, r.e || 0) : 0; }
    function isBlank(st){
      return !st || (!st.subjects.length && !st.sessions.length && !st.breaks.length && !(st.lessons && st.lessons.length) && !(st.exams && st.exams.length) && !st.active);
    }
    // v24.6.3: the diagnostics write fixtures through the same record stores the
    // app uses. They now run against a scratch database instead: swapDb opens
    // `name` (fresh) as the one every dbGet/dbPut/dbAll talks to and hands back
    // a function that closes it, deletes it and puts the real database back.
    function swapDb(name){
      // S1.2: every swap carries a generation. A delete or open that answers
      // late, after the caller gave up or a restore superseded it, closes
      // itself and touches nothing live. The scratch database is never opened
      // while its delete is blocked: opening it then ran the app (and
      // lateReopen) against a half-deleted scratch store.
      if(S.swapActive) return Promise.resolve(null);
      S.swapActive = true;
      var saved = { db: S.db, dbState: S.dbState, dbPromise: S.dbPromise, name: deps.DB_NAME };
      var gen = ++S.gen;
      S.swapped = true;
      function restoreSaved(){
        deps.DB_NAME = saved.name;
        // A saved connection closed by versionchange while diagnostics ran is
        // not a connection any more: drop it so the next open reopens the
        // real database instead of writing to a retired handle.
        var dbOk = false;
        if(saved.db){
          try{ var probe = saved.db.transaction(saved.db.objectStoreNames[0], 'readonly'); probe.abort(); dbOk = true; }catch(e){ dbOk = false; }
        }
        if(dbOk){ S.db = saved.db; S.dbState = saved.dbState; S.dbPromise = saved.dbPromise; }
        else { S.db = null; S.dbPromise = null; S.dbState = 'idle'; }
        S.swapped = false;
      }
      return new Promise(function(res){
        var finished = false, opened = false;
        function settle(v){ if(finished) return; finished = true; res(v); }
        function deleteScratch(){
          // MZK-07: an abandoned swap must not leave its scratch database
          // (a second copy of the data) behind. Fire and forget: the
          // generation bump in abort() already supersedes anything late.
          try{ window.indexedDB.deleteDatabase(name); }catch(e){ /* scratch cleanup is best-effort; abort already restored the real database */ }
        }
        function abort(){
          if(finished) return;
          S.gen++;               // supersede anything still in flight
          if(opened) deleteScratch();
          restoreSaved();
          S.swapActive = false;
          settle(null);
        }
        var timer = setTimeout(abort, 5000);
        var del;
        try{ del = window.indexedDB.deleteDatabase(name); }catch(e){ clearTimeout(timer); abort(); return; }
        // Round 2: dbState is deliberately not set to 'blocked' here. No
        // UI reads it during a swap, and persistTarget() would divert any
        // write in the wait to the localStorage fallback mirror — fixture
        // state must never land there. restoreSaved() puts the saved
        // state back on abort; the 5s timer is the way out.
        del.onblocked = function(){ /* wait: never open over a blocked delete; the 5s timer above aborts the swap if it stays blocked */ };
        del.onerror = function(){ clearTimeout(timer); abort(); };
        del.onsuccess = function(){
          if(finished || gen !== S.gen) return;
          if(opened) return;
          opened = true;
          deps.DB_NAME = name;
          S.db = null; S.dbPromise = null; S.dbState = 'idle';
          idbOpen().then(function(d){
            clearTimeout(timer);
            if(finished || gen !== S.gen){
              try{ if(d) d.close(); }catch(e){}
              deleteScratch();
              return;
            }
            if(!d){ abort(); return; }
            var scratchDb = d, restored = false;
            settle(function restore(){
              return new Promise(function(done){
                if(restored || gen !== S.gen){ done(); return; }
                restored = true;
                S.gen++;         // late scratch completions are now stale
                try{ if(scratchDb) scratchDb.close(); }catch(e){}
                restoreSaved();
                var r2, doneOnce = false;
                function fin(){ if(!doneOnce){ doneOnce = true; S.swapActive = false; done(); } }
                try{ r2 = window.indexedDB.deleteDatabase(name); }catch(e){ fin(); return; }
                // A blocked delete is not a finished delete; wait for it, but
                // never hold the caller hostage to another tab's connection.
                var t2 = setTimeout(fin, 5000);
                r2.onsuccess = r2.onerror = function(){ clearTimeout(t2); fin(); };
                r2.onblocked = function(){};
              });
            });
          });
        };
      });
    }
    return {
      state: S,
      swapDb: swapDb,
      idbOpen: idbOpen, dbGet: dbGet, dbPut: dbPut, dbDelete: dbDelete, dbAll: dbAll, dbUpdate: dbUpdate, snapDay: snapDay,
      normalize: normalize, normalizeState: normalizeState, migrateState: migrateState,
      emptyState: emptyState, cleanColor: cleanColor, numOrNull: numOrNull,
      OLD_SID: OLD_SID,
      updNow: updNow, numStamp: numStamp, recStamp: recStamp, isBlank: isBlank
    };
  };
})();
