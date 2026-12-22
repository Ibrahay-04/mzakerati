(function(){
  'use strict';
  // U-12: the three boot phases, measured on every open so a future change
  // cannot make the app slower without saying so.
  // Durations, so they are measured on the monotonic clock rather than the wall
  // clock: a device that corrects its time mid-boot must not report a budget.
  var bootClock = function(){ try{ return window.performance && window.performance.now ? window.performance.now() : Date.now(); }catch(e){ return Date.now(); } };
  var bootTimes = { start: bootClock(), mirrorPaint: 0, idbRead: 0, firstFullPaint: 0 };

  /* ---------- v15: global error ring (D-07) ----------
     A tap that throws on a phone has no console to explain itself. The last
     twenty errors stay in memory (never in storage, never sent anywhere) and
     the first one of a session says one short line so the user knows the tap
     registered at all. */
  var errRing = [], errToastShown = false;
  // D03: a ticker that throws every second used to write one log row every
  // second. The ring keeps every occurrence; the database gets a signature at
  // most once a minute.
  var errSeen = Object.create(null), errSeenOrder = [];
  var ERR_SEEN_KEEP = 200;   // PF-10: signatures are rate-limit state, not history
  var LOG_KEEP = 50;
  function pushError(kind, message, where){
    var entry = { at: Date.now(), kind: kind, message: String(message === undefined ? '' : message).slice(0, 200), where: String(where || '').slice(0, 160) };
    // D03: rate-limit before the ring, so a per-second tick error cannot
    // churn the ring and evict the errors that matter.
    var sig = entry.kind + '|' + entry.message + '|' + entry.where;
    if(errSeen[sig] && entry.at - errSeen[sig] < 60000) return;
    if(!errSeen[sig]){
      errSeenOrder.push(sig);
      // PF-10: FIFO eviction — 10,000 unique errors used to retain 10,000
      // signatures for the page's lifetime. An evicted signature may log
      // once more after a minute; the ring and logs store stay capped.
      while(errSeenOrder.length > ERR_SEEN_KEEP) delete errSeen[errSeenOrder.shift()];
    }
    errSeen[sig] = entry.at;
    try{
      errRing.push(entry);
      if(errRing.length > 20) errRing.shift();
    }catch(e){}
    if(diagActive) return;   // ring only: a fixture log must never land in the real store after restore
    if(readOnlyNewer) return;   // DI-16: a newer-schema tab writes nothing, logs included
    // Best-effort: a failure to record a failure must not become one. The ring
    // above still holds it for this session, and the checks read `logs`.
    try{
      STORAGE.dbPut('logs', { at: entry.at, kind: entry.kind, message: entry.message, where: entry.where }).then(function(ok){
        if(!ok) return;
        return STORAGE.dbAll('logs').then(function(all){
          if(!all || all.__error || !all.length || all.length <= LOG_KEEP) return;
          all.sort(function(a, b){ return a.id - b.id; });
          var drop = all.slice(0, all.length - LOG_KEEP);
          for(var i = 0; i < drop.length; i++){
            try{
              var d = STORAGE.state.db, tx = d.transaction('logs', 'readwrite');
              tx.objectStore('logs').delete(drop[i].id);
            }catch(e){}
          }
        });
      }).catch(function(){});
    }catch(e){}
  }
  // U-20: one record the formatter cannot handle used to abort the whole string
  // build, so the screen kept whatever it had and the user saw nothing happen.
  // A row is built inside this instead: a throw becomes a recorded row and an
  // empty string, and the rest of the screen still paints.
  function safeRow(build, rec, fallbackHtml){
    try{ return build(rec); }
    catch(err){
      pushError('render', err && err.message ? err.message : String(err), 'row');
      return fallbackHtml === undefined ? '' : fallbackHtml;
    }
  }
  var errToastLast = 0, errToastCount = 0;
  function firstErrorToast(){
    // UI-24: not once-ever. The first error toasts; later ones toast again
    // at most once a minute and five times a session, so a repeated throw
    // is not silent forever and a throw loop cannot spam.
    var now = Date.now();
    if(errToastShown && (now - errToastLast < 60000 || errToastCount >= 5)) return;
    errToastShown = true;
    errToastLast = now;
    errToastCount++;
    try{ showToast('حصلت مشكلة، جرّب تاني'); }catch(e){}
  }
  if(window.addEventListener){
    window.addEventListener('error', function(e){
      pushError('error', e && e.message, (e && e.filename ? String(e.filename).split('/').pop() : '') + ':' + (e && e.lineno ? e.lineno : ''));
      firstErrorToast();
    });
    window.addEventListener('unhandledrejection', function(e){
      var r = e && e.reason;
      pushError('rejection', r && (r.message || r), '');
      firstErrorToast();
    });
  }

  var APP_VERSION = 'v24.8.37';      // one source of truth, shown in the data card
  // F2: 4 adds lessons + lid; see STORAGE.migrateState(). F3 deliberately
  // does not bump SCHEMA: review fields are optional on the lesson, so a
  // Stage-A build normalising one drops the scheduling but keeps the lesson
  // itself. Losing review scheduling on a downgrade is acceptable; losing
  // lessons would not be, and that is what the Stage-A bump protects.
  // F1: 5 adds exams, a new top-level array, so it bumps like Stage A did:
  // a Stage-A/B build reading a v5 record goes read-only instead of
  // normalising the exams away on its next write.
  var SCHEMA = 5;
  var DAY = 86400000;
  var HOUR = 3600000;
  var STREAK_MIN = 5 * 60000;   // a day needs five real minutes to count as a streak day
  var MAX_SES = 16 * HOUR;      // longer than this in one go is a typo, not a study session
  var MAX_KEEP = 24 * HOUR;     // nothing stored longer than this can be real
  var LONG_RUN = 3 * HOUR;      // a session still open after 3 hours gets flagged
  var COLORS = ['#D2AE62','#7FB3E8','#5FD0A8','#F2A65A','#E8807A','#C89BE0','#8FD6F0','#B9C46A'];
  // v18 (I5, I7): a swatch announced as "لون #D2AE62" is a colour code read
  // aloud. Each palette entry carries a name instead.
  var COLOR_NAMES = ['ذهبي','أزرق','أخضر','برتقالي','أحمر','بنفسجي','سماوي','زيتي'];
  function colorName(c){
    var i = COLORS.indexOf(String(c).toUpperCase());
    if(i < 0) i = COLORS.indexOf(String(c));
    return i < 0 ? 'لون' : COLOR_NAMES[i];
  }
  var MONTHS = ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
  var DAYN = ['الأحد','الاتنين','التلات','الأربع','الخميس','الجمعة','السبت'];
  var DAYS = ['أحد','اتنين','تلات','أربع','خميس','جمعة','سبت'];
  // Inline SVG only: no icon font, no library, nothing to fetch.
  var SVG = {
    back: '<svg class="chev" width="8" height="14" viewBox="0 0 9 16" fill="none" aria-hidden="true">' +
      '<path d="M1.6 1.6 7.4 8l-5.8 6.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };
  var ICO = {
    list: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M8.5 6h11M8.5 12h11M8.5 18h11" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<circle cx="4.4" cy="6" r="1.5" fill="currentColor"/><circle cx="4.4" cy="12" r="1.5" fill="currentColor"/><circle cx="4.4" cy="18" r="1.5" fill="currentColor"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="8.4" stroke="currentColor" stroke-width="1.8"/>' +
      '<path d="M12 7.4V12l3 1.9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    bolt: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M13.4 2.4 5.6 13.2h5.1l-.9 8.4 7.8-10.8h-5.1l.9-8.4Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>',
    cup: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M4.6 7.4h10.8v5.8a5.4 5.4 0 0 1-10.8 0V7.4Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>' +
      '<path d="M15.4 8.9h2.1a2.5 2.5 0 0 1 0 5h-2.1" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>' +
      '<path d="M5.2 20h9.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    pct: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M6.4 17.6 17.6 6.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<circle cx="7.6" cy="7.6" r="2.3" stroke="currentColor" stroke-width="1.8"/>' +
      '<circle cx="16.4" cy="16.4" r="2.3" stroke="currentColor" stroke-width="1.8"/></svg>',
    trophy: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M7.6 3.8h8.8v4.3a4.4 4.4 0 0 1-8.8 0V3.8Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>' +
      '<path d="M7.6 5.4H5.2a2.2 2.2 0 0 0 2.5 3.5M16.4 5.4h2.4a2.2 2.2 0 0 1-2.5 3.5" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>' +
      '<path d="M12 12.6v3.2M9.2 19.2h5.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    cal: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<rect x="3.6" y="5.2" width="16.8" height="15" rx="3" stroke="currentColor" stroke-width="1.8"/>' +
      '<path d="M3.6 9.6h16.8M8.2 3.2v3.4M15.8 3.2v3.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M8.8 14.2l2.1 2.1 4.2-4.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    chart: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M3.6 20.2h16.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<rect x="5.2" y="12.2" width="3.4" height="6" rx="1.2" stroke="currentColor" stroke-width="1.8"/>' +
      '<rect x="10.3" y="7.6" width="3.4" height="10.6" rx="1.2" stroke="currentColor" stroke-width="1.8"/>' +
      '<rect x="15.4" y="14.2" width="3.4" height="4" rx="1.2" stroke="currentColor" stroke-width="1.8"/></svg>',
    flame: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M12 2.8s4.6 3.8 4.6 8.3a4.6 4.6 0 1 1-9.2 0c0-2.2 1.5-4 2.5-5.2.4 1.4 1 2.2 1.9 2.6.5-1.9.2-4.3.2-5.7Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>',
    shot: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<rect x="3.2" y="5.2" width="17.6" height="13.6" rx="3" stroke="currentColor" stroke-width="1.8"/>' +
      '<circle cx="8.6" cy="10.2" r="1.7" fill="currentColor"/>' +
      '<path d="M4.4 16.6l4.7-4.2 3.4 3 2.6-2.3 4.5 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
      '</svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<rect x="8.4" y="8.4" width="11.4" height="11.4" rx="2.8" stroke="currentColor" stroke-width="1.8"/>' +
      '<path d="M15.6 5.4H6.6a2.2 2.2 0 0 0-2.2 2.2v8.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<circle cx="10.7" cy="10.7" r="6.3" stroke="currentColor" stroke-width="1.8"/>' +
      '<path d="m15.5 15.5 3.9 3.9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    play: '<svg class="play" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M8.2 5.2 18.4 12 8.2 18.8V5.2Z" fill="currentColor" opacity=".9"/></svg>',
    medal: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<circle cx="12" cy="15.2" r="5.2" stroke="currentColor" stroke-width="1.8"/>' +
      '<path d="M8.7 10.4 6.2 2.9h4l1.8 4.2 1.8-4.2h4l-2.5 7.5" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>' +
      '<path d="M12 13.1v2l1.6 1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    pauseBig: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<rect x="7" y="4.6" width="3.6" height="14.8" rx="1.8" fill="currentColor"/>' +
      '<rect x="13.4" y="4.6" width="3.6" height="14.8" rx="1.8" fill="currentColor"/></svg>',
    playBig: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M8.4 5.2 18.8 12 8.4 18.8V5.2Z" fill="currentColor"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M5.4 12.4 10 17l8.6-9.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    stopSq: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<rect x="5.6" y="5.6" width="12.8" height="12.8" rx="3.4" fill="currentColor"/></svg>'
  };

  /* ---------- dates ---------- */
  function midnight(ms){ var d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); }
  function dayKey(ms){
    var d = new Date(ms), m = d.getMonth() + 1, day = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' + m : m) + '-' + (day < 10 ? '0' + day : day);
  }
  function parseDay(key){
    var p = String(key).split('-');
    return new Date(+p[0], (+p[1]) - 1, +p[2]).getTime();
  }
  // v15: built from the calendar components, not from midnight()+setDate. On
  // 2026-04-24 the local midnight does not exist (the clock jumps to 01:00), so
  // midnight() normalises to 01:00 and setDate() would keep that 01:00 — the
  // day boundary landed an hour late and stole an hour from the next day.
  function addDays(ms, n){
    var d = new Date(ms);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
  }
  // The next local hour boundary after ms. setHours is DST-aware, so on a
  // 23-hour day the step is 3600000ms and on a 25-hour day the repeated hour
  // is walked once per real hour instead of being skipped.
  function nextHour(ms){
    var d = new Date(ms);
    d.setMinutes(0, 0, 0);
    d.setHours(d.getHours() + 1);
    return d.getTime();
  }
  // Saturday starts the week, the same as مصروفي, so both apps line up.
  function startOfWeek(ms){ var d = new Date(midnight(ms)); return addDays(d.getTime(), -((d.getDay() + 1) % 7)); }
  function validDayKey(str){
    if(typeof str !== 'string') return null;
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(str.replace(/\s/g, ''));
    if(!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    if(mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    var dt = new Date(y, mo - 1, d);
    if(dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
    return dayKey(dt.getTime());
  }

  /* ---------- formatting ---------- */
  function pad(n){ return n < 10 ? '0' + n : String(n); }
  // "2س 15د" / "45د" — the unit is written out so a bare number is never ambiguous.
  // v15: a duration of a minute or more is the floor of the truth, never the
  // round. 1m31s used to read "2د", so twenty such rows added nine minutes the
  // student never studied. The 59.5s rollover below stays: it is the only place
  // rounding up prevents a "60ث" flash in the live clock.
  function fmtDur(ms){
    if(ms > 0 && ms < 60000) return Math.max(1, Math.min(59, Math.round(ms / 1000))) + 'ث';
    var m = Math.floor(ms / 60000);
    if(m <= 0) return '0د';
    var h = Math.floor(m / 60), mm = m % 60;
    if(h && mm) return h + 'س ' + mm + 'د';
    if(h) return h + 'س';
    return mm + 'د';
  }
  // Arabic counts read wrong with a flat "n + unit": 1 جلسة, 2 جلستين,
  // 3-10 جلسات, 11+ جلسة. The same shape covers يوم and دقيقة.
  // v16 (A-04): in an RTL paragraph a neutral "%" takes the paragraph
  // direction, so "8%" renders as "%8" and a KPI tile reads "6 %". One helper,
  // used everywhere, isolates the sign into its own LTR run.
  // v18 (V18-12): named `pctHtml`, not `pct`, because it returns markup. A
  // numeric expression that reaches for it now throws a ReferenceError instead
  // of silently producing a string, which is exactly how the goal bar broke.
  function pctHtml(n){ return '<span dir="ltr" class="pctn">' + n + '%</span>'; }
  // For textContent and SVG text, where markup cannot help: U+2066/2069 wrap the
  // number in its own left-to-right run.
  function pctTxt(n){ return '\u2066' + n + '%\u2069'; }
  function arUnit(n, one, two, few, many){
    var x = Math.abs(n) % 100;
    if(x === 1) return one;
    if(x === 2) return two;
    if(x >= 3 && x <= 10) return few;
    return many;
  }
  function sesCount(n){
    n = Math.round(n) || 0;
    if(n === 2) return 'جلستين';
    return n + ' ' + arUnit(n, 'جلسة', 'جلستين', 'جلسات', 'جلسة');
  }
  function dayCount(n){
    n = Math.round(n) || 0;
    if(n === 2) return 'يومين';
    return n + ' ' + arUnit(n, 'يوم', 'يومين', 'أيام', 'يوم');
  }
  // v16 (A-14): the same machinery for the three units the data card and the
  // assistant used to concatenate by hand ("5 دقيقة", "4 مادة", "2 استراحة").
  function minCount(n){
    n = Math.round(n) || 0;
    if(n === 2) return 'دقيقتين';
    return n + ' ' + arUnit(n, 'دقيقة', 'دقيقتين', 'دقايق', 'دقيقة');
  }
  // v18 (V18-15): the sentence that asks the user to replace his whole history
  // read "3 استراحة" — breaks were concatenated by hand while sessions went
  // through sesCount(). Every count here goes through the app's own helper.
  function recCount(n){
    n = Math.round(n) || 0;
    if(n === 2) return 'سجلين';
    return n + ' ' + arUnit(n, 'سجل', 'سجلين', 'سجلات', 'سجل');
  }
  // LE-8: the confirmation names every list the replace touches — subjects,
  // lessons and exams included — and what is currently there to be replaced.
  // A legacy file over a state full of lessons used to wipe them under a
  // sentence that only counted sessions and breaks.
  function importHead(s, removed, cur){
    s = s || {};
    var head = 'هيتستورد ' + subjCount((s.subjects || []).length) + ' و' +
      sesCount((s.sessions || []).length) + ' و' + brkCount((s.breaks || []).length) + ' و' +
      lessonCount((s.lessons || []).length) + ' و' + examCount((s.exams || []).length) +
      (removed ? '، وهيتشال ' + recCount(removed) : '، ومفيش حاجة هتتشال') + '.';
    if(cur){
      head += ' الحالي اللي هيتستبدل: ' + subjCount((cur.subjects || []).length) + ' و' +
        sesCount((cur.sessions || []).length) + ' و' + brkCount((cur.breaks || []).length) + ' و' +
        lessonCount((cur.lessons || []).length) + ' و' + examCount((cur.exams || []).length) + '.';
    }
    return head;
  }
  // v18 (V18-16): study.dirtyCount counts mutations, not sessions, and it is
  // not decremented when a record is removed — deleting three sessions used to
  // raise the "sessions to back up" number by three. The counter keeps its
  // meaning; the copy now says what it actually counts.
  function chgCount(n){
    n = Math.round(n) || 0;
    if(n === 2) return 'تغييرين';
    return n + ' ' + arUnit(n, 'تغيير', 'تغييرين', 'تغييرات', 'تغيير');
  }
  function subjCount(n){
    n = Math.round(n) || 0;
    if(n === 2) return 'مادتين';
    return n + ' ' + arUnit(n, 'مادة', 'مادتين', 'مواد', 'مادة');
  }
  function brkCount(n){
    n = Math.round(n) || 0;
    if(n === 2) return 'استراحتين';
    return n + ' ' + arUnit(n, 'استراحة', 'استراحتين', 'استراحات', 'استراحة');
  }
  function lessonCount(n){
    n = Math.round(n) || 0;
    if(n === 2) return 'درسين';
    return n + ' ' + arUnit(n, 'درس', 'درسين', 'دروس', 'درس');
  }
  function examCount(n){
    n = Math.round(n) || 0;
    if(n === 2) return 'امتحانين';
    return n + ' ' + arUnit(n, 'امتحان', 'امتحانين', 'امتحانات', 'امتحان');
  }
  // "1:24:05" while a session is open, so it visibly moves.
  function fmtClock(ms){
    if(ms < 0) ms = 0;
    var t = Math.floor(ms / 1000), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    return h > 0 ? h + ':' + pad(m) + ':' + pad(s) : m + ':' + pad(s);
  }
  function fmtTime(ms){
    var d = new Date(ms), h = d.getHours(), m = d.getMinutes();
    var ap = h < 12 ? 'ص' : 'م';
    var hh = h % 12; if(hh === 0) hh = 12;
    return hh + ':' + pad(m) + ' ' + ap;
  }
  // v24.7: a range is read in the direction its line is read. The two times keep
  // their logical order — the start is first — but the arrow between them has to
  // point that way too, or it points back at the start. This page is right to
  // left, so the start sits on the right and the arrow has to be ←: U+2192 is a
  // neutral, so it was laid out between the two times without mirroring and
  // read as "3:33 م → 3:08 م", the end leading back to the start.
  function rangeArrow(){
    var d = document.documentElement.getAttribute('dir');
    return d === 'ltr' ? '\u2192' : '\u2190';
  }
  function rangeTxt(s, e){ return fmtTime(s) + ' ' + rangeArrow() + ' ' + fmtTime(e); }
  function fmtDayLong(ms){
    var d = new Date(ms);
    return DAYN[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()];
  }
  function fmtDayShort(ms){
    var d = new Date(ms);
    return d.getDate() + ' ' + MONTHS[d.getMonth()];
  }
  // v15: the English layer translates at render time, on the string the app is
  // about to insert. No document walk, no observer, no second pass per second.
  // v16 (D-03): anything the app paints into a sheet or a toast after load is
  // passed through the same translator the render sites use. One call, no
  // observer, and safe to repeat because conv() is idempotent.
  // v18 (I5): write the Arabic, then let the language layer translate it. A
  // static region written straight into English has no way back, which is how
  // seven sheets stayed half English for the rest of the page's life.
  function setAr(el, ar){
    if(!el) return;
    el.textContent = ar;
    translateNow(el);
  }
  function translateNow(el){
    try{
      if(el && window.MZK_LANG && window.MZK_LANG.active() && window.MZK_LANG.convertNode) window.MZK_LANG.convertNode(el);
    }catch(e){}
  }
  function L(html){
    try{
      if(window.MZK_LANG && window.MZK_LANG.active()) return window.MZK_LANG.convHtml(html);
    }catch(e){}
    return html;
  }
  /* v24.4: the assistant trigger is the floating .botFab at the bottom right,
     so the header carries no tool of its own. The four screens still call this,
     and the header keeps its height, so nothing else on the bar moves. */
  function hdrTools(){ return ''; }

  // v16 (D-01): the translator must never rewrite what the user typed. Anything
  // user-authored is wrapped in this marker and convHtml leaves it alone.
  function raw(html){ return '<span data-raw>' + html + '</span>'; }
  // C05: a control character or a lone surrogate is not text. It used to reach
  // the SVG/PNG builder and break it outright; it is removed before anything
  // renders or escapes the string. Not an XSS rule — a validity one.
  function xmlSafe(str){
    return String(str === null || str === undefined ? '' : str)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
      .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g, '')
      .replace(/(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '$1');
  }
  function esc(str){
    return xmlSafe(str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function hourLabel(h){
    var ap = h < 12 ? 'ص' : 'م';
    var hh = h % 12; if(hh === 0) hh = 12;
    return hh + ' ' + ap;
  }
  // v16 (A-08): the number alone, for the map cells whose row already says
  // صباح or ليل. The rest of the app speaks 12-hour time; the map said 0-23.
  function hourNum(h){ var hh = h % 12; return String(hh === 0 ? 12 : hh); }

  /* ---------- v10 helpers ---------- */
  // 60 fine radial ticks with every fifth one bolder: the chronograph bezel the
  // two in-app dials share with the app icon. Drawn inline, nothing fetched.
  function bezelTicks(cx, cy, rIn, rOut){
    var out = '';
    for(var i = 0; i < 60; i++){
      var a = (i * 6 - 90) * Math.PI / 180, is5 = (i % 5 === 0);
      var r2 = is5 ? rOut : rIn + (rOut - rIn) * 0.56;
      out += '<line x1="' + (cx + Math.cos(a) * rIn).toFixed(2) + '" y1="' + (cy + Math.sin(a) * rIn).toFixed(2) +
        '" x2="' + (cx + Math.cos(a) * r2).toFixed(2) + '" y2="' + (cy + Math.sin(a) * r2).toFixed(2) +
        '" stroke="rgba(227,200,136,' + (is5 ? '.28' : '.18') + ')" stroke-width="' + (is5 ? '1.6' : '1') +
        '" stroke-linecap="round"/>';
    }
    return out;
  }

  // Arabic search and note chips ignore the small orthographic differences
  // people type: hamza forms, alef maqsura, ta marbuta, diacritics.
  function normAr(s){
    return String(s === null || s === undefined ? '' : s).toLowerCase()
      .replace(/[\u064B-\u0652\u0640]/g, '')
      .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
      .replace(/\u0649/g, '\u064a')
      .replace(/\u0629/g, '\u0647')
      .replace(/\s+/g, ' ').trim();
  }

  var NOTE_CHIPS = ['مراجعة', 'حل مسائل', 'محاضرة', 'تلخيص', 'تطبيق عملي'];
  // v18 (V18-32): the v9 "quick tags in the live card" row was dropped from the
  // live card, but its renderer, its painter, its wiring and its debug export
  // stayed behind. Nothing renders #liveChips any more, so this was dead code
  // on a live path. Removed, and the changelog says so. NOTE_CHIPS stays: the
  // activity breakdown still reads it.
  function paintSesChips(){
    var box = document.getElementById('sesChips'), note = document.getElementById('sesNote');
    if(!box || !note) return;
    var v = String(note.value || '').trim(), btns = box.querySelectorAll('[data-chip]');
    for(var i = 0; i < btns.length; i++){ var on = btns[i].getAttribute('data-chip') === v; btns[i].classList.toggle('on', on); btns[i].setAttribute('aria-pressed', on ? 'true' : 'false'); }
  }

  // Entrance choreography: the first ten surfaces on a screen rise in order,
  // everything after them starts at once so a long list never crawls.
  function staggerIn(root){
    // v18 (I8): no choreography for a user who asked for none.
    if(prefersReduced()) return;
    var els = root.querySelectorAll('.card,.twinCard,.subj,.sesRow');
    for(var i = 0; i < els.length && i < 10; i++) els[i].style.setProperty('--stagger', String(i));
  }

  /* ==========================================================================
     v11 · LAYER 1 — StorageEngine
     IndexedDB ("mzakerati_db") is the long-term store: no 5 MB ceiling and no
     main-thread JSON.stringify stall on every tap. A compact localStorage
     mirror ("study.boot.v2") paints the first frame before IndexedDB answers,
     and the legacy "study.v1" key stays readable so an old backup, an older
     build open in another tab, or a browser with IndexedDB blocked never
     loses a record. Everything below is storage only: no DOM, no state shape
     change. The stored object is still { v, subjects, sessions, breaks,
     active }, byte-compatible with v10.
     ========================================================================== */
  var KEY = 'study.v1';
  var STATE_KEY = 'main';        // the IndexedDB record key the app writes
  var MIRROR_KEY = 'study.boot.v2';
  var MIGRATED_KEY = 'study.migrated.v2';
  var DB_NAME = 'mzakerati_db';
  var DB_VERSION = 4;   // U-08: v2 records one by one. U-20 error log. D02 v4: snapshotMeta.
  var PERSIST_MS = 140;         // one write per burst of taps, never per tap
  var SNAP_KEEP = 6;            // rolling pre-mutation snapshots
  // Q12: diagnostics snapshot/restore ONLY the app's own keys. The origin
  // (github.io) is shared; deleting/reverting every key destroyed other
  // apps' storage and another tab's live mirror/settings.
  var DIAG_LS_KEYS = [KEY, KEY + '.archive', MIRROR_KEY, MIGRATED_KEY,
    'study.settings.v1', 'study.settings.migrated', 'study.settings.ping',
    'study.dayGoal', 'study.weekGoal', 'study.mute', 'study.snooze',
    'study.lastExport', 'study.dirtyCount', 'study.bannerDismiss', 'study.persisted'];
  function diagLsSnapshot(){
    var o = {};
    // DI-7: a snapshot that failed must not read as "every key was absent" —
    // restoring that deleted the app's keys. Failure is null, restore no-ops.
    try{ DIAG_LS_KEYS.forEach(function(k){ var v = localStorage.getItem(k); if(v !== null) o[k] = v; }); }
    catch(e){ return null; }
    return o;
  }
  function diagLsRestore(o){
    if(!o) return;
    try{
      DIAG_LS_KEYS.forEach(function(k){
        if(k in o) localStorage.setItem(k, o[k]); else localStorage.removeItem(k);
      });
    }catch(e){}
  }

  var mem = null;               // last state handed to save()
  var pendingClosed = null;     // last just-closed record (mirror compat slot)
  var pendingClosedList = [];   // D07: ALL closed records not yet confirmed on disk
  function pendingClosedAdd(kind, rec){
    pendingClosedList = pendingClosedList.filter(function(x){ return x.rec.id !== rec.id; });
    pendingClosedList.push({ kind: kind, rec: rec });
    pendingClosed = pendingClosedList[pendingClosedList.length - 1] || null;
  }
  function pendingClosedDrop(ids){
    if(!ids || !ids.length) return;
    var drop = Object.create(null); ids.forEach(function(id){ drop[id] = 1; });   // DI-11: '__proto__' is an id too
    pendingClosedList = pendingClosedList.filter(function(x){ return !drop[x.rec.id]; });
    pendingClosed = pendingClosedList[pendingClosedList.length - 1] || null;
  }
  // PF-2: is this exact record in a start-sorted list? Binary-search its
  // start bucket instead of building an id map of the whole history on
  // every persist (measured 84-275 ms at the 250k cap, even with nothing
  // pending). A record whose start was edited after closing misses its
  // bucket, so callers fall back to one linear id scan for that entry —
  // correctness first, and that path is the rare one.
  function recInList(list, rec){
    if(!list || !rec) return false;
    var lo = 0, hi = list.length, mid;
    while(lo < hi){ mid = (lo + hi) >> 1; if(list[mid] && list[mid].s < rec.s) lo = mid + 1; else hi = mid; }
    for(var i = lo; i < list.length && list[i] && list[i].s === rec.s; i++)
      if(list[i].id === rec.id) return true;
    return false;
  }
  function idInList(list, id){
    if(!list) return false;
    for(var i = 0; i < list.length; i++) if(list[i] && list[i].id === id) return true;
    return false;
  }
  function pendingClosedIdsIn(st){
    if(!st || !pendingClosedList.length) return [];   // PF-2: the common persist pays nothing
    var out = [], i;
    for(i = 0; i < pendingClosedList.length; i++){
      var pc = pendingClosedList[i];
      if(!pc || !pc.rec) continue;
      var list = pc.kind === 'break' ? st.breaks : st.sessions;
      var other = pc.kind === 'break' ? st.sessions : st.breaks;
      if(recInList(list, pc.rec) || idInList(list, pc.rec.id) || idInList(other, pc.rec.id))
        out.push(pc.rec.id);
    }
    return out;
  }
  // DI-1: just-closed records carried by the mirror are merged into the disk
  // state on EVERY boot/pull path, not only when the user tapped before
  // hydration. Gated by tombstones; the caller gates by epoch and drops the
  // entries only after a confirming write that carried them.
  function mergePendingClosed(st){
    if(!st || !pendingClosedList.length) return 0;
    var added = 0, i, addedIds = Object.create(null);
    for(i = 0; i < pendingClosedList.length; i++){
      var pc = pendingClosedList[i];
      if(!pc || !pc.rec || !pc.rec.id || addedIds[pc.rec.id] || tombstones[pc.rec.id]) continue;
      // PF-2: bucket lookup, not a whole-history id map (see recInList).
      var list = pc.kind === 'break' ? st.breaks : st.sessions;
      var other = pc.kind === 'break' ? st.sessions : st.breaks;
      if(recInList(list, pc.rec) || idInList(list, pc.rec.id) || idInList(other, pc.rec.id)) continue;
      if(pc.kind === 'break') st.breaks.push(pc.rec); else st.sessions.push(pc.rec);
      addedIds[pc.rec.id] = 1; added++;
    }
    if(added){
      st.sessions.sort(function(a, b){ return a.s - b.s; });
      st.breaks.sort(function(a, b){ return a.s - b.s; });
    }
    return added;
  }
  // The id given to a session whose subject is gone. It must exist before the
  // STORAGE call below: that call reads it, and a `var` further down the file
  // is still undefined at this point (v24.6 gave orphan sessions subject undefined).
  var OLD_SID = 'old-subject';
  // D03: without its storage module the app can read nothing and save nothing,
  // and the old failure was a blank page with no word about why. This screen
  // says what happened and what to do; it is the only thing this file can do
  // when ./storage.js did not arrive.
  if(!window.MZK_STORAGE){
    try{
      document.body.setAttribute('style', 'background:#0F1114;margin:0');
      document.body.innerHTML = '<main role="alert" style="max-width:32rem;margin:18vh auto;padding:0 1.4rem;font-family:inherit;background:#0F1114;color:#f4efe6;text-align:center;line-height:1.9">' +
        '<h1 style="font-size:1.15rem;font-weight:700;margin:0 0 .7rem">التطبيق مش قادر يفتح</h1>' +
        '<div>ملف البيانات الأساسي (<code dir="ltr">storage.js</code>) موصلش. التطبيق مش بيقدر يقرأ أو يحفظ من غيره.</div>' +
        '<div style="margin-top:1rem">اتأكد إن النت شغال، واقفل التطبيق وافتحه تاني. لو لسه بتظهر الشاشة دي، جرّب تفتح اللينك من تاب جديد في المتصفح.</div>' +
        '<div style="margin-top:1rem;font-weight:700">متامسحش بيانات الموقع ولا بيانات التصفح: ده هيمسح تاريخ مذاكرتك المحفوظ على الجهاز.</div>' +
        '<div style="margin-top:1rem;opacity:.75;font-size:.9rem">تاريخك محفوظ على الجهاز ده، والشاشة دي مش بتتمسح بيه حاجة.</div>' +
        '<button type="button" id="bootReload" style="margin-top:1.2rem;min-height:44px;padding:0 22px;border-radius:999px;border:1px solid #D2AE62;background:transparent;color:#F3E3B4;font:inherit;font-weight:700;cursor:pointer">حدّث الصفحة</button></main>';
      var br = document.getElementById('bootReload');
      if(br) br.addEventListener('click', function(){ try{ location.reload(); }catch(e2){} });
    }catch(e){}
    return;
  }
  // U-18: the database handle and the schema live in storage.js now.
  var STORAGE = window.MZK_STORAGE({
    DB_NAME: DB_NAME, DB_VERSION: DB_VERSION, SCHEMA: SCHEMA, DAY: DAY, MAX_KEEP: MAX_KEEP, OLD_SID: OLD_SID,
    // D-01: the palette the normaliser colours a subject with. It lives here,
    // and normalize() used to read the bare name from another file's scope.
    COLORS: COLORS,
    // a thunk: lateReopen is declared below and only ever called from inside
    lateReopen: function(){ return lateReopen(); }
  });
  // v15: the open result is tracked explicitly, because "null for now" and
  // "null for good" are not the same thing. `late` means the 2.5s timeout
  // answered while the open request was still running.
  // A03: a delete is data too. The ids removed here used to live only in this
  // tab's memory, so another open tab kept the record and could write it back.
  // The map carries the time each id went, it is written to the database with
  // the records, and every read merges it before anything else.
  var tombstones = Object.create(null);  // record id -> when it was removed
  var tombDirty = false;
  var loadedEpoch = 0;                   // the replace counter read from the store
  var replaceEpoch = 0;                  // this page's copy of it
  var tombRemoved = Object.create(null);   // ids this tab brought back, so a merge keeps them out
  var tombSeq = 0;                        // bumped on every mark/unmark, so a commit clears only what it committed
  var tombBase = Object.create(null);     // ids as last read from disk: writes send only the diff
  var bootEpoch = null;                   // epoch the boot mirror carried (D05), null = unknown
  var replaceInFlight = false;            // D04: fence while a replace commits
  var replaceTargetState = null;         // DI-5: the one state a replace may write while fenced
  function markGone(id){ if(id){ tombstones[id] = Date.now(); delete tombRemoved[id]; tombDirty = true; tombSeq++; pendingClosedDrop([id]); } }
  // R1.1 / R1.4: bringing a record back is a change to the tombstone record like
  // any other. The id leaves the map AND is marked as removed here, so the merge
  // with what another tab wrote does not put it back.
  function unmarkGone(id){ if(id){ delete tombstones[id]; tombRemoved[id] = 1; tombDirty = true; tombSeq++; } }
  function tombRecord(){
    var ids = [], k;
    for(k in tombstones) ids.push([k, tombstones[k] || 1]);
    ids.sort(function(a, b){ return b[1] - a[1]; });
    // S1.3: no eviction. Any tombstone dropped here can resurrect its record
    // from a stale tab or copy; only a replace epoch makes tombstones
    // obsolete, and a replace resets the whole record. IDs are small next to
    // the records they guard.
    var out = Object.create(null);   // DI-11: a '__proto__' tombstone must be an own property
    for(var i = 0; i < ids.length; i++) out[ids[i][0]] = ids[i][1];
    return { v: 1, ids: out };
  }
  function absorbTomb(rec){
    if(!rec || !rec.ids) return false;
    // DI-4: reconcile against the previous base. An id that was in the stored
    // map last read, is absent now, and was not re-marked here was undone in
    // another tab; keeping it locally left the record deleted until reload.
    var oldBase = tombBase;
    tombBase = Object.create(null);
    for(var bk in rec.ids) tombBase[bk] = rec.ids[bk];
    var changed = false, k;
    for(k in oldBase){
      if(!(k in rec.ids) && !tombRemoved[k] && tombstones[k] === oldBase[k]){
        delete tombstones[k]; changed = true;
      }
    }
    for(k in rec.ids){
      // S1.3: an undo in this tab that has not committed yet wins over the
      // stored tombstone a pull just read, or the pull re-deletes the record.
      if(tombRemoved[k]) continue;
      if(!tombstones[k] || tombstones[k] < rec.ids[k]){ tombstones[k] = rec.ids[k]; changed = true; }
    }
    return changed;
  }
  function applyTombstones(st){
    if(!st) return st;
    var any = false, k;
    for(k in tombstones){ any = true; break; }
    if(!any) return st;
    st.subjects = st.subjects.filter(function(x){ return !tombstones[x.id]; });
    st.sessions = st.sessions.filter(function(x){ return !tombstones[x.id]; });
    st.breaks = st.breaks.filter(function(x){ return !tombstones[x.id]; });
    // F2: a deleted lesson stays deleted through every merge, like any record.
    if(st.lessons) st.lessons = st.lessons.filter(function(x){ return !tombstones[x.id]; });
    // F1: a deleted exam stays deleted through every merge, like any record.
    if(st.exams) st.exams = st.exams.filter(function(x){ return !tombstones[x.id]; });
    return st;
  }
  // F2: lesson readers. A lid that names no lesson, or a lesson of another
  // subject, reads as null everywhere; the stored value is left alone so
  // undoing a lesson delete re-links its history.
  function lessonsOf(st, sid){
    var out = [], list = (st && st.lessons) || [];
    for(var i = 0; i < list.length; i++) if(list[i].sid === sid) out.push(list[i]);
    out.sort(function(a, b){
      return (a.ord - b.ord) || ((a.createdAt || 0) - (b.createdAt || 0)) ||
        (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0));
    });
    return out;
  }
  function lessonById(st, lid){
    if(!lid || !st || !st.lessons) return null;
    for(var i = 0; i < st.lessons.length; i++) if(st.lessons[i].id === lid) return st.lessons[i];
    return null;
  }
  function lessonFor(st, sid, lid){
    var l = lessonById(st, lid);
    return (l && l.sid === sid) ? l : null;
  }
  function lessonProgress(st, sid){
    var list = lessonsOf(st, sid), done = 0, review = 0;
    for(var i = 0; i < list.length; i++){
      if(list[i].status === 'done') done++;
      else if(list[i].status === 'review') review++;
    }
    return { done: done, total: list.length, review: review };
  }
  // F2: one aggregate pass per render, never a scan per card or per row.
  var lessonAggCache = { rev: -1, map: null };
  function lessonAgg(st){
    if(st && st === store && lessonAggCache.rev === rev && lessonAggCache.map) return lessonAggCache.map;
    var map = Object.create(null), list = (st && st.lessons) || [];
    for(var i = 0; i < list.length; i++){
      var a = map[list[i].sid] || (map[list[i].sid] = { done: 0, total: 0, review: 0 });
      a.total++;
      if(list[i].status === 'done') a.done++;
      else if(list[i].status === 'review') a.review++;
    }
    if(st && st === store) lessonAggCache = { rev: rev, map: map };
    return map;
  }
  /* ---------- F1: exams & countdown planner ----------
     An exam is { id, sid, date (local-midnight ms), title ('' when none),
     targetMins (integer or null), planStart, createdAt, upd }. Multiple
     exams per subject are normal (midterm, final, quiz); past exams are
     history and are never deleted automatically. The plan math below is
     defined once here and mirrored in assistant.js (bExamPlan), the same
     way reviewQueue is mirrored, so the card and the assistant can never
     print different numbers for the same exam. */
  function examsOf(st, sid){
    var out = [], list = (st && st.exams) || [];
    for(var i = 0; i < list.length; i++) if(list[i] && list[i].sid === sid) out.push(list[i]);
    out.sort(examOrder);
    return out;
  }
  function examOrder(a, b){
    return (a.date - b.date) || ((a.createdAt || 0) - (b.createdAt || 0)) ||
      (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0));
  }
  function examById(st, id){
    if(!id || !st || !st.exams) return null;
    for(var i = 0; i < st.exams.length; i++) if(st.exams[i].id === id) return st.exams[i];
    return null;
  }
  // F1: whole calendar days from today to the exam day, signed. Computed
  // from the date components in UTC, so a 23- or 25-hour Cairo day counts
  // as exactly one day and the answer never depends on the hour.
  function examDaysLeft(date, now){
    var a = new Date(midnight(now)), b = new Date(date);
    return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) -
      Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000);
  }
  // F1: the countdown words. Never negative: a past exam is history, and
  // only the history list says how long ago it was.
  function examCountdownLabel(daysLeft){
    if(daysLeft <= 0) return 'النهاردة';
    if(daysLeft === 1) return 'بكرة';
    return 'فاضل ' + dayCount(daysLeft);
  }
  // F1: upcoming exams soonest-first. Archived subjects are out unless the
  // caller asks for one subject by name (sid given); «مادة قديمة» never
  // has exams. An exam today stays upcoming until midnight.
  function upcomingExams(st, now, sid){
    var today = midnight(now), out = [], list = (st && st.exams) || [], i, e, sub;
    for(i = 0; i < list.length; i++){
      e = list[i];
      if(!e || e.sid === OLD_SID || e.date < today) continue;
      if(sid && e.sid !== sid) continue;
      sub = subjectById(st, e.sid);
      if(!sub) continue;
      if(sub.archived && !sid) continue;
      out.push({ exam: e, sub: sub, daysLeft: examDaysLeft(e.date, now) });
    }
    out.sort(function(a, b){ return examOrder(a.exam, b.exam); });
    return out;
  }
  function pastExams(st, now, sid){
    var today = midnight(now), out = [], list = (st && st.exams) || [], i, e, sub;
    for(i = 0; i < list.length; i++){
      e = list[i];
      if(!e || e.sid === OLD_SID || e.date >= today) continue;
      if(sid && e.sid !== sid) continue;
      sub = subjectById(st, e.sid);
      if(!sub) continue;
      if(sub.archived && !sid) continue;
      out.push({ exam: e, sub: sub, daysLeft: examDaysLeft(e.date, now) });
    }
    out.sort(function(a, b){ return examOrder(b.exam, a.exam); });   // most recent first
    return out;
  }
  function nextExamFor(st, sid, now){
    var up = upcomingExams(st, now, sid);
    return up.length ? up[0] : null;
  }
  // F1: studied minutes for the subject inside [from, to), clipped the
  // settled way (accStudy splits at midnight and folds the running timer
  // in), floored to whole minutes.
  // PF-9: one exam plan used to scan its whole window; 200 exams with
  // planStart 0 meant 200 whole-history scans (and accCache churn) to
  // open the exams sheet. For the live store, per-subject start/end/
  // prefix-duration arrays are built once per revision, and a window
  // query is two binary searches plus the records crossing its edges
  // (bounded by the 24h record cap at each edge). Foreign states keep
  // the scan — they are fixtures, not the cap-scale history.
  var examPrefixCache = { rev: -1, bySid: null };
  function examPrefix(st){
    if(examPrefixCache.rev === rev && examPrefixCache.bySid) return examPrefixCache.bySid;
    var bySid = Object.create(null), list = (st && st.sessions) || [];
    for(var i = 0; i < list.length; i++){
      var r = list[i];
      if(!r) continue;
      var k = r.sid || '__none';
      var b = bySid[k] || (bySid[k] = { s: [], e: [], pref: [0] });
      b.s.push(r.s); b.e.push(r.e);
      b.pref.push(b.pref[b.pref.length - 1] + Math.max(0, r.e - r.s));
    }
    examPrefixCache = { rev: rev, bySid: bySid };
    return bySid;
  }
  function lbArr(a, t){
    var lo = 0, hi = a.length, mid;
    while(lo < hi){ mid = (lo + hi) >> 1; if(a[mid] < t) lo = mid + 1; else hi = mid; }
    return lo;
  }
  function studiedMinsBetween(st, sid, from, to, now){
    if(to <= from) return 0;
    if(!st || st !== store || to > now){
      var acc = accStudy(st, from, to, now, false);
      return Math.floor(((acc.bySubj && acc.bySubj[sid]) || 0) / 60000);
    }
    var b = examPrefix(st)[sid || '__none'];
    var ms = 0;
    if(b){
      var cap = Math.min(to, now);
      var iFrom = lbArr(b.s, from), iTo = lbArr(b.s, to);
      ms += b.pref[iTo] - b.pref[iFrom];
      // records starting inside the window but ending past its cap
      for(var i = Math.max(iFrom, lbArr(b.s, cap - MAX_KEEP)); i < iTo; i++)
        if(b.e[i] > cap) ms -= b.e[i] - cap;
      // records crossing into the window from before it
      for(var j = lbArr(b.s, from - MAX_KEEP); j < iFrom; j++)
        if(b.e[j] > from) ms += Math.min(b.e[j], cap) - from;
    }
    var act = st.active;
    if(act && act.type === 'study' && (act.sid || '__none') === (sid || '__none')){
      var a0 = Math.max(act.s, from), a1 = Math.min(now, to);
      if(a1 > a0) ms += a1 - a0;
    }
    return Math.floor(Math.max(0, ms) / 60000);
  }
  // F1: the plan. With a target: remaining = max(0, target - studied since
  // planStart); per-day = ceil(remaining / max(1, daysLeft)), and on exam
  // day only the remaining is shown, no division. Ahead/behind compares
  // studied with the share of the target the elapsed window expects,
  // ±10% is «ماشي على الخطة». Without a target the plan derives from the
  // subject's weekly goal (labelled derived), else from lessons left, in
  // lessons, else there is no numeric plan and only the countdown speaks.
  // No verdict is invented without a target, and nothing here notifies.
  function examPlan(st, exam, now){
    var sub = subjectById(st, exam.sid);
    var daysLeft = examDaysLeft(exam.date, now);
    var plan = { daysLeft: daysLeft, kind: null, studiedMins: 0, remaining: null,
      perDay: null, status: null, remainingLessons: null, perDayLessons: null };
    if(exam.targetMins){
      var to = Math.min(now, addDays(exam.date, 1));
      plan.kind = 'target';
      plan.studiedMins = studiedMinsBetween(st, exam.sid, exam.planStart || exam.createdAt || 0, to, now);
      plan.remaining = Math.max(0, exam.targetMins - plan.studiedMins);
      if(daysLeft > 0) plan.perDay = Math.ceil(plan.remaining / Math.max(1, daysLeft));
      if(daysLeft >= 0){
        var start = exam.planStart || exam.createdAt || now;
        var totalWin = exam.date - start;
        var expected = totalWin > 0
          ? exam.targetMins * Math.max(0, Math.min(1, (now - start) / totalWin)) : exam.targetMins;
        if(expected <= 0) plan.status = plan.studiedMins > 0 ? 'ahead' : 'on';
        else if(plan.studiedMins > expected * 1.1) plan.status = 'ahead';
        else if(plan.studiedMins < expected * 0.9) plan.status = 'behind';
        else plan.status = 'on';
      }
      return plan;
    }
    if(daysLeft < 0) return plan;
    if(sub && sub.weeklyGoal){
      plan.kind = 'weekly';
      plan.remaining = Math.ceil(sub.weeklyGoal * daysLeft / 7);
      if(daysLeft > 0) plan.perDay = Math.ceil(plan.remaining / Math.max(1, daysLeft));
      return plan;
    }
    var prog = lessonProgress(st, exam.sid);
    if(prog.total){
      plan.kind = 'lessons';
      plan.remainingLessons = prog.total - prog.done;
      if(daysLeft > 0) plan.perDayLessons = Math.ceil(plan.remainingLessons / Math.max(1, daysLeft));
      return plan;
    }
    return plan;
  }
  function examStatusLabel(status){
    if(status === 'ahead') return 'متقدم';
    if(status === 'behind') return 'متأخر شوية';
    if(status === 'on') return 'ماشي على الخطة';
    return '';
  }
  // F1: the one plan line every surface prints, so UI and assistant agree.
  function examPlanLine(plan){
    if(!plan || !plan.kind) return '';
    if(plan.kind === 'target'){
      if(plan.daysLeft <= 0)
        return plan.remaining > 0 ? 'فاضل ' + fmtDur(plan.remaining * 60000) + ' من الهدف'
                                  : 'وصلت لهدف الخطة';
      if(plan.remaining <= 0) return 'وصلت لهدف الخطة' +
        (plan.status ? ' · ' + examStatusLabel(plan.status) : '');
      return 'محتاج حوالي ' + fmtDur(plan.perDay * 60000) + ' في اليوم' +
        (plan.status ? ' · ' + examStatusLabel(plan.status) : '');
    }
    if(plan.kind === 'weekly'){
      if(plan.daysLeft <= 0) return '';
      return 'محتاج حوالي ' + fmtDur(plan.perDay * 60000) + ' في اليوم (من هدفك الأسبوعي)';
    }
    if(plan.kind === 'lessons'){
      if(plan.remainingLessons <= 0) return 'خلصت دروس المادة';
      if(plan.daysLeft <= 0) return 'فاضل ' + lessonCount(plan.remainingLessons);
      return 'فاضل ' + lessonCount(plan.remainingLessons) + ' · حوالي ' +
        lessonCount(plan.perDayLessons) + ' في اليوم';
    }
    return '';
  }
  function mergeExamLists(x, y){
    var map = Object.create(null), order = [], i, r, prev;
    x = x || []; y = y || [];
    for(i = 0; i < y.length; i++){
      r = y[i];
      if(!r || !r.id || tombstones[r.id]) continue;
      if(!map[r.id]) order.push(r.id);
      map[r.id] = r;
    }
    for(i = 0; i < x.length; i++){
      r = x[i];
      if(!r || !r.id || tombstones[r.id]) continue;
      prev = map[r.id];
      if(!prev){ map[r.id] = r; order.push(r.id); }
      else if((r.upd || 0) > (prev.upd || 0) || ((r.upd || 0) === (prev.upd || 0) && tieWins(r, prev))) map[r.id] = r;
    }
    var out = [];
    for(i = 0; i < order.length; i++) out.push(map[order[i]]);
    out.sort(examOrder);
    return out;
  }
  /* ---------- F3: spaced-review queue ----------
     Reviews are fields on the lesson, not a new entity: revStep (0..5
     reviews completed in this ladder run), revDue (local-midnight ms of the
     next due day, or null), revLast (stamp of the last real review, or
     null). The ladder is +1/+3/+7/+14/+30 calendar days from the day each
     step actually happened, so a late review shifts the rest instead of
     compressing it. All day math goes through midnight()/addDays() —
     never +86400000 on a wall-clock date, which lands an hour off across
     Cairo DST. */
  var REV_LADDER = [1, 3, 7, 14, 30];
  function revStepOf(l){
    var s = l && l.revStep;
    return (typeof s === 'number' && isFinite(s) && Math.floor(s) === s && s >= 0 && s <= 5) ? s : 0;
  }
  function revDueOf(l){
    var d = l && l.revDue;
    return (typeof d === 'number' && isFinite(d) && d > 0) ? d : null;
  }
  function revPrevOf(l){
    return { revStep: revStepOf(l), revDue: revDueOf(l),
      revDueDay: (l && typeof l.revDueDay === 'string') ? l.revDueDay : null,
      revLast: (l && typeof l.revLast === 'number' && l.revLast > 0) ? l.revLast : null,
      status: l.status, doneAt: l.doneAt || null };
  }
  // LE-3: every revDue write goes through here so the calendar day beside
  // the epoch can never disagree with it in this timezone; after a move
  // past 12h the day is what normalize trusts.
  function setRevDue(l, ms){
    l.revDue = ms;
    l.revDueDay = ms ? dayKey(ms) : null;
  }
  // F3: entering done. A lesson with no ladder starts one (+1 day); a paused
  // ladder resumes at max(revDue, tomorrow) so it never lands overdue by
  // construction; a graduated lesson stays graduated. Lessons already done
  // before F3 are never scheduled retroactively — this runs only on the
  // transition into done.
  function scheduleOnDone(l, now){
    var tomorrow = addDays(midnight(now), 1);
    var due = revDueOf(l), step = revStepOf(l);
    if(due !== null) setRevDue(l, Math.max(due, tomorrow));
    else if(step >= 5) setRevDue(l, null);
    else if(step === 0 && !l.revLast){ l.revStep = 0; setRevDue(l, tomorrow); }
    else setRevDue(l, tomorrow);
  }
  // F3: the one door for a status change, so doneAt and the ladder can
  // never disagree. Leaving done pauses the ladder: the fields are kept,
  // the lesson simply leaves the queue while it is not done.
  function setLessonStatus(l, st, now){
    var prev = l.status;
    l.status = st;
    l.doneAt = st === 'done' ? now : null;
    if(st === 'done' && prev !== 'done') scheduleOnDone(l, now);
  }
  // F3: completing a review — a real session, «عملتها», and «تخطّي» all
  // advance through here; only a real review stamps revLast. A lesson
  // flagged «محتاج مراجعة» comes back to done: the review it asked for
  // happened. Returns the plain confirmation, or null if there was
  // nothing to advance.
  function reviewAdvance(l, now, real){
    if(!l) return null;
    var step = revStepOf(l), neverDone = step === 0 && !l.revLast;
    if(l.status !== 'done'){ l.status = 'done'; if(!l.doneAt) l.doneAt = now; }
    if(real) l.revLast = now;
    // LE-6: a flagged lesson with no ladder pending — never done (step 0,
    // no revLast) or graduated (step 5) — (re)starts the ladder at +1
    // day. Advancing from step 0 used to skip the +1 rung entirely, and
    // a graduated lesson the user flagged again stayed «finished» while
    // sitting in the queue. The flag means the ladder is open again,
    // everywhere: queue, sheet line and assistant read the same state.
    if(revDueOf(l) === null && (step >= 5 || neverDone)){
      l.revStep = 0;
      setRevDue(l, addDays(midnight(now), REV_LADDER[0]));
      l.upd = STORAGE.updNow();
      return 'اتسجلت المراجعة، اللي جاية بعد ' + dayCount(REV_LADDER[0]);
    }
    if(step >= 5){ l.revStep = 5; setRevDue(l, null); }
    else{
      step++;
      l.revStep = step;
      setRevDue(l, step >= 5 ? null : addDays(midnight(now), REV_LADDER[step]));
    }
    l.upd = STORAGE.updNow();
    return l.revDue === null
      ? 'اتسجلت المراجعة، وخلصت مراجعاته'
      : 'اتسجلت المراجعة، اللي جاية بعد ' + dayCount(REV_LADDER[step]);
  }
  // F3: snooze is unlimited and unpenalised, and nothing counts snoozes
  // back at the user. A flagged lesson snoozes into a due date tomorrow,
  // which is what takes it out of today's queue without pretending the
  // review happened.
  // LE-6: snooze never moves a due day EARLIER — «أجّل لبكرة» on a lesson
  // already due in four weeks used to accelerate it to tomorrow. A future
  // due day is kept and named; a graduated flagged lesson re-opens at
  // step 0 instead of resurrecting a due day at step 5.
  function reviewSnooze(l, now){
    if(!l) return null;
    if(l.status !== 'done'){ l.status = 'done'; if(!l.doneAt) l.doneAt = now; }
    if(revStepOf(l) >= 5) l.revStep = 0;
    var tomorrow = addDays(midnight(now), 1), due = revDueOf(l);
    l.upd = STORAGE.updNow();
    if(due !== null && due > tomorrow){
      setRevDue(l, due);
      return 'المراجعة جاية ' + fmtDayShort(due) + ' أصلاً، سبتها زي ما هي';
    }
    setRevDue(l, tomorrow);
    return 'اتأجلت لبكرة';
  }
  // F3: queue membership, one definition for the home card, the sheet and
  // (mirrored) the assistant: done and due, plus the manual «محتاج
  // مراجعة» flag. Archived subjects are out. Order is most overdue first,
  // then subject order, then lesson ord — deterministic, one row per
  // lesson however overdue it is.
  function reviewQueue(st, now){
    var today = midnight(now), subjIdx = Object.create(null), out = [], i, l, sub;
    var subs = (st && st.subjects) || [];
    for(i = 0; i < subs.length; i++) subjIdx[subs[i].id] = i;
    var list = (st && st.lessons) || [];
    for(i = 0; i < list.length; i++){
      l = list[i];
      if(!l || l.sid === OLD_SID) continue;
      sub = subjectById(st, l.sid);
      if(!sub || sub.archived) continue;
      var due = revDueOf(l);
      var member = l.status === 'review' || (l.status === 'done' && due !== null && due <= today);
      if(!member) continue;
      out.push({ lesson: l, sub: sub, due: due === null ? today : due,
        overdue: due === null ? 0 : calendarDays(due, today), subjOrder: subjIdx[l.sid] });
    }
    out.sort(function(a, b){
      return (a.due - b.due) || (a.subjOrder - b.subjOrder) ||
        (a.lesson.ord - b.lesson.ord) ||
        ((a.lesson.createdAt || 0) - (b.lesson.createdAt || 0)) ||
        (a.lesson.id < b.lesson.id ? -1 : (a.lesson.id > b.lesson.id ? 1 : 0));
    });
    return out;
  }
  // F3: the factual overdue label — a count of days, never a scolding.
  function reviewDueLabel(item){
    if(item.lesson.status === 'review' && revDueOf(item.lesson) === null) return 'محتاج مراجعة';
    if(item.overdue === 1) return 'من امبارح';
    if(item.overdue > 1) return 'من ' + dayCount(item.overdue);
    return item.lesson.status === 'review' ? 'محتاج مراجعة' : 'النهاردة';
  }
  // F3: the next-review line the lesson sheet shows, plainly. Null when
  // there is nothing honest to say (no ladder yet).
  function lessonReviewLine(l, now){
    var step = revStepOf(l), due = revDueOf(l);
    // LE-6: the flag wins over graduation — a graduated lesson flagged
    // «محتاج مراجعة» is in today's queue, so the sheet must not say its
    // reviews are finished while offering to start one.
    if(l.status === 'review') return 'محتاج مراجعة';
    if(step >= 5 && due === null) return 'خلصت مراجعاته';
    if(due === null) return null;
    var today = midnight(now);
    if(l.status !== 'done') return 'المراجعة متوقفة';   // L04: no past date as "next"
    if(due <= today) return 'المراجعة مستحقة النهاردة';
    if(due === addDays(today, 1)) return 'المراجعة الجاية بكرة';
    return 'المراجعة الجاية ' + fmtDayShort(due);
  }
  // F3: a review session that just closed leaves its confirmation here for
  // whichever caller closed it (stop, switch, break), so the advance and
  // its undo toast are reported exactly once.
  var pendingReview = null;   // { lid, prev, msg }
  function takePendingReview(){
    var p = pendingReview;
    pendingReview = null;
    return p;
  }
  function mergeLessonLists(x, y){
    var map = Object.create(null), order = [], i, r, prev;
    x = x || []; y = y || [];
    for(i = 0; i < y.length; i++){
      r = y[i];
      if(!r || !r.id || tombstones[r.id]) continue;
      if(!map[r.id]) order.push(r.id);
      map[r.id] = r;
    }
    for(i = 0; i < x.length; i++){
      r = x[i];
      if(!r || !r.id || tombstones[r.id]) continue;
      prev = map[r.id];
      if(!prev){ map[r.id] = r; order.push(r.id); }
      else if((r.upd || 0) > (prev.upd || 0) || ((r.upd || 0) === (prev.upd || 0) && tieWins(r, prev))) map[r.id] = r;
    }
    var out = [];
    for(i = 0; i < order.length; i++) out.push(map[order[i]]);
    out.sort(function(a, b){
      if(a.sid !== b.sid) return a.sid < b.sid ? -1 : 1;
      return (a.ord - b.ord) || ((a.createdAt || 0) - (b.createdAt || 0)) ||
        (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0));
    });
    return out;
  }
  var replaceNextWrite = null;           // DI-14: {state} — replace intent bound to one state object, never a bare flag
  // v16.1: when this page last cleared the running timer, and the start time of
  // the timer it last knew about. The merge on write uses them so a stopped or
  // discarded session can never be brought back by a stored copy.
  var activeClearedAt = 0;
  var lastActiveS = 0;
  var persistAsked = false;
  var store = null;             // the live state object (single source of truth)
  var rev = 0;                  // bumped on every real mutation, never on a tick
  var hydrated = false;         // IndexedDB (or its fallback) has answered
  var diagActive = false, diagPullWanted = false, diagSettingsWanted = false, diagLateWanted = false;
  // U-03: the stored record was written by a newer schema. This page reads it,
  // never writes it, and says so on screen instead of downgrading it silently.
  var readOnlyNewer = false;
  var mutatedBeforeHydrate = false;
  var deferredPersist = false;  // a write parked until hydration lands
  var storageOK = (function(){
    try{ localStorage.setItem('study.probe', '1'); localStorage.removeItem('study.probe'); return true; }
    catch(e){ return false; }
  })();
  // DI-7: a diagnostics run killed mid-flight leaves its localStorage
  // snapshot in a marker; the next boot puts the keys back before the
  // mirror is read, instead of booting from fixture leftovers.
  if(storageOK){
    try{
      var diagLockRaw = localStorage.getItem('study.diagLock');
      if(diagLockRaw){
        localStorage.removeItem('study.diagLock');
        diagLsRestore(JSON.parse(diagLockRaw));
      }
    }catch(e){}
  }

  // U-05: what the last write did, and how many have failed in a row. A full
  // disk, a private-mode browser and an aborted transaction all used to end in
  // silence: the timer kept running, the screen kept painting, and the session
  // was gone when the tab closed, with nothing anywhere to suggest it.
  var saveHealth = 'ok';        // ok | degraded | failed
  var saveFailures = 0;
  var saveRetries = 0;
  var saveRetryTimer = null;
  var spaceWarned = false;
  var SAVE_BACKOFF = [1000, 5000, 30000, 60000, 60000, 60000, 60000, 60000, 60000, 60000];
  var SAVE_FAIL_MSG = 'التطبيق مش قادر يحفظ دلوقتي. اعمل نسخة احتياطية قبل ما تقفل.';
  var SAVE_SPACE_MSG = 'مساحة الجهاز قربت تخلص. اعمل نسخة احتياطية.';


  // The open answered after the timeout: read what is stored, union it with
  // what this tab already has in memory, write the union once, and only then
  // let writes through.
  function lateReopen(){
    if(diagActive){ diagLateWanted = true; return; }
    hydrateState().then(function(res){
      // S1.3: merge against the store as it is now, not as it was when the
      // read started; edits made during the read are part of the union.
      var mine = store;
      STORAGE.state.dbState = 'open';
      // D-06: the open landed, but the read behind it may not have. Calling this
      // a healthy state on a failed read is what turned a slow database into a
      // lost session, silently. The banner says so and the write stays parked.
      if(!res || res.source === 'failed' || (!res.state && res.source !== 'empty')){
        saveHealth = 'degraded';
        paintSaveWarning(SAVE_FAIL_MSG);
        return;
      }
      var disk = res.state || STORAGE.emptyState();
      var onDiskMap = stampMapOf(res.diskState || disk);
      // D05: another tab replaced the history while this open was late.
      // Union-merging the boot mirror would resurrect it; adopt disk.
      var epochMoved = !res.fallbackEpochAhead && bootEpoch !== null && loadedEpoch > bootEpoch;
      var merged;
      if(epochMoved){
        tombstones = Object.create(null); tombRemoved = Object.create(null);
        absorbTomb(tombStored);
        merged = applyTombstones(disk);
        pendingClosedList = []; pendingClosed = null;
      }else{
        merged = mergeStates(mine || STORAGE.emptyState(), disk);
        mergePendingClosed(merged);   // DI-1
      }
      store = merged; mem = merged; state = merged;
      lastWritten = onDiskMap;
      replaceEpoch = Math.max(replaceEpoch, loadedEpoch);
      hydrated = true;
      rev++; accCacheClear();
      if(pendingState) pendingState = merged;
      if(epochMoved){ mirrorWrite(merged); if(!sheetOpen()) refreshScreen(); return; }
      // DI-5/DI-14: the union lands as a delta against the disk map, not an
      // epoch-bumping replace. Only a fallback epoch ahead replaces.
      if(res.fallbackEpochAhead) replaceNextWrite = { state: merged };
      var seq = ++writeSeq;
      var ackIds = pendingClosedIdsIn(merged);
      persistNow(merged).then(function(r){ noteWriteResult(r, merged, seq, ackIds); storeEmit(); },
        function(){ noteWriteResult({ ok: false, code: 'abort' }, merged, seq, ackIds); });
      if(!sheetOpen()) refreshScreen();
    }).catch(function(){
      saveHealth = 'degraded';
      paintSaveWarning(SAVE_FAIL_MSG);
    });
  }

  // DI-3: equal stamps with different content converge deterministically —
  // the lexicographically larger canonical JSON wins on every tab, whichever
  // side it arrived from. (Live-copy-wins-a-tie diverged by tab.)
  function tieWins(incoming, existing){
    if(!existing) return true;
    try{ return JSON.stringify(incoming) > JSON.stringify(existing); }catch(e){ return false; }
  }
  // Union of two states, by record id. Used by the late open, by cross-tab
  // pulls and by every write, so no copy can ever drop a record the other copy
  // had. Ids removed in this session stay removed (tombstones).
  //
  // v18: a collision is settled by the record's own `upd` stamp — the copy
  // written last wins, whatever the change was. v17 settled it by "the later
  // end wins", which is a length test, not a recency test: shortening a
  // session or renaming a subject produced a live copy that lost to the stored
  // one, so the edit never reached the database. `archived` is a normal field
  // here now; it used to be the one special case, and that special case is what
  // let a rename be reverted while an archive stuck.
  function mergeStates(a, b, clearedAt){
    a = a || STORAGE.emptyState(); b = b || STORAGE.emptyState();
    var out = { v: SCHEMA, subjects: [], sessions: [], breaks: [], lessons: [], exams: [], active: null, clearedAt: 0 };
    var byId = Object.create(null), i, r, prev;
    for(i = 0; i < b.subjects.length; i++){
      r = b.subjects[i];
      if(!r || !r.id || tombstones[r.id]) continue;
      byId[r.id] = r;
    }
    for(i = 0; i < a.subjects.length; i++){
      r = a.subjects[i];
      if(!r || !r.id || tombstones[r.id]) continue;
      prev = byId[r.id];
      if(!prev || (r.upd || 0) > (prev.upd || 0) ||
         ((r.upd || 0) === (prev.upd || 0) && tieWins(r, prev))) byId[r.id] = r;
    }
    for(var k in byId) out.subjects.push(byId[k]);
    out.sessions = mergeRecords(a.sessions, b.sessions);
    out.breaks = mergeRecords(a.breaks, b.breaks);
    out.lessons = mergeLessonLists(a.lessons, b.lessons);
    out.exams = mergeExamLists(a.exams, b.exams);   // F1: same upd rule, tombstones honoured
    var aa = a.active, bb = b.active;
    // C01: the active timer carries its own last-write stamp (upd), so a note
    // or target edited in another tab wins by when it was edited, not by when
    // the timer started. An unstamped timer (written by an older build) falls
    // back to its start, which keeps the old clear-sticks behaviour.
    function actStamp(x){ return x ? STORAGE.numStamp(x.upd, x.s || 0) : 0; }
    if(aa && bb) out.active = actStamp(bb) > actStamp(aa) ? bb
      : (actStamp(bb) === actStamp(aa) && tieWins(bb, aa) ? bb : aa);   // DI-15: deterministic winner
    else out.active = aa || bb || null;
    // v16.1: a cleared timer stays cleared. v18: the fact lives in the data —
    // `clearedAt` is part of the persisted state, so a second tab that still
    // holds the timer in memory reads the same answer this page does instead of
    // relying on a per-page variable and a three-second window. The page-level
    // stamp is still accepted as a third source so the tab that did the clearing
    // is right even before its own write lands.
    var clr = Math.max(STORAGE.numStamp(a.clearedAt, 0), STORAGE.numStamp(b.clearedAt, 0), STORAGE.numStamp(clearedAt, 0));
    out.clearedAt = clr;
    if(out.active && clr && actStamp(out.active) <= clr) out.active = null;
    return out;
  }
  function mergeRecords(x, y){
    var map = Object.create(null), order = [], i, r, prev;
    x = x || []; y = y || [];
    for(i = 0; i < x.length; i++){ r = x[i]; if(!r || !r.id || tombstones[r.id]) continue; map[r.id] = r; order.push(r.id); }
    for(i = 0; i < y.length; i++){
      r = y[i];
      if(!r || !r.id || tombstones[r.id]) continue;
      prev = map[r.id];
      if(!prev){ map[r.id] = r; order.push(r.id); }
      // v18: last write wins, not longest write. v17 compared end times, so
      // shortening a session (the normal correction) lost to the stored copy
      // and every later edit to that record lost with it.
      else if(STORAGE.recStamp(r) > STORAGE.recStamp(prev) ||
              (STORAGE.recStamp(r) === STORAGE.recStamp(prev) && tieWins(r, prev))) map[r.id] = r;
    }
    var out = [];
    for(i = 0; i < order.length; i++) out.push(map[order[i]]);
    out.sort(function(p, q){ return p.s - q.s; });
    return out;
  }
  // A destructive change starts from what is actually stored, not from a copy
  // that may be a minute old. A read is cheap; a lost record is not.
  function reload(){
    if(STORAGE.state.dbState !== 'open' || !STORAGE.state.db){ return Promise.resolve(store || load()); }
    return loadAll().then(function(saved){
      if(!saved) return store || load();
      var merged = mergeStates(store || load(), saved, activeClearedAt);
      store = merged; mem = merged; state = merged; lastWritten = stampMapOf(saved); rev++; accCacheClear();
      if(pendingState) pendingState = merged;
      // D-02: same rule as storePull: the rollup was just replaced by loadAll().
      if(!allTimeFromRollup()) allTimeRebuild(merged);
      lastActiveS = (merged.active && merged.active.s) || 0;
      return merged;
    }).catch(function(){ return store || load(); });
  }

  // One name for what went wrong, so the caller can tell a full disk from a
  // browser that refused the write outright.
  function writeErrorCode(err){
    if(!err) return 'abort';
    if(err.name === 'QuotaExceededError' || err.code === 22) return 'quota';
    if(err.name === 'InvalidStateError' || err.name === 'NotFoundError') return 'blocked';
    return 'abort';
  }

  /* ---- U-08: the v2 store. Records live one per key, so a write costs the
     change and not the history. `lastWritten` is the stamp map of what this
     page knows is on disk; a write compares against it instead of reading the
     whole store back. ---- */
  var lastWritten = null;       // { subjects:{id:upd}, sessions:{id:stamp}, breaks:{id:stamp}, active:'', clearedAt:0 }
  var tombStored = null;        // the tombstone record as read from the store
  var epochStored = 0;          // the replace counter as read from the store
  var nextEpoch = 0;            // the value this replace wrote (R1.2)
  var lastWriteRecords = 0;     // how many records the last delta touched
  var V2_STORES = ['meta', 'subjects', 'sessions', 'breaks', 'rollup'];

  function stampOfRec(r){ return STORAGE.recStamp(r); }
  // F2: lessons persist as one meta record, so the delta diffs a signature
  // (count + a hash of every field) instead of per-record stamps; unchanged
  // lessons are not rewritten on every save.
  function lessonsSig(st){
    var list = (st && st.lessons) || [], h = 0, i;
    function mix(str){ str = String(str); for(var q = 0; q < str.length; q++) h = (h * 31 + str.charCodeAt(q)) % 2147483647; }
    for(i = 0; i < list.length; i++){
      var l = list[i];
      mix(l.id + ':' + l.sid + ':' + l.title + ':' + l.status + ':' + l.ord + ':' +
        (l.createdAt || 0) + ':' + (l.upd || 0) + ':' + (l.doneAt || 0) + ':' +
        (l.revStep || 0) + ':' + (l.revDue || 0) + ':' + (l.revLast || 0) + ';');   // F3: scheduling is data too
    }
    return list.length + '|' + h;
  }
  // F1: exams persist as one meta record too, signature-diffed like lessons.
  function examsSig(st){
    var list = (st && st.exams) || [], h = 0, i;
    function mix(str){ str = String(str); for(var q = 0; q < str.length; q++) h = (h * 31 + str.charCodeAt(q)) % 2147483647; }
    for(i = 0; i < list.length; i++){
      var e = list[i];
      mix(e.id + ':' + e.sid + ':' + e.date + ':' + (e.title || '') + ':' +
        (e.targetMins || 0) + ':' + (e.planStart || 0) + ':' +
        (e.createdAt || 0) + ':' + (e.upd || 0) + ';');
    }
    return list.length + '|' + h;
  }
  function stampMapOf(st){
    var map = { subjects: Object.create(null), sessions: Object.create(null), breaks: Object.create(null), lessons: '0|0', exams: '0|0', active: '', clearedAt: 0, counts: { subjects: 0, sessions: 0, breaks: 0, lessons: 0, exams: 0 } };
    if(!st) return map;
    var i;
    for(i = 0; i < st.subjects.length; i++) map.subjects[st.subjects[i].id] = st.subjects[i].upd || 0;
    for(i = 0; i < st.sessions.length; i++) map.sessions[st.sessions[i].id] = stampOfRec(st.sessions[i]);
    for(i = 0; i < st.breaks.length; i++) map.breaks[st.breaks[i].id] = stampOfRec(st.breaks[i]);
    map.counts.subjects = st.subjects.length;
    map.counts.sessions = st.sessions.length;
    map.counts.breaks = st.breaks.length;
    map.counts.lessons = (st.lessons || []).length;
    map.lessons = lessonsSig(st);
    map.counts.exams = (st.exams || []).length;
    map.exams = examsSig(st);
    // C01: reaching the target is part of the running record. Without it here
    // the write that stores it looked like "nothing changed", so the target rang
    // again after a reload.
    map.active = st.active ? (st.active.type + ':' + st.active.s + ':' + (st.active.sid || '') + ':' + (st.active.target || 0) + ':' + (st.active.targetHit ? 1 : 0) + ':' + (st.active.note || '') + ':' + (st.active.lid || '') + ':' + (st.active.rev || 0) + ':' + (st.active.upd || 0) + ':' + (st.active.rlid || '') + ':' + (st.active.rnote || '') + ':' + (st.active.rtarget || 0) + ':' + (st.active.rrev || 0)) : '';   // ST-7: resume stash is part of the record
    map.clearedAt = STORAGE.numStamp(st.clearedAt, 0);
    return map;
  }
  function activeSig(st){
    var a = st && st.active;
    return a ? (a.type + ':' + a.s + ':' + (a.sid || '') + ':' + (a.target || 0) + ':' + (a.targetHit ? 1 : 0) + ':' + (a.note || '') + ':' + (a.lid || '') + ':' + (a.rev || 0) + ':' + (a.upd || 0) + ':' + (a.rlid || '') + ':' + (a.rnote || '') + ':' + (a.rtarget || 0) + ':' + (a.rrev || 0)) : '';   // ST-7
  }

  // Every store, one read transaction, no normalisation: the app wrote these
  // records itself, through the same validator. U-12 puts a cheap per-record
  // check on top of this.
  // U-12: a record the app wrote itself needs six checks, not a full rebuild.
  // This is a strict subset of what STORAGE.normalize() enforces, so nothing that the
  // full validator would keep is thrown away here.
  var bootRejects = 0;
  function isValidRecord(r, allowNullSid){
    if(!r || typeof r !== 'object') return false;
    if(typeof r.id !== 'string' || !r.id) return false;
    if(!(r.sid === null || typeof r.sid === 'string') && !allowNullSid) return false;
    if(r.sid === null && !allowNullSid) return false;
    if(typeof r.s !== 'number' || !isFinite(r.s)) return false;
    if(typeof r.e !== 'number' || !isFinite(r.e)) return false;
    if(!(r.e > r.s)) return false;
    if(r.e - r.s > MAX_KEEP) return false;
    return true;
  }
  function filterRecords(list, allowNullSid){
    var out = [];
    for(var i = 0; i < list.length; i++){
      if(isValidRecord(list[i], allowNullSid)) out.push(list[i]);
      else bootRejects++;
    }
    return out;
  }
  // A05: does the database already hold records? Asked of the stores that a
  // migration would erase, never of the header that may be missing.
  function countStores(){
    return STORAGE.idbOpen().then(function(d){
      if(!d) return null;
      return new Promise(function(res){
        var o = {};
        try{
          var tx = d.transaction(['subjects', 'sessions', 'breaks'], 'readonly');
          ['subjects', 'sessions', 'breaks'].forEach(function(n){
            var c = tx.objectStore(n).count();
            c.onsuccess = function(){ o[n] = c.result; };
          });
          tx.oncomplete = function(){ res(o); };
          tx.onerror = tx.onabort = function(){ res(null); };
        }catch(e){ res(null); }
      });
    });
  }
  var quarantineReported = false;
  function loadAll(){
    return STORAGE.idbOpen().then(function(d){
      if(!d) return null;
      return new Promise(function(res){
        var out = STORAGE.emptyState();
        // D13: collect into locals; publish globals only oncomplete, so a
        // failed/aborted read cannot replace rollup/tomb/epoch under an
        // in-flight delta.
        var locRollup = null, locFirst = '9999-12-31', locLast = '0000-00-00';
        var locTomb = null, locEpoch = 0, locStoredV = 0, locSchemaV = 0, locRollupAt = 0;
        try{
          var tx = d.transaction(V2_STORES, 'readonly');
          var mq = tx.objectStore('meta').get(STATE_KEY);
          var tq = tx.objectStore('meta').get('tomb');
          var eq = tx.objectStore('meta').get('epoch');
          var rq = tx.objectStore('rollup').getAll();
          var rs = tx.objectStore('meta').get('rollup');
          var sq = tx.objectStore('subjects').getAll();
          var se = tx.objectStore('sessions').getAll();
          var br = tx.objectStore('breaks').getAll();
          // F2: lessons live in one meta record (no DB_VERSION bump, so an
          // old tab still opens the database and goes read-only by schema).
          var lq = tx.objectStore('meta').get('lessons');
          var eq2 = tx.objectStore('meta').get('exams');   // F1: same meta-record pattern
          mq.onsuccess = function(){
            var m = mq.result;
            if(m && typeof m === 'object'){
              locSchemaV = (typeof m.v === 'number') ? m.v : 0;
              out.active = m.active || null;
              out.clearedAt = STORAGE.numStamp(m.clearedAt, 0);
            }
          };
          rs.onsuccess = function(){ locStoredV = (rs.result && rs.result.v) || 0; locRollupAt = (rs.result && rs.result.updatedAt) || 0; };
          tq.onsuccess = function(){ locTomb = tq.result || null; };
          eq.onsuccess = function(){ locEpoch = (eq.result && eq.result.n) || 0; };
          rq.onsuccess = function(){
            var rows = rq.result || [];
            locRollup = emptyRollup();
            for(var i = 0; i < rows.length; i++){
              var row = rows[i];
              if(!row || !row.k) continue;
              // R-01: a day key that is not a date describes no day. The defect
              // this release fixes wrote one per subject record ('NaN-NaN-NaN');
              // it is ignored here so an existing store heals on the next boot.
              if(!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(row.k)) continue;
              var day = { studyMs: row.studyMs || 0, brkMs: row.brkMs || 0, byHour: row.byHour || zeros24(), brkByHour: row.brkByHour || zeros24(), bySubj: cloneMap(row.bySubj || {}), sessBySubj: cloneMap(row.sessBySubj || {}), brkBySubj: cloneMap(row.brkBySubj || {}), brkSessBySubj: cloneMap(row.brkSessBySubj || {}), sessions: row.sessions || 0, breaks: row.breaks || 0, startedSessions: row.startedSessions || 0, startedBreaks: row.startedBreaks || 0, longest: row.longest || 0, longestFull: row.longestFull || 0, longestBreak: row.longestBreak || 0, longestBreakFull: row.longestBreakFull || 0 };
              locRollup.days[row.k] = day;
            }
            for(var fk in locRollup.days){ if(fk < locFirst) locFirst = fk; if(fk > locLast) locLast = fk; }
          };
          sq.onsuccess = function(){ out.subjects = sq.result || []; };
          se.onsuccess = function(){ out.sessions = se.result || []; };
          br.onsuccess = function(){ out.breaks = br.result || []; };
          lq.onsuccess = function(){
            var lr = lq.result;
            out.lessons = (lr && Array.isArray(lr.items)) ? lr.items : [];
          };
          eq2.onsuccess = function(){
            var er = eq2.result;
            out.exams = (er && Array.isArray(er.items)) ? er.items : [];
          };
          tx.oncomplete = function(){
            if(locSchemaV > SCHEMA){
              // A newer build wrote this store. This tab goes read-only;
              // it must not quarantine unknown records or downgrade meta.
              readOnlyNewer = true;
              res(null);
              return;
            }
            rollupState = locRollup; rollupFirst = locFirst; rollupLast = locLast;
            rollupNeedsRebuild = locStoredV < ROLLUP_V;   // DI-10
            rollupStoredV = locStoredV; tombStored = locTomb; epochStored = locEpoch;
            // A03: the deletes another tab made arrive before the records do.
            loadedEpoch = epochStored || 0;
            absorbTomb(tombStored);
            applyTombstones(out);
            // U-12: the records were written by this app, through this
            // validator, so boot checks each one cheaply instead of rebuilding
            // the whole history.
            // S1.6: stored subjects/active are validated to normalize()
            // equivalence, and rejected records are quarantined (deleted
            // from the store, once, with a visible note) instead of being
            // re-rejected silently on every boot.
            var nowMs = Date.now(), quarantine = [];
            var cleanSubjects = [];
            out.subjects.forEach(function(x, ix){
              if(!x || typeof x.id !== 'string' || !x.id || typeof x.name !== 'string' || !x.name.trim()){
                if(x && typeof x.id === 'string' && x.id) quarantine.push(['subjects', x.id]);
                return;
              }
              cleanSubjects.push({
                id: x.id, name: x.name.trim().slice(0, 24),
                color: STORAGE.cleanColor(x.color) || STORAGE.cleanColor(COLORS[ix % COLORS.length]) || '#d2ae62',
                goal: STORAGE.numOrNull(x.goal, 1, 1440),
                weeklyGoal: STORAGE.numOrNull(x.weeklyGoal, 1, 10080),
                archived: x.archived === true,
                upd: Math.min(STORAGE.numStamp(x.upd, 0), nowMs)
              });
            });
            // LE-5: a stored «مادة قديمة» row is canonicalised and deduped,
            // so lessons/exams normalise against the same subject set.
            var seenSubj = Object.create(null), dedupSubjects = [];
            cleanSubjects.forEach(function(x){
              if(seenSubj[x.id]) return;
              seenSubj[x.id] = 1;
              if(x.id === OLD_SID) x = { id: OLD_SID, name: 'مادة قديمة', color: '#8b8778',
                goal: null, weeklyGoal: null, archived: true, upd: 0 };
              dedupSubjects.push(x);
            });
            out.subjects = dedupSubjects;
            function cleanStored(list, allowNullSid, storeName){
              var kept = [];
              list.forEach(function(r){
                if(!isValidRecord(r, allowNullSid)){ if(r && typeof r.id === 'string' && r.id) quarantine.push([storeName, r.id]); return; }
                var rec = { id: r.id, sid: r.sid, s: Math.round(r.s), e: Math.round(r.e),
                  upd: Math.min(STORAGE.numStamp(r.upd, r.e), nowMs) };
                if(typeof r.note === 'string' && r.note.trim()) rec.note = r.note.trim().slice(0, 40);
                if(storeName === 'sessions' && typeof r.lid === 'string' && r.lid && r.lid.length <= 24) rec.lid = r.lid;
                kept.push(rec);
              });
              return kept;
            }
            out.sessions = cleanStored(out.sessions, false, 'sessions');
            out.breaks = cleanStored(out.breaks, true, 'breaks');
            // F2: stored lessons are validated to normalize() equivalence
            // through the normaliser itself, against the cleaned subjects;
            // a lesson whose subject is gone or is «مادة قديمة» is dropped.
            var normLessons = STORAGE.normalizeState({ v: SCHEMA, subjects: out.subjects,
              sessions: [], breaks: [], lessons: out.lessons || [], exams: out.exams || [],
              active: null, clearedAt: 0 });
            out.lessons = normLessons ? (normLessons.lessons || []) : [];
            out.exams = normLessons ? (normLessons.exams || []) : [];   // F1: same gate
            if(out.active){
              var aa = out.active, activeOk = aa && typeof aa === 'object' &&
                (aa.type === 'study' || aa.type === 'break') &&
                typeof aa.s === 'number' && isFinite(aa.s) && aa.s > 946684800000 &&
                (aa.sid === null || aa.sid === undefined || typeof aa.sid === 'string');
              if(!activeOk){ out.active = null; quarantine.push(['meta-active', null]); }
              // Cloud D-01: a timer starting in the future means the device
              // clock moved backwards, not corruption. Keep it untouched and
              // say so; quarantining it deleted the sitting permanently.
              else if(aa.s > nowMs + 60000){
                try{ showToast('ساعة الجهاز شكلها متأخرة عن بداية المؤقّت — المؤقّت محفوظ زي ما هو، ظبّط الساعة'); }catch(e){}
                var cleanFuture = { type: aa.type, sid: aa.sid || null, s: Math.round(aa.s) };
                if(typeof aa.note === 'string' && aa.note.trim()) cleanFuture.note = aa.note.trim().slice(0, 40);
                var tgF = STORAGE.numOrNull(aa.target, 1, 600);
                if(tgF) cleanFuture.target = tgF;
                if(aa.targetHit === true) cleanFuture.targetHit = true;
                var auF = STORAGE.numStamp(aa.upd, 0); if(auF) cleanFuture.upd = auF;
                if(aa.type === 'study' && typeof aa.lid === 'string' && aa.lid && aa.lid.length <= 24) cleanFuture.lid = aa.lid;
                if(aa.type === 'study' && cleanFuture.lid && aa.rev === 1) cleanFuture.rev = 1;
                if(aa.type === 'break'){
                  if(typeof aa.rlid === 'string' && aa.rlid && aa.rlid.length <= 24) cleanFuture.rlid = aa.rlid;
                  if(typeof aa.rnote === 'string' && aa.rnote.trim()) cleanFuture.rnote = aa.rnote.trim().slice(0, 40);
                  var rtgF = STORAGE.numOrNull(aa.rtarget, 1, 600);
                  if(rtgF) cleanFuture.rtarget = rtgF;
                  if(cleanFuture.rlid && aa.rrev === 1) cleanFuture.rrev = 1;
                }
                if(typeof aa.iid === 'string' && aa.iid && aa.iid.length <= 24) cleanFuture.iid = aa.iid;
                else cleanFuture.iid = ('l' + Math.round(aa.s).toString(36) + (aa.sid || '')).slice(0, 24);
                out.active = cleanFuture;
              }
              else{
                var cleanActive = { type: aa.type, sid: aa.sid || null, s: Math.round(aa.s) };
                if(typeof aa.note === 'string' && aa.note.trim()) cleanActive.note = aa.note.trim().slice(0, 40);
                var tg2 = STORAGE.numOrNull(aa.target, 1, 600);
                if(tg2) cleanActive.target = tg2;
                if(aa.targetHit === true) cleanActive.targetHit = true;
                var au = STORAGE.numStamp(aa.upd, 0); if(au) cleanActive.upd = Math.min(au, nowMs);
                if(aa.type === 'study' && typeof aa.lid === 'string' && aa.lid && aa.lid.length <= 24) cleanActive.lid = aa.lid;
                if(aa.type === 'study' && cleanActive.lid && aa.rev === 1) cleanActive.rev = 1;   // F3: review marker survives reload
                // LE-2: the marking instant survives reload with the marker.
                if(cleanActive.rev === 1 && typeof aa.revAt === 'number' && isFinite(aa.revAt) &&
                   Math.floor(aa.revAt) === aa.revAt && aa.revAt >= cleanActive.s && aa.revAt <= nowMs + 60000)
                  cleanActive.revAt = Math.min(aa.revAt, nowMs);
                // ST-7: a break carries the study context it interrupted, so
                // resume after a reload restores lesson/note/target too.
                if(aa.type === 'break'){
                  if(typeof aa.rlid === 'string' && aa.rlid && aa.rlid.length <= 24) cleanActive.rlid = aa.rlid;
                  if(typeof aa.rnote === 'string' && aa.rnote.trim()) cleanActive.rnote = aa.rnote.trim().slice(0, 40);
                  var rtg = STORAGE.numOrNull(aa.rtarget, 1, 600);
                  if(rtg) cleanActive.rtarget = rtg;
                  if(cleanActive.rlid && aa.rrev === 1) cleanActive.rrev = 1;
                }
                if(typeof aa.iid === 'string' && aa.iid && aa.iid.length <= 24) cleanActive.iid = aa.iid;   // DI-15
                else cleanActive.iid = ('l' + Math.round(aa.s).toString(36) + (aa.sid || '')).slice(0, 24);
                out.active = cleanActive;
              }
            }
            if(out.clearedAt > nowMs) out.clearedAt = nowMs;
            var rejected = quarantine.length;
            if(rejected > 0 && !quarantineReported){
              quarantineReported = true;
              pushError('load', rejected + ' stored records could not be read and were quarantined', 'loadAll');
              try{ showToast('فيه سجلات تالفة اتشالت من التخزين عشان متبوّظش حساباتك'); }catch(e){}
              var qList = quarantine.slice(), qCleared = out.clearedAt;
              queuedWrite(function(){
                return Promise.all(qList.map(function(q){
                  if(q[0] === 'meta-active') return STORAGE.dbPut('meta', { v: SCHEMA, active: null, clearedAt: qCleared }, STATE_KEY);
                  return STORAGE.dbDelete(q[0], q[1]);
                }));
              }).catch(function(){});
            }
            out.sessions.sort(function(a, b){ return a.s - b.s; });
            out.breaks.sort(function(a, b){ return a.s - b.s; });
            // the stamp says how fresh the days are; without it every boot
            // would decide the rollup was behind and rebuild it. It is read
            // here, after the transaction finished: a request's result cannot
            // be read before its own success event, and real browsers throw.
            if(rollupState) rollupState.updatedAt = locRollupAt;
            res(out);
          };
          tx.onerror = function(){ res(null); };
          tx.onabort = function(){ res(null); };
        }catch(e){ res(null); }
      });
    });
  }

  function cloneAggOne(t){
    if(!t) return t;
    return { ms: t.ms, count: t.count, startedCount: t.startedCount, longest: t.longest,
      longestFull: t.longestFull, byDay: cloneMap(t.byDay || {}), byHour: (t.byHour || []).slice(),
      bySubj: cloneMap(t.bySubj || {}), subjCount: cloneMap(t.subjCount || {}),
      startedSubjCount: cloneMap(t.startedSubjCount || {}), items: t.items,
      streakDays: (t.streakDays || []).slice(), dayCount: t.dayCount || 0 };
  }
  function cloneAllTime(a){ return a ? { study: cloneAggOne(a.study), breaks: cloneAggOne(a.breaks) } : a; }
  // Replace everything. Used by the migration, by an import and by a restore,
  // which are the only three moments where the whole state changes at once.
  function writeAll(st, metaExtra, opts){
    return STORAGE.idbOpen().then(function(d){
      if(!d) return { ok: false, code: 'unavailable', records: 0 };
      return new Promise(function(res){
        var settled = false;
        function finish(o){ if(!settled){ settled = true; res(o); } }
        var n = 0, tx = null, epochRefused = false;
        var prevRollup0 = rollupState, prevFirst0 = rollupFirst, prevLast0 = rollupLast, prevAll0 = cloneAllTime(allTimeAgg);
        function rollback0(){ rollupState = prevRollup0; rollupFirst = prevFirst0; rollupLast = prevLast0; allTimeAgg = prevAll0; }
        try{
          tx = d.transaction(V2_STORES, 'readwrite');
          var subj = tx.objectStore('subjects'), sess = tx.objectStore('sessions'), brk = tx.objectStore('breaks'), meta = tx.objectStore('meta');
          subj.clear(); sess.clear(); brk.clear();
          var i;
          for(i = 0; i < st.subjects.length; i++){ STORAGE.state.dbPutCalls++; subj.put(st.subjects[i]); n++; }
          for(i = 0; i < st.sessions.length; i++){ STORAGE.state.dbPutCalls++; sess.put(st.sessions[i]); n++; }
          for(i = 0; i < st.breaks.length; i++){ STORAGE.state.dbPutCalls++; brk.put(st.breaks[i]); n++; }
          var m = { v: SCHEMA, active: st.active || null, clearedAt: STORAGE.numStamp(st.clearedAt, 0) };
          if(metaExtra) for(var k in metaExtra) if(Object.prototype.hasOwnProperty.call(metaExtra, k)) m[k] = metaExtra[k];
          meta.put(m, STATE_KEY);
          // F2: the lessons record rides the same transaction as the records.
          meta.put({ v: 1, items: st.lessons || [] }, 'lessons');
          meta.put({ v: 1, items: st.exams || [] }, 'exams');   // F1: same transaction
          // A03: a replace resets the tombstones (the state that arrives is the
          // whole truth) and moves the epoch, so a tab still holding the old
          // history replaces instead of merging it back.
          nextEpoch = 0;
          // S1.3: merge the stored tombstones inside this transaction, like
          // the epoch below. Writing only this tab's map erased another tab's
          // deletes. Ids the incoming state deliberately carries win (a
          // restore/import is the truth for its own records), and a replace
          // that reset tombstones on purpose skips the merge.
          var tombSeqAt = tombSeq, tombRemovedAt = Object.keys(tombRemoved), mergedTomb = null;
          if(opts && opts.resetTomb){
            // A replace makes every prior tombstone obsolete. Writing this
            // tab's old map here would delete imported/restored records that
            // happen to reuse a previously deleted id on the next read.
            mergedTomb = { v: 1, ids: Object.create(null) };
            meta.put(mergedTomb, 'tomb');
          }else{
            var present = Object.create(null), pi;
            for(pi = 0; pi < st.subjects.length; pi++) present[st.subjects[pi].id] = 1;
            for(pi = 0; pi < st.sessions.length; pi++) present[st.sessions[pi].id] = 1;
            for(pi = 0; pi < st.breaks.length; pi++) present[st.breaks[pi].id] = 1;
            var stLessons = st.lessons || [];
            for(pi = 0; pi < stLessons.length; pi++) present[stLessons[pi].id] = 1;
            var stExams = st.exams || [];
            for(pi = 0; pi < stExams.length; pi++) present[stExams[pi].id] = 1;
            var tgReq = meta.get('tomb');
            tgReq.onsuccess = function(){
              // Tomb diff: start from stored, add only deletes new since
              // tombBase, honour undos and present records. Rewriting the
              // whole local map resurrected tombstones another tab undid.
              var cur = (tgReq.result && tgReq.result.ids) || {}, mine = Object.create(null), kk;   // DI-11
              for(kk in cur) mine[kk] = cur[kk];
              for(kk in tombstones) if(!(kk in tombBase)) mine[kk] = tombstones[kk];
              for(kk in tombRemoved) delete mine[kk];
              for(kk in mine) if(present[kk]) delete mine[kk];
              mergedTomb = { v: 1, ids: mine };
              meta.put(mergedTomb, 'tomb');
            };
            tgReq.onerror = function(){ mergedTomb = tombRecord(); meta.put(mergedTomb, 'tomb'); };
          }
          // R1.2: the counter only ever moves forward. A fresh tab that never
          // read the stored value used to write 1 over a stored 5, and a tab
          // that knew 5 then merged the old history back instead of replacing.
          // R1.2: read the stored counter inside this same transaction, so the
          // new value is above what is on disk even for a tab that never read it.
          var epReq = meta.get('epoch');
          epReq.onsuccess = function(){
            var cur = (epReq.result && epReq.result.n) || 0;
            if(opts && typeof opts.expectEpoch === 'number' && cur > opts.expectEpoch){
              epochRefused = true;
              try{ tx.abort(); }catch(e){}
              return;
            }
            var nv = Math.max(replaceEpoch, loadedEpoch, epochStored, cur, 0) + 1;
            meta.put({ v: 1, n: nv }, 'epoch');
            nextEpoch = nv;
          };
          // D-01: rollupRebuild() rewrites the two globals below before it
          // returns, and allTimeFromRollup() replaces allTimeAgg, so what the
          // call is about to overwrite is captured first and put back when the
          // transaction does not commit.
          var prevRollup = rollupState, prevFirst = rollupFirst, prevLast = rollupLast, prevAll = allTimeAgg;
          // U-11: the rollup describes exactly these records, so it is written
          // in the same transaction as they are.
          var ru = rollupRebuild(st);
          var roll = tx.objectStore('rollup');
          roll.clear();
          for(var dk in ru.days){
            var day = ru.days[dk];
            var row = rollupRow(dk, day);
            roll.put(row);
          }
          meta.put({ v: ROLLUP_V, updatedAt: ru.updatedAt }, 'rollup');
          // D-02: the running totals are rebuilt when the rollup is replaced, never
          // before it. Calling this above read the rollup this write is replacing,
          // so an import or a restore left the all-time figures on the old data.
          tx.oncomplete = function(){ rollupNeedsRebuild = false; rollupStoredV = ROLLUP_V; replaceEpoch = Math.max(replaceEpoch, loadedEpoch, epochStored, nextEpoch, 0); epochStored = replaceEpoch;
            if(mergedTomb) absorbTomb(mergedTomb);
            for(var ti = 0; ti < tombRemovedAt.length; ti++) if(!tombstones[tombRemovedAt[ti]]) delete tombRemoved[tombRemovedAt[ti]];
            if(tombSeq === tombSeqAt) tombDirty = false; rollupState = ru; if(!allTimeFromRollup()) allTimeRebuild(st); lastWriteRecords = n; finish({ ok: true, records: n }); };
          // D-01: one rollback, and finish() always runs. The old handler called
          // a function that reads writeDelta's `next` and `touched`, which do not
          // exist here: the throw left this promise unsettled for ever.
          function rollback(){ rollupState = prevRollup; rollupFirst = prevFirst; rollupLast = prevLast; allTimeAgg = prevAll; }
          tx.onerror = function(){ try{ rollback(); }catch(e){} finish({ ok: false, code: epochRefused ? 'epoch' : writeErrorCode(tx.error), records: 0 }); };
          tx.onabort = function(){ try{ rollback(); }catch(e){} finish({ ok: false, code: epochRefused ? 'epoch' : writeErrorCode(tx.error), records: 0 }); };
        }catch(e){
          // D03: a synchronous throw after requests were issued must abort,
          // or the issued half commits while we report failure.
          var aborted = false;
          if(tx){ try{ tx.abort(); aborted = true; }catch(e2){} }
          try{ rollback0(); }catch(e3){}
          if(aborted && tx){ tx.onabort = function(){ finish({ ok: false, code: 'abort', records: 0 }); };
            setTimeout(function(){ finish({ ok: false, code: 'abort', records: 0 }); }, 2000); }
          else finish({ ok: false, code: tx ? 'unknown' : 'blocked', records: 0 });
        }
      });
    });
  }

  // The delta. Three sets by id against the stamp map of what is on disk, one
  // transaction over the four stores, and `lastWritten` only moves on success.
  function writeDelta(prev, next){
    if(!next) return Promise.resolve({ ok: true, records: 0 });
    var prevMap = prev || stampMapOf(STORAGE.emptyState());
    if(!prevMap.counts) prevMap = stampMapOf(STORAGE.emptyState());
    var writes = [], dels = [], i;
    var added = { subjects: 0, sessions: 0, breaks: 0 };
    // One pass over what is in memory. A removal is only looked for when the
    // arithmetic says one must exist, because the scan for it is the expensive
    // half and deletes are rare.
    function diffKind(kind, list, isSubj){
      var m = prevMap[kind], j, rec, st, was;
      // The stamp is read inline rather than through STORAGE.recStamp(): this loop runs
      // over every record on every write, so two function calls per record is
      // the difference between a 15 ms write and a 35 ms one at 82,000 records.
      for(j = 0; j < list.length; j++){
        rec = list[j];
        st = isSubj ? (rec.upd || 0) : (rec.upd || rec.e || 0);
        was = m[rec.id];
        if(was !== st){ writes.push([kind, rec, st]); if(was === undefined) added[kind]++; }
      }
      var gone = prevMap.counts[kind] - (list.length - added[kind]);
      if(gone > 0){
        var seen = Object.create(null);
        for(var k = 0; k < list.length; k++) seen[list[k].id] = 1;
        var keys = Object.keys(m);
        for(var q = 0; q < keys.length; q++) if(!seen[keys[q]]) dels.push([kind, keys[q]]);
      }
    }
    diffKind('subjects', next.subjects, true);
    diffKind('sessions', next.sessions, false);
    diffKind('breaks', next.breaks, false);
    var act = activeSig(next);
    var metaChanged = (act !== prevMap.active) || (STORAGE.numStamp(next.clearedAt, 0) !== prevMap.clearedAt);
    // F2: signature-diffed; a prevMap from before lessons existed has no
    // signature, which reads as changed and writes the record once.
    var lessonsChanged = lessonsSig(next) !== prevMap.lessons;
    var mergedLessons = null;
    var examsChanged = examsSig(next) !== prevMap.exams;   // F1: same rule
    var mergedExams = null;
    // A03: a delete made since the last write is a write of its own.
    var tombChanged = tombDirty, tombSeqAt = tombSeq, tombRemovedAt = Object.keys(tombRemoved);
    var count = writes.length + dels.length + (metaChanged ? 1 : 0) + (lessonsChanged ? 1 : 0) + (examsChanged ? 1 : 0);
    if(!count && !tombChanged){ lastWriteRecords = 0; return Promise.resolve({ ok: true, records: 0 }); }
    // U-11: which days this write touches, and what they looked like before it.
    var touched = Object.create(null);
    function snapshotDay(k){
      if(k in touched) return;
      var d = rollupState && rollupState.days[k];
      touched[k] = d ? { studyMs: d.studyMs, brkMs: d.brkMs, byHour: d.byHour.slice(), brkByHour: (d.brkByHour || zeros24()).slice(), bySubj: cloneMap(d.bySubj), sessBySubj: cloneMap(d.sessBySubj || {}), brkBySubj: cloneMap(d.brkBySubj || {}), brkSessBySubj: cloneMap(d.brkSessBySubj || {}), sessions: d.sessions, breaks: d.breaks, startedSessions: d.startedSessions || 0, startedBreaks: d.startedBreaks || 0, longest: d.longest, longestFull: d.longestFull, longestBreak: d.longestBreak || 0, longestBreakFull: d.longestBreakFull || 0 } : null;
    }
    // R-01: `writes` is keyed by store name ('sessions', 'breaks', 'subjects'),
    // while the two aggregate functions below take a record kind and test for
    // the singular 'break'. Passing the store name sent every break down the
    // study branch, and passed subject records - which have no s/e at all -
    // through dayKeysOf, which invented a 'NaN-NaN-NaN' day bucket. A subject is
    // not time; it has nothing to add to either total and is skipped.
    function aggKind(storeName){
      if(storeName === 'sessions') return 'study';
      if(storeName === 'breaks') return 'break';
      return null;
    }
    function rollupFor(kind, rec, sign){
      var keys = dayKeysOf(rec);
      for(var t = 0; t < keys.length; t++) snapshotDay(keys[t]);
      rollupApply(rollupState, rec, sign, kind);
    }
    return STORAGE.idbOpen().then(function(d){
      if(!d) return { ok: false, code: 'unavailable', records: 0 };
      return new Promise(function(res){
        var settled = false;
        function finish(o){ if(!settled){ settled = true; res(o); } }
        var tx = null, epochRefused = false, gateTomb = null, mergedTombDelta = null;
        var prevAllClone = cloneAllTime(allTimeAgg);
        var prevFirstD = rollupFirst, prevLastD = rollupLast;
        var rollupWasNull = !rollupState;
        function rollbackDelta(){
          if(rollupWasNull){ rollupState = null; }
          else if(rollupState){ for(var k in touched){ if(touched[k] === null) delete rollupState.days[k]; else rollupState.days[k] = touched[k]; } }
          rollupFirst = prevFirstD; rollupLast = prevLastD;
          allTimeAgg = prevAllClone;   // D02: restore, never rebuild from uncommitted next
        }
        try{
          // D01: rebuilt from `next` already includes this delta; applying
          // it again doubled the day in memory. Flag it and skip applies,
          // writing the full rollup in this transaction instead.
          var rebuiltFromNext = false;
          if(!rollupState){ rollupState = rollupRebuild(next); rebuiltFromNext = true; allTimeRebuild(next); }
          tx = d.transaction(V2_STORES, 'readwrite');
          var stores = { subjects: tx.objectStore('subjects'), sessions: tx.objectStore('sessions'), breaks: tx.objectStore('breaks'), meta: tx.objectStore('meta') };
          // A changed or removed record has to be taken out of the rollup first,
          // and only the store knows what it looked like before this write.
          var olds = [], pendingGets = 0, issued = false, mergedDays = null;
          // DI-3: fetch the stored record for EVERY write, apparent inserts
          // included. A same-id insert from another tab is an update of the
          // stored record: without its subtraction the rollup double-counts,
          // and without its stamp a stale tab overwrites a newer edit.
          var skippedWrites = [], needPull = false, exactLongest = null, metaSkipped = false;
          for(i = 0; i < writes.length; i++) olds.push(writes[i]);
          for(i = 0; i < dels.length; i++) olds.push([dels[i][0], { id: dels[i][1] }, null, true]);
          function issueWrites(){
            if(issued) return;
            issued = true;
            for(var w = 0; w < writes.length; w++){
              var wn = writes[w][0], wk = aggKind(wn);
              STORAGE.state.dbPutCalls++; stores[wn].put(writes[w][1]);
              if(wk && !rebuiltFromNext){ rollupFor(wk, writes[w][1], 1); allTimeApply(wk, writes[w][1], 1); }
            }
            for(var d3 = 0; d3 < dels.length; d3++) stores[dels[d3][0]].delete(dels[d3][1]);
            if(metaChanged) stores.meta.put({ v: SCHEMA, active: next.active || null,
              clearedAt: Math.max(STORAGE.numStamp(next.clearedAt, 0), gateClearedAt || 0) }, STATE_KEY);
            if(lessonsChanged){
              // F2: merge with the stored record inside this transaction, so
              // a lesson another tab just added is not overwritten by this
              // tab's older copy of the single meta record.
              var lget = stores.meta.get('lessons');
              lget.onsuccess = function(){
                var storedItems = (lget.result && Array.isArray(lget.result.items)) ? lget.result.items : [];
                mergedLessons = mergeLessonLists(next.lessons || [], storedItems)
                  .filter(function(x){ return !(gateTomb && gateTomb[x.id] && !tombRemoved[x.id]); });
                stores.meta.put({ v: 1, items: mergedLessons }, 'lessons');
              };
              lget.onerror = function(){
                mergedLessons = (next.lessons || []).slice();
                stores.meta.put({ v: 1, items: mergedLessons }, 'lessons');
              };
            }
            if(examsChanged){
              // F1: merge with the stored record inside this transaction, so
              // an exam another tab just added is not overwritten by this
              // tab's older copy of the single meta record.
              var eget = stores.meta.get('exams');
              eget.onsuccess = function(){
                var storedExams = (eget.result && Array.isArray(eget.result.items)) ? eget.result.items : [];
                mergedExams = mergeExamLists(next.exams || [], storedExams)
                  .filter(function(x){ return !(gateTomb && gateTomb[x.id] && !tombRemoved[x.id]); });
                stores.meta.put({ v: 1, items: mergedExams }, 'exams');
              };
              eget.onerror = function(){
                mergedExams = (next.exams || []).slice();
                stores.meta.put({ v: 1, items: mergedExams }, 'exams');
              };
            }
            // R1.4: the dirty flag used to clear here, when the write was only
            // issued. A transaction that aborted then left the tombstones
            // unmarked, so the next delta never wrote them and a deleted record
            // came back. It clears in oncomplete now.
            if(tombChanged){
              // R1.4: this tab wrote its whole tombstone map, so a delete made in
              // another tab was erased by the next write here. The stored record
              // is read inside the same transaction and the two are merged.
              var tget = stores.meta.get('tomb');
              tget.onsuccess = function(){
                var cur = (tget.result && tget.result.ids) || {}, mine = Object.create(null), k2;   // DI-11
                for(k2 in cur) mine[k2] = cur[k2];
                for(k2 in tombstones) if(!(k2 in tombBase)) mine[k2] = tombstones[k2];
                for(k2 in tombRemoved) delete mine[k2];
                mergedTombDelta = { v: 1, ids: mine };
                stores.meta.put(mergedTombDelta, 'tomb');
              };
              tget.onerror = function(){ stores.meta.put(tombRecord(), 'tomb'); };
            }
            // U-11: only the days this write touched are written, so the rollup
            // never makes a write cost the history. The stamp says how fresh it
            // is; the boot self-heal rebuilds it when it is behind a record.
            // S1.4: merge each touched day with the stored row inside this
            // transaction. Writing the local day whole erased another tab's
            // increment to the same day. Additive fields move by this write's
            // delta (local new minus the pre-write snapshot in `touched`);
            // longest fields take the max of stored and local.
            var roll = tx.objectStore('rollup');
            mergedDays = Object.create(null);
            // DI-10: a delta must not seal a rebuild that never landed.
            var stampV = (rollupNeedsRebuild && !rebuiltFromNext) ? rollupStoredV : ROLLUP_V;
            if(rebuiltFromNext){
              roll.clear();
              for(var rdk in rollupState.days){
                var rday = rollupState.days[rdk];
                roll.put(rollupRow(rdk, rday));
              }
              stores.meta.put({ v: ROLLUP_V, updatedAt: Date.now() }, 'rollup');
              return;
            }
            var dayKeys = Object.keys(touched);
            // DI-10: when this write shrank a day's longest, the local value
            // ignores another tab's larger stored contribution (120 -> 60
            // here while the other tab added 90: stored longest became 60).
            // Recompute longest from the stored records inside this same
            // transaction (requests run in issue order, so these getAlls —
            // issued after the puts/deletes above — see this write, and
            // their callbacks land before the rollup gets below).
            var shrinkDays = dayKeys.filter(function(dk3){
              var loc = rollupState.days[dk3], pre3 = touched[dk3];
              if(!pre3) return false;
              return ((loc && loc.longest) || 0) < (pre3.longest || 0) ||
                     ((loc && loc.longestFull) || 0) < (pre3.longestFull || 0) ||
                     ((loc && loc.longestBreak) || 0) < (pre3.longestBreak || 0) ||
                     ((loc && loc.longestBreakFull) || 0) < (pre3.longestBreakFull || 0);
            });
            if(shrinkDays.length){
              exactLongest = Object.create(null);
              shrinkDays.forEach(function(dk3){
                exactLongest[dk3] = { longest: 0, longestFull: 0, longestBreak: 0, longestBreakFull: 0 };
              });
              var scanLists = [[stores.sessions, false], [stores.breaks, true]];
              scanLists.forEach(function(pair){
                var allReq = pair[0].getAll(), isBrk = pair[1];
                allReq.onsuccess = function(){
                  var recs = allReq.result || [];
                  shrinkDays.forEach(function(dk3){
                    var ex = exactLongest[dk3], ds = parseDay(dk3), de = addDays(ds, 1);
                    for(var ri = 0; ri < recs.length; ri++){
                      var rec = recs[ri];
                      if(!rec || rec.e <= ds || rec.s >= de) continue;
                      var dur = Math.min(rec.e, de) - Math.max(rec.s, ds);
                      var starts = rec.s >= ds && rec.s < de;
                      if(isBrk){
                        if(dur > ex.longestBreak) ex.longestBreak = dur;
                        if(starts && (rec.e - rec.s) > ex.longestBreakFull) ex.longestBreakFull = rec.e - rec.s;
                      }else{
                        if(dur > ex.longest) ex.longest = dur;
                        if(starts && (rec.e - rec.s) > ex.longestFull) ex.longestFull = rec.e - rec.s;
                      }
                    }
                  });
                };
              });
            }
            if(!dayKeys.length) stores.meta.put({ v: stampV, updatedAt: Date.now() }, 'rollup');
            dayKeys.forEach(function(dk2){
              var getReq = roll.get(dk2);
              getReq.onsuccess = function(){
                var stored = getReq.result || null;
                var local = rollupState.days[dk2] || null;
                var pre = touched[dk2];
                function delta(field){ return ((local && local[field]) || 0) - ((pre && pre[field]) || 0); }
                function mergedMap(field){
                  var out = Object.create(null), k;   // DI-11
                  var sm = (stored && stored[field]) || {}, lm = (local && local[field]) || {}, pm = (pre && pre[field]) || {};
                  for(k in sm) out[k] = sm[k];
                  for(k in lm) out[k] = (out[k] || 0) + lm[k] - (pm[k] || 0);
                  for(k in pm) if(!(k in lm)) out[k] = (out[k] || 0) - pm[k];
                  for(k in out) if(!out[k]) delete out[k];
                  return out;
                }
                var byHour = zeros24(), brkByHour = zeros24();
                for(var hi = 0; hi < 24; hi++){
                  byHour[hi] = ((stored && stored.byHour && stored.byHour[hi]) || 0) + ((local && local.byHour[hi]) || 0) - ((pre && pre.byHour[hi]) || 0);
                  brkByHour[hi] = ((stored && stored.brkByHour && stored.brkByHour[hi]) || 0) + ((local && local.brkByHour && local.brkByHour[hi]) || 0) - ((pre && pre.brkByHour && pre.brkByHour[hi]) || 0);
                }
                var exact = exactLongest && exactLongest[dk2];
                var row = {
                  k: dk2,
                  studyMs: ((stored && stored.studyMs) || 0) + delta('studyMs'),
                  brkMs: ((stored && stored.brkMs) || 0) + delta('brkMs'),
                  byHour: byHour, brkByHour: brkByHour,
                  bySubj: mergedMap('bySubj'),
                  sessBySubj: mergedMap('sessBySubj'), brkBySubj: mergedMap('brkBySubj'),
                  brkSessBySubj: mergedMap('brkSessBySubj'),
                  sessions: ((stored && stored.sessions) || 0) + delta('sessions'),
                  breaks: ((stored && stored.breaks) || 0) + delta('breaks'),
                  startedSessions: ((stored && stored.startedSessions) || 0) + delta('startedSessions'),
                  startedBreaks: ((stored && stored.startedBreaks) || 0) + delta('startedBreaks'),
                  // S01: when this write shrank the local longest (edit/
                  // delete), the recomputed local value wins; max() kept
                  // the old 120m forever. Growth still merges by max.
                  // DI-10: exact recompute from stored records when shrunk;
                  // growth still merges by max.
                  longest: exact ? exact.longest : Math.max((stored && stored.longest) || 0, (local && local.longest) || 0),
                  longestFull: exact ? exact.longestFull : Math.max((stored && stored.longestFull) || 0, (local && local.longestFull) || 0),
                  longestBreak: exact ? exact.longestBreak : Math.max((stored && stored.longestBreak) || 0, (local && local.longestBreak) || 0),
                  longestBreakFull: exact ? exact.longestBreakFull : Math.max((stored && stored.longestBreakFull) || 0, (local && local.longestBreakFull) || 0)
                };
                if(row.studyMs <= 0 && row.brkMs <= 0 && row.sessions <= 0 && row.breaks <= 0){
                  roll.delete(dk2);
                  mergedDays[dk2] = null;
                }else{
                  roll.put(row);
                  mergedDays[dk2] = { studyMs: row.studyMs, brkMs: row.brkMs, byHour: row.byHour, brkByHour: row.brkByHour, bySubj: row.bySubj, sessBySubj: row.sessBySubj, brkBySubj: row.brkBySubj, brkSessBySubj: row.brkSessBySubj, sessions: row.sessions, breaks: row.breaks, startedSessions: row.startedSessions, startedBreaks: row.startedBreaks, longest: row.longest, longestFull: row.longestFull, longestBreak: row.longestBreak, longestBreakFull: row.longestBreakFull };
                }
              };
              getReq.onerror = function(){
                var day2 = rollupState.days[dk2];
                if(!day2){ roll.delete(dk2); mergedDays[dk2] = null; return; }
                roll.put(rollupRow(dk2, day2));
                mergedDays[dk2] = day2;
              };
            });
            if(dayKeys.length) stores.meta.put({ v: stampV, updatedAt: Date.now() }, 'rollup');
          }
          function startDelta(){
            if(!olds.length){ issueWrites(); return; }
            pendingGets = olds.length;
            function getsDone(){
              if(--pendingGets !== 0) return;
              // DI-3: skipped writes/deletes never reach the stores or the
              // rollup; their stored stamps are adopted on complete and a
              // pull reconciles this tab with the newer stored copy.
              if(skippedWrites.length){
                var skipSet = Object.create(null);
                skippedWrites.forEach(function(sw){ skipSet[sw[0] + '|' + sw[1]] = 1; });
                writes = writes.filter(function(w){ return !skipSet[w[0] + '|' + w[1].id]; });
                dels = dels.filter(function(dl){ return !skipSet[dl[0] + '|' + dl[1]]; });
              }
              rollupRecomputeLongest(rollupState, next, Object.keys(touched));
              issueWrites();
            }
            for(i = 0; i < olds.length; i++){
              (function(spec){
                var req = stores[spec[0]].get(spec[1].id);
                req.onsuccess = function(){
                  try{
                    var old = req.result;
                    var ok2 = aggKind(spec[0]);
                    var skip = false;
                    if(old && spec[3]){
                      // a delete whose record was edited after the tombstone
                      // in another tab: the edit wins, the delete is skipped
                      if(tombstones[spec[1].id] && STORAGE.recStamp(old) > tombstones[spec[1].id]) skip = true;
                    }else if(old){
                      var storedStamp = spec[0] === 'subjects' ? (old.upd || 0) : STORAGE.recStamp(old);
                      if(storedStamp > spec[2] ||
                         (storedStamp === spec[2] && JSON.stringify(old) !== JSON.stringify(spec[1]) && !tieWins(spec[1], old))){
                        skip = true;
                        skippedWrites.push([spec[0], spec[1].id, storedStamp]);
                      }
                    }
                    if(skip && spec[3]) skippedWrites.push([spec[0], spec[1].id, STORAGE.recStamp(old)]);
                    if(skip) needPull = true;
                    else if(old && ok2 && !rebuiltFromNext){ var keys = dayKeysOf(old); for(var t = 0; t < keys.length; t++) snapshotDay(keys[t]); rollupApply(rollupState, old, -1, ok2); allTimeApply(ok2, old, -1); }
                    getsDone();
                  }catch(e){ try{ tx.abort(); }catch(e2){} }
                };
                req.onerror = function(){ getsDone(); };
              })(olds[i]);
            }
          }
          // D06 gate: epoch + tombstones read inside this transaction
          // before any put. A stale tab must not resurrect replaced
          // history, lessons/exams included, nor rewrite a record
          // another tab deleted (which also inflated the rollup).
          var gatePending = 3, gateEpoch = 0, gateClearedAt = 0;
          function gateDone(){
            if(--gatePending > 0) return;
            try{
              if(gateEpoch > Math.max(loadedEpoch, replaceEpoch, 0)){
                epochRefused = true;
                try{ tx.abort(); }catch(e){}
                return;
              }
              // DI-3/DI-15: a stale tab must not clear/overwrite a newer
              // running timer. The stored active stamp gates the meta put.
              if(metaChanged && gateMeta){
                gateClearedAt = STORAGE.numStamp(gateMeta.clearedAt, 0);
                var storedAct = gateMeta.active || null;
                var storedActStamp = storedAct ? STORAGE.numStamp(storedAct.upd, storedAct.s || 0) : 0;
                var nextActStamp = next.active ? STORAGE.numStamp(next.active.upd, next.active.s || 0)
                  : STORAGE.numStamp(next.clearedAt, 0);
                if(storedActStamp > nextActStamp){ metaChanged = false; metaSkipped = true; needPull = true; }
              }
              if(gateTomb){
                var kept = [];
                for(var gw = 0; gw < writes.length; gw++){
                  var wid = writes[gw][1].id;
                  if(gateTomb[wid] && !tombRemoved[wid]){
                    // deleted elsewhere: drop write, forget stamp so a
                    // later pull/undo state stays consistent
                    if(prevMap[writes[gw][0]][wid] === undefined && added[writes[gw][0]] > 0) added[writes[gw][0]]--;
                    delete prevMap[writes[gw][0]][wid];
                  }else kept.push(writes[gw]);
                }
                writes = kept;
                olds = olds.filter(function(o){ return !(gateTomb[o[1].id] && !tombRemoved[o[1].id]); });
              }
              startDelta();
            }catch(e){ try{ tx.abort(); }catch(e2){} }
          }
          var epGet = stores.meta.get('epoch');
          epGet.onsuccess = function(){ gateEpoch = (epGet.result && epGet.result.n) || 0; gateDone(); };
          epGet.onerror = function(){ gateDone(); };
          var tbGet = stores.meta.get('tomb');
          tbGet.onsuccess = function(){ gateTomb = (tbGet.result && tbGet.result.ids) || Object.create(null); gateDone(); };
          tbGet.onerror = function(){ gateTomb = Object.create(null); gateDone(); };
          var gateMeta = null;
          var gmGet = stores.meta.get(STATE_KEY);
          gmGet.onsuccess = function(){ gateMeta = gmGet.result || null; gateDone(); };
          gmGet.onerror = function(){ gateDone(); };
          tx.oncomplete = function(){
            // S1.3: clear only what this transaction committed. A mark/unmark
            // during the write bumped tombSeq and stays dirty for the next one.
            if(tombChanged){
              if(mergedTombDelta) absorbTomb(mergedTombDelta);
              for(var ti = 0; ti < tombRemovedAt.length; ti++) if(!tombstones[tombRemovedAt[ti]]) delete tombRemoved[tombRemovedAt[ti]];
              if(tombSeq === tombSeqAt) tombDirty = false;
            }
            for(var w = 0; w < writes.length; w++){
              var kind = writes[w][0], rec = writes[w][1];
              prevMap[kind][rec.id] = writes[w][2];
            }
            // DI-3: skipped records adopt the stored stamp (counts already
            // include a skipped insert: the record is on disk).
            for(var sw2 = 0; sw2 < skippedWrites.length; sw2++)
              prevMap[skippedWrites[sw2][0]][skippedWrites[sw2][1]] = skippedWrites[sw2][2];
            for(var d2 = 0; d2 < dels.length; d2++) delete prevMap[dels[d2][0]][dels[d2][1]];
            // Counts move arithmetically from what was on disk; next.*.length
            // is the live store, which may have grown during the transaction.
            var delCount = { subjects: 0, sessions: 0, breaks: 0 };
            for(var d4 = 0; d4 < dels.length; d4++) delCount[dels[d4][0]]++;
            prevMap.counts.subjects += added.subjects - delCount.subjects;
            prevMap.counts.sessions += added.sessions - delCount.sessions;
            prevMap.counts.breaks += added.breaks - delCount.breaks;
            if(mergedDays){ for(var mk in mergedDays){ if(mergedDays[mk]) rollupState.days[mk] = mergedDays[mk]; else delete rollupState.days[mk]; } }
            if(!metaSkipped){
              prevMap.active = act;
              prevMap.clearedAt = Math.max(STORAGE.numStamp(next.clearedAt, 0), gateClearedAt || 0);
            }
            if(lessonsChanged){
              // F2: lastWritten describes what is on disk — the merged
              // record — and the live copy adopts it so this tab sees the
              // other tab's lesson without waiting for a pull.
              prevMap.lessons = lessonsSig({ lessons: mergedLessons || next.lessons || [] });
              prevMap.counts.lessons = (mergedLessons || next.lessons || []).length;
              if(mergedLessons && lessonsSig({ lessons: mergedLessons }) !== lessonsSig(next) && store === next){
                next.lessons = mergedLessons;
                rev++; accCacheClear();
                if(sheetOpen()) pendingRemoteRefresh = true; else refreshScreen();
              }
            }
            if(examsChanged){
              // F1: lastWritten describes what is on disk — the merged
              // record — and the live copy adopts it, like lessons.
              prevMap.exams = examsSig({ exams: mergedExams || next.exams || [] });
              prevMap.counts.exams = (mergedExams || next.exams || []).length;
              if(mergedExams && examsSig({ exams: mergedExams }) !== examsSig(next) && store === next){
                next.exams = mergedExams;
                rev++; accCacheClear();
                if(sheetOpen()) pendingRemoteRefresh = true; else refreshScreen();
              }
            }
            lastWritten = prevMap;
            lastWriteRecords = count;
            // D-04: the transaction committed, so the records in `next` are the
            // truth. A delete, or an edit that rewrote an existing record, is the
            // only thing that can lower a maximum; every other write leaves it.
            if(rebuiltFromNext){ rollupNeedsRebuild = false; rollupStoredV = ROLLUP_V; }
            // DI-10: exact-longest days came from stored records this tab may
            // not hold; re-derive the running totals from the merged rollup.
            if(exactLongest) allTimeFromRollup();
            else if(allTimeAgg && (dels.length > 0 || olds.length > dels.length)) recomputeLongestOnly(next, allTimeAgg);
            finish({ ok: true, records: count });
            if(needPull) storePull();   // DI-3: reconcile with the newer stored copy
            // Stopping a timer paints before the deferred delta updates the rollup.
            // Repaint the idle home once the changed day totals have committed.
            if(Object.keys(touched).length){
              streakCache.rev = -1;
              if(screen === 'home' && store && !store.active){
                paintedSig = '';
                render();
              }
            }
          };
          // D-01: the day buckets and the running totals were advanced before the
          // commit, so a failed transaction has to put them back. `touched` holds
          // the pre-write copy of every day this write changed (null: the day did
          // not exist), and the records in memory are the truth the totals are
          // derived from.
          tx.onerror = function(){ try{ rollbackDelta(); }catch(e){} finish({ ok: false, code: epochRefused ? 'epoch' : writeErrorCode(tx.error), records: 0 }); };
          tx.onabort = function(){ try{ rollbackDelta(); }catch(e){} finish({ ok: false, code: epochRefused ? 'epoch' : writeErrorCode(tx.error), records: 0 }); };
        }catch(e){
          var abortedD = false;
          if(tx){ try{ tx.abort(); abortedD = true; }catch(e2){} }
          try{ rollbackDelta(); }catch(e3){}
          if(abortedD && tx){ tx.onabort = function(){ finish({ ok: false, code: 'abort', records: 0 }); };
            setTimeout(function(){ finish({ ok: false, code: 'abort', records: 0 }); }, 2000); }
          else finish({ ok: false, code: tx ? 'unknown' : 'blocked', records: 0 });
        }
      });
    });
  }

  /* ---- U-11: a per-day rollup. All-time and day-level answers read days, not
     records, so the cost stops growing with the history. The rollup is derived
     data: it is written in the same transaction as the records it describes, it
     is rebuilt from the records whenever it is missing or behind, and the three
     equality checks in tests/ are what keep it honest. ---- */
  var rollupState = null;
  var rollupStoredV = 0;            // the version of the rollup as it was read from the store
  var rollupFirst = '9999-12-31';   // the earliest day the rollup holds
  var rollupLast = '0000-00-00';    // the latest day it holds: a window is "all time" only if it reaches this day

  function zeros24(){ var a = []; for(var i = 0; i < 24; i++) a.push(0); return a; }
  // 5: R3/C02. A stored v4 rollup can hold a midnight-crossing subject session
  // counted on both days. The reader rebuilds anything older than this, so the
  // correction lands on the next boot without a migration step.
  var ROLLUP_V = 7;   // 7: brkByHour + brkSessBySubj — break hour/subject counts (DI-10); 6: brkBySubj per-subject break minutes (S02); 4: the break's longest figures have their own fields (D-05); 3: each day carries the sessions that STARTED on it (D-03); 2 added per-subject counts
  var rollupNeedsRebuild = false;   // DI-10: a rebuild that has not landed yet must not be sealed by a later delta
  function emptyRollup(){ return { v: ROLLUP_V, updatedAt: 0, days: {} }; }
  // D-03: `sessions`/`breaks` count the record's SLICES on that day, so a
  // session that crosses midnight is one slice on each day. `startedSessions`
  // and `startedBreaks` count the records that began on that day: that is the
  // number a user reads as "how many sessions", and it is what a window adds up.
  // D-05 (v24.6.7): a day carries the break's longest figures in their own two
  // fields. It used to carry them in the study ones, so a 120-minute break read
  // as the day's longest session and the all-time maximum changed by itself on
  // a reload (the scan and the rollup disagreed about the same day).
  function emptyDay(){ return { studyMs: 0, brkMs: 0, byHour: zeros24(), brkByHour: zeros24(), bySubj: zeroMap(), sessBySubj: zeroMap(), brkBySubj: zeroMap(), brkSessBySubj: zeroMap(), sessions: 0, breaks: 0, startedSessions: 0, startedBreaks: 0, longest: 0, longestFull: 0, longestBreak: 0, longestBreakFull: 0 }; }
  // One row shape for every rollup write, so a new bucket cannot be forgotten
  // by one of the four writers (DI-10/DI-11: id maps are null-prototype).
  function rollupRow(k, day){
    return { k: k, studyMs: day.studyMs || 0, brkMs: day.brkMs || 0,
      byHour: day.byHour || zeros24(), brkByHour: day.brkByHour || zeros24(),
      bySubj: day.bySubj || zeroMap(), sessBySubj: day.sessBySubj || zeroMap(),
      brkBySubj: day.brkBySubj || zeroMap(), brkSessBySubj: day.brkSessBySubj || zeroMap(),
      sessions: day.sessions || 0, breaks: day.breaks || 0,
      startedSessions: day.startedSessions || 0, startedBreaks: day.startedBreaks || 0,
      longest: day.longest || 0, longestFull: day.longestFull || 0,
      longestBreak: day.longestBreak || 0, longestBreakFull: day.longestBreakFull || 0 };
  }
  // The local day keys a record touches. A midnight crossing and a 23 or 25
  // hour day both fall out of addDays(), which is calendar arithmetic.
  function dayKeysOf(rec){
    var out = [];
    var t = midnight(rec.s), end = rec.e;
    var guard = 0;
    while(t < end && guard++ < 400){
      out.push(dayKey(t));
      t = addDays(t, 1);
    }
    if(!out.length) out.push(dayKey(rec.s));
    return out;
  }
  // Add (sign 1) or subtract (sign -1) one record's contribution, split by day
  // and by local hour, exactly the way addInterval splits it for a query.
  function rollupApply(ru, rec, sign, kind){
    if(!ru || !rec) return;
    var keys = dayKeysOf(rec);
    for(var i = 0; i < keys.length; i++){
      var k = keys[i];
      var d = ru.days[k] || (ru.days[k] = emptyDay());
      if(k < rollupFirst) rollupFirst = k;
      if(k > rollupLast) rollupLast = k;
      var dayStart = parseDay(k), dayEnd = addDays(dayStart, 1);
      // The day's share of the record, computed by the same interval arithmetic
      // a window query uses, so the rollup cannot disagree with the scan.
      var acc = newAcc(false);
      addInterval(acc, rec, dayStart, dayEnd, Infinity);
      var dur = acc.ms;
      // D-03: the same test this function already makes for longestFull — did
      // this record start inside this day — decides the started counters.
      var startsToday = rec.s >= dayStart && rec.s < dayEnd;
      if(kind === 'break'){
        d.brkMs += sign * dur; d.breaks += sign;
        if(startsToday) d.startedBreaks = (d.startedBreaks || 0) + sign;
        if(!d.brkBySubj) d.brkBySubj = zeroMap();
        for(var bs in acc.bySubj){
          var bn = (d.brkBySubj[bs] || 0) + sign * acc.bySubj[bs];
          if(bn > 0) d.brkBySubj[bs] = bn; else delete d.brkBySubj[bs];
        }
        // DI-10 (ROLLUP_V7): break hour buckets and started-per-subject
        // counts, so a rollup answer equals the scan for breaks too.
        if(!d.brkByHour) d.brkByHour = zeros24();
        for(var bh = 0; bh < 24; bh++) d.brkByHour[bh] = (d.brkByHour[bh] || 0) + sign * acc.byHour[bh];
        if(startsToday){
          if(!d.brkSessBySubj) d.brkSessBySubj = zeroMap();
          var bk2 = rec.sid || '__none';
          var bn2 = (d.brkSessBySubj[bk2] || 0) + sign;
          if(bn2 > 0) d.brkSessBySubj[bk2] = bn2; else delete d.brkSessBySubj[bk2];
        }
      }
      else {
        d.studyMs += sign * dur; d.sessions += sign;
        if(startsToday) d.startedSessions = (d.startedSessions || 0) + sign;
        // A day's session count is per subject. The day total was added to
        // every subject that studied that day, so a day with two subjects
        // counted each session twice (his subjects screen read 42 against 22).
        // C02: and a session that crosses midnight belongs to its start day, the
        // same rule the direct scan uses. It used to be counted on both days
        // here and once there, so the two paths disagreed by one per crossing.
        if(startsToday){
          if(!d.sessBySubj) d.sessBySubj = zeroMap();
          var sk = rec.sid || '__none';
          var sn = (d.sessBySubj[sk] || 0) + sign;
          if(sn > 0) d.sessBySubj[sk] = sn; else delete d.sessBySubj[sk];
        }
      }
      if(kind !== 'break'){
        for(var h = 0; h < 24; h++) d.byHour[h] = (d.byHour[h] || 0) + sign * acc.byHour[h];
        for(var sid in acc.bySubj){
          var nv = (d.bySubj[sid] || 0) + sign * acc.bySubj[sid];
          if(nv > 0) d.bySubj[sid] = nv; else delete d.bySubj[sid];
        }
      }
      if(sign > 0){
        // D-05 (v24.6.7): a break's longest figures belong to the break side.
        // They used to be written into `longest`/`longestFull`, which is what
        // the study aggregate reads.
        if(kind === 'break'){
          if(dur > d.longestBreak) d.longestBreak = dur;
          if(rec.s >= dayStart && rec.s < dayEnd && (rec.e - rec.s) > d.longestBreakFull) d.longestBreakFull = rec.e - rec.s;
        }else{
          if(dur > d.longest) d.longest = dur;
          if(rec.s >= dayStart && rec.s < dayEnd && (rec.e - rec.s) > d.longestFull) d.longestFull = rec.e - rec.s;
        }
      }else if(!d.studyMs && !d.brkMs && !d.sessions && !d.breaks){
        // a day whose last record was removed leaves no bucket behind
        delete ru.days[k];
        continue;
      }
    }
    ru.updatedAt = Date.now();
  }
  // The day's longest figures cannot be subtracted, so a day that lost or
  // changed a record has them recomputed from the state in hand.
  function rollupRecomputeLongest(ru, st, keys){
    for(var i = 0; i < keys.length; i++){
      var k = keys[i];
      var d = ru.days[k];
      if(!d) continue;
      // D-05 (v24.6.7): sessions and breaks are walked separately, so a break
      // can no longer become the day's longest "session".
      d.longest = 0; d.longestFull = 0; d.longestBreak = 0; d.longestBreakFull = 0;
      var dayStart = parseDay(k), dayEnd = addDays(dayStart, 1);
      var lists = [st.sessions, st.breaks];
      for(var l = 0; l < lists.length; l++){
        var isBrk = l === 1;
        for(var j = 0; j < lists[l].length; j++){
          var rec = lists[l][j];
          if(rec.e <= dayStart || rec.s >= dayEnd) continue;
          var dur = Math.min(rec.e, dayEnd) - Math.max(rec.s, dayStart);
          if(isBrk){
            if(dur > d.longestBreak) d.longestBreak = dur;
            if(rec.s >= dayStart && rec.s < dayEnd && (rec.e - rec.s) > d.longestBreakFull) d.longestBreakFull = rec.e - rec.s;
          }else{
            if(dur > d.longest) d.longest = dur;
            if(rec.s >= dayStart && rec.s < dayEnd && (rec.e - rec.s) > d.longestFull) d.longestFull = rec.e - rec.s;
          }
        }
      }
    }
  }
  function rollupRebuild(st){
    var ru = emptyRollup();
    rollupFirst = '9999-12-31'; rollupLast = '0000-00-00';
    if(!st) return ru;
    var i;
    for(i = 0; i < st.sessions.length; i++) rollupApply(ru, st.sessions[i], 1, 'study');
    for(i = 0; i < st.breaks.length; i++) rollupApply(ru, st.breaks[i], 1, 'break');
    ru.updatedAt = Date.now();
    return ru;
  }
  // A window that starts and ends at local midnight is answered from the day
  // buckets, in the same shape a scan returns.
  // D-02: one pass, both totals. This answered study only, so the caller had
  // nothing to read for breaks and zeroed them: every break in a day, week or
  // month window read 0 while all-time (the running total) was right.
  function rollupWindow(ru, from, to){
    var r = { studyMs: 0, brkMs: 0, sessions: 0, startedSessions: 0, breaks: 0, startedBreaks: 0,
      byDay: zeroMap(), brkByDay: zeroMap(), byHour: zeros24(), brkByHour: zeros24(), bySubj: zeroMap(), brkBySubj: zeroMap(), subjCount: zeroMap(), startedSubjCount: zeroMap(), brkSubjCount: zeroMap(), brkStartedSubjCount: zeroMap(),
      longest: 0, longestFull: 0, longestBreak: 0, longestBreakFull: 0 };
    if(!ru) return r;
    var t = from, guard = 0;
    while(t < to && guard++ < 40000){
      var k = dayKey(t);
      var d = ru.days[k];
      if(d){
        r.studyMs += d.studyMs;
        r.brkMs += d.brkMs;
        // D-03: a window counts the sessions that started in it, not the
        // midnight slices of one session that happened to fall in it.
        r.sessions += d.startedSessions || 0;
        r.startedSessions += d.startedSessions || 0;
        r.breaks += d.startedBreaks || 0;
        r.startedBreaks += d.startedBreaks || 0;
        r.byDay[k] = (r.byDay[k] || 0) + d.studyMs;
        r.brkByDay[k] = (r.brkByDay[k] || 0) + d.brkMs;
        for(var h = 0; h < 24; h++){ r.byHour[h] += d.byHour[h] || 0; r.brkByHour[h] += (d.brkByHour && d.brkByHour[h]) || 0; }
        for(var bsid in (d.brkBySubj || {})){
          r.brkBySubj[bsid] = (r.brkBySubj[bsid] || 0) + d.brkBySubj[bsid];
          r.brkSubjCount[bsid] = (r.brkSubjCount[bsid] || 0) + ((d.brkSessBySubj && d.brkSessBySubj[bsid]) || 0);
          r.brkStartedSubjCount[bsid] = (r.brkStartedSubjCount[bsid] || 0) + ((d.brkSessBySubj && d.brkSessBySubj[bsid]) || 0);
        }
        for(var sid in d.bySubj){
          r.bySubj[sid] = (r.bySubj[sid] || 0) + d.bySubj[sid];
          r.subjCount[sid] = (r.subjCount[sid] || 0) + ((d.sessBySubj && d.sessBySubj[sid]) || 0);
          r.startedSubjCount[sid] = (r.startedSubjCount[sid] || 0) + ((d.sessBySubj && d.sessBySubj[sid]) || 0);
        }
        if(d.longest > r.longest) r.longest = d.longest;
        // C02: on an interior day a started session (<= MAX_KEEP) ends inside
        // the window, so its full length is a clipped contribution here; the
        // per-day slice alone read 60m for a week holding a 120m session.
        if(addDays(t, 1) < to && d.longestFull > r.longest) r.longest = d.longestFull;
        if(d.longestFull > r.longestFull) r.longestFull = d.longestFull;
        if((d.longestBreak || 0) > r.longestBreak) r.longestBreak = d.longestBreak;
        if(addDays(t, 1) < to && (d.longestBreakFull || 0) > r.longestBreak) r.longestBreak = d.longestBreakFull;
        if((d.longestBreakFull || 0) > r.longestBreakFull) r.longestBreakFull = d.longestBreakFull;
      }
      t = addDays(t, 1);
    }
    return r;
  }
  // The whole rollup, written at once. Only the migration, a rebuild and a
  // replace pay this; a normal write touches its own days.
  function writeAllRollup(){
    return queuedWrite(function(){ return writeAllRollupInner(); });
  }
  function writeAllRollupInner(){
    return STORAGE.idbOpen().then(function(d){
      if(!d || !rollupState) return false;
      return new Promise(function(res){
        try{
          var tx = d.transaction(['meta', 'rollup'], 'readwrite');
          var roll = tx.objectStore('rollup');
          roll.clear();
          for(var dk in rollupState.days){
            var day = rollupState.days[dk];
            roll.put(rollupRow(dk, day));
          }
          tx.objectStore('meta').put({ v: ROLLUP_V, updatedAt: rollupState.updatedAt }, 'rollup');
          tx.oncomplete = function(){ rollupNeedsRebuild = false; rollupStoredV = ROLLUP_V; res(true); };
          tx.onerror = function(){ res(false); };
          tx.onabort = function(){ res(false); };
        }catch(e){ res(false); }
      });
    });
  }
  // U-11: the all-time totals, kept as running sums. A paint after a mutation
  // reads them; nothing walks the history for "how long have I studied ever".
  var allTimeAgg = null;
  function freshAgg(){ return { ms: 0, count: 0, startedCount: 0, longest: 0, longestFull: 0, byDay: zeroMap(), byHour: zeros24(), bySubj: zeroMap(), subjCount: zeroMap(), startedSubjCount: zeroMap(), items: null, streakDays: [], dayCount: 0 }; }
  // U-11: a day key as a day number. Two consecutive calendar days differ by
  // exactly one, whatever the DST change did to the clock that day.
  function dayNumber(k){
    return Math.floor(Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10)) / 86400000);
  }
  function addStreakDay(t, k){
    var n = dayNumber(k), a = t.streakDays, i;
    if(a.length && n > a[a.length - 1]){ a.push(n); return; }
    for(i = 0; i < a.length; i++) if(a[i] === n) return;
    a.push(n);
    a.sort(function(x, y){ return x - y; });
  }
  function removeStreakDay(t, k){
    var n = dayNumber(k), a = t.streakDays;
    for(var i = 0; i < a.length; i++) if(a[i] === n){ a.splice(i, 1); return; }
  }
  function fillStreakDays(t){
    t.streakDays = [];
    t.dayCount = 0;
    for(var k in t.byDay){
      if(t.byDay[k] > 0) t.dayCount++;
      if(t.byDay[k] >= STREAK_MIN) t.streakDays.push(dayNumber(k));
    }
    t.streakDays.sort(function(x, y){ return x - y; });
  }
  function allTimeApply(kind, rec, sign, target){
    target = target || allTimeAgg;
    if(!target) return;
    var t = kind === 'break' ? target.breaks : target.study;
    var acc = newAcc(false);
    addInterval(acc, rec, 0, Infinity, Infinity);
    t.ms += sign * acc.ms;
    t.count += sign * acc.count;
    t.startedCount += sign * acc.startedCount;
    if(sign > 0){
      if(acc.longest > t.longest) t.longest = acc.longest;
      if(acc.longestFull > t.longestFull) t.longestFull = acc.longestFull;
    }
    for(var k in acc.byDay){
      var ov = t.byDay[k] || 0;
      var nv = ov + sign * acc.byDay[k];
      if(nv > 0) t.byDay[k] = nv; else delete t.byDay[k];
      if(!ov && nv > 0) t.dayCount++;
      else if(ov > 0 && nv <= 0) t.dayCount--;
      // The streak walks a sorted list kept here, so a paint never rebuilds one
      // from the day map: at ten years that rebuild was the whole cost.
      if(ov < STREAK_MIN && nv >= STREAK_MIN) addStreakDay(t, k);
      else if(ov >= STREAK_MIN && nv < STREAK_MIN) removeStreakDay(t, k);
    }
    for(var h = 0; h < 24; h++) t.byHour[h] = (t.byHour[h] || 0) + sign * acc.byHour[h];
    for(var sid in acc.bySubj){
      var s2 = (t.bySubj[sid] || 0) + sign * acc.bySubj[sid];
      if(s2 > 0) t.bySubj[sid] = s2; else delete t.bySubj[sid];
    }
    for(var sid2 in acc.subjCount){
      var c2 = (t.subjCount[sid2] || 0) + sign * acc.subjCount[sid2];
      if(c2 > 0) t.subjCount[sid2] = c2; else delete t.subjCount[sid2];
    }
    for(var sid3 in acc.startedSubjCount){
      var c3 = (t.startedSubjCount[sid3] || 0) + sign * acc.startedSubjCount[sid3];
      if(c3 > 0) t.startedSubjCount[sid3] = c3; else delete t.startedSubjCount[sid3];
    }
  }
  // D-04: a maximum cannot be subtracted. Deleting the 2-hour session, or
  // shortening it, left "longest session" at 2h until the next reload, because
  // allTimeApply has no sign < 0 branch for a maximum. One pass over the records
  // in hand recomputes it; this runs only on a mutation that can lower one.
  function recomputeLongestOnly(st, agg){
    if(!st || !agg) return;
    var s = agg.study, b = agg.breaks, i, r, d;
    s.longest = 0; s.longestFull = 0; b.longest = 0; b.longestFull = 0;
    for(i = 0; i < st.sessions.length; i++){
      r = st.sessions[i]; d = r.e - r.s;
      if(d > s.longest) s.longest = d;
      if(d > s.longestFull) s.longestFull = d;
    }
    for(i = 0; i < st.breaks.length; i++){
      r = st.breaks[i]; d = r.e - r.s;
      if(d > b.longest) b.longest = d;
      if(d > b.longestFull) b.longestFull = d;
    }
  }
  // The same running total, built from the day buckets instead of from every
  // record: a boot at ten years sums 3,649 days, not 82,000 records.
  function allTimeFromRollup(){
    if(!rollupState || !rollupState.days) return false;
    var study = freshAgg(), brk = freshAgg(), any = false;
    for(var k in rollupState.days){
      var d = rollupState.days[k];
      if(!d) continue;
      any = true;
      // D-03: the count is the records that started, and "longest" is the whole
      // record, not its longest daily slice. Read the other way, "Longest
      // session" reported 60 minutes after a reload and 120 after a save.
      study.ms += d.studyMs; study.count += (d.startedSessions || 0); study.startedCount += (d.startedSessions || 0);
      study.byDay[k] = d.studyMs;
      if(d.longestFull > study.longest) study.longest = d.longestFull;
      if(d.longestFull > study.longestFull) study.longestFull = d.longestFull;
      brk.ms += d.brkMs; brk.count += (d.startedBreaks || 0); brk.startedCount += (d.startedBreaks || 0);
      brk.byDay[k] = d.brkMs;
      // D-05 (v24.6.7): the break's longest came from the study field, so a
      // reload rewrote the all-time longest session with a break's length.
      if((d.longestBreakFull || 0) > brk.longest) brk.longest = d.longestBreakFull;
      if((d.longestBreakFull || 0) > brk.longestFull) brk.longestFull = d.longestBreakFull;
      for(var h = 0; h < 24; h++){ study.byHour[h] += d.byHour[h] || 0; brk.byHour[h] += (d.brkByHour && d.brkByHour[h]) || 0; }
      for(var sid in d.bySubj){
        study.bySubj[sid] = (study.bySubj[sid] || 0) + d.bySubj[sid];
        study.subjCount[sid] = (study.subjCount[sid] || 0) + ((d.sessBySubj && d.sessBySubj[sid]) || 0);
        study.startedSubjCount[sid] = (study.startedSubjCount[sid] || 0) + ((d.sessBySubj && d.sessBySubj[sid]) || 0);
      }
      // DI-10: per-subject break minutes/counts survive a reload. They were
      // in the day buckets (brkBySubj) and simply never read back here.
      for(var bsid2 in (d.brkBySubj || {})){
        brk.bySubj[bsid2] = (brk.bySubj[bsid2] || 0) + d.brkBySubj[bsid2];
        brk.subjCount[bsid2] = (brk.subjCount[bsid2] || 0) + ((d.brkSessBySubj && d.brkSessBySubj[bsid2]) || 0);
        brk.startedSubjCount[bsid2] = (brk.startedSubjCount[bsid2] || 0) + ((d.brkSessBySubj && d.brkSessBySubj[bsid2]) || 0);
      }
    }
    if(!any) return false;
    // the day set the streak walk reads comes from the same days, otherwise a
    // boot from the rollup reports the longest streak as 0 and the day count as 0
    fillStreakDays(study);
    fillStreakDays(brk);   // DI-10: break dayCount too
    allTimeAgg = { study: study, breaks: brk };
    return true;
  }
  function allTimeRebuild(st){
    allTimeAgg = { study: freshAgg(), breaks: freshAgg() };
    if(!st) return;
    var i;
    for(i = 0; i < st.sessions.length; i++) allTimeApply('study', st.sessions[i], 1);
    for(i = 0; i < st.breaks.length; i++) allTimeApply('break', st.breaks[i], 1);
    fillStreakDays(allTimeAgg.study);
  }
  // U-16: the running sum above belongs to the live store and is keyed on that
  // store's revision. A state handed in from outside - the assistant corpus, a
  // comparison, a check - is not that store, and reusing the cache for it
  // reported the live store's figures. That is why every fixture in the corpus
  // read 0د while the app on screen looked right. A foreign state is summed on
  // the spot instead, which is what this cost before the running sum existed.
  function aggFor(st){
    var agg = { study: freshAgg(), breaks: freshAgg() };
    if(!st) return agg;
    var i;
    for(i = 0; i < st.sessions.length; i++) allTimeApply('study', st.sessions[i], 1, agg);
    for(i = 0; i < st.breaks.length; i++) allTimeApply('break', st.breaks[i], 1, agg);
    fillStreakDays(agg.study);
    return agg;
  }
  function isMidnight(t){
    if(typeof t !== 'number' || !isFinite(t)) return false;
    return midnight(t) === t;
  }

  // One-time, idempotent, non-destructive: a v1 record is read, normalised and
  // written into the per-record stores, and the v1 record is left exactly as it
  // was for one version, so a revert loses nothing.
  function migrateV1ToV2(){
    return STORAGE.dbGet('meta', STATE_KEY).then(function(meta){
      // D-13: a read that failed is not an empty database. Treated as one, the
      // migration would find no record, take the legacy key as the truth and
      // replace the stored history with it.
      if(meta && meta.__error) return { failed: true };
      if(meta && typeof meta.v === 'number' && meta.v > SCHEMA){ readOnlyNewer = true; return { newer: true }; }
      if(meta) return { migrated: false };
      // A05: a missing header with records behind it is a damaged header, not a
      // fresh install. The old path took the legacy key (or an empty state) and
      // writeAll() erased every record the stores already held. The header is
      // rebuilt from them instead, and nothing is erased.
      return countStores().then(function(counts){
        // R1.7: a count that failed is not a count of zero. Falling through took
        // the legacy key as the truth and wrote it over the stores.
        if(!counts) return { failed: 'counts' };
        if(counts.subjects || counts.sessions || counts.breaks){
          // S1.6: a rebuilt header keeps the running timer and clear stamp
          // when the mirror or legacy copy still carries them.
          var mirror0 = mirrorRead(), legacy0 = legacyParse(true);
          var recActive = (mirror0 && mirror0.active) || (legacy0 && legacy0.active) || null;
          var recCleared = Math.max((mirror0 && mirror0.clearedAt) || 0, (legacy0 && legacy0.clearedAt) || 0);
          if(recActive && recCleared && recActive.s <= recCleared) recActive = null;
          return queuedWrite(function(){ return STORAGE.dbPut('meta', { v: SCHEMA, active: recActive, clearedAt: recCleared }, STATE_KEY); }).then(function(ok){
            return ok ? { migrated: false, rebuilt: true } : { failed: 'blocked' };
          });
        }
      return STORAGE.dbGet('state', STATE_KEY).then(function(old){
        if(old && old.__error) return { failed: true };
        var legacy = legacyParse();
        var src = null;
        if(old && typeof old === 'object'){
          var full = STORAGE.normalize(old, { keepFuture: true });
          if(full && full.newer){ readOnlyNewer = true; return { newer: true }; }
          var norm = full ? full.state : null;
          // v15 recovery: a blank stored record with a full legacy key is a
          // half-migrated browser, and the legacy copy is the truth.
          if(norm && STORAGE.isBlank(norm) && legacy && !STORAGE.isBlank(legacy)) src = legacy;
          else src = norm;
        }
        if(!src && legacy){
          // D14: the migrated flag is written only AFTER writeAll commits
          // below; writing it here made a failed migration unretryable
          // and the next boot replaced history with an empty state.
          src = legacy;
        }
        if(!src) src = STORAGE.emptyState();
        return writeAll(src, { migratedFrom: 1, migratedAt: Date.now() }).then(function(r){
          if(!r.ok) return { migrated: false, failed: r.code };
          // S1.6: archive the legacy key once the migration has landed, so
          // it cannot be mistaken for live data again. The fallback path
          // writes study.v1 afresh if IndexedDB later becomes unavailable,
          // and legacyParse(true) reads that copy.
          try{
            var legacyRaw = localStorage.getItem(KEY);
            if(legacyRaw !== null){
              if(localStorage.getItem(KEY + '.archive') === null) localStorage.setItem(KEY + '.archive', legacyRaw);
              localStorage.removeItem(KEY);
            }
            localStorage.setItem(MIGRATED_KEY, String(Date.now()));
          }catch(e){}
          lastWritten = stampMapOf(src);
          return { migrated: true, records: r.records };
        });
      });
      });
    });
  }


  // The mirror is deliberately tiny: the live timer, the subject list (so the
  // home screen has its cards on frame one), the two settings the header
  // reads, and the revision the other tabs compare against.
  function mirrorWrite(st){
    if(!storageOK || !st) return;
    try{
      localStorage.setItem(MIRROR_KEY, JSON.stringify({
        active: st.active || null, subjects: st.subjects || [], lessons: st.lessons || [], exams: st.exams || [], dayGoal: dayGoal(), weekGoal: weekGoal(), mute: isMuted(),
        // R1.6: the clear stamp and the moment the timer was closed travel with
        // the mirror, so a device killed between stopping a timer and writing
        // the record cannot bring that timer back from the mirror.
        clearedAt: STORAGE.numStamp(st.clearedAt, 0), closedAt: st.active ? 0 : Date.now(), pendingClosed: pendingClosed, pendingClosedList: pendingClosedList, epoch: Math.max(replaceEpoch, loadedEpoch),
        rev: rev, at: Date.now()
      }));
    }catch(e){}
  }
  function mirrorRead(){
    if(!storageOK) return null;
    try{
      var raw = localStorage.getItem(MIRROR_KEY);
      if(!raw) return null;
      var m = JSON.parse(raw);
      if(!m || typeof m !== 'object') return null;
      var partial = { v: 1, subjects: m.subjects || [], sessions: [], breaks: [], lessons: m.lessons || [], exams: m.exams || [], active: m.active || null,
        clearedAt: STORAGE.numStamp(m.clearedAt, 0) };
      // S1.4: a timer stopped just before the app was killed left its record
      // only in the debounce. The mirror carries that one record; hydration
      // merges it by id, so a copy that did land is not doubled.
      if(typeof m.epoch === 'number' && isFinite(m.epoch) && bootEpoch === null) bootEpoch = m.epoch;
      var pcl = Array.isArray(m.pendingClosedList) ? m.pendingClosedList
        : (m.pendingClosed && m.pendingClosed.rec ? [m.pendingClosed] : []);
      pendingClosedList = [];
      pcl.forEach(function(pc){
        if(!pc || !pc.rec || !pc.rec.id) return;
        if(pc.kind === 'break') partial.breaks.push(pc.rec);
        else partial.sessions.push(pc.rec);
        pendingClosedList.push(pc);
      });
      pendingClosed = pendingClosedList[pendingClosedList.length - 1] || null;
      // the mirror has no history yet: totals stay 0 until IndexedDB answers
      return STORAGE.normalizeState(partial, { keepFuture: true });
    }catch(e){ return null; }
  }

  function legacyParse(allowMigrated){
    if(!storageOK) return null;
    // R1.7: the migration wrote this flag and nothing ever read it, so a device
    // that had migrated was still ready to take the legacy key as the truth
    // again if its header was lost. Once the flag is set, the key is history.
    try{ if(!allowMigrated && localStorage.getItem(MIGRATED_KEY)) return null; }catch(e){}
    try{
      var raw = localStorage.getItem(KEY);
      if(raw === null) return null;
      var parsed = JSON.parse(raw);
      absorbFallbackMeta(parsed);
      var norm = STORAGE.normalizeState(parsed, { keepFuture: true });
      return norm ? applyTombstones(norm) : norm;
    }catch(e){ return null; }
  }


  // D-05: loadAll() answers null for two different things - "nothing is stored"
  // and "the read did not answer" - and only the caller can tell them apart. A
  // genuine empty database resolves an empty state, so null here is a failed
  // read: it is retried instead of being painted as a new install.
  var READ_BACKOFF = [1000, 5000, 30000];
  function loadAllRetry(n){
    n = n || 0;
    return loadAll().then(function(st){
      if(st) return st;
      if(n >= READ_BACKOFF.length) return null;
      return new Promise(function(res){
        setTimeout(function(){ res(loadAllRetry(n + 1)); }, READ_BACKOFF[n]);
      });
    });
  }

  // DI-2: the post-migration fallback payload (study.v1 written while IDB
  // was blocked/private/upgrade-blocked) reconciled against the IDB state.
  // Epoch ahead adopts the fallback state; otherwise union-merge by upd
  // with tombstone gates. The payload is consumed (key removed) only after
  // a confirming write carries the merged state, so a kill mid-reconcile
  // simply re-runs it — idempotently — next boot.
  var fallbackConsumeRaw = null;
  function reconcileFallback(disk){
    if(diagActive || readOnlyNewer || !storageOK) return null;
    var raw = null, parsed = null;
    try{
      raw = localStorage.getItem(KEY);
      if(raw === null) return null;
      parsed = JSON.parse(raw);
    }catch(e){ return null; }
    if(!parsed || typeof parsed !== 'object') return null;
    var meta = fallbackMetaOf(parsed);
    var migrated = false;
    try{ migrated = !!localStorage.getItem(MIGRATED_KEY); }catch(e){}
    // A pre-migration legacy key is migrateV1ToV2's job, not a fallback payload.
    if(!migrated && !meta.tomb && !meta.epoch) return null;
    var fb = STORAGE.normalizeState(parsed, { keepFuture: true });
    if(!fb) return null;
    var idbEpoch = epochStored || 0;
    // DI-6: a payload stamped before a replace is pre-replace history.
    // Merging it would resurrect what the replace removed; discard it.
    if(meta.epoch < idbEpoch){
      try{ if(localStorage.getItem(KEY) === raw) localStorage.removeItem(KEY); }catch(e){}
      return null;
    }
    var idbTombIds = (tombStored && tombStored.ids) || {};
    absorbFallbackMeta(parsed);
    // A record present in the fallback with a stamp after its tombstone was
    // undone/edited there; the tombstone must not re-delete it.
    [fb.subjects, fb.sessions, fb.breaks, fb.lessons || [], fb.exams || []].forEach(function(list){
      list.forEach(function(r){
        if(r && tombstones[r.id] && STORAGE.recStamp(r) > tombstones[r.id]){
          delete tombstones[r.id]; tombRemoved[r.id] = 1; tombDirty = true; tombSeq++;
        }
      });
    });
    // Fallback tombstones are a diff against the IDB tomb record, so the
    // delta writes them into IDB instead of leaving deletes unpersisted.
    var fbTombIds = (meta.tomb && meta.tomb.ids) || {};
    for(var fk in fbTombIds) if(idbTombIds[fk] === undefined || fbTombIds[fk] > idbTombIds[fk]) tombDirty = true;
    tombBase = Object.create(null);
    for(var bk in idbTombIds) tombBase[bk] = idbTombIds[bk];
    var epochAhead = meta.epoch > idbEpoch;
    var merged = epochAhead ? applyTombstones(fb)
      : applyTombstones(mergeStates(fb, disk, activeClearedAt));
    fallbackConsumeRaw = raw;
    return { state: merged, epochAhead: epochAhead };
  }
  // One-time, idempotent, non-destructive: study.v1 is read, normalised and
  // written into IndexedDB, and the legacy key is left exactly as it was.
  function hydrateState(){
    return STORAGE.idbOpen().then(function(d){
      if(!d) return { source: 'local', state: legacyParse(true) };
      // U-08: the v1 record becomes per-record stores once, and the rest of the
      // app reads through loadAll() from then on.
      return migrateV1ToV2().then(function(mig){
        if(mig && mig.newer) return { source: 'newer', state: null };
        if(mig && mig.failed) return { source: 'failed', state: null };
        return loadAllRetry(0).then(function(st){
          // D-05: a read that never answered is not an empty database.
          if(!st) return { source: 'failed', state: null };
          lastWritten = stampMapOf(st);
          // U-11: a missing rollup, or one older than the newest record, is
          // rebuilt from the records at boot. That is the safety net for a
          // crash between a record write and its rollup write.
          var newest = 0, ii;
          for(ii = 0; ii < st.sessions.length; ii++){ var u1 = STORAGE.recStamp(st.sessions[ii]); if(u1 > newest) newest = u1; }
          for(ii = 0; ii < st.breaks.length; ii++){ var u2 = STORAGE.recStamp(st.breaks[ii]); if(u2 > newest) newest = u2; }
          if(!rollupState || rollupStoredV < ROLLUP_V || (rollupState.updatedAt || 0) < newest){
            rollupNeedsRebuild = true;   // DI-10: cleared only when the rebuild lands
            rollupState = rollupRebuild(st);
            writeAllRollup();
          }
          // U-11: the running totals come from the day buckets, so a boot at
          // ten years sums days, not records.
          if(!allTimeFromRollup()) allTimeRebuild(st);
          // DI-2: edits made while IndexedDB was blocked live in study.v1.
          // Reconcile that payload now that IDB answered, instead of
          // abandoning it (the next fallback write would have merged it,
          // but a normal IDB boot never read it again).
          var fbRec = reconcileFallback(st);
          if(fbRec){
            return { source: 'v2', state: fbRec.state, diskState: st,
              fallback: true, fallbackEpochAhead: fbRec.epochAhead };
          }
          if(STORAGE.isBlank(st)){
            // A05: an emptied database is not an uninitialised one. The header
            // exists from the first successful write, so a database that has
            // one and is blank was emptied on purpose: the legacy key stays
            // unread and the deleted history does not come back.
            if(!(mig && mig.migrated)) return { source: 'empty', state: null };
            var legacy = legacyParse();
            if(legacy && !STORAGE.isBlank(legacy)){
              return writeAll(legacy).then(function(){
                lastWritten = stampMapOf(legacy);
                return { source: 'recover', state: legacy };
              });
            }
            return { source: 'empty', state: null };
          }
          return { source: 'v2', state: st };
        });
      });
    }).catch(function(){
      // R-03: a chain that throws is a read that did not answer, not an empty
      // database. Only a browser with no IndexedDB at all falls back to the
      // legacy key, and that case never reaches here (idbOpen resolves null and
      // returns above). Anything else is the failure D-05 describes, one level
      // up, and is reported as one.
      if(STORAGE.state.db) return { source: 'failed', state: null };
      return { source: 'local', state: legacyParse(true) };
    });
  }

  // Debounced atomic write. IndexedDB when it is there; the legacy key when it
  // is not, which is exactly what v10 did, so the fallback loses nothing.
  // The decision on its own, so it can be asserted without touching storage.
  function persistTarget(stateName, hasDb, isHydrated){
    if(stateName === 'open' && hasDb && isHydrated) return 'idb';
    if(storageOK) return 'fallback';
    return 'none';
  }
  var pendingTimer = null, pendingState = null;
  var inFlightPersist = null;   // the write currently landing, for flushPersist
  // A02: one write at a time. Two writes in flight compared against the same
  // `lastWritten` and both applied the same increment, so a rollup could double
  // and an older result could cancel a newer retry. Every write now queues
  // behind the last one, and each result carries a sequence number.
  var writeChain = Promise.resolve();
  var writeSeq = 0, writeSeqDone = 0;
  function queuedWrite(fn){
    var p = writeChain.then(fn, fn);
    writeChain = p.then(function(){}, function(){});
    return p;
  }
  // S1.4: one queue for every durable write — records, rollup, tombstones,
  // epoch, snapshots (prune/delete included) and settings. Separate chains
  // let a snapshot, a settings put and a record delta interleave in ways no
  // caller could reason about. A safety snapshot still lands before the
  // replace it protects: the gate awaits it before the replace is queued.
  // No queued task may await another queued task.
  function queuedSnap(fn){ return queuedWrite(fn); }
  function queuedSettings(fn){ return queuedWrite(fn); }
  function drainQueues(){ return writeChain; }
  function persistNow(st){
    if(!st) return Promise.resolve({ ok: true, records: 0, idle: true });
    // A07: every branch answers a Promise with an explicit result. The old code
    // returned `null` and bare objects, and every caller read "nothing came
    // back" as success — which is how an import could say it landed while
    // nothing was written.
    if(readOnlyNewer) return Promise.resolve({ ok: false, code: 'readonly', records: 0 });
    // DI-5: the fence covers every write door, not only persist(). A delta
    // captured during an import/restore must never queue behind writeAll and
    // write pre-replace records back over the imported state.
    if(replaceInFlight && st !== replaceTargetState)
      return Promise.resolve({ ok: false, code: 'replace-in-flight', records: 0 });
    // The fallback is a synchronous localStorage write, and it stays synchronous:
    // a caller that asks for a write and reads the key on the next line sees it.
    // Only the database path queues, because only it can have two writes open at
    // once.
    if(persistTarget(STORAGE.state.dbState, !!STORAGE.state.db, hydrated) !== 'idb') return persistFallback(st);
    return queuedWrite(function(){ return persistNowInner(st); });
  }
  // S1.3: the fallback carries its replace epoch and tombstones inside the
  // study.v1 JSON itself, so one setItem writes state and meta atomically.
  // Old builds ignore the extra fields; normalize strips them.
  function fallbackMetaOf(obj){
    if(!obj || typeof obj !== 'object') return { epoch: 0, tomb: null };
    return { epoch: (typeof obj._epoch === 'number' && isFinite(obj._epoch)) ? obj._epoch : 0,
      tomb: (obj._tomb && obj._tomb.ids) ? obj._tomb : null };
  }
  function absorbFallbackMeta(obj){
    var m = fallbackMetaOf(obj);
    if(m.epoch > loadedEpoch) loadedEpoch = m.epoch;
    if(m.tomb) absorbTomb(m.tomb);
    return m;
  }
  function persistFallback(st){
    if(persistTarget(STORAGE.state.dbState, !!STORAGE.state.db, hydrated) !== 'fallback'){
      return Promise.resolve({ ok: false, code: 'unavailable', records: 0 });
    }
    // v18: the fallback path merges too. It used to overwrite study.v1 with
    // whatever this page held, in exactly the window (a slow or blocked open)
    // where two tabs are most likely to disagree — and study.v1 is also the
    // key the migration reads, so a fallback write rewrote the migration
    // source as well.
    // A07: and it now honours the replace flag instead of leaving it armed for
    // the next, unrelated write. An import in the fallback replaces, because
    // that is what an import means.
    var out, prevRaw = null, prev = null;
    try{
      var raw = localStorage.getItem(KEY);
      if(raw !== null){ prevRaw = JSON.parse(raw); prev = STORAGE.normalizeState(prevRaw, { keepFuture: true }); }
    }catch(e){ prev = null; prevRaw = null; }
    var prevMeta = fallbackMetaOf(prevRaw);
    var wasReplace = !!(replaceNextWrite && replaceNextWrite.state === st);   // DI-14: bound to this state only
    // D12: epoch advances and the replace flag is consumed only AFTER
    // setItem succeeds; a quota failure used to leave the retry to
    // union-merge the replaced history back in.
    var nextEpochFb = wasReplace
      ? Math.max(replaceEpoch, loadedEpoch, prevMeta.epoch, 0) + 1
      : Math.max(replaceEpoch, loadedEpoch, prevMeta.epoch, 0);
    if(wasReplace){
      out = st;
    }else if(prevMeta.epoch > Math.max(loadedEpoch, replaceEpoch)){
      // Another tab replaced the history. Union-merging this stale copy
      // would resurrect it; adopt the stored state instead and say so.
      absorbFallbackMeta(prevRaw);
      if(prev){ store = prev; mem = prev; state = prev; rev++; accCacheClear(); if(!sheetOpen()) refreshScreen(); }
      return Promise.resolve({ ok: false, code: 'epoch', records: 0 });
    }else{
      absorbFallbackMeta(prevRaw);
      out = prev ? mergeStates(st, prev, activeClearedAt) : st;
      out = applyTombstones(out);
    }
    // U-05: the fallback used to swallow this, which is exactly the case the
    // app must not hide: no IndexedDB and a full localStorage is a browser
    // that is not saving anything.
    try{
      var payload = {};
      for(var pk in out) payload[pk] = out[pk];
      payload._epoch = nextEpochFb;
      // DI-4: write the tombstone DIFF against the stored payload, like the
      // IDB path. Writing this tab's whole map re-deleted records another
      // tab had undone in the fallback.
      if(wasReplace) payload._tomb = { v: 1, ids: Object.create(null) };
      else{
        var fbIds = Object.create(null), fk;
        var prevIds = (prevMeta.tomb && prevMeta.tomb.ids) || {};
        for(fk in prevIds) fbIds[fk] = prevIds[fk];
        for(fk in tombstones) if(!(fk in tombBase)) fbIds[fk] = tombstones[fk];
        for(fk in tombRemoved) delete fbIds[fk];
        payload._tomb = { v: 1, ids: fbIds };
      }
      localStorage.setItem(KEY, JSON.stringify(payload));
    }
    catch(e){ return Promise.resolve({ ok: false, code: 'quota', records: 0 }); }
    if(wasReplace){
      replaceNextWrite = null;
      replaceEpoch = nextEpochFb; loadedEpoch = nextEpochFb;
      tombBase = Object.create(null);
    }else if(payload._tomb){
      // the payload just written is the new base for the next diff
      tombBase = Object.create(null);
      for(var bk2 in payload._tomb.ids) tombBase[bk2] = payload._tomb.ids[bk2];
    }
    return Promise.resolve({ ok: true, code: 'fallback', records: 0 });
  }
  function persistNowInner(st){
    // U-03: a page that opened a newer record never writes. The guard is here,
    // at the only function that reaches the database, so every mutation path is
    // covered even the ones with no UI guard of their own.
    if(readOnlyNewer) return Promise.resolve({ ok: false, code: 'readonly', records: 0 });
    // D-05: a write is only allowed against a database that has been read.
    // While the open is pending, blocked or late, the fallback key takes it and
    // the queue stays armed, so the stored history is never replaced by a state
    // that came from the mirror.
    if(persistTarget(STORAGE.state.dbState, !!STORAGE.state.db, hydrated) !== 'idb') return persistFallback(st);
    // D-06: merge with what is stored right now before writing, so a stale copy
    // from another tab cannot drop a record that landed after it was read.
    // U-08: an import or a restore replaces everything in one transaction.
    if(replaceNextWrite && replaceNextWrite.state === st){
      replaceNextWrite = null;
      return writeAll(st, null, { resetTomb: true }).then(function(r){ if(r.ok) lastWritten = stampMapOf(st); return r; });
    }
    // U-08: everything else writes the delta. A record that another tab added
    // is never read, never merged and never rewritten, so it cannot be lost.
    return writeDelta(lastWritten, st);
  }
  // The debounce is reset on every tap, so a burst of edits is one write. The
  // broadcast goes out only once that write has landed, which is what keeps a
  // second tab from pulling the copy it is about to replace.
  // D-08: the rule the hydration guard tests, on its own, so the check never
  // has to perform the write it is checking.
  function shouldDeferWrite(isHydrated){ return !isHydrated; }
  // U-05: the banner. Same class as the storage warning the home screen already
  // draws, no new CSS, and it sits above the fold as the first child of .wrap.
  function paintSaveWarning(text){
    try{
      var wrap = document.querySelector('.wrap');
      if(!wrap) return;
      var el = document.getElementById('saveWarn');
      if(!el){
        el = document.createElement('div');
        el.className = 'warnBox';
        el.id = 'saveWarn';
        wrap.insertBefore(el, wrap.firstChild || null);
      }
      if(text) setAr(el, text);
    }catch(e){}
  }
  function clearSaveWarning(){
    try{ var el = document.getElementById('saveWarn'); if(el && el.remove) el.remove(); }catch(e){}
  }
  // U-05: what one write's result means for the app. Success resets everything;
  // one failure is degraded, two in a row is failed and the user is told.
  function noteWriteResult(res, st, seq, ackIds){
    // A02: an older result cannot speak for a newer write. A success that landed
    // late used to clear the retry a newer failure had scheduled, and a late
    // failure used to re-persist a state that had already been replaced.
    if(typeof seq === 'number'){
      if(seq < writeSeqDone) return;
      writeSeqDone = seq;
    }
    if(res && res.ok){
      // DI-2: the fallback payload is consumed only now, after a confirming
      // write carried the reconciled state — and only if nobody rewrote it.
      if(fallbackConsumeRaw){
        try{
          if(localStorage.getItem(KEY) === fallbackConsumeRaw) localStorage.removeItem(KEY);
        }catch(e){}
        fallbackConsumeRaw = null;
      }
      // D08: only the closed records THIS write carried are confirmed;
      // one closed while it was in flight stays in the mirror.
      if(ackIds && ackIds.length){ pendingClosedDrop(ackIds); if(store) mirrorWrite(store); }
      saveHealth = 'ok';
      saveFailures = 0;
      saveRetries = 0;
      if(saveRetryTimer){ clearTimeout(saveRetryTimer); saveRetryTimer = null; }
      clearSaveWarning();
      return;
    }
    if(!res) return;
    if(res.code === 'epoch'){ storePull(); return; }   // D06: stale tab adopts, never retries
    saveFailures++;
    saveHealth = saveFailures >= 2 ? 'failed' : 'degraded';
    if(res.code === 'unavailable') storageOK = false;
    if(saveFailures >= 2) paintSaveWarning(SAVE_FAIL_MSG);
    scheduleSaveRetry(st);
  }
  // U-05: 1 s, 5 s, 30 s, then every minute, ten attempts. The state is kept, so
  // a disk that frees up during the session still gets the records.
  function scheduleSaveRetry(st){
    if(saveRetryTimer) return;
    if(saveRetries >= 10) return;
    if(readOnlyNewer || !st) return;
    var wait = SAVE_BACKOFF[Math.min(saveRetries, SAVE_BACKOFF.length - 1)];
    saveRetries++;
    saveRetryTimer = setTimeout(function(){
      saveRetryTimer = null;
      // R1.4: the retry used to persist the state it captured when it was
      // scheduled. Whatever the user did in between was overwritten.
      persist(store || st);
    }, wait);
  }

  function persist(st){
    if(readOnlyNewer) return;
    pendingState = st || store;
    // D04: an edit during a replace must not write pre-replace state
    // after the replace commits. Park it; replaceStateAtomic drops a
    // pending state that is not the imported one.
    if(replaceInFlight) return;
    if(!pendingState) return;
    // Before hydration the in-memory state is only the fast-boot mirror, which
    // carries no history. Writing it now would replace the stored record with
    // an empty one, so the write is parked (pendingState is kept) until the
    // full state has been merged; the hydration path lands it.
    if(!hydrated){ deferredPersist = true; return; }
    if(pendingTimer) clearTimeout(pendingTimer);
    pendingTimer = setTimeout(function(){
      pendingTimer = null;
      if(!hydrated){ deferredPersist = true; return; }
      var s = pendingState; pendingState = null;
      var seq = ++writeSeq;
      var p = persistNow(s);
      if(p && p.then){
        var ackIds = pendingClosedIdsIn(s);
        inFlightPersist = p.then(function(r){ noteWriteResult(r, s, seq, ackIds); storeEmit(); return r; }, function(){ var bad = { ok: false, code: 'abort' }; noteWriteResult(bad, s, seq, ackIds); storeEmit(); return bad; });
        inFlightPersist.then(function(){ if(writeSeqDone >= seq) inFlightPersist = null; });
      }
      else storeEmit();
    }, PERSIST_MS);
  }
  function flushPersist(){
    // R1.4: this returned null for "nothing to do", "not hydrated yet" and
    // "read-only", and every caller read null as success. It answers a promise
    // with the real result on every path now.
    if(readOnlyNewer){ if(pendingTimer){ clearTimeout(pendingTimer); pendingTimer = null; } pendingState = null; return Promise.resolve({ ok: false, code: 'readonly', records: 0 }); }
    // DI-5: flush respects the replace fence. The pending edit stays parked
    // (replaceStateAtomic reports it dropped); it is never written behind
    // the replace. A pull/pagehide during a restore cannot resurrect
    // pre-replace records through this door.
    if(replaceInFlight) return Promise.resolve({ ok: false, code: 'replace-in-flight', records: 0 });
    if(pendingTimer){ clearTimeout(pendingTimer); pendingTimer = null; }
    // U-05: after a failure the queue is empty, because the write that failed
    // already took its state. A flush is the caller asking for a write now, so
    // it retries the live state instead of answering "nothing to do".
    if(!pendingState && saveFailures > 0 && mem) pendingState = mem;
    // S1.4: a write already in flight is the answer, not idle-true.
    if(!pendingState && inFlightPersist) return inFlightPersist;
    if(!pendingState) return Promise.resolve({ ok: true, records: 0, idle: true });
    if(!hydrated){ deferredPersist = true; return Promise.resolve({ ok: false, code: 'notready', records: 0 }); }
    var s = pendingState; pendingState = null;
    var seq = ++writeSeq;
    var p = persistNow(s);
    if(p && p.then){
      var ackIds = pendingClosedIdsIn(s);
        inFlightPersist = p.then(function(r){ noteWriteResult(r, s, seq, ackIds); storeEmit(); return r; }, function(){ var bad = { ok: false, code: 'abort' }; noteWriteResult(bad, s, seq, ackIds); storeEmit(); return bad; });
      inFlightPersist.then(function(){ if(writeSeqDone >= seq) inFlightPersist = null; });
      return inFlightPersist;
    }
    storeEmit();
    return Promise.resolve({ ok: false, code: 'nowrite', records: 0 });
  }
  if(window.addEventListener){
    window.addEventListener('pagehide', flushPersist);
    document.addEventListener('visibilitychange', function(){ if(document.hidden) flushPersist(); });
  }

  // Rolling pre-mutation snapshot: the state as it was *before* an import or a
  // delete, so a corrupted store can always be walked back one step.
  // U-07: how many snapshots are worth keeping. Each one is the whole state, so
  // six of them at 82,000 records is six copies of the history; above 20,000
  // records two is the recovery the app actually needs.
  function snapKeepFor(n){ return n <= 20000 ? SNAP_KEEP : 2; }
  // D-03: pruning a snapshot needs its id and nothing else. getAll() hands back
  // every record including its `state`, which is the whole history, so a single
  // delete used to read up to six full copies of the history back into memory.
  function snapKeys(){
    return STORAGE.idbOpen().then(function(d){
      if(!d) return [];
      return new Promise(function(res){
        try{
          var r = d.transaction('snapshots', 'readonly').objectStore('snapshots').getAllKeys();
          r.onsuccess = function(){ res(r.result || []); };
          r.onerror = function(){ res([]); };
        }catch(e){ res([]); }
      });
    });
  }
  // A01: the snapshots store is autoIncrement, so its keys are numbers, and the
  // buttons carry their id as an attribute — which is always a string. In
  // IndexedDB the key "3" is not the key 3, so every restore read nothing and
  // every delete deleted nothing while the screen said it worked. The id is
  // converted once, here, and a value that is not a positive integer is refused
  // instead of being passed through.
  function snapId(id){
    if(typeof id === 'number') return (isFinite(id) && id > 0 && Math.floor(id) === id) ? id : null;
    if(typeof id !== 'string') return null;
    var t = id.replace(/^\s+|\s+$/g, '');
    if(!/^[0-9]{1,15}$/.test(t)) return null;
    var n = parseInt(t, 10);
    return (n > 0) ? n : null;
  }
  function snapshot(label){ return snapshotState(store, label); }
  // PF-7: clone a state in chunks with yields. The old synchronous JSON
  // round-trip built a ~24 MB string inside the destructive tap handler
  // at the cap (~0.35-0.96 s measured). Records are shallow-copied (they
  // are flat), 5,000 at a time, so no single task runs long. The caller
  // re-checks the revision: an edit landing mid-clone restarts it, so
  // the copy is still one consistent gate-time state (S1.4), never a
  // blend of before and after.
  function cloneStateChunked(src){
    var out = {}, k;
    for(k in src) out[k] = src[k];
    if(src.active && typeof src.active === 'object'){
      out.active = {}; for(k in src.active) out.active[k] = src.active[k];
    }
    var lists = ['subjects', 'sessions', 'breaks', 'lessons', 'exams'];
    var li = 0, i = 0, cur = null;
    function step(){
      while(li < lists.length){
        var name = lists[li];
        if(!Array.isArray(src[name])){ out[name] = src[name]; li++; i = 0; cur = null; continue; }
        if(!cur){ cur = []; out[name] = cur; }
        var end = Math.min(src[name].length, i + 5000);
        for(; i < end; i++){
          var r = src[name][i], c = {}, rk;
          if(r && typeof r === 'object'){ for(rk in r) c[rk] = r[rk]; cur.push(c); }
          else cur.push(r);
        }
        if(i < src[name].length) return yieldTask().then(step);
        li++; i = 0; cur = null;
      }
      return Promise.resolve(out);
    }
    return step();
  }
  function snapshotState(src, label){
    if(!src) return Promise.resolve(false);
    if(readOnlyNewer) return Promise.resolve(false);   // DI-16
    if(STORAGE.state.dbState !== 'open' || !STORAGE.state.db || !hydrated) return Promise.resolve(false);
    var at = Date.now(), lbl = label || 'pre', tries = 0;
    function attempt(){
      var rev0 = rev;
      return cloneStateChunked(src).then(function(st){
        if(rev !== rev0 && ++tries < 3) return attempt();
        if(rev !== rev0) return false;   // never settles: say so, gate asks
        var keep = snapKeepFor((st.sessions ? st.sessions.length : 0) + (st.breaks ? st.breaks.length : 0));
        var counts = { subjects: (st.subjects || []).length, sessions: (st.sessions || []).length, breaks: (st.breaks || []).length, lessons: (st.lessons || []).length, exams: (st.exams || []).length };
        return queuedSnap(function(){
          // PF-7: prune BEFORE the put when over keep-count. Pruning only
          // after a successful put meant a quota full of old snapshots
          // made the safety snapshot itself fail — exactly when it was
          // needed. The excess beyond keep-1 goes first; the put then
          // lands in the room they made.
          return snapKeys().then(function(keys){
            keys.sort(function(a, b){ return a - b; });
            var drop = keys.length >= keep ? keys.slice(0, keys.length - keep + 1) : [];
            return Promise.all(drop.map(function(k2){ return deleteSnapshotBoth(k2); }));
          }).then(function(){
            return STORAGE.idbOpen().then(function(d){
              if(!d) return false;
              return new Promise(function(res){
                try{
                  var tx = d.transaction(['snapshots', 'snapshotMeta'], 'readwrite');
                  var req = tx.objectStore('snapshots').put({ label: lbl, at: at, counts: counts, state: st });
                  req.onsuccess = function(){
                    try{ tx.objectStore('snapshotMeta').put({ id: req.result, label: lbl, at: at, counts: counts }); }catch(e){}
                  };
                  tx.oncomplete = function(){ res(true); };
                  tx.onerror = function(){ res(false); };
                  tx.onabort = function(){ res(false); };
                }catch(e){ res(false); }
              });
            });
          });
        }).then(function(ok){
          if(!ok) return false;
          return snapKeys().then(function(keys){
            if(keys.length <= keep) return true;
            keys.sort(function(a, b){ return a - b; });
            var drop = keys.slice(0, keys.length - keep);
            return queuedSnap(function(){ return Promise.all(drop.map(function(k2){ return deleteSnapshotBoth(k2); })); }).then(function(){ return true; });
          });
        });
      });
    }
    return attempt().catch(function(){ return false; });
  }

  // v15: the snapshots were written and never read back. These three make the
  // recovery the architecture always promised real: list, restore, delete.
  function deleteSnapshotBoth(key){
    return STORAGE.idbOpen().then(function(d){
      if(!d) return false;
      return new Promise(function(res){
        try{
          // DI-16: the stored schema is re-checked inside the delete
          // transaction — a tab that has not hydrated yet does not know it
          // is read-only, and its delete must not land on a newer store.
          var tx = d.transaction(['snapshots', 'snapshotMeta', 'meta'], 'readwrite');
          var refused = false;
          var mq = tx.objectStore('meta').get(STATE_KEY);
          mq.onsuccess = function(){
            if(mq.result && typeof mq.result.v === 'number' && mq.result.v > SCHEMA){
              refused = true; try{ tx.abort(); }catch(e){} return;
            }
            tx.objectStore('snapshots').delete(key);
            tx.objectStore('snapshotMeta').delete(key);
          };
          mq.onerror = function(){ refused = true; try{ tx.abort(); }catch(e){} };
          tx.oncomplete = function(){ res(!refused); };
          tx.onerror = function(){ res(false); };
          tx.onabort = function(){ res(false); };
        }catch(e){ res(false); }
      });
    });
  }
  // DI-13: backfill a meta row only if the snapshot still exists, checked in
  // the same transaction — a delete in another tab between the list read and
  // this write must not leave orphan meta behind.
  function backfillSnapshotMeta(meta){
    return STORAGE.idbOpen().then(function(d){
      if(!d) return false;
      return new Promise(function(res){
        try{
          var tx = d.transaction(['snapshots', 'snapshotMeta'], 'readwrite');
          var g = tx.objectStore('snapshots').get(meta.id);
          g.onsuccess = function(){ if(g.result) tx.objectStore('snapshotMeta').put(meta); };
          tx.oncomplete = function(){ res(true); };
          tx.onerror = function(){ res(false); };
          tx.onabort = function(){ res(false); };
        }catch(e){ res(false); }
      });
    });
  }
  function listSnapshots(){
    // D02: metadata only. snapshotMeta rows are tiny; the full states are
    // read once, only to backfill meta for snapshots written before v4.
    return STORAGE.dbAll('snapshotMeta').then(function(metas){
      var out = [];
      if(!metas || metas.__error){ out.__error = true; return out; }
      return snapKeys().then(function(keys){
        var have = Object.create(null), keySet = Object.create(null);
        for(var i = 0; i < metas.length; i++) have[metas[i].id] = metas[i];
        for(var ki = 0; ki < keys.length; ki++) keySet[keys[ki]] = 1;
        var missing = keys.filter(function(k){ return !have[k]; });
        // DI-13: meta without a snapshot is a ghost — never listed, and
        // opportunistically deleted (not in a read-only tab, DI-16).
        var orphans = metas.filter(function(r){ return !keySet[r.id]; });
        if(orphans.length && !readOnlyNewer && hydrated){
          orphans.forEach(function(r){
            queuedSnap(function(){ return deleteSnapshotBoth(r.id); }).catch(function(){});
          });
        }
        function finish(rows){
          // DI-13: same-millisecond snapshots list newest-first by id too.
          rows.sort(function(a, b){ return ((b.at || 0) - (a.at || 0)) || ((b.id || 0) - (a.id || 0)); });
          return rows;
        }
        var rows = metas.filter(function(r){ return !!keySet[r.id]; }).map(function(r){
          var c = r.counts || {};
          return { id: r.id, label: r.label || 'pre', at: r.at || 0,
            counts: { subjects: c.subjects || 0, sessions: c.sessions || 0, breaks: c.breaks || 0, lessons: c.lessons || 0, exams: c.exams || 0 } };
        });
        if(!missing.length) return finish(rows);
        return Promise.all(missing.map(function(k){ return STORAGE.dbGet('snapshots', k); })).then(function(recs){
          var writes = [];
          for(var j = 0; j < recs.length; j++){
            var r = recs[j];
            if(!r || r.__error) continue;
            var st = r.state || {}, c = r.counts;
            var meta = { id: r.id, label: r.label || 'pre', at: r.at || 0, counts: {
              subjects: c ? c.subjects : (st.subjects || []).length,
              sessions: c ? c.sessions : (st.sessions || []).length,
              breaks: c ? c.breaks : (st.breaks || []).length,
              lessons: c ? (c.lessons || 0) : (st.lessons || []).length,
              exams: c ? (c.exams || 0) : (st.exams || []).length } };
            rows.push(meta);
            // DI-13/DI-16: conditional backfill, never from a read-only tab.
            if(!readOnlyNewer && hydrated)
              (function(m){ writes.push(queuedSnap(function(){ return backfillSnapshotMeta(m); })); })(meta);
          }
          return Promise.all(writes).then(function(){ return finish(rows); });
        });
      });
    }).catch(function(){ var e = []; e.__error = true; return e; });
  }
  // S1.5: import/restore replace atomically. Live memory, UI and settings
  // change only after the replace commits; a failed write leaves the
  // previous state exactly as it was, and success is announced by the
  // caller only after records and settings are both confirmed.
  function replaceStateAtomic(st, patch){
    var epochAtStart = Math.max(loadedEpoch, replaceEpoch, epochStored, 0);
    return flushPersist().then(function(fr){
      // D04: a pending edit that could not land must not be silently
      // replaced away. Refuse and let the caller say so.
      if(fr && !fr.ok) return { ok: false, code: 'flush-' + (fr.code || 'abort'), records: 0 };
      // DI-5: another tab's edit after the safety snapshot must not be
      // cleared silently. Re-read the disk; if it differs from this tab's
      // state, snapshot the DISK state (the recoverable copy contains the
      // other tab's edit) and warn — or refuse if that snapshot fails.
      if(persistTarget(STORAGE.state.dbState, !!STORAGE.state.db, hydrated) !== 'idb')
        return { remoteChecked: false };
      return loadAll().then(function(disk){
        if(!disk) return { ok: false, code: 'remote-read', records: 0 };
        if(stateSig(disk) === stateSig(store || STORAGE.emptyState()))
          return { remoteChecked: true };
        return snapshotState(disk, 'pre-replace-remote').then(function(ok){
          if(!ok) return { ok: false, code: 'remote-changed', records: 0 };
          try{ showToast('فيه تعديل من تاب تاني اتحفظ في نسخة أمان قبل الاستبدال'); }catch(e){}
          return { remoteChecked: true, remoteSnapshotted: true };
        });
      });
    }).then(function(chk){
      if(chk && chk.ok === false) return chk;
      replaceInFlight = true;
      replaceTargetState = st;
      return queuedWrite(function(){
        if(persistTarget(STORAGE.state.dbState, !!STORAGE.state.db, hydrated) !== 'idb'){
          replaceNextWrite = { state: st };   // DI-14: bound
          return persistFallback(st);
        }
        // DI-5: the epoch guard is actually passed — a replace that landed
        // in another tab since this one started refuses instead of stacking.
        return writeAll(st, null, { resetTomb: true, expectEpoch: epochAtStart });
      }).then(function(r){ replaceInFlight = false; replaceTargetState = null; return r; },
        function(e){ replaceInFlight = false; replaceTargetState = null; throw e; });
    }).then(function(r){
      if(!r || !r.ok){
        // DI-14: a failed replace disarms its intent. The next unrelated
        // edit must never become an epoch-moving replace.
        if(replaceNextWrite && replaceNextWrite.state === st) replaceNextWrite = null;
        return r || { ok: false };
      }
      tombstones = Object.create(null);
      tombRemoved = Object.create(null);
      tombBase = Object.create(null);
      tombDirty = false;
      pendingClosedList = []; pendingClosed = null;
      if(pendingState && pendingState !== st){
        // DI-5: an edit parked during the replace is dropped deliberately
        // and said out loud, never written behind the replace.
        pendingState = null;
        try{ showToast('فيه تعديل اتعمل وقت الاستبدال ومتحفظش — راجعه لو محتاجه'); }catch(e){}
      }
      replaceNextWrite = null;
      store = st; mem = st; state = st;
      lastWritten = stampMapOf(st);
      lastActiveS = (st.active && st.active.s) || 0;
      rev++; accCacheClear();
      mirrorWrite(st);
      storeEmit();
      if(patch && Object.keys(patch).length){
        return settingsSet(patch).then(function(ok){
          return { ok: true, records: r.records, settingsOk: ok !== false };
        });
      }
      return { ok: true, records: r.records, settingsOk: true };
    });
  }
  function restoreSnapshot(id){
    // A09: a newer record is read-only, restore included.
    if(refuseNewer()) return Promise.resolve(false);
    if(!hydrated) return Promise.resolve(false);   // DI-16: schema unknown yet
    var key = snapId(id);
    if(key === null) return Promise.resolve(false);
    return STORAGE.dbGet('snapshots', key).then(function(rec){
      if(!rec || rec.__error || !rec.state) return false;
      var st = STORAGE.normalizeState(rec.state, { keepFuture: true });
      if(!st) return false;
      // R1.5: a pre-restore snapshot that did not land is not a safety net, and
      // a null flush was read as success. The restore asks first, like every
      // other destructive operation, and answers what the write actually did.
      return new Promise(function(res){
        safetyGate('pre-restore', function(){
          replaceStateAtomic(st, null).then(function(r){
            if(r && r.ok) refreshScreen();
            res(!!(r && r.ok));
          }, function(){ res(false); });
        }, function(){ res(false); });
      });
    }).catch(function(){ return false; });
  }

  function deleteSnapshot(id){
    // R1.6: a page reading a newer record deleted snapshots for real.
    if(refuseNewer()) return Promise.resolve(false);
    if(!hydrated) return Promise.resolve(false);   // DI-16: schema unknown yet
    var key = snapId(id);
    if(key === null) return Promise.resolve(false);
    return queuedSnap(function(){ return deleteSnapshotBoth(key); }).then(function(ok){ return !!ok; }).catch(function(){ return false; });
  }

  // v15: how much room the origin has, and whether the browser promised to
  // keep it. Never throws and never resolves a rejected promise: a browser
  // without the API reports supported:false and null numbers.
  function storageInfo(){
    var out = { supported: false, persisted: null, usage: null, quota: null };
    try{
      if(!navigator.storage || !navigator.storage.estimate) return Promise.resolve(out);
      out.supported = true;
      var p = Promise.resolve(null);
      if(navigator.storage.persisted) p = navigator.storage.persisted().catch(function(){ return null; });
      return p.then(function(pers){
        out.persisted = pers === true ? true : (pers === false ? false : null);
        return navigator.storage.estimate().then(function(est){
          if(est && typeof est.usage === 'number') out.usage = est.usage;
          if(est && typeof est.quota === 'number') out.quota = est.quota;
          // U-05: over 80% of the origin's quota, once a session. A backup taken
          // now is worth more than a banner after the write that fails.
          if(!spaceWarned && out.usage !== null && out.quota){ if(out.usage / out.quota > 0.8){ spaceWarned = true; paintSaveWarning(SAVE_SPACE_MSG); } }
          return out;
        }).catch(function(){ return out; });
      }).catch(function(){ return out; });
    }catch(e){ return Promise.resolve(out); }
  }
  function persistedFlag(){ return !!settingsGet('persisted'); }
  function setPersistedFlag(v){ settingsSet({ persisted: v ? 1 : 0 }); }
  // Asked once, after the first real mutation and never on a cold visit, so the
  // permission prompt rides on something the user just did.
  function askPersist(){
    if(diagActive) return;
    if(persistAsked) return;
    persistAsked = true;
    try{
      if(!navigator.storage || !navigator.storage.persist) return;
      var go = function(){
        navigator.storage.persist().then(function(ok){ setPersistedFlag(!!ok); }).catch(function(){});
      };
      if(navigator.storage.persisted){
        navigator.storage.persisted().then(function(already){
          if(already) setPersistedFlag(true); else go();
        }).catch(go);
        return;
      }
      go();
    }catch(e){}
  }


  // The single gate every stored byte passes through: types, finite bounds,
  // hex colours, chronological sanity. A tampered or truncated file lands on
  // an empty skeleton rather than on a state that poisons every total.
  // v15: the gate now says what it did. `report` counts what was kept and why
  // anything was dropped, so an import can tell the truth instead of showing
  // "رجعت البيانات" over a file that lost forty sessions.

  // The thin wrapper every existing call site uses: state only, no report.

  // D-09: one explicit switch for the shape of the stored object. `case 1` is a
  // no-op today because nothing moved between v1 and v2 — it exists so the next
  // change is written here instead of being guessed from which fields appear.


  // v18: the merge needs a per-record version, not a heuristic. `upd` is the
  // last-write time of that record, monotonic inside one page (two edits in the
  // same millisecond still order) and comparable across tabs because it is a
  // wall clock. Anything without one is a record written by v17 or earlier: its
  // end time is the only ordering that shape recorded, so it stands in.

  /* ==========================================================================
     LAYER 2 — StateStore
     One synchronous object, one revision counter, one pub/sub for the other
     tabs. Every read is a plain property access; nothing parses JSON on the
     render path any more.
     ========================================================================== */
  var BC = null, SID = 'x' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  try{ if(window.BroadcastChannel) BC = new BroadcastChannel('mzakerati_sync'); }catch(e){ BC = null; }
  var remoteTimer = null;

  function storeEmit(){
    if(!BC) return;
    try{ BC.postMessage({ rev: rev, updatedAt: Date.now(), senderId: SID }); }catch(e){}
  }
  // v15: the cross-tab signature is a handful of numbers, not a JSON.stringify
  // of the whole history twice per broadcast. It answers one question — did
  // anything land? — and the merge on write is what keeps the data safe.
  function stateSig(st){
    if(!st) return '-';
    var a = st.active, ss = st.sessions || [], bs = st.breaks || [], sj = st.subjects || [], h = 0, i;
    function mix(str){ str = String(str); for(var q = 0; q < str.length; q++) h = (h * 31 + str.charCodeAt(q)) % 2147483647; }
    for(i = 0; i < ss.length; i++) mix(ss[i].id + ':' + ss[i].sid + ':' + ss[i].s + ':' + ss[i].e + ':' + (ss[i].upd || 0) + ':' + (ss[i].note || '') + ':' + (ss[i].lid || '') + ';');
    var ls = st.lessons || [];
    for(i = 0; i < ls.length; i++) mix(ls[i].id + ':' + ls[i].sid + ':' + ls[i].title + ':' + ls[i].status + ':' + ls[i].ord + ':' + (ls[i].upd || 0) + ':' + (ls[i].revStep || 0) + ':' + (ls[i].revDue || 0) + ':' + (ls[i].revLast || 0) + ':' + (ls[i].doneAt || 0) + ';');
    var xs = st.exams || [];   // F1: an exam edit in another tab is a change too
    for(i = 0; i < xs.length; i++) mix(xs[i].id + ':' + xs[i].sid + ':' + xs[i].date + ':' + (xs[i].title || '') + ':' + (xs[i].targetMins || 0) + ':' + (xs[i].planStart || 0) + ':' + (xs[i].upd || 0) + ';');
    for(i = 0; i < bs.length; i++) mix(bs[i].id + ':' + bs[i].sid + ':' + bs[i].s + ':' + bs[i].e + ':' + (bs[i].upd || 0) + ':' + (bs[i].note || '') + ';');
    for(i = 0; i < sj.length; i++) mix(sj[i].id + ':' + sj[i].name + ':' + sj[i].color + ':' + (sj[i].upd || 0) + ':' + (sj[i].archived ? 1 : 0) + ':' + (sj[i].goal || 0) + ':' + (sj[i].weeklyGoal || 0) + ';');
    return ss.length + '|' + bs.length + '|' + sj.length + '|' + (st.lessons || []).length + '|' + (st.exams || []).length + '|' + h + '|' + activeSig(st) + '|' + STORAGE.numStamp(st.clearedAt, 0);
  }
  var pullInFlight = false, pullAgain = false, sigCache = { rev: -1, val: '' };
  function storePull(){
    if(diagActive){ diagPullWanted = true; return; }
    // D02: single-flight with a trailing pull. A broadcast arriving while a
    // loadAll is in flight used to start a second parallel full pull; now
    // it coalesces into exactly one more pull after this one settles.
    if(pullInFlight){ pullAgain = true; return; }
    if(remoteTimer) return;
    remoteTimer = setTimeout(function(){
      remoteTimer = null;
      if(!hydrated) return;
      pullInFlight = true;
      // Arena D-extra: land any pending edit against the OLD lastWritten
      // first, then read. Reading first and rebasing lastWritten under a
      // pending older state made the diff infer the other tab's new
      // records as deletions and erase them.
      flushPersist().then(function(){ return drainQueues(); }).then(function(){
      return loadAll(); }).then(function(saved){
        if(!saved){ if(readOnlyNewer && !sheetOpen()) refreshScreen(); return; }
        var norm = saved;
        var mine = store || STORAGE.emptyState();
        // v15: union, never replace. A remote copy that lacks a record this tab
        // already has must not delete it, and a local copy that is a superset
        // must not be thrown away for being different.
        // A03: except after a replace. An import or a restore in another tab
        // moved the epoch, and a tab that merges its old history back into that
        // would undo the import one record at a time.
        var merged, pullPersist = false;
        if(loadedEpoch > replaceEpoch){
          replaceEpoch = loadedEpoch;
          tombstones = Object.create(null);
          absorbTomb(tombStored);
          merged = applyTombstones(norm);
          pendingClosedList = []; pendingClosed = null;   // DI-1: epoch moved
        }else{
          merged = mergeStates(mine, norm, activeClearedAt);
          if(mergePendingClosed(merged) > 0) pullPersist = true;   // DI-1
          // DI-15: two tabs started timers at once; the deterministic winner
          // runs, the local loser is closed into a record instead of
          // vanishing (only when a timer is still running — a cleared
          // merged active may be the other tab discarding on purpose).
          var la = mine.active, na = norm.active;
          if(la && na && la.iid && na.iid && la.iid !== na.iid &&
             merged.active && merged.active.iid === na.iid){
            var lid2 = ('c' + la.iid).slice(0, 24);
            var exists2 = merged.sessions.some(function(r){ return r.id === lid2; }) ||
                          merged.breaks.some(function(r){ return r.id === lid2; });
            var lend = Date.now();
            if(!exists2 && lend - la.s >= MIN_JUNK){
              var lrec = { id: lid2, sid: la.sid, s: la.s, e: lend, note: la.note || '', upd: lend };
              if(la.type === 'break'){ merged.breaks.push(lrec); pendingClosedAdd('break', lrec); }
              else{
                if(la.lid) lrec.lid = la.lid;
                merged.sessions.push(lrec); pendingClosedAdd('study', lrec);
              }
              merged.sessions.sort(function(x, y){ return x.s - y.s; });
              merged.breaks.sort(function(x, y){ return x.s - y.s; });
              pullPersist = true;
              try{ showToast('كان فيه مؤقّت شغال في تاب تاني، فحفظنا اللي كان شغال هنا كجلسة'); }catch(e){}
            }
          }
        }
        // v16.1 dropped the timer here whenever the stored copy had none and
        // ours was older than three seconds. v18 removed that: the clear now
        // travels inside the state as `clearedAt`, so mergeStates answers it
        // for every page, and the old rule could drop a timer this tab had
        // just started before its own write landed.
        if(sigCache.rev !== rev){ sigCache = { rev: rev, val: stateSig(mine) }; }
        if(stateSig(merged) === sigCache.val && !pullPersist) return;   // already in step
        var wasOpen = typeof sheetOpen === 'function' && sheetOpen();
        store = merged; mem = merged; state = merged; lastWritten = stampMapOf(norm);
        if(pendingState) pendingState = merged;   // rebind: never write pre-pull state
        lastActiveS = (merged.active && merged.active.s) || 0;
        rev++; accCacheClear();
        // D-02: loadAll() above replaced the day buckets, so the running totals
        // that answer "all time" and the streak are re-derived from them now.
        if(!allTimeFromRollup()) allTimeRebuild(merged);
        // A sheet on screen owns the frame: repaint once it closes instead of
        // pulling the form out from under whoever is filling it.
        if(pullPersist) persist(merged);
        if(wasOpen) pendingRemoteRefresh = true;
        else refreshScreen();
      }).then(function(){
        pullInFlight = false;
        if(pullAgain){ pullAgain = false; storePull(); }
      }, function(){
        pullInFlight = false;
        if(pullAgain){ pullAgain = false; storePull(); }
      });
    }, 120);
  }
  if(BC){
    BC.onmessage = function(e){
      if(!e || !e.data || e.data.senderId === SID) return;
      if(e.data.settings) settingsReload();
      else storePull();
    };
  }
  if(window.addEventListener){
    // S1.4: the settings ping listener is registered whether or not
    // BroadcastChannel exists. It used to live only in the no-BC branch, so
    // settings never synced in BC browsers. The mirror pull stays no-BC
    // only, where it is the cross-tab signal.
    window.addEventListener('storage', function(e){
      if(!e) return;
      if(e.key === SET_PING) settingsReload();
      else if(!BC && e.key === MIRROR_KEY) storePull();
    });
  }

  // Always hands back a usable state, synchronously. Before IndexedDB answers
  // it is the mirror (subjects + live timer); after, it is the real object.
  function load(){
    if(store) return store;
    store = mirrorRead() || (mem && STORAGE.normalizeState(mem, { keepFuture: true })) || STORAGE.emptyState();
    lastActiveS = (store.active && store.active.s) || 0;
    return store;
  }
  // What the timer was doing at the last moment this page knew: a transition
  // from "running" to "nothing" is a clear, and it is stamped here because the
  // call sites mutate the shared state object before calling save().
  function noteActive(s){
    if(s && s.active && s.active.s){ lastActiveS = s.active.s; }
    else if(lastActiveS){ activeClearedAt = Date.now(); lastActiveS = 0; }
    // v18: the clear is written into the state that is about to be persisted,
    // so every page — including one that has not heard the broadcast yet —
    // merges to the same answer.
    if(s && activeClearedAt && !(s.clearedAt > 0)) s.clearedAt = activeClearedAt;
    else if(s && activeClearedAt && s.clearedAt < activeClearedAt) s.clearedAt = activeClearedAt;
  }
  function save(s){
    if(!s) return;
    // A09: the last line of defence for a page reading a newer record.
    if(readOnlyNewer) return;
    noteActive(s);
    store = s;
    mem = s;
    rev++;
    accCacheClear();
    if(!hydrated) mutatedBeforeHydrate = true;
    mirrorWrite(s);
    persist(s);
    try{ armTargetAlert(); }catch(e){}   // ST-8: every timer change re-arms the target timeout
    // The first real change is the moment to ask the browser to keep this
    // origin's data: never on a cold visit, never before the user did something.
    askPersist();
  }

  /* ---------- the numbers ---------- */
  // A running session is counted as a session that ends "now", so the totals on
  // screen move while it runs instead of appearing only after it is stopped.
  function withLive(list, act, now){
    var out = list.slice();
    // ST-10: the live interval carries its lesson link and note, like the
    // record it will become.
    if(act && act.s < now) out.push({ id: '__live', sid: act.sid, s: act.s, e: now, running: true, lid: act.lid, note: act.note });
    return out;
  }
  function studyList(st, now){ return withLive(st.sessions, st.active && st.active.type === 'study' ? st.active : null, now); }
  function breakList(st, now){ return withLive(st.breaks, st.active && st.active.type === 'break' ? st.active : null, now); }

  // Every interval is clipped to [from, to) and split at midnight and at the hour,
  // so a session that crosses midnight feeds both days honestly.
  function newAcc(wantItems){
    // C02: one semantics everywhere (scan, rollup, stats, assistant):
    // minutes clipped to the window split at midnight; `count`/`subjCount`
    // count sessions OVERLAPPING the window (the average's divisor);
    // `startedCount`/`startedSubjCount` count sessions that STARTED in it
    // (the number a person reads); `longest` is the longest clipped
    // contribution, `longestFull` the longest session that started inside.
    var r = { ms: 0, count: 0, startedCount: 0, longest: 0, longestFull: 0, startedSubjCount: zeroMap(),
      // U-09: `items` is one object per record in the window, and exactly one
      // function in the app reads it. A cached aggregate that does not need it
      // does not build it, so memory follows what is on screen, not the history.
      byDay: zeroMap(), byHour: [], bySubj: zeroMap(), subjCount: zeroMap(), items: wantItems ? [] : null };
    for(var h = 0; h < 24; h++) r.byHour.push(0);
    return r;
  }
  function addInterval(r, it, from, to, now){
    // v18 (I4): time is only counted once it has happened. A record that ends
    // in the future — typed by hand before v18, imported from a backup, or
    // written by an older build — contributes only the part that has already
    // passed, so a typo can never inflate a day, a streak or a trend. `now` is
    // the clock of the caller, so a total asked for a past instant is the total
    // that instant had.
    var capNow = now || Date.now();
    if(it.e > capNow) it = { id: it.id, sid: it.sid, s: it.s, e: capNow, note: it.note, lid: it.lid, running: !!it.running };   // ST-10: lid survives the future clip
    if(it.e <= from || it.s >= to) return r;
    var a = Math.max(it.s, from), b = Math.min(it.e, to);
    if(b <= a) return r;
    var dur = b - a;
    r.ms += dur;
    r.count++;
    // B-02: every other figure here is clipped to [from, to); `longest` used to
    // be the raw record length, so one 23:00-02:00 session reported a 60-minute
    // day next to a 180-minute "longest session". It is now the longest clipped
    // contribution, and the full length is kept separately for the label.
    if(dur > r.longest) r.longest = dur;
    if(it.s >= from && it.s < to){
      r.startedCount++;
      var sk2 = it.sid || '__none';
      r.startedSubjCount[sk2] = (r.startedSubjCount[sk2] || 0) + 1;
      if(it.e - it.s > r.longestFull) r.longestFull = it.e - it.s;
    }
    if(r.items) r.items.push({ id: it.id, sid: it.sid, s: it.s, e: it.e, ms: dur, running: !!it.running, note: it.note, lid: it.lid });   // ST-10
    var kk = it.sid || '__none';
    r.bySubj[kk] = (r.bySubj[kk] || 0) + dur;
    r.subjCount[kk] = (r.subjCount[kk] || 0) + 1;
    // v15: a local day is not always 86,400,000ms. Africa/Cairo 2026-10-29 is
    // 25 hours long (DST ends 30 Oct 00:00) and 2026-04-24 is 23 hours long.
    // midnight(cur)+DAY lands inside the 29th on the long day, which made
    // segEnd === cur and spun this loop forever on the main thread — a session
    // stored across that night froze the app on every open. addDays() goes
    // through Date.setDate, which is calendar-correct across a transition, and
    // a hard iteration cap means no loop here can ever hang the tab again.
    var spins = 0, spinCap = Math.ceil((b - a) / HOUR) + 4;
    var cur = a;
    while(cur < b && spins++ < spinCap){
      var segEnd = Math.min(b, addDays(cur, 1));
      var k = dayKey(cur);
      r.byDay[k] = (r.byDay[k] || 0) + (segEnd - cur);
      cur = segEnd;
    }
    // The hour buckets come from the local date too, so the repeated hour on
    // the long day is deliberate: both passes land in the same slot, which is
    // the honest reading of "what time of day was it".
    var spins2 = 0;
    var c2 = a;
    while(c2 < b && spins2++ < spinCap){
      var hEnd = nextHour(c2);
      var hSeg = Math.min(b, hEnd);
      r.byHour[new Date(c2).getHours()] += (hSeg - c2);
      c2 = hSeg;
    }
    return r;
  }
  // U-10: the first index whose record starts at or after `t`. The lists are
  // sorted by `s`, so a window query can start at `from - MAX_KEEP` instead of
  // at index 0 and stop at `to`: the cost becomes the records inside the
  // window, not the records stored.
  function lowerBoundByStart(list, t){
    var lo = 0, hi = list.length, mid;
    while(lo < hi){
      mid = (lo + hi) >> 1;
      if(list[mid] && list[mid].s < t) lo = mid + 1; else hi = mid;
    }
    return lo;
  }
  function accumulate(list, from, to, now, wantItems){
    var r = newAcc(wantItems);
    for(var i = lowerBoundByStart(list, from - MAX_KEEP); i < list.length; i++){
      if(list[i] && list[i].s >= to) break;
      addInterval(r, list[i], from, to, now);
    }
    return r;
  }

  // ---- revision-keyed memo: the 1-second tick must not walk the whole history
  var accCache = Object.create(null), accCacheN = 0, allCache = null;
  var accCacheRecords = 0;   // D02: retained cost of cached entries, not list lengths
  var accCacheOrder = [], accCacheCost = Object.create(null);
  var accWithLiveCalls = 0;   // diagnostics: the ticker must not come through here
  function accCacheClear(){ accCache = Object.create(null); accCacheN = 0; accCacheRecords = 0; accCacheOrder = []; accCacheCost = Object.create(null); allCache = null; ovCache = { rev: -1, val: null }; actCache = { key: '', val: null }; futureMemoClear(); examPrefixCache = { rev: -1, bySid: null }; sesPassCache = null; }
  // A10: a map keyed by a subject id is a null-prototype object. On a plain one,
  // a subject called «__proto__» or «toString» did not land in the map at all,
  // and its minutes disappeared from every total that read the map.
  function zeroMap(){ return Object.create(null); }
  function cloneMap(m){ var o = Object.create(null); for(var k in m) o[k] = m[k]; return o; }

  // One open interval added to an already-computed result. The cached object is
  // never mutated: byDay/bySubj/byHour/items are copied first, so the memo stays
  // reusable for the next second of the same session.
  function accWithLive(base, act, from, to, now){
    accWithLiveCalls++;
    var r = {
      ms: base.ms, count: base.count, startedCount: base.startedCount,
      longest: base.longest, longestFull: base.longestFull,
      byDay: cloneMap(base.byDay), byHour: base.byHour.slice(),
      bySubj: cloneMap(base.bySubj), subjCount: cloneMap(base.subjCount), startedSubjCount: cloneMap(base.startedSubjCount || {}),
      items: base.items ? base.items.slice() : null
    };
    // ST-10: the caller's clock, not the device's — a fixed-clock caller
    // (diagnostics, corpus) must get the live minutes as of ITS now.
    return addInterval(r, { id: '__live', sid: act.sid, s: act.s, e: now, running: true, note: act.note, lid: act.lid }, from, to, now);
  }
  // The completed-record half of the memo, with no live interval folded in. The
  // one-second ticker reads this and adds a single number, so a running session
  // no longer copies five containers every second (P-04).
  // v18: a list that holds a record ending after `now` changes its own total as
  // the clock moves, so it is summed fresh instead of being memoised at the
  // moment it was first read. The latest end is scanned once per revision.
  var maxEndCache = { rev: -1, study: 0, brk: 0 };
  function maxEndOf(list){
    var m = 0;
    for(var i = 0; i < list.length; i++){ var e = (list[i] && list[i].e) || 0; if(e > m) m = e; }
    return m;
  }
  function listHasFuture(kind, st, now){
    // D02: the cache is keyed by the live revision, so only the live store
    // may fill it. A foreign state (corpus fixture, comparison) filling it
    // poisoned the live answer for the rest of the revision.
    if(st && st !== store){
      return maxEndOf(kind === 'study' ? (st.sessions || []) : (st.breaks || [])) > (now || Date.now());
    }
    if(maxEndCache.rev !== rev){
      maxEndCache = { rev: rev, study: maxEndOf((st && st.sessions) || []), brk: maxEndOf((st && st.breaks) || []) };
    }
    var m = kind === 'study' ? maxEndCache.study : maxEndCache.brk;
    return m > (now || Date.now());
  }
  // D02: one future-ending record forces the scan path for its kind. Repeated
  // calls in the same render/question share the same `now`, so memoising on
  // the exact (rev, kind, window, items, now) keeps the answer exact while
  // collapsing the repeats. A new second is a new key.
  var futureMemo = Object.create(null), futureMemoRev = -1, futureMemoOrder = [];
  var futureMemoCost = Object.create(null), futureMemoRecords = 0;
  var FUTURE_MEMO_CAP = 150000;   // PF-1: same retained-cost bound as accCache
  function futureMemoClear(){
    futureMemo = Object.create(null); futureMemoOrder = [];
    futureMemoCost = Object.create(null); futureMemoRecords = 0; futureMemoRev = rev;
  }
  function futureScan(kind, st, from, to, now, wantItems){
    if(!st || st !== store) return accumulate(kind === 'study' ? st.sessions : st.breaks, from, to, now, wantItems);
    if(futureMemoRev !== rev) futureMemoClear();
    var k = kind + '|' + from + '|' + to + '|' + (wantItems ? 1 : 0) + '|' + now;
    if(!futureMemo[k]){
      var base = accumulate(kind === 'study' ? st.sessions : st.breaks, from, to, now, wantItems);
      // PF-1: the old bound was 200 KEYS, each retaining a whole window's
      // items — 200 x 250k items at the cap. Account what an entry retains
      // (items + day/subject buckets), evict oldest-first, and never store
      // a single entry larger than the cap: it is answered, not retained.
      var cost = (base.items ? base.items.length : 0) +
        Object.keys(base.byDay || {}).length + Object.keys(base.bySubj || {}).length + 8;
      if(cost > FUTURE_MEMO_CAP) return base;
      while(futureMemoOrder.length && (futureMemoOrder.length >= 200 || futureMemoRecords + cost > FUTURE_MEMO_CAP)){
        var oldKey = futureMemoOrder.shift();
        if(futureMemo[oldKey]){ delete futureMemo[oldKey]; futureMemoRecords -= (futureMemoCost[oldKey] || 0); delete futureMemoCost[oldKey]; }
      }
      futureMemo[k] = base; futureMemoOrder.push(k);
      futureMemoCost[k] = cost; futureMemoRecords += cost;
    }
    return futureMemo[k];
  }
  function accBase(kind, st, from, to, now, wantItems){
    // U-16: the three shortcuts below (the running total, the rollup window and
    // the window cache) are all built from the live store: the rollup is that
    // store's, and the cache is keyed on its revision. A state handed in from
    // outside - the assistant corpus, a comparison, a check - is not that
    // store, so it is summed from its own records. Without this the corpus read
    // the live rollup and every fixture answered 0د.
    var live = !st || st === store;
    // D-04 (v24.6.7): a record that has not finished contributes only the part
    // that has happened, and neither the rollup nor the running total knows the
    // clock. A store holding one is summed by the scan, whatever the window is.
    // This test used to sit BELOW the two shortcuts, so a window answered from
    // them counted a future-ending record in full: the home screen read two
    // hours where the statistics screen read ten minutes.
    if(listHasFuture(kind, st, now)) return futureScan(kind, st, from, to, now, wantItems);
    // U-11: a whole-day window that does not need the per-record list is
    // answered from the day buckets, so it costs the days in the window.
    // The all-time window is answered by the running total, which is O(1). A
    // whole-day window that is not the whole history is summed from the day
    // buckets. Both are the numbers a scan would give, by construction.
    if(live && !wantItems && rollupState && allTimeAgg && isMidnight(from) && dayKey(from) <= rollupFirst && dayKey(to - 1) >= rollupLast && (isMidnight(to) || to === (now || Date.now()) + 1)){
      return kind === 'study' ? allTimeAgg.study : allTimeAgg.breaks;
    }
    if(live && !wantItems && rollupState && isMidnight(from) && (isMidnight(to) || to === (now || Date.now()) + 1)){
      var rw = rollupWindow(rollupState, from, to);
      // C02: the buckets know started counts; the overlapping count (the
      // average's divisor) also includes records that started before the
      // window and run into it. Those live in [from - MAX_KEEP, from), a
      // boundary lookup, so no ROLLUP_V bump is needed for exact parity
      // with the scan. Their clipped contribution can also be the longest.
      var bList = kind === 'study' ? st.sessions : st.breaks;
      var bCount = 0, bLongest = 0;
      for(var bi = lowerBoundByStart(bList, from - MAX_KEEP); bi < bList.length; bi++){
        var br = bList[bi];
        if(!br || br.s >= from) break;
        if(br.e > from){
          bCount++;
          // DI-10: kind-symmetric boundary — a break crossing into the
          // window counts for its subject exactly like a session does.
          var bk = br.sid || '__none';
          if(kind === 'study') rw.subjCount[bk] = (rw.subjCount[bk] || 0) + 1;
          else rw.brkSubjCount[bk] = (rw.brkSubjCount[bk] || 0) + 1;
          var bSeg = Math.min(br.e, to) - from;
          if(bSeg > bLongest) bLongest = bSeg;
        }
      }
      if(kind === 'study') return { ms: rw.studyMs, count: rw.sessions + bCount, startedCount: rw.startedSessions,
        longest: Math.max(rw.longest, bLongest), longestFull: rw.longestFull, byDay: rw.byDay, byHour: rw.byHour,
        bySubj: rw.bySubj, subjCount: rw.subjCount, startedSubjCount: rw.startedSubjCount, items: null };
      return { ms: rw.brkMs, count: rw.breaks + bCount, startedCount: rw.startedBreaks,
        longest: Math.max(rw.longestBreak, bLongest), longestFull: rw.longestBreakFull, byDay: rw.brkByDay, byHour: rw.brkByHour,
        bySubj: rw.brkBySubj, subjCount: rw.brkSubjCount, startedSubjCount: rw.brkStartedSubjCount, items: null };
    }
    // A foreign state has no revision of its own to key on, so it is not
    // cached at all.
    if(!live) return accumulate(kind === 'study' ? st.sessions : st.breaks, from, to, now, wantItems);
    // U-09: the flag is part of the key, so a window computed without items is
    // never handed to a caller that asked for them.
    var key = rev + '|' + kind + '|' + from + '|' + to + '|' + (wantItems ? 1 : 0);
    var base = accCache[key];
    if(!base){
      base = accumulate(kind === 'study' ? st.sessions : st.breaks, from, to, now, wantItems);
      // D02: account what the entry actually retains (items + day/subject
      // buckets), evict oldest entries one by one until it fits, and never
      // store a single entry larger than the cap. The old accounting added
      // the whole list length, so one all-time entry blew the cap and the
      // next insert wiped the whole cache (and allCache/ovCache with it).
      var cost = (base.items ? base.items.length : 0) +
        Object.keys(base.byDay || {}).length + Object.keys(base.bySubj || {}).length + 8;
      if(cost <= 150000){
        while(accCacheOrder.length && (accCacheN >= 200 || accCacheRecords + cost > 150000)){
          var oldKey = accCacheOrder.shift();
          if(accCache[oldKey]){ delete accCache[oldKey]; accCacheN--; accCacheRecords -= (accCacheCost[oldKey] || 0); delete accCacheCost[oldKey]; }
        }
        accCache[key] = base; accCacheN++; accCacheRecords += cost;
        accCacheOrder.push(key); accCacheCost[key] = cost;
      }
    }
    return base;
  }
  function accFor(kind, st, from, to, now, wantItems){
    now = now || Date.now();
    var base = accBase(kind, st, from, to, now, wantItems);
    var act = st.active;
    if(!act || act.s >= now) return base;
    if(kind === 'study' && act.type !== 'study') return base;
    if(kind === 'break' && act.type !== 'break') return base;
    return accWithLive(base, act, from, to, now);
  }
  // Everything the ticker needs, as plain numbers: today's study and break
  // totals, this week's study, and the running subject's day and week shares.
  // No containers are copied, so a tick allocates nothing that grows with the
  // day's session count.
  function liveTotals(act, now){
    var out = { liveMs: 0, studyDay: 0, brkDay: 0, studyWeek: 0, subjDay: 0, subjWeek: 0, startedToday: false };
    var st = store || state;
    if(!act || !st || act.s >= now) return out;
    var liveMs = now - act.s;
    out.liveMs = liveMs;
    var HW = homeWindows(st, now);
    var t0 = HW.day.from, ws = HW.week.from;
    var isStudy = act.type === 'study';
    var dayShare = isStudy ? Math.max(0, now - Math.max(act.s, t0)) : 0;
    var weekShare = isStudy ? Math.max(0, now - Math.max(act.s, ws)) : 0;
    var brkShare = isStudy ? 0 : Math.max(0, now - Math.max(act.s, t0));
    out.startedToday = act.s >= t0;
    // ST-10: thread the caller's now, so a future-ending record is clipped
    // at that instant, not at the device clock.
    var dBase = accBase('study', st, HW.day.from, HW.day.to, now);
    var bBase = accBase('break', st, HW.day.from, HW.day.to, now);
    var wBase = accBase('study', st, HW.week.from, HW.week.to, now);
    out.studyDay = dBase.ms + dayShare;
    out.brkDay = bBase.ms + brkShare;
    out.studyWeek = wBase.ms + weekShare;
    if(isStudy && act.sid){
      out.subjDay = (dBase.bySubj[act.sid] || 0) + dayShare;
      out.subjWeek = (wBase.bySubj[act.sid] || 0) + weekShare;
    }
    return out;
  }
  function accStudy(st, from, to, now, wantItems){ return accFor('study', st, from, to, now, wantItems); }

  // v18 (I3): the one place the home screen's windows come from. `rangeOf`
  // already knew that a day is a calendar day; the home screen did not, and
  // built "today" as midnight + 86,400,000 ms — which ends at 23:00 on the
  // 25-hour day and at 01:00 the next morning on the 23-hour one. Every home
  // figure now comes from here, so the hero, the ticker, the goals card and
  // the statistics screen cannot disagree about the same minutes.
  function homeWindows(st, now){
    st = st || store || STORAGE.emptyState();
    now = now || Date.now();
    return { day: rangeOf('day', st, now), week: rangeOf('week', st, now) };
  }
  function accBreak(st, from, to, now, wantItems){ return accFor('break', st, from, to, now, wantItems); }

  // The whole-history index, rebuilt only when the revision moves: the day map
  // and the hour-of-day map for every completed record, computed once.
  function allIndex(st){
    if(st && st !== store){
      var foreign = aggFor(st);
      return { rev: null, study: foreign.study, breaks: foreign.breaks };
    }
    if(allCache && allCache.rev === rev) return allCache;
    // U-11: the all-time totals are a running sum, so this costs nothing.
    if(!allTimeAgg) allTimeRebuild(st);
    allCache = { rev: rev, study: allTimeAgg.study, breaks: allTimeAgg.breaks };
    return allCache;
  }
  function accAll(st, kind, now, wantItems){
    now = now || Date.now();
    // D-04 (v24.6.7): the running total has no clock either. A store holding a
    // record that ends in the future is summed from its records instead, the
    // same way the scan does it.
    // S03: wantItems must scan; the running total has items:null.
    // S04: a future record must not drop the live interval either.
    var base;
    if(wantItems) base = accumulate(kind === 'study' ? st.sessions : st.breaks, 0, now + 1, now, true);
    else if(listHasFuture(kind, st, now)) base = futureScan(kind, st, 0, now + 1, now, wantItems);
    else {
      var idx = allIndex(st);
      base = kind === 'study' ? idx.study : idx.breaks;
    }
    var act = st.active;
    if(!act || act.s >= now) return base;
    if(kind === 'study' && act.type !== 'study') return base;
    if(kind === 'break' && act.type !== 'break') return base;
    return accWithLive(base, act, 0, now + 1, now);
  }

  // offset shifts the window back in whole periods: 0 is the current one, -1
  // the one before it. 'all' ignores it, because there is nothing behind it.
  function rangeOf(kind, st, now, offset){
    offset = offset || 0;
    var t0 = midnight(now);
    if(kind === 'week'){
      var ws = addDays(startOfWeek(now), offset * 7);
      var wl = offset === 0 ? 'الأسبوع ده'
        : (offset === -1 ? 'الأسبوع اللي فات' : fmtDayShort(ws) + ' – ' + fmtDayShort(addDays(ws, 6)));
      return { kind: 'week', from: ws, to: addDays(ws, 7), pFrom: addDays(ws, -7), pTo: ws, label: wl, offset: offset };
    }
    if(kind === 'month'){
      var d = new Date(now);
      var tgt = new Date(d.getFullYear(), d.getMonth() + offset, 1);
      var ms = tgt.getTime();
      var me = new Date(tgt.getFullYear(), tgt.getMonth() + 1, 1).getTime();
      var ps = new Date(tgt.getFullYear(), tgt.getMonth() - 1, 1).getTime();
      var ml = offset === 0 ? 'الشهر ده'
        : (offset === -1 ? 'الشهر اللي فات' : MONTHS[tgt.getMonth()] + ' ' + tgt.getFullYear());
      return { kind: 'month', from: ms, to: me, pFrom: ps, pTo: ms, label: ml, offset: offset };
    }
    if(kind === 'all'){
      // v15: the window starts at the earliest record of either kind. A break
      // logged before the first session, or a timer started before it, used to
      // clip real minutes off the all-time total.
      var first = t0;
      if(st.sessions.length) first = st.sessions[0].s;
      if(st.breaks.length && st.breaks[0].s < first) first = st.breaks[0].s;
      if(!st.sessions.length && !st.breaks.length) first = t0;
      if(st.active && st.active.s < first) first = st.active.s;
      return { kind: 'all', from: midnight(first), to: now + 1, pFrom: null, pTo: null, label: 'كل الوقت', offset: 0 };
    }
    var d0 = addDays(t0, offset);
    var dl = offset === 0 ? 'النهاردة' : (offset === -1 ? 'أمس' : fmtDayLong(d0));
    return { kind: 'day', from: d0, to: addDays(d0, 1), pFrom: addDays(d0, -1), pTo: d0, label: dl, offset: offset };
  }

  function periodStats(st, from, to, now, wantItems){
    var study = accStudy(st, from, to, now, wantItems);
    // D02: no caller reads break items; asking for them disabled the rollup
    // shortcut and built one object per break in the window.
    var brk = accBreak(st, from, to, now, false);
    var days = 0, bestKey = null, bestMs = 0;
    for(var k in study.byDay){
      if(study.byDay[k] <= 0) continue;
      days++;
      if(study.byDay[k] > bestMs){ bestMs = study.byDay[k]; bestKey = k; }
    }
    var total = study.ms + brk.ms;
    return {
      from: from, to: to, study: study, brk: brk, days: days,
      bestDay: bestKey ? { key: bestKey, ms: bestMs } : null,
      breakPct: total > 0 ? Math.round((brk.ms / total) * 100) : 0,
      // C02: clipped minutes over sessions overlapping the window — the
      // assistant's definition, so a 23:00-01:00 session plus 30m today
      // averages 45m here and there, not 90m.
      avg: study.count > 0 ? Math.round(study.ms / study.count) : 0
    };
  }

  // v16 (B-12): two records can legitimately overlap (the clash sheet's force
  // path), and the app used to sum both in silence. This walks the sorted list
  // once and returns every overlapping pair plus the minutes counted twice, so
  // the data card can say it out loud instead of hiding it.
  // U-17: the assistant asks for this on every snapshot build and it sorts
  // every record to answer. On a 73,000-record store that sort was most of the
  // cost of one question, so the answer is kept for the revision it came from:
  // records change only when the revision does.
  var ovCache = { rev: -1, val: null };
  function findOverlaps(st, now){
    var foreign = !!st && st !== store;
    // ST-10/ST-6: the caller's clock. Overlaps that have not happened yet
    // are not double-counted minutes yet, exactly as the totals clip them.
    var nowOv = now || Date.now();
    var ovKey = rev + '|' + Math.floor(nowOv / 60000);
    if(!foreign && ovCache.rev === ovKey && ovCache.val) return ovCache.val;
    var out = { pairs: [], ms: 0, ids: {}, recs: 0, pairsCapped: false };
    // C04: study, breaks and the running timer share one clock, so an
    // overlap between any two of them double-counts the same minutes. The
    // data card's "every minute counted once" reads this.
    var list = [];
    var srcLists = [(st && st.sessions) || [], (st && st.breaks) || []];
    for(var li = 0; li < srcLists.length; li++){
      for(var lj = 0; lj < srcLists[li].length; lj++){
        var src = srcLists[li][lj];
        if(!src || src.s >= nowOv) continue;   // ST-6: future-only record
        list.push(src.e > nowOv ? { id: src.id, sid: src.sid, s: src.s, e: nowOv } : src);
      }
    }
    if(st && st.active && st.active.s < nowOv){
      list.push({ id: '__live', sid: st.active.sid, s: st.active.s, e: Math.min(nowOv, st.active.s + MAX_KEEP) });
    }
    list.sort(function(a, b){ return a.s - b.s || a.e - b.e; });
    // PF-3: the old pair loop was quadratic under dense overlap (20,000
    // mutually overlapping records: ~14 s desktop, ~103 s on the audit VM)
    // although its output was capped at 500 pairs. Everything it reported
    // is a sweep: double-counted minutes are the measure of time covered
    // by >= 2 records, a record participates iff it overlaps a neighbour
    // in start order (previous max end, or the next start), and the exact
    // pair count is sum over records of earlier records still open at
    // their start. Only the first 500 pairs are enumerated, and the
    // active list that enumerates them is dropped once the cap is hit —
    // every member of it pairs with the current record, so the work
    // before the cap is bounded by the pairs actually produced.
    // `ids` retains exactly the participating records (<= the 250k record
    // cap): the sessions overlap filter reads it, so capping it would
    // silently hide records from that filter.
    out.ids = Object.create(null);   // DI-11: '__proto__' is an id too
    var ends = [], ei;
    for(ei = 0; ei < list.length; ei++) ends.push(list[ei].e);
    ends.sort(function(a, b){ return a - b; });
    function endsLE(t){   // count of ends <= t
      var lo = 0, hi = ends.length, mid;
      while(lo < hi){ mid = (lo + hi) >> 1; if(ends[mid] <= t) lo = mid + 1; else hi = mid; }
      return lo;
    }
    var maxEndBefore = 0, pairsTotal = 0;
    for(var i = 0; i < list.length; i++){
      var it = list[i];
      pairsTotal += i - endsLE(it.s);
      if(it.s < maxEndBefore || (i + 1 < list.length && list[i + 1].s < it.e))
        out.ids[it.id] = 1;
      if(it.e > maxEndBefore) maxEndBefore = it.e;
    }
    out.pairsTotal = pairsTotal;
    out.pairsCapped = pairsTotal > 500;
    // double-counted measure: sweep starts (already sorted) against ends.
    var cov = 0, si2 = 0, ei2 = 0, prevT = null;
    while(si2 < list.length || ei2 < ends.length){
      var t = Math.min(si2 < list.length ? list[si2].s : Infinity,
                       ei2 < ends.length ? ends[ei2] : Infinity);
      if(prevT !== null && cov >= 2 && t > prevT) out.ms += t - prevT;
      while(ei2 < ends.length && ends[ei2] === t){ cov--; ei2++; }
      while(si2 < list.length && list[si2].s === t){ cov++; si2++; }
      prevT = t;
    }
    // first 500 pairs, in the order the old loop produced them
    if(pairsTotal > 0){
      var activeOv = [];
      for(var pi = 0; pi < list.length && out.pairs.length < 500; pi++){
        var pit = list[pi];
        activeOv = activeOv.filter(function(x){ return x.e > pit.s; });
        for(var oi = 0; oi < activeOv.length && out.pairs.length < 500; oi++){
          var prev = activeOv[oi];
          var lo2 = Math.max(prev.s, pit.s), hi2 = Math.min(prev.e, pit.e);
          if(hi2 > lo2) out.pairs.push({ a: prev.id, b: pit.id, ms: hi2 - lo2, s: lo2, e: hi2 });
        }
        activeOv.push(pit);
      }
    }
    out.recs = Object.keys(out.ids).length;
    if(!foreign) ovCache = { rev: ovKey, val: out };
    return out;
  }

  // v16 (B-03): whole calendar days between two instants. The old
  // (midnight(a) - midnight(b)) / DAY is a millisecond division across days that
  // are not all 86,400,000ms long.
  function calendarDays(from, to){
    // S08: exact calendar difference, no silent 4000-day cap.
    var a = new Date(midnight(from)), b = new Date(midnight(to));
    var n = Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) -
      Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000);
    return n > 0 ? n : 0;
  }

  // v16 (B-03, B-05): one place decides a period's numbers, its comparison and
  // its divisor, so the KPI, the hero pill and the copied summary cannot
  // disagree. While a period is still running the comparison is like-for-like:
  // today at 09:00 is measured against yesterday up to 09:00, never against a
  // whole yesterday.
  function periodCompare(st, kind, offset, now, wantItems){
    var r = rangeOf(kind, st, now, offset);
    var cur = periodStats(st, r.from, r.to, now, wantItems);
    var prevFull = r.pFrom === null ? null : periodStats(st, r.pFrom, r.pTo, now);
    var partial = offset === 0 && kind !== 'all' && r.pFrom !== null && now < r.to;
    var prev = prevFull;
    if(partial && prevFull){
      // C02: like-for-like by wall clock, not elapsed milliseconds. On
      // 24 Apr 2026 (23-hour day) noon compares to 12:00 yesterday, not
      // 11:00; adding elapsed ms across a DST boundary skews by an hour.
      var dn = new Date(now);
      var dayOff = calendarDays(r.from, midnight(now));
      var pDay = new Date(addDays(r.pFrom, dayOff));
      var pWall = new Date(pDay.getFullYear(), pDay.getMonth(), pDay.getDate(),
        dn.getHours(), dn.getMinutes(), dn.getSeconds(), dn.getMilliseconds()).getTime();
      var pTo = Math.min(r.pTo, pWall);
      prev = periodStats(st, r.pFrom, Math.max(pTo, r.pFrom + 1), now);
    }
    // C02: the divisor is the elapsed calendar days of the period including
    // today, because the total includes today's minutes. Dividing by
    // finished days only read 75m/day on a 60m/day week. This matches the
    // assistant's bDaysInWindow.
    var endIncl = Math.min(r.to, addDays(midnight(now), 1));
    var spanDays = Math.max(1, calendarDays(r.from, midnight(endIncl)) + (midnight(endIncl) === endIncl ? 0 : 1));
    return { r: r, cur: cur, prev: prev, prevFull: prevFull, partial: partial,
      spanDays: spanDays, avgDaily: Math.round(cur.study.ms / spanDays) };
  }

  // v16 (B-11): rest measured the way a study plan measures it — rest minutes
  // per hour of study — derived from the same accumulator as the share.
  function restPerHourMs(cur){
    if(!cur || !cur.study.ms) return 0;
    return Math.round(cur.brk.ms / (cur.study.ms / HOUR));
  }

  // v16 (B-06): a day header is the day's summary, so it carries the breaks the
  // rows underneath it list.
  function dayHeadText(lbl, studyMs, brkMs){
    return lbl + ' · ' + fmtDur(studyMs) + (brkMs > 0 ? ' مذاكرة · ' + fmtDur(brkMs) + ' راحة' : '');
  }

  // v16 (B-08): the hours card's conclusion, with the day count taken from the
  // same scope as the peak it describes.
  function hoursCaption(peak, peakMs, days, scope){
    if(peakMs <= 0) return 'لسه مفيش بيانات كفاية ترسم خريطة الساعات.';
    var per = days > 0 ? Math.round(peakMs / days) : 0;
    return 'أكتر ساعة بتذاكر فيها: <b>' + hourLabel(peak) + '</b> — إجمالي ' + fmtDur(peakMs) +
      ' على مدى ' + dayCount(days) + ' مذاكرة' + (scope === 'period' ? ' في الفترة دي' : '') +
      (per > 0 ? ' (~' + fmtDur(per) + ' كل يوم مذاكرة).' : '.');
  }

  function dayTotals(st, now){
    return accAll(st, 'study', now).byDay;
  }

  // The streak runs up to today, or to yesterday when today has no study yet —
  // so opening the app in the morning does not show a zero it will not keep.
  // v15: a day counts toward the streak only when it holds STREAK_MIN of real
  // study. Tapping a subject and stopping after twenty seconds used to open a
  // streak day, which made the number cost nothing. Days under the threshold
  // still show in the week strip and the statistics; only the chain ignores
  // them. `days` keeps counting every day with any study at all.
  // The key of the calendar day after `k`, without building three Dates.
  var DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  // A local day key as a day number. Two consecutive calendar days differ by
  // exactly one, whatever the DST change did to the clock that day.
  // U-18: dayNumber lives once, above, next to addStreakDay. This was the
  // second definition of it, identical to the first, which hoisting resolved by
  // running this one and leaving the other dead.
  function nextDayKey(k){
    // Plain calendar arithmetic, no Date object and no array literal: this runs
    // once per day of history on every paint, so one allocation per call was
    // the whole remaining cost of streaks at ten years.
    var y = +k.slice(0, 4), m = +k.slice(5, 7), d = +k.slice(8, 10) + 1;
    var dim = DAYS_IN_MONTH[m - 1];
    if(m === 2 && y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) dim = 29;
    if(d > dim){ d = 1; m++; if(m > 12){ m = 1; y++; } }
    return y + '-' + (m < 10 ? '0' : '') + m + '-' + (d < 10 ? '0' : '') + d;
  }
  // The day key before `k`, by the same plain arithmetic as nextDayKey. The
  // current streak walks back one day at a time, and at ten years that is
  // 3,600 steps: two Date objects per step was the whole cost of the call.
  function prevDayKey(k){
    var y = +k.slice(0, 4), m = +k.slice(5, 7), d = +k.slice(8, 10) - 1;
    if(d < 1){
      m--;
      if(m < 1){ m = 12; y--; }
      d = DAYS_IN_MONTH[m - 1];
      if(m === 2 && y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) d = 29;
    }
    return y + '-' + (m < 10 ? '0' : '') + m + '-' + (d < 10 ? '0' : '') + d;
  }
  // The streak answer is memoised on the revision, like every other derived
  // number here: a mutation changes it once, and the paints that follow read it.
  var streakCache = { rev: -1, key: '', val: null };
  function streaks(st, now){
    // A state handed in from outside is not the live store: the cache below is
    // keyed on that store's revision and the day set below used to come from
    // its all-time aggregate, which is how a fixture reported a current streak
    // of 11 days and a longest streak of 0 on the same records.
    var foreign = !!st && st !== store;
    var todayKey = dayKey(now);
    var dkey = todayKey;
    // C01: crossing the five-minute threshold during a running session moves
    // no revision, so the cache key carries today's qualification as a bit.
    // ST-1: that bit reads CLIPPED today. The all-time aggregate counts a
    // future record tonight in full, so the bit was already 1 before the
    // live session crossed five minutes and the cached current never moved.
    var todayMs = 0;
    if(!foreign){
      var tMid = midnight(now);
      todayMs = accBase('study', st, tMid, addDays(tMid, 1), now).ms;
      var lact = st && st.active;
      if(lact && lact.type === 'study') todayMs += Math.max(0, now - Math.max(lact.s, tMid));
      dkey = dkey + '|' + (todayMs >= STREAK_MIN ? '1' : '0');
    }
    if(!foreign && streakCache.rev === rev && streakCache.key === dkey) return streakCache.val;
    var map = dayTotals(st, now);
    var cur = 0;
    // The chain is walked in day keys, not in milliseconds: the same calendar
    // arithmetic, without building a Date per day of history.
    var key = dayKey(midnight(now));
    if((map[key] || 0) < STREAK_MIN) key = prevDayKey(key);
    while((map[key] || 0) >= STREAK_MIN){ cur++; key = prevDayKey(key); }
    // ST-1: best and days come from the same clipped map as current. The
    // all-time aggregate's streakDays/dayCount are unclipped, so a future
    // record inflated the longest streak and the study-day count before
    // those days had happened. Day keys become day numbers once, so the
    // chain is a numeric comparison instead of building a string per day.
    var days = 0, sk = [];
    var ks = Object.keys(map);
    for(var ki = 0; ki < ks.length; ki++){
      if(ks[ki] > todayKey) continue;   // belt and braces: map is clipped at now
      var kv = map[ks[ki]];
      if(kv > 0) days++;
      if(kv >= STREAK_MIN) sk.push(dayNumber(ks[ki]));
    }
    sk.sort(function(x, y){ return x - y; });
    var best = 0, run = 0, prev = null;
    for(var i = 0; i < sk.length; i++){
      // v16 (B-01): consecutive means the next calendar day, not 86,400,000ms.
      // Across Egypt's DST change two local midnights are 23h or 25h apart, so
      // the old === DAY test broke the chain: five consecutive study days read
      // best = 3 (27-31 Oct 2026) and 4 (21-25 Apr 2026). addDays steps the
      // calendar the same way the rest of the app does.
      if(prev !== null && sk[i] === prev + 1) run++;
      else run = 1;
      if(run > best) best = run;
      prev = sk[i];
    }
    // C01: best comes from completed days, current includes the running
    // session, so on the day the threshold is crossed current could pass
    // best. The longest chain is never shorter than the chain running now.
    if(cur > best) best = cur;
    var out = { current: cur, best: best, days: days };
    if(!foreign) streakCache = { rev: rev, key: dkey, val: out };
    return out;
  }

  function subjectById(st, sid){
    for(var i = 0; i < st.subjects.length; i++){ if(st.subjects[i].id === sid) return st.subjects[i]; }
    return null;
  }
  function subjectName(st, sid){
    var s = subjectById(st, sid);
    return s ? s.name : 'مادة قديمة';
  }
  function subjectColor(st, sid){
    var s = subjectById(st, sid);
    // D03: never interpolate a stored colour raw into a style attribute.
    return (s && STORAGE.cleanColor(s.color)) || '#8B8778';
  }

  /* ---------- ui ---------- */
  var app = document.getElementById('app');
  var scrim = document.getElementById('scrim');
  var toastEl = document.getElementById('toast');
  var toastText = document.getElementById('toastText');
  var undoBtn = document.getElementById('undo');
  var state = null;
  var screen = 'home';
  var statsKind = 'week';
  var periodOffset = 0;   // 0 = the current period, -1 = the one before it
  var goalTab = 'day';    // home goals card: 'day' or 'week'
  var chartSpan = 14;
  var heatScope = 'all';    // hour map: the active tab's period, or all recorded time
  var lastAction = null;      // {kind:'delete-session'|..., id} for the undo button
  var toastTimer = null;
  var tickTimer = null;
  var warnShownFor = null;
  var noteTimer = null;
  var MIN_JUNK = 15000;       // a session shorter than this was a mis-tap

  function uid(){ return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-3); }

  // A short buzz where the platform offers one (Android Chrome). iOS Safari has
  // no vibrate, so the call is a silent no-op there rather than an error.
  function haptic(pattern){
    try{ if(navigator.vibrate) navigator.vibrate(pattern); }catch(e){}
  }
  function prefersReduced(){
    try{ return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }catch(e){ return false; }
  }

  // v15: when the toast carries an undo, it takes focus, so a keyboard or
  // switch-control user can reach it in the five seconds it exists, and focus
  // goes back where it came from when the toast closes.
  var toastFocusBack = null;
  function closeToast(){
    toastEl.classList.remove('on');
    if(undoBtn) undoBtn.style.display = 'none';
    lastAction = null;
    var b = toastFocusBack;
    toastFocusBack = null;
    // UI-7: expiry must not yank focus back from wherever the user tabbed
    // to; restore only when focus is still sitting on the undo button.
    if(b && b.focus && document.contains(b) && !sheetOpen() &&
       document.activeElement === undoBtn){
      try{ b.focus({ preventScroll: true }); }catch(e){}
    }
  }
  function showToast(text, undoable){
    // UI-7: a plain toast replaces a pending undo toast; the hidden undo
    // must not stay armed behind it.
    if(!undoable) lastAction = null;
    setAr(toastText, text);
    if(undoBtn) undoBtn.setAttribute('aria-label', L('تراجع'));
    undoBtn.style.display = undoable ? '' : 'none';
    toastEl.classList.add('on');
    clearTimeout(toastTimer);
    if(undoable && !sheetOpen()){
      try{
        if(document.activeElement && document.activeElement !== document.body && document.activeElement !== undoBtn) toastFocusBack = document.activeElement;
        undoBtn.focus({ preventScroll: true });
      }catch(e){}
    }
    toastTimer = setTimeout(closeToast, undoable ? (sheetOpen() ? 8000 : 5000) : 2600);   // UI-7: reachable above a sheet, so give it time
  }
  function hideToast(){ closeToast(); }
  // F3: report a review advance a close just made, with its undo, folded
  // into whatever the caller was going to say. No pending review, no
  // change: the fallback toast is exactly what it was.
  function showToastWithReview(fallback){
    var p = takePendingReview();
    if(!p){ showToast(fallback); return; }
    // LE-2: prev null means the ladder did not move — no undo to offer.
    lastAction = p.prev ? { kind: 'undo-review', lid: p.lid, prev: p.prev } : null;
    showToast(fallback ? fallback + ' · ' + p.msg : p.msg, !!p.prev);
  }

  /* ---------- clock guard (v11) ---------- */
  // Date.now() can move under an open session: a timezone fix, a device that
  // resynced its clock, a manual change. performance.now() cannot. The two are
  // anchored together and compared every second, so a wall-clock jump is caught
  // and the open interval keeps the duration it actually had.
  var monoAnchor = { wall: Date.now(), perf: (window.performance && performance.now) ? performance.now() : 0 };
  var monoHas = !!(window.performance && performance.now);
  function monoRearm(){
    monoAnchor = { wall: Date.now(), perf: monoHas ? performance.now() : 0 };
  }
  function clockDrift(){
    if(!monoHas) return 0;
    return Date.now() - (monoAnchor.wall + (performance.now() - monoAnchor.perf));
  }
  function guardClock(){
    var d = clockDrift();
    if(Math.abs(d) < 60000) return 0;   // under a minute: ordinary drift, not a jump
    // Slide the open session's start with the jump so its elapsed time is
    // unchanged, then re-anchor. Nothing on screen moves.
    // ST-11: stamp the correction. Without upd, a second tab holding the
    // pre-slide timer could win the merge and revert the correction.
    // (Whether sleep pauses performance.now() on a given device is
    // verify-first on real hardware; the visibility re-anchor below is
    // what keeps ordinary sleep from reading as a jump.)
    if(store && store.active){ store.active.s += d; store.active.upd = STORAGE.updNow(); }
    monoRearm();
    if(store && store.active) save(store);
    return d;
  }
  if(document.addEventListener){
    // A sleep is not a clock change: re-anchor across every visibility edge so
    // time spent suspended is never mistaken for a jump.
    // R1.8: re-anchoring first threw the evidence away. A clock that moved while
    // the tab was hidden was absorbed into the new anchor, and the open session
    // kept a duration that never happened. The drift is compared first.
    document.addEventListener('visibilitychange', function(){
      if(!document.hidden){
        try{ guardClock(); }catch(e){}
      }
      monoRearm();
    });
  }

  // One paint per frame, however many ticks land in it.
  var framePending = false;
  function onFrame(fn){
    if(framePending) return;
    framePending = true;
    var run = function(){ framePending = false; try{ fn(); }catch(e){ pushError('tick', e && e.message, 'tickPaint'); } };
    if(window.requestAnimationFrame) requestAnimationFrame(run); else setTimeout(run, 16);
  }

  /* ---------- timer ---------- */
  // The clock is always derived from the stored start timestamp, never from a
  // counter in memory, so closing the phone or the app loses no time.
  function closeActive(now){
    if(!state || !state.active) return null;
    var a = state.active, dur = now - a.s;
    state.active = null;
    // R1.8: a clock that jumped back made this a negative interval, and the
    // session disappeared without a word. Nothing is recorded, but the user is
    // told why instead of watching the timer vanish.
    if(dur <= 0){
      // S1.6/T01: never drop the session for a clock shift. It stays open
      // (restore it — it was nulled above) so the user can set its end.
      state.active = a;
      showToast('ساعة الجهاز اتغيّرت — الجلسة لسه مفتوحة، راجع وقت نهايتها');
      render();
      return null;
    }
    if(a.type === 'study'){
      var rec = { id: a.iid ? ('c' + a.iid).slice(0, 24) : uid(), sid: a.sid, s: a.s, e: now, upd: STORAGE.updNow() };   // DI-15
      if(a.note && String(a.note).trim()) rec.note = String(a.note).trim().slice(0, 40);
      // F2: the lesson link travels from the timer onto the saved session.
      if(a.lid && lessonFor(state, a.sid, a.lid)) rec.lid = a.lid;
      else if(a.lid && typeof a.lid === 'string' && a.lid.length <= 24) rec.lid = a.lid;
      state.sessions.push(rec);
      state.sessions.sort(function(x, y){ return x.s - y.s; });
      // F3: a review session counts when it really ran. The marker on the
      // timer (not the editable note) is what says this was a review, and
      // every close path — stop, switch, break, fixed end time — lands
      // here, so the ladder advances exactly once. A junk-length session
      // never reaches here (the callers discard it first), and the guard
      // below keeps a fixed end time honest too.
      // LE-2: a session marked as a review partway through measures the
      // review from the marking (revAt), not from the session start —
      // marking a 10-minute session and stopping 1s later used to advance
      // the ladder on retroactive duration. Too short since marking: the
      // session is saved, the ladder does not move, and the toast says so
      // (prev: null — nothing to undo).
      if(a.rev === 1 && dur >= MIN_JUNK){
        var rl = lessonFor(state, a.sid, a.lid);
        if(rl){
          var revDur = a.revAt ? (now - a.revAt) : dur;
          if(revDur >= MIN_JUNK){
            var rprev = revPrevOf(rl);
            var rmsg = reviewAdvance(rl, now, true);
            if(rmsg) pendingReview = { lid: rl.id, prev: rprev, msg: rmsg };
          }else{
            pendingReview = { lid: rl.id, prev: null,
              msg: 'المراجعة ما اتحسبتش عشان علّمتها قبل ما توقف على طول' };
          }
        }
      }
      pendingClosedAdd('study', rec);
      bumpDirty();
      return rec;
    }
    var b = { id: a.iid ? ('c' + a.iid).slice(0, 24) : uid(), sid: a.sid, s: a.s, e: now, upd: STORAGE.updNow() };   // DI-15
    state.breaks.push(b);
    state.breaks.sort(function(x, y){ return x.s - y.s; });
    pendingClosedAdd('break', b);
    bumpDirty();
    return b;
  }

  // One place decides what happens to a running timer when the user switches
  // subject or flips into a break. A timer under 15s is a mis-tap: it is thrown
  // away instead of saved as a junk record. A timer over 16h is a forgotten one:
  // its real end time is asked for first and the switch waits for that. Anything
  // else is closed as a normal record. False means the switch must wait.
  function settleActiveBeforeSwitch(now){
    // A11: a clock jump that happened while the app was hidden is absorbed here,
    // before the duration decides whether this is a mis-tap.
    guardClock();
    if(!state || !state.active) return true;
    now = Date.now();
    var dur = now - state.active.s;
    if(dur <= 0){
      showToast('ساعة الجهاز اتغيّرت — الجلسة لسه مفتوحة، راجع وقت نهايتها');
      return false;
    }
    if(dur < MIN_JUNK){
      state.active = null;
      save(state);
      showToast('تم تجاهل الجلسة لأنها أقل من 15 ثانية');
      return true;
    }
    if(dur > MAX_SES){
      openEndSheet();
      showToast('الجلسة دي أطول من ' + (MAX_SES / HOUR) + ' ساعة — حدّد وقت النهاية الأول');
      return false;
    }
    closeActive(now);
    return true;
  }

  // U-03: the sentence a refused tap gets. The write itself is already blocked
  // in persistNow; this is so the tap says why instead of doing nothing.
  function refuseNewer(){
    if(!readOnlyNewer) return false;
    showToast('مش هينفع تعدّل، بياناتك من نسخة أحدث.');
    return true;
  }

  function startSubject(sid, lid, opts){
    var review = !!(opts && opts.review);   // F3: «ابدأ مراجعة» rides the same start path
    if(sid === OLD_SID) return;   // LE-5: «مادة قديمة» never runs a timer
    if(refuseNewer()) return;
    state = load();
    if(!state) return;
    captureLiveNote();
    var now = Date.now();
    // F2: starting the lesson already running is the same no-op; starting a
    // different lesson of the running subject switches through the normal
    // settle path, so the running session is closed, never discarded.
    if(state.active && state.active.type === 'study' && state.active.sid === sid &&
       (!lid || (state.active.lid || null) === lid)){
      // F3: the lesson is already running; asking for its review marks the
      // running session as the review instead of restarting it.
      if(review && lid && state.active.rev !== 1){
        state.active.rev = 1;
        state.active.revAt = now;   // LE-2: the review is measured from here
        if(!String(state.active.note || '').trim()) state.active.note = 'مراجعة';
        state.active.upd = STORAGE.updNow();
        save(state);
        render();
        showToast('علّمت الجلسة دي مراجعة من دلوقتي');
        return;
      }
      showToast('المادة دي بتتسجل دلوقتي أصلاً');
      return;
    }
    var lesson = lid ? lessonFor(state, sid, lid) : null;
    if(lid && !lesson){ showToast('الدرس ده مش موجود'); return; }
    haptic(10);
    // A timer under 15s is thrown away by the switch rather than closed, so the
    // toast must not claim it was closed.
    var before = null;
    if(state.active && (now - state.active.s) >= MIN_JUNK){
      before = state.active.type === 'study' ? subjectName(state, state.active.sid) : 'الاستراحة';
    }
    // ST-7: tapping the interrupted subject during its break is a resume,
    // unless an explicit lesson was asked for (that choice wins).
    var resumeStash = (!lid && state.active && state.active.type === 'break' && state.active.sid === sid)
      ? stashOfBreak(state.active) : null;
    if(!settleActiveBeforeSwitch(now)) return;
    // R1.8: the start is captured after the guard settles, so a clock jump
    // handled by the guard cannot leave a start time in the past.
    var startedAt = Date.now();
    if(guardClock() !== 0) startedAt = Date.now();
    state.active = applyResumeStash({ type: 'study', sid: sid, s: startedAt, upd: STORAGE.updNow(), iid: uid() }, resumeStash);   // DI-15 + ST-7
    if(lesson){
      state.active.lid = lesson.id;
      if(review){
        // F3: the marker and the note chip's own word. The lesson keeps its
        // status while the review runs; completing it is what moves it.
        state.active.rev = 1;
        state.active.note = 'مراجعة';
      }else if(lesson.status === 'todo'){
        // F2: only todo -> doing is automatic; starting never marks done.
        lesson.status = 'doing'; lesson.upd = STORAGE.updNow();
      }
    }
    save(state);
    warnShownFor = null;
    render();
    showToastWithReview(before ? 'قفلت ' + before + ' وبدأت ' + subjectName(state, sid) : 'بدأت ' + subjectName(state, sid));
  }
  // F3: one door for «ابدأ مراجعة» — queue row, full sheet and the
  // assistant chip all start the same session the same way.
  function startReview(sid, lid){ startSubject(sid, lid, { review: true }); }

  function stopAll(){
    if(refuseNewer()) return;
    state = load();
    if(!state || !state.active) return;
    haptic([14, 45, 18]);
    captureLiveNote();
    // A11: the guard runs before stop, switch and cancel, not only from a tick
    // on a screen that happens to be visible.
    guardClock();
    state = load();
    var a = state.active, now = Date.now();
    if(!a) return;
    var label = a.type === 'study' ? subjectName(state, a.sid) : 'الاستراحة';
    var dur = now - a.s;
    // A11: a negative duration is a clock that moved backwards, not a mis-tap.
    // It used to be deleted in silence as "under 15 seconds".
    if(dur <= 0){
      showToast('ساعة الجهاز اتغيّرت — الجلسة لسه مفتوحة، راجع وقت نهايتها');
      return;
    }
    // A two-second session is a mis-tap, not study: drop it instead of writing
    // a record that would show up in "جلسات النهاردة" forever.
    if(dur < MIN_JUNK){
      state.active = null;
      save(state);
      warnShownFor = null;
      render();
      showToast('تم تجاهل الجلسة لأنها أقل من 15 ثانية');
      return;
    }
    // A session this long is a forgotten timer, not a study marathon: ask for the
    // real end time instead of writing a number that would then be rejected.
    if(dur > MAX_SES){
      openEndSheet();
      showToast('الجلسة دي أطول من ' + (MAX_SES / HOUR) + ' ساعة — حدّد وقت النهاية');
      return;
    }
    // F2: offer, never force — the session is saved first, and declining
    // changes nothing. Only when the lesson is not already done.
    // F3 precedence: a review session completes the review inside
    // closeActive (the lesson lands on done, ladder advanced), so the
    // «خلصت الدرس؟» question is never asked on top of it — the review
    // confirmation with its undo is the one message. A junk stop returns
    // above: no advance, no prompt, no false message.
    var stoppedLesson = (a.type === 'study' && a.lid) ? lessonFor(state, a.sid, a.lid) : null;
    var wasReview = a.type === 'study' && a.rev === 1;
    closeActive(now);
    save(state);
    warnShownFor = null;
    render();
    showToastWithReview('قفلت ' + label + ' — ' + fmtDur(dur));
    if(!wasReview && stoppedLesson && stoppedLesson.status !== 'done'){
      var lidDone = stoppedLesson.id;
      askConfirm({
        title: 'خلصت الدرس؟',
        body: '«{{n}}» — لو خلصته هعلّمه خلص، ولو لسه سيبه زي ما هو.',
        vals: { n: stoppedLesson.title },
        yes: 'خلصته', no: 'لسه', danger: false,
        onYes: function(){
          var cur = load(), l2 = lessonById(cur, lidDone);
          if(!l2) return;
          setLessonStatus(l2, 'done', Date.now()); l2.upd = STORAGE.updNow();   // F3: schedules the first review
          save(cur); refreshScreen();
          showToast('اتعلّم الدرس خلص');
        }
      });
    }
  }

  // ST-7: a break interrupts a sitting, it does not end it. The lesson
  // link, note and target of the study segment ride on the break timer
  // (rlid/rnote/rtarget/rrev) and come back on resume. The target is
  // per-segment: the resumed segment gets the same target fresh, because
  // the break was the reward for the segment that just ended. The review
  // marker crosses only when the segment was too short to count: a segment
  // of 15s+ already advanced the ladder inside closeActive, and restoring
  // rev then would advance it twice for one review.
  function resumeStashOf(act, now){
    if(!act || act.type !== 'study' || !act.sid) return null;
    var stash = {};
    if(act.lid) stash.rlid = act.lid;
    if(act.note && String(act.note).trim()) stash.rnote = String(act.note).trim().slice(0, 40);
    if(act.target) stash.rtarget = act.target;
    // LE-2: measured from the marking when there is one — a long session
    // marked 5s ago has not advanced the ladder yet, so the marker still
    // has to cross the break or the review is lost.
    if(act.rev === 1 && act.lid && (now - (act.revAt || act.s)) < MIN_JUNK) stash.rrev = 1;
    return (stash.rlid || stash.rnote || stash.rtarget) ? stash : null;
  }
  function applyResumeStash(act, stash){
    if(!act || !stash) return act;
    if(stash.rlid && lessonFor(state, act.sid, stash.rlid)){
      act.lid = stash.rlid;
      if(stash.rrev === 1) act.rev = 1;
    }
    if(stash.rnote) act.note = stash.rnote;
    if(stash.rtarget) act.target = stash.rtarget;
    return act;
  }
  function stashOfBreak(act){
    if(!act || act.type !== 'break') return null;
    if(!act.rlid && !act.rnote && !act.rtarget) return null;
    return { rlid: act.rlid, rnote: act.rnote, rtarget: act.rtarget, rrev: act.rrev };
  }

  function toggleBreak(){
    if(refuseNewer()) return;
    guardClock();
    state = load();
    if(!state) return;
    haptic(10);
    captureLiveNote();
    var now = Date.now();
    if(state.active && state.active.type === 'break'){
      var sid = state.active.sid;
      var stash = stashOfBreak(state.active);   // ST-7
      // The same guards as a subject switch: a mis-tap break is dropped, a
      // forgotten one asks for its end time before anything moves.
      if(!settleActiveBeforeSwitch(now)) return;
      now = Date.now();
      if(sid) state.active = applyResumeStash({ type: 'study', sid: sid, s: now, upd: STORAGE.updNow(), iid: uid() }, stash);   // DI-15 + ST-7
      save(state);
      warnShownFor = null;
      render();
      showToast(sid ? 'خلصت الاستراحة، رجعنا لـ ' + subjectName(state, sid) : 'خلصت الاستراحة');
      return;
    }
    var keepSid = state.active ? state.active.sid : null;
    var stash2 = resumeStashOf(state.active, now);   // ST-7: capture before the close
    if(!settleActiveBeforeSwitch(now)) return;
    now = Date.now();
    state.active = { type: 'break', sid: keepSid, s: now, upd: STORAGE.updNow(), iid: uid() };   // DI-15
    if(stash2) for(var sk in stash2) state.active[sk] = stash2[sk];
    save(state);
    warnShownFor = null;
    render();
    showToastWithReview('بدأت استراحة');   // F3: closing a review into a break still counts it
  }

  // "خُد استراحة دلوقتي": the target is behind us and the session is still
  // open, so one tap closes the study record and opens a break on the same
  // subject instead of making the student hunt for the round button.
  function quickBreak(){
    if(refuseNewer()) return;
    guardClock();
    state = load();
    if(!state || !state.active) return;
    var sid = state.active.sid, now = Date.now();
    haptic(10);
    captureLiveNote();
    var stash = resumeStashOf(state.active, now);   // ST-7: quick break keeps the sitting too
    if(!settleActiveBeforeSwitch(now)) return;
    now = Date.now();
    state.active = { type: 'break', sid: sid, s: now, upd: STORAGE.updNow(), iid: uid() };   // DI-15
    if(stash) for(var sk in stash) state.active[sk] = stash[sk];
    save(state);
    warnShownFor = null;
    render();
    showToastWithReview('استراحة — ارتاح شوية');
  }

  // "إلغاء الجلسة": the running timer is thrown away instead of saved.
  function discardActive(){
    if(refuseNewer()) return null;
    guardClock();
    state = load();
    if(!state || !state.active) return null;
    var a = state.active;
    state.active = null;
    save(state);
    warnShownFor = null;
    render();
    return a;
  }
  function askDiscard(){
    if(refuseNewer()) return;
    guardClock();
    state = load();
    if(!state || !state.active) return;
    var a = state.active, dur = Date.now() - a.s;
    var isBrk = a.type === 'break';
    var doIt = function(){
      // v15: the discarded interval is kept for the undo button. This is the
      // destructive action most likely to be hit by accident — its button sits
      // directly under the stop button — and it used to have no way back.
      var act = discardActive();
      if(act) lastAction = { kind: 'resume', act: act };
      showToast(isBrk ? 'اتلغت الاستراحة' : 'اتلغت الجلسة', !!act);
    };
    if(dur <= 60000){ doIt(); return; }
    askConfirm({
      title: isBrk ? 'إلغاء الاستراحة' : 'إلغاء الجلسة',
      body: 'الوقت اللي عدّ مش هيتسجل. عندك ٥ ثواني ترجع فيها من زرار «تراجع».',
      yes: isBrk ? 'الغي الاستراحة' : 'الغي الجلسة',
      no: 'سيبها شغالة',
      onYes: doIt
    });
  }
  function captureLiveNote(){
    if(!state || !state.active) return;
    var el = document.getElementById('liveNote');
    if(el){ state.active.note = String(el.value || '').slice(0, 40); state.active.upd = STORAGE.updNow(); }
  }

  var audioCtx = null;
  // A soft three-note chime from the Web Audio API: no file to download, works offline.
  // Muting is a stored preference, so the target chime and the preview obey it.
  function isMuted(){
    if(prefCache.mute !== null) return prefCache.mute;
    var m = !!settingsGet('mute');
    prefCache.mute = m;
    return m;
  }
  function setMuted(v){
    settingsSet({ mute: v ? 1 : 0 });
    paintSnd();
  }
  function paintSnd(){
    var b = document.getElementById('sndToggle');
    if(!b) return;
    var m = isMuted();
    b.classList.toggle('muted', m);
    b.setAttribute('aria-pressed', m ? 'false' : 'true');
    var l = document.getElementById('sndLabel');
    if(l) setAr(l, m ? 'صوت التنبيه: مكتوم' : 'صوت التنبيه: شغّال');
  }
  function chime(){
    if(isMuted()) return;
    try{
      var AC = window.AudioContext || window.webkitAudioContext;
      if(!AC) return;
      // D03: a closed context never revives; recreate it. A rejected resume
      // is recorded instead of an unhandled rejection, and notes are
      // scheduled only once the context is actually running.
      if(!audioCtx || audioCtx.state === 'closed') audioCtx = new AC();
      if(audioCtx.state === 'suspended' && audioCtx.resume){
        var ctxRef = audioCtx;
        audioCtx.resume().then(function(){ if(audioCtx === ctxRef) playNotes(); },
          function(e){ pushError('audio', e && e.message, 'chime'); });
        return;
      }
      playNotes();
      function playNotes(){
      var t0 = audioCtx.currentTime, notes = [659.25, 830.61, 987.77];
      for(var i = 0; i < notes.length; i++){
        var off = i * 0.17;
        var o = audioCtx.createOscillator(), g = audioCtx.createGain();
        o.type = 'sine'; o.frequency.value = notes[i];
        g.gain.setValueAtTime(0.0001, t0 + off);
        g.gain.exponentialRampToValueAtTime(0.14, t0 + off + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + off + 0.30);
        o.connect(g); g.connect(audioCtx.destination);
        o.start(t0 + off); o.stop(t0 + off + 0.32);
      }
      }
    }catch(e){ pushError('audio', e && e.message, 'chime'); }
  }

  function snoozeWarn(){
    settingsSet({ snooze: Date.now() });
    render();
  }
  function warnSnoozed(){
    var v = settingsGet('snooze');
    return !!v && (Date.now() - v) < 30 * 60000;
  }

  /* ---------- home ---------- */
  /* v19 (items 5, 47): the dial used to paint the unit as one letter-first
     string ("س 12 د"), so the eye could not tell which number the minutes
     belonged to, and in English the converter — which anchors on a digit before
     a letter, or on a letter alone in its text node — had nothing to catch.
     The characters and their order are unchanged; they are painted as separate
     tokens so each unit letter stands alone and the group reads "2 س 12 د". */
  function heroCurHtml(hp){
    return String(hp.cur).split(' ').map(function(t){
      return '<span class="ct">' + esc(t) + '</span>';
    }).join('');
  }
  function heroParts(ms){
    // Under a minute the hero speaks seconds, the same unit the subject card
    // uses, so the two numbers on screen can never disagree.
    if(ms > 0 && ms < 60000) return { num: String(Math.max(1, Math.min(59, Math.round(ms / 1000)))), cur: 'ث' };
    var m = Math.floor(ms / 60000), h = Math.floor(m / 60), mm = m % 60;
    if(h > 0) return { num: String(h), cur: 'س' + (mm ? ' ' + mm + ' د' : '') };
    return { num: String(mm), cur: 'د' };
  }

  // v18 (V18-31): heroSub was rebuilt from a template every second even when
  // the string had not changed, invalidating layout for that subtree 3,600
  // times a session. The last value is kept on the node, so an unchanged write
  // is no write at all.
  function setHTML(id, v){
    var el = document.getElementById(id);
    if(!el) return;
    if(el.__v === v) return;
    el.__v = v;
    el.innerHTML = v;
  }
  function setTxt(id, v){
    var e = document.getElementById(id);
    if(e && e.textContent !== v) e.textContent = v;
  }

  /* ---------- U-21: one settings record ----------
     Eight settings lived in eight localStorage keys, each read and written
     through its own try/catch, in six places. Only the two goals were in the
     backup, so a restore onto a new phone lost mute, the snooze stamp, the
     persisted flag and the export history. They are one record now, written
     through one function, carried in the backup, and mirrored for the three
     values the first paint needs before IndexedDB answers. */
  var SET_STORE = 'meta', SET_KEY = 'settings', SET_MIRROR = 'study.settings.v1';
  // D-05: the eight old keys are a migration source, read on the boot that has
  // no record and no mirror. This flag says that boot has happened.
  var LEGACY_SETTINGS_DONE = 'study.settings.migrated';
  var settingsRec = null;
  var pendingSettingsPatch = {};   // fields changed here, not yet confirmed in the stored record
  var settingsSeq = 0;             // bumped on every local settings change
  function settingsDefaults(){
    return { v: 1, dayGoal: 0, weekGoal: 0, mute: 0, snooze: 0, lastExport: 0, dirtyCount: 0, bannerDismiss: 0, persisted: 0, migrated: 0 };
  }
  function markSettingsMigrated(){
    try{ localStorage.setItem(LEGACY_SETTINGS_DONE, '1'); }catch(e){}   // ls-ok: the migration flag
  }
  function settingsLoad(){
    if(settingsRec) return settingsRec;
    var out = settingsDefaults(), k;
    try{
      var raw = localStorage.getItem(SET_MIRROR);   // ls-ok: the mirror
      if(raw){
        var m = JSON.parse(raw);
        for(k in out) if(k !== 'v' && m && m[k] !== undefined) out[k] = m[k];
        // S1.4: a patch made before hydration (or before a kill) rides in
        // the mirror, so non-mirror fields are not lost with the tab.
        if(m && m._pending && typeof m._pending === 'object'){
          for(k in m._pending) if(k in out && k !== 'v'){ pendingSettingsPatch[k] = m._pending[k]; out[k] = m._pending[k]; }
        }
      }
    }catch(e){}
    // D-05: the old keys used to be applied on every boot, after the mirror, so
    // they overwrote every newer value: a goal changed in the UI came back as the
    // old one on the next reload, and clearing it never stuck. They are the
    // source once, on the boot that has neither a record nor a mirror, and they
    // are still left on the device so a downgrade keeps reading them.
    var legacyDone = false;
    try{ legacyDone = localStorage.getItem(LEGACY_SETTINGS_DONE) === '1'; }catch(e){}   // ls-ok: the migration flag
    if(legacyDone || raw){ settingsRec = out; return out; }
    try{
      var g = parseInt(localStorage.getItem('study.dayGoal'), 10); if(isFinite(g) && g > 0) out.dayGoal = g;   // ls-ok: the migration source
      var w = parseInt(localStorage.getItem('study.weekGoal'), 10); if(isFinite(w) && w > 0) out.weekGoal = w;   // ls-ok: the migration source
      if(localStorage.getItem('study.mute') === '1') out.mute = 1;   // ls-ok: the migration source
      var sn = parseInt(localStorage.getItem('study.snooze'), 10); if(isFinite(sn) && sn > 0) out.snooze = sn;   // ls-ok: the migration source
      var le = parseInt(localStorage.getItem('study.lastExport'), 10); if(isFinite(le) && le > 0) out.lastExport = le;   // ls-ok: the migration source
      var dc = parseInt(localStorage.getItem('study.dirtyCount'), 10); if(isFinite(dc) && dc > 0) out.dirtyCount = dc;   // ls-ok: the migration source
      if(localStorage.getItem('study.bannerDismiss') === '1') out.bannerDismiss = 1;   // ls-ok: the migration source
      if(localStorage.getItem('study.persisted') === '1') out.persisted = 1;   // ls-ok: the migration source
    }catch(e){}
    settingsRec = out;
    return out;
  }
  function settingsMirror(){
    if(!settingsRec) return;
    // Only the three the first paint needs: this is written synchronously on
    // every change, so it must stay small.
    try{ localStorage.setItem(SET_MIRROR, JSON.stringify({ dayGoal: settingsRec.dayGoal, weekGoal: settingsRec.weekGoal, mute: settingsRec.mute, _pending: pendingSettingsPatch })); }catch(e){}   // ls-ok: the mirror
  }
  var settingsTouched = false;   // this tab changed a setting since it opened (R1.6)
  var SET_PING = 'study.settings.ping';
  function settingsGet(name){ return settingsLoad()[name]; }
  // A copy, so a caller that keeps the record (the backup body) cannot be
  // changed by the next write.
  function settingsCopy(){ var r = settingsLoad(), o = {}, k; for(k in r) o[k] = r[k]; return o; }
  function settingsSet(patch, opts){
    // A09: a page that opened a newer record writes nothing, settings included.
    if(readOnlyNewer) return Promise.resolve(false);
    var r = settingsLoad(), k;
    var cleanPatch = {};
    for(k in patch) if(k in r && k !== 'v'){ r[k] = patch[k]; cleanPatch[k] = patch[k]; pendingSettingsPatch[k] = patch[k]; }
    settingsTouched = true;
    settingsSeq++;
    settingsMirror();
    if(!r.migrated){ r.migrated = 1; markSettingsMigrated(); }
    prefClear();
    if(!(typeof STORAGE.dbPut === 'function' && hydrated)){
      // Before hydration the patch is durable in the mirror's _pending and
      // settingsMigrate applies exactly these fields over the stored record.
      return Promise.resolve(false);
    }
    var seqAt = settingsSeq;
    // S1.4: read-modify-write is ONE queued task. Split across two tasks, a
    // concurrent field update landed between the get and the put and was
    // erased by it.
    var write = function(){
      return queuedSettings(function(){
        // D11: one readwrite transaction (dbUpdate). The old get-then-put
        // across two transactions lost fields to a concurrent tab.
        var mine0 = settingsCopy();
        return STORAGE.dbUpdate(SET_STORE, SET_KEY, function(remote){
          var out = settingsDefaults(), kk;
          if(remote && remote.v){
            for(kk in out) if(remote[kk] !== undefined) out[kk] = remote[kk];
          }else{
            for(kk in out) if(mine0[kk] !== undefined) out[kk] = mine0[kk];
          }
          for(kk in cleanPatch){
            if(kk === 'dirtyCount' && opts && opts.dirtyDeltaOnly) continue;   // DI-9
            out[kk] = cleanPatch[kk];
          }
          if(opts && opts.dirtyDelta) out.dirtyCount = Math.max(0, (out.dirtyCount || 0) + opts.dirtyDelta);
          if(opts && opts.dirtySubtract) out.dirtyCount = Math.max(0, (out.dirtyCount || 0) - opts.dirtySubtract);
          out.migrated = 1;
          return out;
        }).then(function(out){
          var ok = !!out, kk;
          if(ok){
            settingsRec = out;
            for(kk in pendingSettingsPatch){
              if(kk === 'dirtyCount' && opts && (opts.dirtyDelta || opts.dirtySubtract)) continue;
              settingsRec[kk] = pendingSettingsPatch[kk];
            }
            for(kk in cleanPatch) if(pendingSettingsPatch[kk] === cleanPatch[kk]) delete pendingSettingsPatch[kk];
            settingsMirror();
            settingsPing();
          }
          return ok;
        });
      });
    };
    return write().then(function(ok){
      if(ok) return true;
      return write().then(function(ok2){
        if(!ok2) pushError('settings', 'the settings record did not write twice', 'settingsSet');
        return ok2;
      });
    }).catch(function(e){ pushError('settings', e && e.message, 'settingsSet'); return false; });
  }
  function settingsPing(){
    try{ localStorage.setItem(SET_PING, String(Date.now())); }catch(e){}   // ls-ok: the cross-tab signal
    if(BC){ try{ BC.postMessage({ settings: 1, senderId: SID }); }catch(e){} }
  }
  function settingsReload(){
    if(diagActive){ diagSettingsWanted = true; return Promise.resolve(false); }
    if(readOnlyNewer) return Promise.resolve(false);
    var seqAt = settingsSeq;
    return queuedSettings(function(){
      return STORAGE.dbGet(SET_STORE, SET_KEY).then(function(rec){
        if(rec && !rec.__error && rec.v){
          var mine = settingsDefaults(), k;
          for(k in mine) if(rec[k] !== undefined) mine[k] = rec[k];
          // A local change made while this read queued wins its own fields.
          for(k in pendingSettingsPatch) mine[k] = pendingSettingsPatch[k];
          settingsRec = mine;
          settingsMirror();
          prefClear();
          try{ render(); }catch(e){}
          return true;
        }
        return false;
      });
    }).catch(function(){ return false; });
  }
  function settingsMigrate(){
    if(typeof STORAGE.dbGet !== 'function') return Promise.resolve({ migrated: false });
    if(readOnlyNewer) return Promise.resolve({ migrated: false });
    return queuedSettings(function(){
      return STORAGE.dbGet(SET_STORE, SET_KEY).then(function(rec){
        if(rec && rec.__error) return { migrated: false, error: true };
        var patch = {}, k, hasPatch = false;
        for(k in pendingSettingsPatch){ patch[k] = pendingSettingsPatch[k]; hasPatch = true; }
        if(rec && rec.v && !hasPatch){
          var mine = settingsDefaults();
          for(k in mine) if(rec[k] !== undefined) mine[k] = rec[k];
          mine.migrated = 1;
          settingsRec = mine;
          settingsMirror();
          prefClear();
          markSettingsMigrated();
          return { migrated: false };
        }
        // S1.4: only the fields this tab actually changed are applied over
        // the stored record. Writing the whole mirror copy reverted
        // snooze/lastExport/dirtyCount/bannerDismiss/persisted to defaults.
        var out = settingsDefaults();
        if(rec && rec.v){ for(k in out) if(rec[k] !== undefined) out[k] = rec[k]; }
        else { var cur = settingsCopy(); for(k in out) if(cur[k] !== undefined) out[k] = cur[k]; }
        for(k in patch) out[k] = patch[k];
        out.migrated = 1;
        return STORAGE.dbPut(SET_STORE, out, SET_KEY).then(function(ok){
          if(ok){
            settingsRec = out;
            for(k in patch) if(pendingSettingsPatch[k] === patch[k]) delete pendingSettingsPatch[k];
            for(k in pendingSettingsPatch) settingsRec[k] = pendingSettingsPatch[k];
            settingsMirror();
            prefClear();
            markSettingsMigrated();
          }
          return { migrated: !!ok };
        });
      });
    }).catch(function(){ return { migrated: false }; });
  }
  // v15: three settings are read on every mirror write and every render. They
  // are cached in memory and refreshed by the setters and by a storage event
  // from another tab, instead of three localStorage reads per save.
  var prefCache = { dayGoal: null, weekGoal: null, mute: null };
  function prefClear(){ prefCache.dayGoal = null; prefCache.weekGoal = null; prefCache.mute = null; }
  if(window.addEventListener){
    window.addEventListener('storage', function(e){
      if(!e || e.key === null || e.key === 'study.dayGoal' || e.key === 'study.weekGoal' || e.key === 'study.mute') prefClear();
    });
  }
  function dayGoal(){
    if(prefCache.dayGoal !== null) return prefCache.dayGoal;
    var v = settingsGet('dayGoal') || 0;
    prefCache.dayGoal = v;
    return v;
  }
  // The overall weekly target lives beside the daily one, in the same shape.
  function weekGoal(){
    if(prefCache.weekGoal !== null) return prefCache.weekGoal;
    var v = settingsGet('weekGoal') || 0;
    prefCache.weekGoal = v;
    return v;
  }
  function saveWeekGoal(v){ settingsSet({ weekGoal: v || 0 }); }
  function lastExport(){ return settingsGet('lastExport') || 0; }
  function dirtyCount(){ return settingsGet('dirtyCount') || 0; }
  function bumpDirtyValue(n){ return (n > 0 ? n : 0) + 1; }
  // DI-9: one representation only. The absolute value rides the patch for the
  // pre-hydration pending mirror; the stored record moves by the delta alone,
  // so a bump is +1 (it was +2: absolute applied, then delta on top).
  function bumpDirty(){ settingsSet({ dirtyCount: bumpDirtyValue(dirtyCount()) }, { dirtyDelta: 1, dirtyDeltaOnly: true }); }
  // v22: no automatic backup nudge. Backing up is the user's own action from
  // the data card; the dirty counter stays only for the "changes since" line.

  // The session target lives inside the dial: a countdown line and a slim
  // capsule track. tickTarget() keeps both, plus the ring arc, in step.
  function targetLine(act, now){
    if(!act.target) return '';
    var tms = act.target * 60000, el = now - act.s, done = el >= tms;
    var pct = Math.min(100, Math.round((el / tms) * 100));
    return '<div class="tgt' + (done ? ' done' : '') + '" id="tgtBox">' +
      '<div class="tgTop"><span id="tgtLabel">' + (done ? 'خلص الهدف · +' + fmtClock(el - tms) : 'باقي ' + fmtClock(tms - el)) + '</span></div>' +
      '<div class="track slim"><i id="tgtBar" style="width:' + pct + '%"></i></div>' +
    '</div>';
  }

  // The 7-day strip: Saturday-first like startOfWeek, today in solid gold,
  // days that already carry study ringed in gold with a check.
  function weekStrip(st, now){
    var ws = startOfWeek(now), tk = dayKey(midnight(now));
    var tot = dayTotals(st, now);
    var out = '';
    for(var i = 0; i < 7; i++){
      var ms = addDays(ws, i), k = dayKey(ms), v = tot[k] || 0;
      var isToday = k === tk;
      var cls = 'wd' + (isToday ? ' today' : (v > 0 ? ' done' : ''));
      out += '<button class="' + cls + '" type="button" data-day="' + k + '" aria-label="' +
        esc(fmtDayLong(ms) + ' — ' + (v > 0 ? fmtDur(v) : 'مفيش مذاكرة')) + '">' +
        '<span class="dl">' + DAYS[new Date(ms).getDay()] + '</span>' +
        '<span class="dc">' + ((!isToday && v > 0) ? ICO.check : new Date(ms).getDate()) + '</span>' +
      '</button>';
    }
    return out;
  }

  // One tap back into the subject the student touched last: the newest session
  // that still points at a live subject, or the first subject on a fresh start.
  function lastStudiedSid(st){
    for(var i = st.sessions.length - 1; i >= 0; i--){
      var sid = st.sessions[i].sid, sub = sid ? subjectById(st, sid) : null;
      if(sub && !sub.archived) return sid;
    }
    var live = st.subjects.filter(function(s){ return !s.archived; });
    return live.length ? live[0].id : null;
  }
  function quickResumePill(st, act){
    if(act) return '';
    var sid = lastStudiedSid(st);
    if(!sid) return '';
    return '<div class="qrWrap"><button type="button" id="btnQuickResume" data-rs="' + esc(sid) + '" style="--sc:' + subjectColor(st, sid) + '">' +
      '<span class="pl">' + ICO.playBig + '</span><span>استكمال:</span><span class="nm">' + raw(esc(subjectName(st, sid))) + '</span></button></div>';
  }

  // v15: what a screen actually depends on, in one cheap string. A repaint is
  // only worth doing when this changes; coming back to an app that has not
  // moved used to rebuild the whole home DOM, 120 bezel ticks and all.
  var paintedSig = '';
  var innerHTMLWrites = 0;      // counted so a diagnostics check can prove the memo
  function screenSig(now){
    now = now || Date.now();
    var a = state && state.active;
    return screen + '|' + rev + '|' + dayKey(now) + '|' + periodOffset + '|' + goalTab +
      '|' + statsKind + '|' + chartSpan + '|' + heatScope + '|' + (sesFilter || '-') +
      '|' + (a ? (a.s + ':' + a.type + ':' + a.sid + ':' + (a.target || 0) + ':' + (a.targetHit ? 1 : 0) + ':' + (a.lid || '') + ':' + (a.note || '') + ':' + (a.rlid || '') + ':' + (a.rtarget || 0)) : '-') +   // ST-7
      '|' + dayGoal() + '|' + weekGoal() + '|' + dirtyCount() + '|' + (warnSnoozed() ? 's' : '-') +
      '|' + (a && now - a.s >= LONG_RUN && !warnSnoozed() ? 'long' : '-');   // T09
  }

  function render(){
    var sig = screenSig();
    if(screen === 'home' && sig === paintedSig) return;   // nothing the screen shows has moved
    var fkHome = captureFocus();
    screen = 'home';
    state = load();
    if(!state) state = STORAGE.emptyState();
    var now = Date.now();
    var HW = homeWindows(state, now);
    var t0 = HW.day.from;
    var todayStudy = accStudy(state, HW.day.from, HW.day.to, now);
    var todayBrk = accBreak(state, HW.day.from, HW.day.to, now);
    var weekStart = HW.week.from;
    var weekStudy = accStudy(state, HW.week.from, HW.week.to, now);
    var hp = heroParts(todayStudy.ms);
    var act = state.active;
    var actMs = act ? (now - act.s) : 0;
    var long = act && actMs >= LONG_RUN;
    var stk = streaks(state, now);
    var dg = dayGoal();
    var totalMs = todayStudy.ms + todayBrk.ms;
    var brkPct = totalMs > 0 ? Math.round((todayBrk.ms / totalMs) * 100) : 0;

    // Header pill: streak and the share of today's goal already studied. The
    // date keeps its own slot beside the pill, so it never disappears from the
    // bar once a streak or a daily goal is running.
    var goalPct = dg ? Math.min(100, Math.round((todayStudy.ms / (dg * 60000)) * 100)) : null;
    var pill = '';
    if(stk.current > 0) pill += '<span class="fl">' + ICO.flame + dayCount(stk.current) + '</span>';
    if(goalPct !== null) pill += (pill ? '<span class="sep">·</span>' : '') + '<span id="hPct" class="hPct" dir="ltr">' + pctHtml(goalPct) + '</span>';

    var html = '<div class="wrap' + (act ? ' running' : '') + '">' +
      '<header><h1 class="brand">مذاكرتي</h1>' +
        '<span class="hdrEnd"><span class="today">' + fmtDayLong(now) + '</span>' +
        (pill ? '<span class="streak" id="hPill">' + pill + '</span>' : '') +
        hdrTools() +
        '</span></header>' +
      '<div class="weekStrip">' + weekStrip(state, now) + '</div>' +
      (storageOK ? '' : '<div class="warnBox">المتصفح ده مش بيحفظ البيانات. افتح التطبيق من Chrome أو Safari عشان الجلسات تفضل محفوظة.</div>') +
      (readOnlyNewer ? '<div class="warnBox" id="newerWarn">بياناتك اتعملت بنسخة أحدث من التطبيق. حدّث الصفحة قبل أي تعديل.</div>' : '');

    if(act){
      var isBrk = act.type === 'break';
      // The ring fills to the session target, or sweeps a 72% ambient arc when
      // no target is set so the dial never looks dead.
      var tms = act.target ? act.target * 60000 : 0;
      // v16 (A-03): with no target there is nothing to measure. The dial used to
      // paint a fixed 72% arc that looked exactly like progress toward a goal
      // the user never set. No target, no arc, and the centre says so.
      var ringPct = tms ? Math.min(1, actMs / tms) : null;
      var RC = 2 * Math.PI * 106;
      html += '<div class="live' + (isBrk ? ' brk' : '') + (act.targetHit ? ' done' : '') + '">' +
        // v16 (A-02): one compact row — the dial carries the clock, the column
        // beside it carries what the session is and where it stands. The hero
        // dial below is not drawn while a session runs.
        '<div class="liveTop">' +
        '<div class="dial liveDial">' +
          '<svg width="150" height="150" viewBox="0 0 236 236" role="img" aria-label="' + (isBrk ? 'استراحة' : 'جلسة مذاكرة') + '">' +
            '<defs><linearGradient id="goldRingGrad" x1="0" y1="0" x2="1" y2="1">' +
              '<stop offset="0%" stop-color="var(--gold-bright)"/><stop offset="55%" stop-color="var(--accent)"/><stop offset="100%" stop-color="var(--gold-deep)"/>' +
            '</linearGradient></defs>' +
            '<circle cx="118" cy="118" r="106" fill="none" stroke="rgba(210,174,98,.14)" stroke-width="12"/>' +
            '<g class="bezelTicks" aria-hidden="true">' + bezelTicks(118, 118, 88, 97) + '</g>' +
            (ringPct === null ? '' :
              '<circle id="liveArc" cx="118" cy="118" r="106" fill="none" stroke="' + (isBrk ? 'var(--accent)' : 'url(#goldRingGrad)') + '" stroke-width="12" stroke-linecap="round" ' +
                'stroke-dasharray="' + RC.toFixed(2) + '" stroke-dashoffset="' + (RC * (1 - ringPct)).toFixed(2) + '" ' +
                'transform="rotate(-90 118 118)"/>') +
          '</svg>' +
          '<div class="in">' +
            '<div class="clock"><span id="liveClock" dir="ltr">' + fmtClock(actMs) + '</span></div>' +
          '</div>' +
          '<button class="ringBtn" type="button" id="btnBreak" aria-label="' + (isBrk ? 'رجعت للمذاكرة' : 'استراحة') + '">' +
            (isBrk ? ICO.playBig : ICO.pauseBig) + '</button>' +
        '</div>' +
        '<div class="liveInfo">' +
          '<div class="who">' + (isBrk ? '<span class="whoIco">' + ICO.cup + '</span><span>استراحة' + (act.sid ? ' · ' + raw(esc(subjectName(state, act.sid))) : '') + '</span>'
            : '<span class="dot" style="background:' + subjectColor(state, act.sid) + '"></span><span>' + raw(esc(subjectName(state, act.sid))) + '</span>') + '</div>' +
          '<button class="tgtBtn2" type="button" id="btnTarget" aria-label="' + (isBrk ? 'هدف الاستراحة' : 'هدف الجلسة') + '">' +
            (act.target ? targetLine(act, now) : '<span class="noTgt" id="btnNoTarget">من غير هدف — حدد هدف</span>') +
          '</button>' +
          '<div class="started">بدأت <span dir="ltr">' + fmtTime(act.s) + '</span></div>' +
        '</div>' +
        '</div>' +
        // v16 (A-02): while a session runs, the hero ring's three numbers live
        // here as one compact row instead of a second full-size dial.
        '<div class="liveSum">' +
          '<div class="ls"><span class="k">مذاكرة النهاردة</span><span class="v" id="lsStudy">' + fmtDur(todayStudy.ms) + '</span></div>' +
          '<div class="ls"><span class="k">هدف اليوم</span><span class="v" id="lsGoal">' + (goalPct !== null ? pctHtml(goalPct) : 'من غير هدف') + '</span></div>' +
          '<div class="ls"><span class="k">السلسلة</span><span class="v">' + dayCount(stk.current) + '</span></div>' +
        '</div>' +
        (isBrk ? '' :
          '<div class="noteWrap"><span class="noteLbl" aria-hidden="true">ملاحظة</span><input class="noteIn" id="liveNote" aria-label="ملاحظة الجلسة الحالية" type="text" maxlength="40" autocomplete="off" placeholder="أضف ملاحظة للجلسة الحالية..." value="' + esc(act.note || '') + '">' +
          '<button class="noteX' + (String(act.note || '').trim() ? ' on' : '') + '" id="btnClearNote" type="button" aria-label="مسح الملاحظة">&times;</button></div>') +
        (act.type === 'study' && act.targetHit
          ? '<button type="button" id="btnQuickBreak"><span class="btnIco">' + ICO.cup + '</span><span>خُد استراحة دلوقتي</span></button>'
          : (isBrk && act.targetHit
            ? '<button type="button" id="btnQuickResumeStudy"><span class="btnIco">' + ICO.playBig + '</span><span>' +
                (act.sid ? 'ارجع لـ ' + esc(subjectName(state, act.sid)) : 'ارجع للمذاكرة دلوقتي') + '</span></button>'
            : '')) +
        '<div class="acts">' +
          '<button class="stop withIco" type="button" id="btnStop"><span class="btnIco">' + ICO.stopSq + '</span><span>إيقاف وحفظ</span></button>' +
        '</div>' +
        '<button class="cancel" type="button" id="btnDiscard">' + (isBrk ? 'إلغاء الاستراحة' : 'إلغاء الجلسة') + '</button>' +
      '</div>';

      if(long && !warnSnoozed()){
        var hrs = Math.floor(actMs / HOUR);
        html += '<div class="warnBox">' +
          '<b>الجلسة دي شغالة من ' + hrs + ' ساعات.</b> لو قفلت من غير ما توقف، الوقت هيتحسب لحد دلوقتي. ' +
          'عدّل وقت النهاية لو وقفت قبل كده.' +
          '<div class="acts">' +
            '<button type="button" id="btnFixEnd">عدّل وقت النهاية</button>' +
            '<button type="button" class="ghost" id="btnSnooze">لسه شغالة</button>' +
          '</div></div>';
      }
    }

    /* v19 (item 4): with no daily goal there is nothing to measure, so the
       hero draws the track only. dayGoal() is untouched; this is the paint. */
    var heroPct = dg ? Math.min(1, todayStudy.ms / (dg * 60000)) : 0;
    var HC = 2 * Math.PI * 98;
    // v16 (A-02): while a session runs the hero dial is not drawn at all; its
    // three numbers are the compact row inside the live card.
    var heroBlock = act ? '' : '<section class="hero">' +
      '<div class="dial" id="heroDial">' +
        '<svg width="216" height="216" viewBox="0 0 216 216" role="img" aria-label="مذاكرة النهاردة">' +
          '<defs><linearGradient id="goldHeroGrad" x1="0" y1="0" x2="1" y2="1">' +
            '<stop offset="0%" stop-color="var(--gold-bright)"/><stop offset="55%" stop-color="var(--accent)"/><stop offset="100%" stop-color="var(--gold-deep)"/>' +
          '</linearGradient></defs>' +
          '<circle cx="108" cy="108" r="98" fill="none" stroke="rgba(210,174,98,.14)" stroke-width="12"/>' +
          '<g class="bezelTicks" aria-hidden="true">' + bezelTicks(108, 108, 82, 90) + '</g>' +
          (dg ? '<circle id="heroArc" cx="108" cy="108" r="98" fill="none" stroke="url(#goldHeroGrad)" stroke-width="12" stroke-linecap="round" ' +
            'stroke-dasharray="' + HC.toFixed(2) + '" ' +
            'stroke-dashoffset="' + (HC * (1 - heroPct)).toFixed(2) + '" transform="rotate(-90 108 108)" ' +
            'style="filter:drop-shadow(0 0 12px rgba(210,174,98,.45))"/>' : '') +
        '</svg>' +
        '<div class="in">' +
          '<span class="lbl">مذاكرة النهاردة</span>' +
          '<div class="amt"><span class="num" id="heroNum">' + hp.num + '</span><span class="cur" id="heroCur">' + heroCurHtml(hp) + '</span></div>' +
        '</div>' +
      '</div>' +
      quickResumePill(state, act) +
    '</section>';

    // "2 جلسة" is wrong Arabic: sesCount already knows جلستين/جلسات/جلسة. The
    // unit keeps its small style, so the dual is written whole.
    var sesN = todayStudy.startedCount;
    var sesHtml = sesN === 2 ? 'جلستين' : sesN + ' <small>' + arUnit(sesN, 'جلسة', 'جلستين', 'جلسات', 'جلسة') + '</small>';

    var twinBlock = '<div class="twin">' +
      '<div class="twinCard"><span class="k">جلسات النهاردة</span><span class="v">' + sesHtml + '</span></div>' +
      '<div class="twinCard"><span class="k">مذاكرة الأسبوع</span><span class="v" id="weekMs">' + fmtDur(weekStudy.ms) + '</span></div>' +
    '</div>';

    var live = state.subjects.filter(function(s){ return !s.archived; });
    var subjectsBlock = '';
    if(live.length === 0){
      subjectsBlock += '<div class="empty"><span class="lead">لسه مفيش مواد.</span> ضيف المواد اللي بتذاكرها مرة واحدة (اسم ولون)، وبعد كده دوس على المادة عشان تبدأ تسجيل وقتها.</div>' +
        '<button class="bigBtn pri" type="button" id="btnFirstSubj">+ ضيف أول مادة</button>';
    }else{
      subjectsBlock += '<div class="secHead"><h2>المواد</h2><button type="button" id="btnManage">تعديل</button></div><div class="subjects">';
      var lesAggHome = lessonAgg(state);   // F2: one pass for every card
      var examNextHome = Object.create(null);   // F1: next exam per subject, one pass
      upcomingExams(state, now, null).forEach(function(x){
        if(!examNextHome[x.exam.sid]) examNextHome[x.exam.sid] = x;
      });
      for(var i = 0; i < live.length; i++){
        var s = live[i];
        var ms = todayStudy.bySubj[s.id] || 0;
        var on = act && act.type === 'study' && act.sid === s.id;
        var wide = (i === live.length - 1 && live.length % 2 === 1) ? ' wide' : '';
        subjectsBlock += '<button class="subj' + (on ? ' on' : '') + wide + '" type="button" data-subj="' + esc(s.id) + '" style="--sc:' + subjectColor(state, s.id) + '">' +
          '<span class="top"><span class="dot" style="background:' + subjectColor(state, s.id) + '"></span><span class="nm">' + raw(esc(s.name)) + '</span>' +
            (on ? '<span class="onBadge" aria-hidden="true"><i></i>شغالة</span>' : ICO.play) + '</span>' +
          '<span class="tm" id="subjTm_' + esc(s.id) + '" data-lesprog="' + (lesAggHome[s.id] && lesAggHome[s.id].total ? ' · دروس ' + lesAggHome[s.id].done + '/' + lesAggHome[s.id].total : '') +
            (examNextHome[s.id] && examNextHome[s.id].daysLeft <= 30
              ? ' · ' + (examNextHome[s.id].daysLeft === 0 ? 'امتحان النهاردة'
                : examNextHome[s.id].daysLeft === 1 ? 'امتحان بكرة'
                : 'امتحان بعد ' + examNextHome[s.id].daysLeft + ' يوم') : '') + '">' + (on ? 'شغالة دلوقتي · ' + fmtDur(ms) : (ms > 0 ? 'النهاردة ' + fmtDur(ms) : 'لسه مبدأتش')) +
            (lesAggHome[s.id] && lesAggHome[s.id].total ? ' · دروس ' + lesAggHome[s.id].done + '/' + lesAggHome[s.id].total : '') +
            (examNextHome[s.id] && examNextHome[s.id].daysLeft <= 30
              ? ' · ' + (examNextHome[s.id].daysLeft === 0 ? 'امتحان النهاردة'
                : examNextHome[s.id].daysLeft === 1 ? 'امتحان بكرة'
                : 'امتحان بعد ' + examNextHome[s.id].daysLeft + ' يوم') : '') + '</span>' +
        '</button>';
      }
      subjectsBlock += '</div>';
      if(!act){
        subjectsBlock += '<button class="bigBtn withIco" type="button" id="btnBreakOnly"><span class="btnIco">' + ICO.cup + '</span>استراحة</button>';
      }
    }

    // v16 (A-02): a running session puts the subject grid directly under the
    // live card — the one thing the app exists for must not sit two screens
    // down behind a second ring that repeats the first one's geometry.
    html += act ? (subjectsBlock + twinBlock) : (heroBlock + twinBlock + subjectsBlock);
    html += reviewsCardHtml(state, now);   // F3: only when the queue is non-empty
    html += examsCardHtml(state, now);   // F1: only within 14 days

    var goals = state.subjects.filter(function(s){ return !s.archived && s.goal; });
    var wgoals = state.subjects.filter(function(s){ return !s.archived && s.weeklyGoal; });
    var wgk = weekGoal();
    /* v19 (item 15): with nothing set anywhere there is nothing to switch
       between, so the card opens on the one control that sets something. */
    var goalsUnset = !dg && !wgk && !goals.length && !wgoals.length;
    if(live.length || dg || wgk || wgoals.length){
      html += '<div class="card' + (goalsUnset ? ' goalsEmpty' : '') + '"><div class="cardTitle" style="display:flex;align-items:center;justify-content:space-between;gap:10px">' +
        '<h2 class="cardTitleText">' + (goalTab === 'week' ? 'هدف الأسبوع' : 'هدف النهاردة') + '</h2>' +
        '<span class="seg" id="goalTabSeg" role="group" aria-label="يومي أو أسبوعي">' +
          '<button type="button" data-gtab="day" aria-pressed="' + (goalTab === 'day' ? 'true' : 'false') + '" class="' + (goalTab === 'day' ? 'on' : '') + '">يومي</button>' +
          '<button type="button" data-gtab="week" aria-pressed="' + (goalTab === 'week' ? 'true' : 'false') + '" class="' + (goalTab === 'week' ? 'on' : '') + '">أسبوعي</button>' +
        '</span></div>' +
        '<div class="goalTop"><button type="button" id="btnDayGoal">' +
          (goalTab === 'week'
            ? (wgk ? 'هدف الأسبوع الكلي · تعديل' : 'حدّد هدف أسبوعي كلي')
            : (dg ? 'هدف اليوم الكلي · تعديل' : 'حدّد هدف يومي كلي')) + '</button></div>';
      if(goalTab === 'week'){
        if(wgk){
          var wgp = Math.min(100, Math.round((weekStudy.ms / (wgk * 60000)) * 100));
          html += '<div class="goal' + (wgp >= 100 ? ' full' : '') + '">' +
            '<div class="gl"><span class="dot" style="background:var(--accent)"></span><span class="nm">إجمالي المذاكرة</span>' +
            '<span class="vl" id="weekGoalVl">' + fmtDur(weekStudy.ms) + ' / ' + fmtDur(wgk * 60000) + '</span>' +
            '<span class="pc" id="weekGoalPc">' + pctHtml(wgp) + '</span></div>' +
            '<div class="track' + (wgp >= 100 ? ' full' : '') + '"><i id="weekGoalBar" style="width:' + wgp + '%"></i></div>' +
          '</div>';
        }
        for(var wq = 0; wq < wgoals.length; wq++){
          var wsub = wgoals[wq], wdone = weekStudy.bySubj[wsub.id] || 0;
          var wpct = Math.min(100, Math.round((wdone / (wsub.weeklyGoal * 60000)) * 100));
          html += '<div class="goal' + (wpct >= 100 ? ' full' : '') + '" data-goal-sid="' + esc(wsub.id) + '" role="button" tabindex="0">' +
            '<div class="gl"><span class="dot" style="background:' + subjectColor(state, wsub.id) + '"></span><span class="nm">' + esc(wsub.name) + '</span>' +
            '<span class="vl" id="wgvl_' + esc(wsub.id) + '">' + fmtDur(wdone) + ' / ' + fmtDur(wsub.weeklyGoal * 60000) + '</span>' +
            '<span class="pc" id="wgpc_' + esc(wsub.id) + '">' + pctHtml(wpct) + '</span></div>' +
            '<div class="track' + (wpct >= 100 ? ' full' : '') + '"><i id="wgbar_' + esc(wsub.id) + '" style="width:' + wpct + '%;background:' + (wpct >= 100 ? 'var(--green)' : subjectColor(state, wsub.id)) + '"></i></div>' +
          '</div>';
        }
        if(!wgk && !wgoals.length){
          html += '<div class="goalHint">مفيش أهداف أسبوعية لسه — حدّد هدف الأسبوع الكلي من الزرار اللي فوق، أو هدف أسبوعي لكل مادة من «تعديل» جنب المواد.</div>';
        }
      }
      if(goalTab === 'day' && dg){
        var dpct = Math.min(100, Math.round((todayStudy.ms / (dg * 60000)) * 100));
        html += '<div class="goal' + (dpct >= 100 ? ' full' : '') + '">' +
          '<div class="gl"><span class="dot" style="background:var(--accent)"></span><span class="nm">إجمالي المذاكرة</span>' +
          '<span class="vl" id="dayGoalVl">' + fmtDur(todayStudy.ms) + ' / ' + fmtDur(dg * 60000) + '</span>' +
          '<span class="pc" id="dayGoalPc">' + pctHtml(dpct) + '</span></div>' +
          '<div class="track' + (dpct >= 100 ? ' full' : '') + '"><i id="dayGoalBar" style="width:' + dpct + '%"></i></div>' +
        '</div>';
      }
      if(goalTab === 'day' && !dg && !goals.length){
        html += '<div class="goalHint">تقدر تحدد هدف يومي كلي من الزرار اللي فوق، أو تدوس «تعديل» جنب المواد وتحدد هدف لكل مادة.</div>';
      }
      for(var g = 0; goalTab === 'day' && g < goals.length; g++){
        var sub = goals[g], done = todayStudy.bySubj[sub.id] || 0;
        var gp = Math.min(100, Math.round((done / (sub.goal * 60000)) * 100));
        // Each goal track carries its own subject colour, so a glance down the
        // card tells you which subject each bar belongs to.
        // v18 (V18-12): `pct` here was the helper *function*, not the number.
        // The template concatenated its source into the style attribute
        // ("width:function pctHtml(n){...}%"), the declaration was dropped and the
        // bar fell back to width:auto — a full-width bar under a badge reading
        // 0%. The two `pct >= 100` comparisons were function-vs-number, always
        // false, so the full state was unreachable. `gp` is the number.
        html += '<div class="goal' + (gp >= 100 ? ' full' : '') + '" data-goal-sid="' + esc(sub.id) + '" role="button" tabindex="0">' +
          '<div class="gl"><span class="dot" style="background:' + subjectColor(state, sub.id) + '"></span><span class="nm">' + raw(esc(sub.name)) + '</span>' +
          '<span class="vl" id="gvl_' + esc(sub.id) + '">' + fmtDur(done) + ' / ' + fmtDur(sub.goal * 60000) + '</span>' +
          '<span class="pc" id="gpc_' + esc(sub.id) + '">' + pctHtml(gp) + '</span></div>' +
          '<div class="track' + (gp >= 100 ? ' full' : '') + '"><i id="gbar_' + esc(sub.id) + '" style="width:' + gp + '%;background:' + (gp >= 100 ? 'var(--green)' : subjectColor(state, sub.id)) + '"></i></div>' +
        '</div>';
      }
      html += '</div>';
    }

    html += '<button class="reportBtn" type="button" id="btnStats"><span class="btnIco">' + ICO.chart + '</span><span>إحصائياتي التفصيلية</span></button>' +
    '<nav class="tools" aria-label="أقسام التطبيق">' +
      '<button type="button" id="btnSessions">الجلسات</button>' +
      '<button type="button" id="btnSubjects">المواد</button>' +
      '<button type="button" id="btnExams">الامتحانات</button>' +
      '<button type="button" id="btnExport">تصدير نسخة</button>' +
      '<button type="button" id="btnImport">استيراد</button>' +
    '</nav>' +
    '</div>';

    innerHTMLWrites++;
    app.innerHTML = L(html);
    staggerIn(app);
    restoreFocus(fkHome);
    paintedSig = screenSig(now);

    var el;
    if((el = document.getElementById('btnStop'))) el.addEventListener('click', stopAll);
    if((el = document.getElementById('btnDiscard'))) el.addEventListener('click', askDiscard);
    if((el = document.getElementById('btnTarget'))) el.addEventListener('click', openTargetSheet);
    if((el = document.getElementById('btnBreak'))) el.addEventListener('click', toggleBreak);
    if((el = document.getElementById('btnBreakOnly'))) el.addEventListener('click', toggleBreak);
    if((el = document.getElementById('btnQuickBreak'))) el.addEventListener('click', quickBreak);
    if((el = document.getElementById('btnQuickResumeStudy'))) el.addEventListener('click', toggleBreak);   // T02
    if((el = document.getElementById('btnQuickResume'))) el.addEventListener('click', function(e){
      var rs = e.currentTarget.getAttribute('data-rs');
      if(rs) startSubject(rs);
    });
    if((el = document.getElementById('btnFixEnd'))) el.addEventListener('click', openEndSheet);
    if((el = document.getElementById('btnSnooze'))) el.addEventListener('click', snoozeWarn);
    if((el = document.getElementById('btnDayGoal'))) el.addEventListener('click', openGoalSheet);
    if((el = document.getElementById('btnStats'))) el.addEventListener('click', function(){ statsKind = 'week'; openStats(); });
    bindReviewRows(app);   // F3: queue row actions on the home card
    if((el = document.getElementById('btnAllReviews'))) el.addEventListener('click', openReviews);
    if((el = document.getElementById('btnAllExams'))) el.addEventListener('click', function(){ openExams(null); });
    if((el = document.getElementById('btnExams'))) el.addEventListener('click', function(){ openExams(null); });
    if((el = document.getElementById('btnSessions'))) el.addEventListener('click', function(){ openSessions(false); });   // U01: event is not keepFilter
    if((el = document.getElementById('btnSubjects'))) el.addEventListener('click', openSubjects);
    if((el = document.getElementById('btnManage'))) el.addEventListener('click', openSubjects);
    if((el = document.getElementById('btnFirstSubj'))) el.addEventListener('click', function(){ openSubjectSheet(null); });
    if((el = document.getElementById('btnExport'))) el.addEventListener('click', doExport);
    if((el = document.getElementById('btnImport'))) el.addEventListener('click', function(){ document.getElementById('fileIn').click(); });
    if((el = document.getElementById('liveNote'))){
      var clearBtn = document.getElementById('btnClearNote');
      var syncClear = function(){
        if(!clearBtn) return;
        clearBtn.classList.toggle('on', !!String(el.value || '').trim());
      };
      el.addEventListener('input', function(e){
        syncClear();
        if(!state.active) return;
        state.active.note = String(e.target.value || '').slice(0, 40); state.active.upd = STORAGE.updNow();
        clearTimeout(noteTimer);
        noteTimer = setTimeout(function(){ save(state); }, 400);
      });
      if(clearBtn){
        clearBtn.addEventListener('click', function(){
          el.value = '';
          clearTimeout(noteTimer);
          if(state && state.active){ state.active.note = ''; state.active.upd = STORAGE.updNow(); save(state); }
          syncClear();
          el.focus();
        });
      }
      // Leaving the field writes the note at once: with only the 400ms debounce,
      // closing the app right after typing could drop the last characters.
      var flushNote = function(){
        if(!state || !state.active) return;
        clearTimeout(noteTimer);
        state.active.note = String(el.value || '').slice(0, 40); state.active.upd = STORAGE.updNow();
        save(state);
      };
      el.addEventListener('blur', flushNote);
      el.addEventListener('change', flushNote);
    }
    var goalRows = app.querySelectorAll('[data-goal-sid]');
    for(var gr = 0; gr < goalRows.length; gr++){
      goalRows[gr].addEventListener('click', function(e){ openSubjectSheet(e.currentTarget.getAttribute('data-goal-sid')); });
      goalRows[gr].addEventListener('keydown', function(e){
        if(e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar'){
          e.preventDefault();
          openSubjectSheet(e.currentTarget.getAttribute('data-goal-sid'));
        }
      });
    }
    var gtabs = app.querySelectorAll('[data-gtab]');
    for(var gt = 0; gt < gtabs.length; gt++){
      gtabs[gt].addEventListener('click', function(e){
        var v = e.currentTarget.getAttribute('data-gtab');
        var next = v === 'week' ? 'week' : 'day';
        if(next === goalTab) return;
        goalTab = next;
        haptic(8);
        render();
      });
      gtabs[gt].addEventListener('keydown', function(e){
        // RTL: ArrowLeft moves to the next toggle, ArrowRight to the previous.
        var order = ['day', 'week'], cur = order.indexOf(goalTab), nxt = null;
        if(e.key === 'ArrowLeft') nxt = order[Math.min(1, cur + 1)];
        else if(e.key === 'ArrowRight') nxt = order[Math.max(0, cur - 1)];
        else if(e.key === 'Home') nxt = 'day';
        else if(e.key === 'End') nxt = 'week';
        if(!nxt) return;
        e.preventDefault();
        if(nxt !== goalTab){ goalTab = nxt; haptic(8); render(); }
        var b = app.querySelector('[data-gtab="' + nxt + '"]');
        if(b) b.focus();
      });
    }
    var subs = app.querySelectorAll('[data-subj]');
    for(var q = 0; q < subs.length; q++){
      subs[q].addEventListener('click', function(e){ startSubject(e.currentTarget.getAttribute('data-subj')); });
    }
    var dayBtns = app.querySelectorAll('[data-day]');
    for(var db = 0; db < dayBtns.length; db++){
      dayBtns[db].addEventListener('click', function(e){
        var k = e.currentTarget.getAttribute('data-day');
        haptic(10);
        // v16 (A-09): the strip promised a way into the day and answered with a
        // three-second toast. It opens the sessions screen filtered to that day.
        sesFilter = null; sesOverlap = false; sesDay = k;
        openSessions(true);
      });
    }
    syncTitle();
    syncWakeLock();
    startTick();
  }

  // The tab title carries the running timer, so a background tab still shows
  // how long the session has been going.
  function syncTitle(now){
    now = now || Date.now();
    var a = state && state.active;
    if(a){
      document.title = fmtClock(now - a.s) + ' · ' +
        (a.type === 'break' ? 'استراحة' : subjectName(state, a.sid)) + ' — مذاكرتي';
    }else{
      document.title = 'مذاكرتي';
    }
  }

  // Keep the screen awake while a session runs, and only then. Every call is
  // safe: unsupported browsers and refused requests simply do nothing.
  var wakeSentinel = null, wakePending = false, wakeGen = 0;
  function syncWakeLock(){
    try{
      var want = !!((store || state) && (store || state).active) && !document.hidden;   // ST-12: store is authoritative
      if(want){
        // D03: single-flight. Two calls while a request was in flight used
        // to launch two requests and leak the first sentinel.
        if(!wakeSentinel && !wakePending && navigator.wakeLock && navigator.wakeLock.request){
          wakePending = true;
          var gen = wakeGen;
          navigator.wakeLock.request('screen').then(function(sent){
            wakePending = false;
            // Released/hidden/ended while in flight: let it go at once.
            if(gen !== wakeGen || !(state && state.active) || document.hidden){
              try{ sent.release(); }catch(e){}
              return;
            }
            wakeSentinel = sent;
            try{ sent.addEventListener('release', function(){
              if(wakeSentinel !== sent) return;   // our own release: releaseWakeLock already nulled it
              wakeSentinel = null;
              // ST-12: a system release (battery saver, OS) while the
              // session still runs and the page is visible re-acquires.
              syncWakeLock();
            }); }catch(e){}
          }).catch(function(){ wakePending = false; });
        }
      }else{
        releaseWakeLock();
      }
    }catch(e){}
  }
  function releaseWakeLock(){
    wakeGen++;
    if(!wakeSentinel) return;
    try{ var rp = wakeSentinel.release(); if(rp && rp.catch) rp.catch(function(){}); }catch(e){}
    wakeSentinel = null;
  }

  // v15: the ticker runs only where it can change something. A hidden page
  // keeps the tab title honest and nothing else; a screen with no live element
  // (the subjects screen) clears the interval entirely instead of firing a
  // callback every second to return on its second line.
  function tickCanPaint(){
    return !document.hidden && (screen === 'home' || screen === 'stats' || screen === 'sessions' || screen === 'subjects');
  }
  function startTick(){
    try{ armTargetAlert(); }catch(e){}   // ST-8: boot/return arms it too, hidden or not
    // v18 (V18-30): this ran at the end of every repaint, so every tap cleared
    // the interval and started a new one — the running clock could stand still
    // for up to a second right when the user was looking at it. It is
    // idempotent now: a ticker that is already running and can still paint is
    // left alone, and keeps its phase.
    if(tickTimer && state && state.active && tickCanPaint()) return;
    clearInterval(tickTimer);
    tickTimer = null;
    if(!state || !state.active) return;
    if(!tickCanPaint()) return;
    tickTimer = setInterval(function(){
      if(diagActive) return;   // DI-7: no live paint over fixtures
      // U-22: a hidden page kept this one-second timer alive for as long as a
      // session ran — a wake-up, a title write and a clock check every second,
      // for hours, for a screen nobody is looking at. Browsers throttle
      // background timers; they do not stop them. The first fire while hidden
      // ends the ticker, and the visibilitychange handler starts it again on
      // the way back, where guardClock() puts the clock right.
      if(document.hidden){ clearInterval(tickTimer); tickTimer = null; return; }
      if(!state || !state.active){ syncTitle(); clearInterval(tickTimer); tickTimer = null; return; }
      guardClock();
      var now = Date.now(), act = state.active;
      syncTitle(now);
      if(!tickCanPaint()) return;
      // Every number the ticker touches is written inside one animation frame,
      // so a slow second costs one paint instead of a synchronous reflow.
      onFrame(function(){ tickPaint(act, now); });
    }, 1000);
  }
  var tickPaintCalls = 0;
  var prevTickStudyDay = null;   // C01: last tick's today total, for the streak threshold crossing
  var paintedDayKey = dayKey(Date.now());   // C01: the day the frame was painted for
  function tickPaint(act, now){
    tickPaintCalls++;
      if(!state || state.active !== act) return;
      var el = document.getElementById('liveClock');
      // C01: this used to return here when the home clock was not on screen, so
      // the target badge and the goal rows stopped moving on every other screen.
      // Every writer below is a no-op when its element is absent.
      if(el) el.textContent = fmtClock(now - act.s);
      // C01: the day changed under a running timer. The header date, the week
      // strip, today's sessions and the streak were left on the previous day.
      var dkNow = dayKey(now);
      if(dkNow !== paintedDayKey){
        paintedDayKey = dkNow;
        // C01: never repaint behind an open sheet/form; closing it repaints.
        if(sheetOpen()){ pendingRemoteRefresh = true; return; }
        try{ refreshScreen(); }catch(e){ pushError('tick', e && e.message, 'tickPaint'); }
        return;
      }

      // Everything on the home screen that a running timer changes is updated
      // in place here: the hero, the goal bars and the week card. No re-render,
      // so the note field keeps its focus and the buttons keep their handlers.
      var t0 = midnight(now);
      // v15: plain numbers from the memo plus one delta. No byDay, byHour,
      // bySubj or items array is copied per second any more.
      var lt = liveTotals(act, now);
      // C01: the subjects screen ticks too: the running subject's all-time
      // total moves in place from the base the render stamped on the row.
      if(screen === 'subjects' && act.type === 'study' && act.sid){
        var sEl = document.getElementById('subjAll_' + act.sid);
        if(sEl){
          var sBase = parseInt(sEl.getAttribute('data-base'), 10) || 0;
          sEl.textContent = fmtDur(sBase + (now - act.s));
        }
      }
      // C01: crossing today's streak threshold repaints once, sheet-guarded,
      // so the streak pill and best move together instead of at next reload.
      if(prevTickStudyDay !== null && prevTickStudyDay < STREAK_MIN && lt.studyDay >= STREAK_MIN){
        if(sheetOpen()) pendingRemoteRefresh = true;
        else { try{ refreshScreen(); }catch(e){ pushError('tick', e && e.message, 'tickPaint'); } prevTickStudyDay = lt.studyDay; return; }
      }
      prevTickStudyDay = lt.studyDay;
      var hp = heroParts(lt.studyDay);
      setTxt('heroNum', hp.num);
      setHTML('heroCur', L(heroCurHtml(hp)));

      // The idle dial and the header pill follow the running timer too.
      var arc = document.getElementById('heroArc');
      var dg0 = dayGoal();
      if(arc){
        var p0 = dg0 ? Math.min(1, lt.studyDay / (dg0 * 60000)) : 1;
        arc.setAttribute('stroke-dashoffset', ((2 * Math.PI * 98) * (1 - p0)).toFixed(2));
      }
      if(dg0) setHTML('hPct', pctHtml(Math.min(100, Math.round((lt.studyDay / (dg0 * 60000)) * 100))));   // T03

      if(act.type === 'study'){
        var done = lt.subjDay;
        var sub = subjectById(state, act.sid);
        if(sub && sub.goal){
          var gp = Math.min(100, Math.round((done / (sub.goal * 60000)) * 100));
          setTxt('gvl_' + act.sid, fmtDur(done) + ' / ' + fmtDur(sub.goal * 60000));
          setTxt('gpc_' + act.sid, pctTxt(gp));
          var gb0 = document.getElementById('gbar_' + act.sid);
          if(gb0) gb0.style.width = gp + '%';   // T04
          // v18 (V18-13): the ticker used to repaint this one bar by hand,
          // which is why it looked right while a session ran and snapped back
          // to a full bar the moment it stopped. The render is the only writer
          // of a bar's width now; the label and the badge above still tick.
        }
        var tmEl = document.getElementById('subjTm_' + act.sid);
        setTxt('subjTm_' + act.sid, 'شغالة دلوقتي · ' + fmtDur(done) + ((tmEl && tmEl.getAttribute('data-lesprog')) || ''));
      }

      var dg = dayGoal();
      if(dg){
        var dp = Math.min(100, Math.round((lt.studyDay / (dg * 60000)) * 100));
        setTxt('dayGoalVl', fmtDur(lt.studyDay) + ' / ' + fmtDur(dg * 60000));
        setTxt('dayGoalPc', pctTxt(dp));
        var db = document.getElementById('dayGoalBar');
        if(db){
          db.style.width = dp + '%';
          if(db.parentElement) db.parentElement.classList.toggle('full', dp >= 100);
          if(db.parentElement && db.parentElement.parentElement){
            db.parentElement.parentElement.classList.toggle('full', dp >= 100);
          }
        }
      }

      setTxt('weekMs', fmtDur(lt.studyWeek));
      setTxt('lsStudy', fmtDur(lt.studyDay));   // T05
      if(dayGoal()) setHTML('lsGoal', pctHtml(Math.min(100, Math.round((lt.studyDay / (dayGoal() * 60000)) * 100))));

      // The weekly tab of the goals card ticks with the timer too, so the bar
      // the student is watching moves every second instead of only on reload.
      if(goalTab === 'week'){
        var wgk0 = weekGoal();
        if(wgk0){
          var wp0 = Math.min(100, Math.round((lt.studyWeek / (wgk0 * 60000)) * 100));
          setTxt('weekGoalVl', fmtDur(lt.studyWeek) + ' / ' + fmtDur(wgk0 * 60000));
          setTxt('weekGoalPc', pctTxt(wp0));
          var wgb0 = document.getElementById('weekGoalBar');
          if(wgb0){
            wgb0.style.width = wp0 + '%';
            if(wgb0.parentElement){
              wgb0.parentElement.classList.toggle('full', wp0 >= 100);
              if(wgb0.parentElement.parentElement) wgb0.parentElement.parentElement.classList.toggle('full', wp0 >= 100);
            }
          }
        }
        if(act.type === 'study'){
          var wsub0 = subjectById(state, act.sid);
          if(wsub0 && wsub0.weeklyGoal){
            var wd0 = lt.subjWeek;
            var wp1 = Math.min(100, Math.round((wd0 / (wsub0.weeklyGoal * 60000)) * 100));
            setTxt('wgvl_' + act.sid, fmtDur(wd0) + ' / ' + fmtDur(wsub0.weeklyGoal * 60000));
            setTxt('wgpc_' + act.sid, pctTxt(wp1));
            var wgb1 = document.getElementById('wgbar_' + act.sid);
            if(wgb1){
              wgb1.style.width = wp1 + '%';
              wgb1.style.background = wp1 >= 100 ? 'var(--green)' : subjectColor(state, act.sid);
              if(wgb1.parentElement){
                wgb1.parentElement.classList.toggle('full', wp1 >= 100);
                if(wgb1.parentElement.parentElement) wgb1.parentElement.parentElement.classList.toggle('full', wp1 >= 100);
              }
            }
          }
        }
      }

      // v15: the statistics screen used to freeze while a session ran — the
      // tab title kept counting and the totals on screen did not. Both now move
      // together, from the same delta, and the badge says what is running.
      var badge = document.getElementById('liveBadgeClock');
      if(badge) badge.textContent = fmtClock(now - act.s);
      // ST-9: the hero ticks on every period, not only the current one.
      // الكل's range end was render-time now+1, capping the live share at
      // the render instant; a past period the live session overlaps (it
      // started before the period ended) ticks by the same overlap math.
      if(screen === 'stats' && statsRange && act.type === 'study'){
        var rangeTo = statsKind === 'all' ? now + 1 : statsRange.to;
        var from = Math.max(act.s, statsRange.from), to = Math.min(now, rangeTo);
        var add = Math.max(0, to - from);
        if(add > 0 || periodOffset === 0)
          setTxt('statHeroPct', fmtDur(accBase('study', store || state, statsRange.from, rangeTo, now).ms + add));
      }
      // T06: stats tiles beyond the hero refresh on a slow cadence.
      if(screen === 'stats' && !sheetOpen() && Math.floor(now / 30000) !== Math.floor((now - 1000) / 30000)){
        try{ renderStats(); }catch(e){}
      }
      var liveDur = document.getElementById('liveRowDur');
      if(liveDur) liveDur.textContent = fmtClock(now - act.s);
      if(screen === 'sessions' && sesTotPaint) sesTotPaint(now);   // ST-5

      tickTarget(act, now);

      if(now - act.s >= LONG_RUN && warnShownFor !== act.s && !warnSnoozed()){
        warnShownFor = act.s;
        if(screen === 'home' && !sheetOpen()) render();
        else pendingRemoteRefresh = true;   // T09: never hijack another screen/sheet
      }
  }

  // A locked phone suspends the Web Audio chime, so the same moment is also
  // announced through the system notification shade when the user allowed it.
  function sendTargetNotification(act){
    if(!act || !act.target) return;
    try{
      if(!('Notification' in window) || Notification.permission !== 'granted') return;
      var title, body;
      if(act.type === 'break'){
        title = 'خلصت الاستراحة! ⏱️';
        body = 'عدّت ' + act.target + ' دقيقة راحة — يلا نرجع نكمل مذاكرة.';
      }else{
        title = 'خلص هدف المذاكرة! 🎯';
        body = 'أنجزت ' + act.target + ' دقيقة في ' + subjectName(state, act.sid) + ' — تقدر تاخد استراحة أو تكمل.';
      }
      var opts = { body: body, icon: './icon-192.png', badge: './icon-192.png', tag: 'mzakerati-target', renotify: true, dir: 'rtl', lang: 'ar' };
      var plain = function(){
        try{ new Notification(title, { body: body, icon: './icon-192.png' }); }catch(e){}
      };
      if(navigator.serviceWorker && navigator.serviceWorker.controller && navigator.serviceWorker.ready){
        navigator.serviceWorker.ready.then(function(reg){
          return reg.showNotification(title, opts);
        }).catch(plain);
      }else{
        plain();
      }
    }catch(e){}
  }

  // The optional session target: a countdown that keeps counting past zero,
  // with one chime and one visual alert per session.
  // v16 (A-13): the keyboard's real height, published as --kb so the assistant
  // sheet can stay above it. visualViewport is the only honest source on iOS.
  (function(){
    var vv = window.visualViewport;
    function paint(){
      var kb = 0;
      if(vv){
        kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      }
      document.documentElement.style.setProperty('--kb', kb + 'px');
      if(kb > 0){
        var box = document.getElementById('botMsgs');
        if(box && box.getClientRects().length) box.scrollTop = box.scrollHeight;
      }
    }
    if(vv){
      vv.addEventListener('resize', paint);
      vv.addEventListener('scroll', paint);
    }
    window.addEventListener('orientationchange', paint);
    paint();
  })();

  // ST-8: the ticker dies on the first hidden fire, so a target reached
  // with the phone locked used to announce only on return. A one-shot
  // timeout for the target instant is armed alongside it: on platforms
  // that keep a hidden page's timers alive (throttled, not killed) the
  // chime/notification fire at the target; where the OS suspends the page
  // outright, nothing in a PWA can promise that, and the alert fires on
  // return instead — the README and the target sheet say exactly that.
  var targetAlertTimer = null, targetAlertKey = '';
  function armTargetAlert(){
    var a = (store || state) && (store || state).active;
    if(!a || !a.target || a.targetHit){
      if(targetAlertTimer) clearTimeout(targetAlertTimer);
      targetAlertTimer = null; targetAlertKey = '';
      return;
    }
    var key = (a.iid || a.s) + ':' + a.s + ':' + a.target;
    if(key === targetAlertKey && targetAlertTimer) return;
    if(targetAlertTimer) clearTimeout(targetAlertTimer);
    targetAlertKey = key;
    var remain = a.s + a.target * 60000 - Date.now();
    if(remain <= 0){ targetAlertTimer = null; return; }   // already passed: tick/setTarget announce, no retro-fire
    targetAlertTimer = setTimeout(function(){
      targetAlertTimer = null; targetAlertKey = '';
      if(diagActive) return;
      state = load();   // never announce/save through a stale state object
      var cur = state && state.active;
      if(!cur || !cur.target || cur.targetHit) return;
      if((cur.iid || cur.s) + ':' + cur.s + ':' + cur.target !== key) return;
      tickTarget(cur, Date.now());
    }, Math.min(remain, 2147483647));
  }

  function tickTarget(act, now){
    if(!act.target) return;
    var tms = act.target * 60000, el = now - act.s, done = el >= tms;
    var bar = document.getElementById('tgtBar');
    if(bar) bar.style.width = Math.min(100, Math.round((el / tms) * 100)) + '%';
    var arc = document.getElementById('liveArc');
    if(arc){
      arc.setAttribute('stroke-dashoffset', ((2 * Math.PI * 106) * (1 - Math.min(1, el / tms))).toFixed(2));
      // Hitting the target turns the whole ring emerald, not just the bar.
      arc.style.stroke = done ? 'var(--done)' : '';
    }
    setTxt('tgtLabel', done ? 'خلص الهدف · +' + fmtClock(el - tms) : 'باقي ' + fmtClock(tms - el));
    var box = document.getElementById('tgtBox');
    if(box) box.classList.toggle('done', done);
    if(done && !act.targetHit){
      act.targetHit = true;
      act.upd = STORAGE.updNow();
      save(state);
      haptic([14, 45, 18]);
      chime();
      var lv = document.querySelector('.live');
      if(lv) lv.classList.add('done');
      // The quick action belongs to the moment the target lands, and the ticker
      // never re-renders: it is inserted in place, above the stop row.
      var acts = document.querySelector('.live .acts');
      if(act.type === 'break'){
        if(acts && !document.getElementById('btnQuickResumeStudy')){
          var rs = document.createElement('button');
          rs.type = 'button';
          rs.id = 'btnQuickResumeStudy';
          rs.innerHTML = '<span class="btnIco">' + ICO.playBig + '</span><span>' +
            (act.sid ? 'ارجع لـ ' + esc(subjectName(state, act.sid)) : 'ارجع للمذاكرة دلوقتي') + '</span>';
          rs.addEventListener('click', toggleBreak);
          acts.parentNode.insertBefore(rs, acts);
        }
        showToast('خلصت مدة الاستراحة — جاهز نرجع؟');
      }else{
        if(acts && !document.getElementById('btnQuickBreak')){
          var qb = document.createElement('button');
          qb.type = 'button';
          qb.id = 'btnQuickBreak';
          qb.innerHTML = L('<span class="btnIco">' + ICO.cup + '</span><span>خُد استراحة دلوقتي</span>');
          qb.addEventListener('click', quickBreak);
          acts.parentNode.insertBefore(qb, acts);
        }
        showToast('وصلت هدف الـ' + act.target + ' دقيقة — كمّل لو حابب');
      }
      sendTargetNotification(act);
    }
  }

  /* ---------- stats screen ---------- */
  function openStats(){ screen = 'stats'; periodOffset = 0; pushSheetHistory('screen:stats'); renderStats(); focusScreenStart(); }

  // The Health-style trend pill: an arrow and the change, nothing to read twice.
  function trendPill(nowMs, prevMs){
    if(prevMs === null || prevMs === undefined) return '<span class="trend flat">أول فترة</span>';
    if(prevMs <= 0 && nowMs <= 0) return '<span class="trend flat">مفيش بيانات</span>';
    if(prevMs <= 0) return '<span class="trend up">بداية جديدة</span>';
    var diff = nowMs - prevMs;
    var pct = Math.round((Math.abs(diff) / prevMs) * 100);
    if(diff === 0) return '<span class="trend flat">زي الفترة</span>';
    if(diff > 0) return '<span class="trend up" dir="ltr">↗ ' + pctTxt('+' + pct) + '</span>';
    return '<span class="trend down" dir="ltr">↘ ' + pctTxt('−' + pct) + '</span>';
  }

  // v16 (A-05): every tile's value is one number with a unit, or a primary
  // number with a smaller qualifier line under it. Nothing wraps at 320px, so
  // a row never goes ragged and no value is cut in half.
  function kv(k, v, unit, icon, tone, qual){
    return '<div class="it' + (tone ? ' t-' + tone : '') + '">' +
      '<span class="ico">' + (ICO[icon] || '') + '</span>' +
      '<div class="v">' + v + (unit ? ' <small>' + unit + '</small>' : '') + '</div>' +
      (qual ? '<div class="vs">' + qual + '</div>' : '') +
      '<div class="k">' + k + '</div></div>';
  }

  // v12: how the study time was actually spent, from the quick-tag chips the
  // session notes already carry. Anything typed by hand lands in "أنشطة أخرى"
  // and an untagged session in "بدون تصنيف", so the buckets always add up.
  var ACT_COLORS = {
    'مراجعة': '#D2AE62', 'حل مسائل': 'var(--done)', 'محاضرة': '#7FB3E8', 'تلخيص': 'var(--accent)',
    'تطبيق عملي': '#B78CF0', 'أنشطة أخرى': '#8FA6C4', 'بدون تصنيف': '#8B8778'
  };
  // D02: the activity breakdown is the only stats consumer of per-record
  // items, and asking periodCompare for them disabled every shortcut. This
  // scans only the window (binary-searched start) and buckets clipped
  // minutes by note, building no per-record array. Same clipping as
  // addInterval: window bounds, future cap at now, running session untagged.
  var actCache = { key: '', val: null };
  function activityFor(st, from, to, now){
    var live = !st || st === store;
    var key = rev + '|' + from + '|' + to + '|' + now;
    if(live && actCache.key === key && actCache.val) return actCache.val;
    // S14: aggregate by note directly; no intermediate object per record.
    var byNote = Object.create(null), list = (st && st.sessions) || [];
    for(var i = lowerBoundByStart(list, from - MAX_KEEP); i < list.length; i++){
      var r = list[i];
      if(!r || r.s >= to) break;
      var seg = Math.min(r.e, to, now) - Math.max(r.s, from);
      if(seg > 0){ var nk = r.note || ''; byNote[nk] = (byNote[nk] || 0) + seg; }
    }
    var act = st && st.active;
    if(act && act.type === 'study' && act.s < now){
      var lseg = Math.min(now, to) - Math.max(act.s, from);
      if(lseg > 0){ var lk = act.note || ''; byNote[lk] = (byNote[lk] || 0) + lseg; }
    }
    var rows = [];
    for(var bk in byNote) rows.push({ note: bk || null, ms: byNote[bk] });
    if(live) actCache = { key: key, val: rows };
    return rows;
  }
  function activityBreakdown(cur, rowsIn){
    var chips = {}, by = {}, total = 0, hasNote = false;
    for(var c = 0; c < NOTE_CHIPS.length; c++) chips[normAr(NOTE_CHIPS[c])] = NOTE_CHIPS[c];
    var items = rowsIn || ((cur && cur.study && cur.study.items) ? cur.study.items : []);
    for(var i = 0; i < items.length; i++){
      var it = items[i], raw = String(it.note === null || it.note === undefined ? '' : it.note).trim(), key;
      if(!raw){ key = 'بدون تصنيف'; }
      else{
        hasNote = true;
        key = chips[normAr(raw)] || 'أنشطة أخرى';
      }
      by[key] = (by[key] || 0) + it.ms;
      total += it.ms;
    }
    var rows = [];
    for(var k in by){
      if(by[k] > 0){
        rows.push({ name: k, ms: by[k], pct: total > 0 ? Math.round((by[k] / total) * 100) : 0, color: ACT_COLORS[k] || '#8FA6C4' });
      }
    }
    rows.sort(function(a, b){ return b.ms - a.ms; });
    return { rows: rows, total: total, hasNote: hasNote };
  }

  var statsRange = null;
  // v24.6.11 (A-06): the gutter is the label's own width, measured, not a
  // constant. `4ch` is the width of a digit in the *bars'* font, which is not
  // the width of «المتوسط» in its own font at 11px: with IBM Plex loaded the
  // two land 0.4px apart, and while the fallback font is still painting
  // (font-display:swap) the label is 6.3px wider than the gutter and sits on
  // the last column. Measuring the label makes the reserve true for any font,
  // any language and whatever text the label carries.
  function syncChartGutter(root){
    try{
      var host = root || document;
      var wrap = host.querySelector('.chartWrap'), lbl = host.querySelector('.avgLine span');
      if(!wrap || !lbl) return 0;
      var w = lbl.getBoundingClientRect().width;
      if(!(w > 0)) return 0;
      var g = Math.ceil(w) + 4;                 // the label's width, plus a breath
      // The reserve sits OUTSIDE the scrolling bars. Padding at the end of
      // the scroll content (the old home for it) reserves nothing on screen
      // once the 44px columns overflow sideways: the first columns slide
      // under the fixed label, which is the overlap seen on a real device.
      wrap.style.setProperty('--chart-gutter', g + 'px');
      return g;
    }catch(e){ return 0; }
  }
  // The web font lands after the first paint and the label is narrower in it
  // than in the fallback, so the reserve is measured again once the swap is done.
  if(document.fonts && document.fonts.ready && document.fonts.ready.then){
    document.fonts.ready.then(function(){ syncChartGutter(); });
  }

  function renderStats(){
    syncWakeLock();   // ST-12
    var fkStats = captureFocus();
    state = load();
    if(!state) state = { v: 1, subjects: [], sessions: [], breaks: [], active: null };
    var now = Date.now();
    // D02: no items request — period totals take the rollup/all-time
    // shortcuts and the activity breakdown scans its own window.
    var cmp = periodCompare(state, statsKind, periodOffset, now, false);
    var r = cmp.r;
    statsRange = r;
    var cur = cmp.cur, prev = cmp.prev, prevFull = cmp.prevFull;
    var stk = streaks(state, now);
    var tabName = { day: 'النهاردة', week: 'الأسبوع', month: 'الشهر', all: 'الكل' };
    var prevName = { day: 'أمس', week: 'الأسبوع اللي فات', month: 'الشهر اللي فات', all: '' };
    // In a past period the comparison is the period before it, so the label has
    // to name that one instead of saying "yesterday" about last Tuesday.
    if(prev && periodOffset !== 0 && statsKind !== 'all') prevName[statsKind] = rangeOf(statsKind, state, now, periodOffset - 1).label;

    // v16 (B-03): one daily average for the whole screen, counted in calendar
    // days that have finished (periodCompare). The chart card's line is a
    // different window and now says so instead of reusing the same name.
    var avgDaily = cmp.avgDaily, spanDays = cmp.spanDays;

    // focus vs break split for the stacked bar
    var bothMs = cur.study.ms + cur.brk.ms;
    var focusPct = bothMs > 0 ? Math.round((cur.study.ms / bothMs) * 100) : 0;
    var restPct = bothMs > 0 ? 100 - focusPct : 0;

    /* v19 (item 45): every card stays and every number stays; a period with no
       study simply dims its content instead of showing three kinds of nothing
       at full strength. */
    var html = '<div class="wrap' + (cur.study.ms > 0 ? '' : ' zeroPeriod') + '">' +
      '<header class="nav">' +
        '<button class="navBack" type="button" id="stBack">' + SVG.back + '<span>الرئيسية</span></button>' +
        '<h1 class="navTitle">الإحصائيات</h1>' + hdrTools() +
      '</header>' +
      '<div class="body">' +
      '<div class="tabs" role="group" aria-label="مدة الإحصائيات">' +
        ['day', 'week', 'month', 'all'].map(function(k){
          return '<button type="button" data-kind="' + k + '" aria-pressed="' + (statsKind === k ? 'true' : 'false') + '" class="' + (statsKind === k ? 'on' : '') + '">' + tabName[k] + '</button>';
        }).join('') +
      '</div>' +
      (statsKind === 'all' ? '' :
        '<div class="stNav">' +
          '<button type="button" id="stPrev">‹ الفترة السابقة</button>' +
          '<span class="stNavLbl" id="stPeriod">' + esc(r.label) + '</span>' +
          '<button type="button" id="stNext"' + (periodOffset >= 0 ? ' disabled aria-disabled="true"' : '') + '>الفترة التالية ›</button>' +
        '</div>') +

      /* hero infographic: total + trend pill + focus/break stacked bar */
      '<div class="card heroCard">' +
        '<h2 class="cardTitle">إجمالي المذاكرة · <b>' + r.label + '</b></h2>' +
        '<div class="big"><div class="bigL">' +
          '<div class="pct" id="statHeroPct">' + fmtDur(cur.study.ms) + '</div>' +
          '<div class="sublbl">' + (prev ? (cmp.partial ? 'نفس الوقت من ' + prevName[statsKind] : prevName[statsKind]) + ': ' + fmtDur(prev.study.ms) : 'من أول جلسة سجلتها') + '</div>' +
        '</div>' + trendPill(cur.study.ms, prev ? prev.study.ms : null) + '</div>' +
        '<div class="fvb">' +
          '<div class="fvbBar" role="img" aria-label="نسبة المذاكرة ' + focusPct + '% والراحة ' + restPct + '%">' +
            '<i class="f" style="width:' + focusPct + '%"></i><i class="b" style="width:' + restPct + '%"></i>' +
          '</div>' +
          '<div class="fvbKey">' +
            '<span class="k1"><i></i>مذاكرة <b>' + pctHtml(focusPct) + '</b></span>' +
            '<span class="k2"><i></i>راحة من إجمالي الوقت <b>' + pctHtml(restPct) + '</b></span>' +
          '</div>' +
        '</div>' +
        (state.active ? '<span class="liveBadge"><i></i>شغالة دلوقتي · <span id="liveBadgeClock">' + fmtClock(now - state.active.s) + '</span></span>' : '') +
        // v16 (B-11): the rest share is stated once, in the stacked bar above.
        '<div class="heroMeta"><span>' + sesCount(cur.study.startedCount) + '</span><span class="dotSep">·</span>' +
          '<span>راحة ' + fmtDur(cur.brk.ms) + '</span></div>' +
      '</div>';

    /* streak: a 7-segment capsule meter that keeps moving past a week */
    var cycle = stk.current > 7 ? ((stk.current - 1) % 7) + 1 : stk.current;
    var lit = Math.max(0, Math.min(7, cycle)), pills = '';
    /* v19 (item 21): the arithmetic is untouched; this only says how many whole
       weeks the chain already holds, as a 3px bar under the current week. */
    var wksDone = Math.max(0, Math.floor((stk.current - 1) / 7));
    for(var si = 0; si < 7; si++){ pills += '<i class="' + (si < lit ? 'on' : '') + '"></i>'; }
    var lvlPill = stk.current > 7
      ? '<span class="lvlPill">المستوى ' + (Math.floor((stk.current - 1) / 7) + 1) + ' · ' + dayCount(stk.current) + '</span>'
      : '';
    html += '<div class="card"><div class="cardTitle" style="display:flex;align-items:center;justify-content:space-between;gap:10px">' +
      '<h2 class="cardTitleText">سلسلة الأيام</h2>' + lvlPill + '</div>' +
      '<div class="smeter">' +
        '<div class="sTop"><span>دورة الأسبوع</span><span>' + dayCount(7) + '</span></div>' +
        '<div class="sBars">' + pills + '</div>' +
        (wksDone ? '<div class="wkRow" aria-hidden="true">' + new Array(wksDone + 1).join('<i></i>') + '</div>' : '') +
        '<div class="sFoot"><span>سلسلة الأيام الحالية <b>' + dayCount(stk.current) + '</b></span>' +
          '<span>أطول سلسلة <b>' + dayCount(stk.best) + '</b></span></div>' +
      '</div>' +
      // v16 (B-09): the five-minute rule that decides a streak day was invisible,
      // so "أيام فيها مذاكرة" and the streak could disagree on one screen.
      '<div class="sNote">اليوم بيتحسب في السلسلة لو فيه ' + minCount(STREAK_MIN / 60000) + ' مذاكرة على الأقل.</div>' +
      '</div>';

    /* share per subject: activity ring + inset grouped list */
    var keys = [], total = 0;
    for(var k in cur.study.bySubj){ if(cur.study.bySubj[k] > 0){ keys.push(k); total += cur.study.bySubj[k]; } }
    keys.sort(function(a, b){ return cur.study.bySubj[b] - cur.study.bySubj[a]; });
    if(keys.length){
      var RING = 52, CX = 66, CY = 66, C = 2 * Math.PI * RING;
      var gap = keys.length > 1 ? Math.min(9, C * 0.018) : 0;
      var off = 0, segs = '', legend = '';
      for(var i = 0; i < keys.length; i++){
        var v = cur.study.bySubj[keys[i]];
        var len = (v / total) * C;
        var col = keys[i] === '__none' ? '#8B8778' : subjectColor(state, keys[i]);
        var draw = Math.max(1, len - gap);
        segs += '<circle cx="' + CX + '" cy="' + CY + '" r="' + RING + '" fill="none" stroke="' + col + '" stroke-width="17" ' +
          (keys.length === 1 ? 'stroke-linecap="round" ' : '') +
          'stroke-dasharray="' + draw.toFixed(2) + ' ' + (C - draw).toFixed(2) + '" ' +
          'stroke-dashoffset="' + C.toFixed(2) + '" data-target-offset="' + (-off).toFixed(2) + '" data-ring-idx="' + i + '" ' +
          'transform="rotate(-90 ' + CX + ' ' + CY + ')"/>';
        off += len;
        var pc = Math.round((v / total) * 100);
        legend += '<div class="insRow" data-ring-sid="' + esc(keys[i]) + '" data-ring-idx="' + i + '" role="button" tabindex="' + (i === 0 ? '0' : '-1') + '" aria-pressed="false" aria-label="' +
          esc(subjectName(state, keys[i]) + ' — ' + pc + '%') + '">' +
          '<span class="dot" style="background:' + col + '"></span>' +
          '<div class="insBody">' +
            '<div class="insTop"><span class="nm">' + (keys[i] === '__none' ? 'مادة قديمة' : raw(esc(subjectName(state, keys[i])))) + '</span>' +
            '<span class="pctBadge">' + pctHtml(pc) + '</span></div>' +
            '<div class="miniBar"><i style="width:' + pc + '%;background:' + col + '"></i></div>' +
          '</div>' +
          '<span class="amt">' + fmtDur(v) + '</span>' +
        '</div>';
      }
      html += '<div class="card"><h2 class="cardTitle">نصيب كل مادة</h2>' +
        '<div class="ringWrap"><svg width="132" height="132" viewBox="0 0 132 132" role="img" aria-label="توزيع المذاكرة على المواد">' +
        '<circle cx="66" cy="66" r="52" fill="none" stroke="rgba(255,255,255,.07)" stroke-width="17"/>' + segs +
        '<text id="ringMain" x="66" y="62" text-anchor="middle">' + fmtDur(total) + '</text>' +
        '<text id="ringSub" x="66" y="80" text-anchor="middle">إجمالي المذاكرة</text>' +
        '<text id="ringSub2" x="66" y="96" text-anchor="middle"></text></svg></div>' +
        '<div class="inset">' + legend + '</div></div>';
    }else{
      html += '<div class="card"><h2 class="cardTitle">نصيب كل مادة</h2><div class="empty plain" style="margin-top:0">مفيش مذاكرة متسجلة في الفترة دي.</div></div>';
    }

    /* v12: activity-type breakdown, in the same inset pattern as the subjects */
    var acts = activityBreakdown(cur, activityFor(state, r.from, r.to, now));
    if(acts.hasNote && acts.rows.length){
      var arows = '';
      for(var ai = 0; ai < acts.rows.length; ai++){
        var ar = acts.rows[ai];
        arows += '<div class="insRow">' +
          '<span class="dot" style="background:' + ar.color + '"></span>' +
          '<div class="insBody">' +
            '<div class="insTop"><span class="nm">' + esc(ar.name) + '</span><span class="pctBadge">' + pctHtml(ar.pct) + '</span></div>' +
            '<div class="miniBar"><i style="width:' + ar.pct + '%;background:' + ar.color + '"></i></div>' +
          '</div>' +
          '<span class="amt">' + fmtDur(ar.ms) + '</span>' +
        '</div>';
      }
      html += '<div class="card"><h2 class="cardTitle">توزيع وقت الأنشطة</h2><div class="inset">' + arows + '</div></div>';
    }

    // The donut centre follows the isolated slice: the subject's name, its
    // duration and its share. Passing null puts the total back.
    function paintRing(idx){
      var mEl = document.getElementById('ringMain');
      var sEl = document.getElementById('ringSub');
      var tEl = document.getElementById('ringSub2');
      if(!mEl || !sEl || !tEl) return;
      var sel = (idx === null || idx === undefined || !keys[idx]) ? null : keys[idx];
      var v = sel ? cur.study.bySubj[sel] : total;
      var nm = sel ? (sel === '__none' ? 'مادة قديمة' : subjectName(state, sel)) : '';
      if(nm.length > 12) nm = nm.slice(0, 12) + '…';
      var pc = sel ? Math.round((v / total) * 100) : 0;
      mEl.style.opacity = '.15'; sEl.style.opacity = '.15'; tEl.style.opacity = '.15';
      /* v19 (item 22): one contract for the centre — a 17px value, an 11px
         label and a third line that only exists when a slice is selected. The
         three baselines are fixed, so selecting no longer rearranges the type. */
      var paint = function(){
        if(sel){
          mEl.textContent = fmtDur(v);
          setAr(sEl, nm);
          tEl.textContent = pctTxt(pc);
        }else{
          mEl.textContent = fmtDur(total);
          setAr(sEl, 'إجمالي المذاكرة');
          tEl.textContent = '';
        }
        mEl.style.opacity = '1'; sEl.style.opacity = '1'; tEl.style.opacity = '1';
      };
      if(prefersReduced()) paint(); else setTimeout(paint, 90);
    }

    /* the numbers: Apple Health style summary tiles */
    html += '<div class="card"><h2 class="cardTitle">الأرقام</h2><div class="kv">' +
      kv('عدد الجلسات', sesCount(cur.study.startedCount), '', 'list', 'purple') +
      kv('متوسط الجلسة', fmtDur(cur.avg), '', 'clock', 'purple') +
      kv('أطول جلسة', fmtDur(cur.study.longest), '', 'bolt', 'cyan', 'أطول مدة متصلة في الفترة') +
      kv('وقت الراحة', fmtDur(cur.brk.ms), '', 'cup', 'orange') +
      kv('راحة لكل ساعة', fmtDur(restPerHourMs(cur)), 'مذاكرة', 'pct', 'orange', 'من وقت المذاكرة') +
      kv('أفضل يوم', cur.bestDay ? fmtDur(cur.bestDay.ms) : '—', '', 'trophy', 'gold',
        cur.bestDay ? fmtDayShort(parseDay(cur.bestDay.key)) : 'مفيش مذاكرة') +
      kv('أيام فيها مذاكرة', dayCount(cur.days), '', 'cal', 'green') +
      kv('متوسط يومي', fmtDur(avgDaily), '', 'chart', 'blue') +
    '</div></div>';

    /* daily chart: Screen Time style */
    var dTotals = dayTotals(state, now);
    var start = addDays(midnight(now), -(chartSpan - 1));
    var vals = [], maxV = 1, sumV = 0;
    for(var d = 0; d < chartSpan; d++){
      var kk = dayKey(addDays(start, d));
      var vv = dTotals[kk] || 0;
      vals.push({ key: kk, ms: vv });
      if(vv > maxV) maxV = vv;
      sumV += vv;
    }
    var avgV = Math.round(sumV / chartSpan);
    var avgPct = Math.max(0, Math.min(100, Math.round((avgV / maxV) * 100)));
    var barsHtml = '';
    for(var b = 0; b < vals.length; b++){
      var h = Math.round((vals[b].ms / maxV) * 100);
      var cls = vals[b].ms <= 0 ? 'zero' : (vals[b].ms === maxV ? 'hi' : '');
      barsHtml += '<div class="col" role="button" tabindex="' + (b === vals.length - 1 ? '0' : '-1') + '" aria-pressed="false" data-mark="1" data-bar="' + b + '" style="--bi:' + b + '" aria-label="' +
          esc(fmtDayShort(parseDay(vals[b].key)) + ' — ' + fmtDur(vals[b].ms)) + '">' +
        '<i class="' + cls + '" style="height:' + (vals[b].ms > 0 ? Math.max(4, h) : 3) + '%"></i></div>';
    }
    var bestTxt = (function(){ var m = 0, mk = null; for(var z = 0; z < vals.length; z++){ if(vals[z].ms > m){ m = vals[z].ms; mk = vals[z].key; } }
      return mk ? fmtDayShort(parseDay(mk)) + ' · ' + fmtDur(m) : '—'; })();
    html += '<div class="card"><div class="cardTitle" style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:22px">' +
      '<h2 class="cardTitleText">آخر ' + chartSpan + ' يوم</h2>' +
      '<span class="seg" role="group" aria-label="مدى الرسم بالأيام"><button type="button" data-span="14" aria-pressed="' + (chartSpan === 14 ? 'true' : 'false') + '" class="' + (chartSpan === 14 ? 'on' : '') + '">14</button>' +
      '<button type="button" data-span="30" aria-pressed="' + (chartSpan === 30 ? 'true' : 'false') + '" class="' + (chartSpan === 30 ? 'on' : '') + '">30</button></span></div>' +
      '<div class="chartWrap">' +
        '<div class="yTop">' + (sumV > 0 ? fmtDur(maxV) : '0د') + '</div>' +
        '<div class="grid"><i></i><i></i><i></i></div>' +
        '<div class="bars' + (chartSpan === 30 ? ' span30' : '') + '">' + barsHtml + '</div>' +
        '<div class="avgLine" style="bottom:' + avgPct + '%"><span>المتوسط</span></div>' +
      '</div>' +
      '<div class="axis"><span>' + fmtDayShort(start) + '</span><span>النهاردة</span></div>' +
      '<div class="read" id="barRead" aria-live="polite" aria-atomic="true">دوس على أي عمود تشوف مدة اليوم بالظبط.</div>' +
      // v16 (B-03, B-04): this card measures the last 14 or 30 days, not the
      // selected period, so it names that window instead of borrowing the
      // period's words. The period's own best day is the KPI tile above.
      '<div class="subT" style="margin-top:10px">متوسط آخر ' + chartSpan + ' يوم: ' + fmtDur(avgV) + '</div>' +
      '<div class="subT">أعلى يوم في آخر ' + chartSpan + ' يوم: ' + bestTxt + '</div>' +
      '</div>';

    /* hour map: circadian rhythm infographic. The scope toggle decides whether
       it reads the hours of the selected tab or every hour ever recorded. */
    var hourRange = heatScope === 'period'
      ? accStudy(state, r.from, r.to, now)
      : accAll(state, 'study', now);
    var hourMax = 1, peak = -1;
    for(var hh = 0; hh < 24; hh++){ if(hourRange.byHour[hh] > hourMax){ hourMax = hourRange.byHour[hh]; } }
    for(var ph = 0; ph < 24; ph++){ if(peak < 0 || hourRange.byHour[ph] > hourRange.byHour[peak]) peak = ph; }
    // Twelve hours to a row, so the time landmarks under each row line up
    // with the cells above them.
    function heatRow(from){
      var out = '';
      for(var c = from; c < from + 12; c++){
        var val = hourRange.byHour[c];
        var ratio = val / hourMax;
        // D01: stepped alpha so the hour number keeps 4.5:1 in both halves:
        // light text on the faint half, dark ink on the strong half. A linear
        // ramp had a middle band where neither colour passed.
        var alpha = val <= 0 ? 0 : (ratio <= 0.5 ? (0.18 + ratio * 0.6) : (0.66 + (ratio - 0.5) * 0.68));
        var ink = ratio > 0.5 ? 'color:var(--accent-ink);' : 'color:var(--text);';
        var isPeak = val > 0 && c === peak;
        out += '<div class="h' + (val > 0 ? ' on' : '') + (isPeak ? ' peak' : '') + '" data-hour="' + c + '" role="button" tabindex="' + (c === (peak >= 0 ? peak : 0) ? '0' : '-1') + '" aria-pressed="false" style="' +
          (val > 0 ? 'background:rgba(210,174,98,' + alpha.toFixed(2) + ');' + ink : '') + '" aria-label="' +
          esc(hourLabel(c) + ' — ' + fmtDur(val)) + '">' + hourNum(c) + '</div>';
      }
      return out;
    }
    var peakMs = peak >= 0 ? hourRange.byHour[peak] : 0;
    html += '<div class="card"><div class="cardTitle" style="display:flex;align-items:center;justify-content:space-between;gap:10px">' +
      '<h2 class="cardTitleText">خريطة الساعات<span class="heatLegend" aria-hidden="true">أقل<i></i><i></i><i></i><i></i>أكثر</span></h2>' +
      '<span class="seg" role="group" aria-label="نطاق خريطة الساعات"><button type="button" data-heat="period" aria-pressed="' + (heatScope === 'period' ? 'true' : 'false') + '" class="' + (heatScope === 'period' ? 'on' : '') + '">الفترة</button>' +
      '<button type="button" data-heat="all" aria-pressed="' + (heatScope === 'all' ? 'true' : 'false') + '" class="' + (heatScope === 'all' ? 'on' : '') + '">كل الوقت</button></span></div>' +
      '<div class="heat">' + heatRow(0) + '</div>' +
      '<div class="heatAxis">' +
        '<span><b>' + hourLabel(0) + '</b>فجر</span>' +
        '<span><b>' + hourLabel(6) + '</b>صباح</span>' +
      '</div>' +
      '<div class="heat">' + heatRow(12) + '</div>' +
      '<div class="heatAxis">' +
        '<span><b>' + hourLabel(12) + '</b>ظهر</span>' +
        '<span><b>' + hourLabel(18) + '</b>ليل</span>' +
      '</div>' +
      '<div class="read" id="heatRead" aria-live="polite" aria-atomic="true">دوس على أي ساعة تشوف إجمالي وقتها.</div>' +
      '<div class="peak">' + hoursCaption(peak, peakMs, heatScope === 'period' ? cur.days : stk.days, heatScope) + '</div></div>';

    /* per subject detail: inset list with a proportional fill bar */
    if(keys.length){
      var rows = '';
      for(var q = 0; q < keys.length; q++){
        var sid = keys[q];
        var ms = cur.study.bySubj[sid];
        var cnt = (cur.study.startedSubjCount && cur.study.startedSubjCount[sid]) || 0;
        var ovCntS = cur.study.subjCount[sid] || 0;
        var bms = cur.brk.bySubj[sid] || 0;
        var col2 = sid === '__none' ? '#8B8778' : subjectColor(state, sid);
        var share = Math.round((ms / total) * 100);
        rows += '<div class="detRow">' +
          '<span class="dot" style="background:' + col2 + '"></span>' +
          '<div class="meta"><div class="nm">' + (sid === '__none' ? 'مادة قديمة' : raw(esc(subjectName(state, sid)))) + '</div>' +
          '<div class="sub">' + sesCount(cnt) + ' · متوسط ' + fmtDur(ovCntS ? ms / ovCntS : 0) + (bms > 0 ? ' · راحة ' + fmtDur(bms) : '') +
            ' · <span class="dpc">' + pctHtml(share) + '</span></div>' +
          '<div class="miniBar"><i style="width:' + share + '%;background:' + col2 + '"></i></div></div>' +
          '<div class="dur">' + fmtDur(ms) + '</div>' +
        '</div>';
      }
      html += '<div class="card"><h2 class="cardTitle">تفاصيل المواد في الفترة</h2>' + rows + '</div>';
    }

    html += '<button class="bigBtn withIco" type="button" id="stCopy"><span class="btnIco">' + ICO.copy + '</span><span>نسخ ملخص الأرقام</span></button>' +
      '<button class="bigBtn withIco" type="button" id="stShot"><span class="btnIco">' + ICO.shot + '</span><span>صوّر ملخص الفترة</span></button>' +
      '<button class="bigBtn" type="button" id="stBack2">رجوع للرئيسية</button>' +
      '</div></div>';

    app.innerHTML = L(html);
    staggerIn(app);
    restoreFocus(fkStats);
    syncChartGutter(app);
    paintedSig = screenSig();

    // The ring sweeps in: every segment starts at the full circumference and
    // eases to its own offset on the next two frames, so the CSS transition
    // has a starting value to animate from.
    var segEls = app.querySelectorAll('.ringWrap circle[data-target-offset]');
    var applyRing = function(){
      for(var sg = 0; sg < segEls.length; sg++){
        segEls[sg].setAttribute('stroke-dashoffset', segEls[sg].getAttribute('data-target-offset'));
      }
    };
    if(segEls.length){
      if(prefersReduced()) applyRing();
      else requestAnimationFrame(function(){ requestAnimationFrame(applyRing); });
    }

    // Tap a subject row to isolate its slice; tap it again to bring the whole
    // ring back.
    var ringRows = app.querySelectorAll('[data-ring-sid]');
    for(var rw = 0; rw < ringRows.length; rw++){
      ringRows[rw].addEventListener('click', function(e){
        var idx = parseInt(e.currentTarget.getAttribute('data-ring-idx'), 10);
        var off2 = e.currentTarget.classList.contains('sel');
        for(var r2 = 0; r2 < ringRows.length; r2++){
          { var onR = !off2 && parseInt(ringRows[r2].getAttribute('data-ring-idx'), 10) === idx; ringRows[r2].classList.toggle('sel', onR); ringRows[r2].setAttribute('aria-pressed', onR ? 'true' : 'false'); }
        }
        for(var s3 = 0; s3 < segEls.length; s3++){
          var hit = !off2 && parseInt(segEls[s3].getAttribute('data-ring-idx'), 10) === idx;
          segEls[s3].style.opacity = off2 ? '' : (hit ? '1' : '0.32');
          segEls[s3].style.filter = hit ? 'brightness(1.22)' : '';
        }
        paintRing(off2 ? null : idx);
        haptic(10);
      });
      ringRows[rw].addEventListener('keydown', function(e){
        if(e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar'){ e.preventDefault(); e.currentTarget.click(); }
      });
    }

    var prevBtn = document.getElementById('stPrev'), nextBtn = document.getElementById('stNext');
    if(prevBtn) prevBtn.addEventListener('click', function(){
      periodOffset--;
      haptic(8);
      renderStats();
    });
    if(nextBtn) nextBtn.addEventListener('click', function(){
      if(periodOffset >= 0) return;
      periodOffset++;
      haptic(8);
      renderStats();
    });
    document.getElementById('stBack').addEventListener('click', backToHome);
    document.getElementById('stBack2').addEventListener('click', backToHome);   // U03: consume history entry
    document.getElementById('stCopy').addEventListener('click', function(){ copySummary(state, cmp, stk, statsKind); });
    var shotBtn = document.getElementById('stShot');
    if(shotBtn) shotBtn.addEventListener('click', function(){
      openSheet(document.getElementById('shShot'));
      refreshShotPreview();
    });
    var tb = app.querySelectorAll('[data-kind]');
    for(var t = 0; t < tb.length; t++){
      tb[t].addEventListener('click', function(e){ statsKind = e.currentTarget.getAttribute('data-kind'); periodOffset = 0; renderStats(); });
    }
    var sp = app.querySelectorAll('[data-span]');
    for(var sp2 = 0; sp2 < sp.length; sp2++){
      sp[sp2].addEventListener('click', function(e){ chartSpan = parseInt(e.currentTarget.getAttribute('data-span'), 10) || 14; renderStats(); });
    }
    var hsp = app.querySelectorAll('[data-heat]');
    for(var hs = 0; hs < hsp.length; hs++){
      hsp[hs].addEventListener('click', function(e){
        heatScope = e.currentTarget.getAttribute('data-heat') === 'period' ? 'period' : 'all';
        haptic(10);
        renderStats();
      });
    }

    // Tap a bar or an hour cell: it lights up and the exact value is printed
    // under the chart, because a title tooltip never shows on a phone.
    var cols = app.querySelectorAll('[data-bar]');
    for(var bc = 0; bc < cols.length; bc++){
      cols[bc].addEventListener('keydown', function(e){
        if(e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar'){ e.preventDefault(); e.currentTarget.click(); }
      });
      cols[bc].addEventListener('click', function(e){
        haptic(10);
        var i2 = parseInt(e.currentTarget.getAttribute('data-bar'), 10);
        // Tapping the column that is already open closes it again, so the chart
        // never traps the readout on one day.
        var off = e.currentTarget.classList.contains('on');
        for(var z = 0; z < cols.length; z++){ var onB = !off && z === i2; cols[z].classList.toggle('on', onB); cols[z].setAttribute('aria-pressed', onB ? 'true' : 'false'); }
        var rd = document.getElementById('barRead');
        if(!rd) return;
        if(off){
          setAr(rd, 'دوس على أي عمود تشوف مدة اليوم بالظبط.');
          rd.classList.remove('on');
          return;
        }
        var v = vals[i2];
        if(v){
          setAr(rd, fmtDayLong(parseDay(v.key)) + ' — ' + (v.ms > 0 ? 'ذاكرت ' + fmtDur(v.ms) : 'مفيش مذاكرة مسجلة'));
          rd.classList.add('on');
        }
      });
    }
    var cells = app.querySelectorAll('[data-hour]');
    for(var hc = 0; hc < cells.length; hc++){
      cells[hc].addEventListener('keydown', function(e){
        if(e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar'){ e.preventDefault(); e.currentTarget.click(); }
      });
      cells[hc].addEventListener('click', function(e){
        haptic(10);
        var h2 = parseInt(e.currentTarget.getAttribute('data-hour'), 10);
        for(var z2 = 0; z2 < cells.length; z2++){ cells[z2].classList.toggle('sel', z2 === h2); cells[z2].setAttribute('aria-pressed', z2 === h2 ? 'true' : 'false'); }
        var val2 = hourRange.byHour[h2] || 0, rd2 = document.getElementById('heatRead');
        if(rd2){
          setAr(rd2, 'الساعة ' + hourLabel(h2) + ' — ' + (val2 > 0 ? 'إجمالي ' + fmtDur(val2) : 'مفيش مذاكرة مسجلة'));
          rd2.classList.add('on');
        }
      });
    }
  }

  /* ---------- sessions screen ---------- */
  var sesFilter = null;   // null = every subject
  var sesDay = null;      // v16 (A-09): a single calendar day, opened from the week strip
  var sesOverlap = false; // v16 (B-12): only the records that share minutes
  var sesWindow = 30;     // days shown by default; the button appends 30 more
  var sesTotPaint = null; // ST-5: repaints the sessions total incl. the live interval, per tick
  var sesPassCache = null;   // PF-6: one filter-independent numeric pass per revision
  // v18 (V18-21): the day and overlap filters are state of the app, not of the
  // screen, so «الجلسات» in the footer could open a list filtered to a day the
  // user picked an hour ago — and read as "my history is gone". The footer
  // entry point clears them; the week strip and the overlap button say what
  // they want instead of inheriting it.
  function openSessions(keepFilter){
    if(!keepFilter){ sesDay = null; sesOverlap = false; }
    screen = 'sessions'; pushSheetHistory('screen:sessions'); renderSessions(); focusScreenStart();
  }

  // D01: a re-render replaces the element the user was standing on. Its
  // identity is read first and focus is put back afterwards, so a keyboard user
  // is not dropped at the top of the page after filtering or deleting.
  function focusKeyOf(el){
    if(!el || !el.getAttribute) return null;
    if(el.id) return '#' + el.id;
    var a = el.getAttribute('data-open'); if(a) return '[data-open="' + a + '"]';
    var f = el.getAttribute('data-flt'); if(f !== null) return '[data-flt="' + f + '"]';
    var k = el.getAttribute('data-pick'); if(k !== null) return '[data-pick="' + k + '"]';
    var t = el.getAttribute('data-t'); if(t !== null) return '[data-t="' + t + '"]';
    var attrs = ['data-gtab','data-kind','data-span','data-heat','data-bar','data-hour','data-subj','data-goal-sid','data-dayoff','data-ovoff','data-ring-sid','data-lessons','data-sub','data-rev-key','data-exam-edit','data-exam-del'];   // F3: queue rows keep focus across repaints
    for(var i = 0; i < attrs.length; i++){
      var v = el.getAttribute(attrs[i]);
      if(v !== null) return '[' + attrs[i] + '="' + v + '"]';
    }
    return null;
  }
  // D01: capture before a full re-render, restore after wiring. Never steal
  // focus from an open sheet or the toast; cross-screen moves land on the
  // matching control (stats button <-> back button).
  function captureFocus(){
    var el = document.activeElement;
    if(!el || el === document.body) return null;
    if(el.closest && (el.closest('.sheet') || el.closest('.toast'))) return null;
    return focusKeyOf(el);
  }
  function restoreFocus(key){
    if(!key || sheetOpen()) return;
    // UI-6: stop/discard/break replace the focused button; land on the
    // stats door instead of <body>. A deleted subject row lands on add.
    var map = { '#btnStats': '#stBack', '#stBack': '#btnStats', '#stBack2': '#btnStats',
      '#btnStop': '#btnStats', '#btnDiscard': '#btnStats', '#btnBreak': '#btnStats',
      '#sesBack': '#btnSessions', '#subjBack': '#btnSubjects' };
    var el = document.querySelector(key) || (map[key] ? document.querySelector(map[key]) : null);
    if(!el && key.indexOf('[data-sub=') === 0) el = document.querySelector('#addSubj');
    if(!el && key.indexOf('[data-open=') === 0)
      el = document.querySelector('[data-open]') || document.querySelector('#sesSearch');
    if(el && el.disabled) el = document.querySelector('#stPrev');
    if(el && el.focus){ try{ el.focus({ preventScroll: true }); }catch(e){} }
  }
  function renderSessions(){
    syncWakeLock();   // ST-12
    var focusKey = focusKeyOf(document.activeElement);
    state = load();
    if(!state) state = { v: 1, subjects: [], sessions: [], breaks: [], active: null };
    var now = Date.now();
    // PF-6: the merged list and the numeric pass used to be rebuilt over
    // the whole history on every render and every filter click (measured
    // ~1.3 s per click at 250k on the audit VM) before 30 day-groups were
    // shown. The pass is now filter-independent — per-day totals plus a
    // per-day per-subject split — cached for the revision (and the minute,
    // while a future-ending record makes the clip move), and a filter
    // click only derives its groups from that. The live interval is
    // applied after derivation, exactly as before.
    var dayFrom = sesDay ? parseDay(sesDay) : 0, dayTo = sesDay ? addDays(dayFrom, 1) : 0;
    var ovInfo = findOverlaps(state, now);   // ST-6: clipped at now; revision+minute cached
    var grpKeyCache = {};
    function grpKeyAt(mid){ return grpKeyCache[mid] || (grpKeyCache[mid] = dayKey(mid)); }
    function passesFilter(it){
      if(!sesFilter) return true;
      return it.kind === 'study' ? ((it.sid || '__none') === sesFilter) : (it.sid === sesFilter);
    }
    var sesFuture = listHasFuture('study', state, now) || listHasFuture('break', state, now);
    var sesKey = rev + '|' + (sesDay || '-') + '|' + (sesOverlap ? 1 : 0) + '|' +
      (sesFuture ? Math.floor(now / 60000) : '-') + '|' +
      state.sessions.length + '|' + state.breaks.length;
    var sesPass = (sesPassCache && sesPassCache.key === sesKey) ? sesPassCache : null;
    if(!sesPass){
      // D-11: both lists are ascending by `s`, so the descending list is a
      // merge of their ends, not a sort. A tie takes the session first.
      var items0 = [];
      var ss = state.sessions, bs = state.breaks;
      var si = ss.length - 1, bj = bs.length - 1;
      while(si >= 0 || bj >= 0){
        var takeStudy;
        if(si < 0) takeStudy = false;
        else if(bj < 0) takeStudy = true;
        else takeStudy = ss[si].s >= bs[bj].s;
        if(takeStudy){
          var srec = ss[si--];
          items0.push({ kind: 'study', id: srec.id, sid: srec.sid, s: srec.s, e: srec.e, note: srec.note, lid: srec.lid });
        }else{
          var brec = bs[bj--];
          items0.push({ kind: 'break', id: brec.id, sid: brec.sid, s: brec.s, e: brec.e });
        }
      }
      // C03: a record crossing midnight belongs to both days it touches.
      if(sesDay) items0 = items0.filter(function(it){ return it.s < dayTo && it.e > dayFrom; });
      if(sesOverlap) items0 = items0.filter(function(it){ return ovInfo.ids[it.id]; });
      var bySub0 = {}, allStudy0 = 0, allCount0 = 0, seenAll = {};
      var dayAgg = {};
      function aggSeg(grpKey, isStudy, fk, clipMs){
        var da = dayAgg[grpKey];
        if(!da){ da = dayAgg[grpKey] = { ms: 0, brk: 0, subs: {} }; }
        var sk = (isStudy ? 's:' : 'b:') + fk;
        var sub = da.subs[sk] || (da.subs[sk] = { ms: 0, brk: 0 });
        if(isStudy){ da.ms += clipMs; sub.ms += clipMs; }
        else { da.brk += clipMs; sub.brk += clipMs; }
      }
      for(var fi = 0; fi < items0.length; fi++){
        var it = items0[fi], isStudy = it.kind === 'study';
        // ST-4: minutes slice across midnight, a session COUNTS on its
        // start day — the statistics definition.
        var startKey = grpKeyAt(midnight(it.s));
        var segFrom = sesDay ? Math.max(it.s, dayFrom) : it.s;
        var segTo = Math.min(sesDay ? Math.min(it.e, dayTo) : it.e, now);   // S11: future part not counted
        var fk = isStudy ? (it.sid || '__none') : (it.sid || '');
        var cur = segFrom, guardS = 0, made = false;
        while(cur < segTo && guardS++ < 4){
          var mid = midnight(cur);
          var segEnd = Math.min(segTo, addDays(mid, 1));
          if(segEnd > cur){
            made = true;
            var clipMs = segEnd - cur, grpKey = sesDay || grpKeyAt(mid);
            if(isStudy){
              if(!bySub0[fk]) bySub0[fk] = { n: 0, ms: 0, seen: {} };
              if(grpKey === startKey && !bySub0[fk].seen[it.id]){ bySub0[fk].seen[it.id] = 1; bySub0[fk].n++; }
              bySub0[fk].ms += clipMs;
              allStudy0 += clipMs;
              if(grpKey === startKey && !seenAll[it.id]){ seenAll[it.id] = 1; allCount0++; }
            }
            aggSeg(grpKey, isStudy, fk, clipMs);
          }
          cur = segEnd;
        }
        if(!made && segTo > segFrom && segFrom < now){
          var gk2 = sesDay || grpKeyAt(midnight(it.s));
          if(isStudy){
            if(!bySub0[fk]) bySub0[fk] = { n: 0, ms: 0, seen: {} };
            if(gk2 === startKey && !bySub0[fk].seen[it.id]){ bySub0[fk].seen[it.id] = 1; bySub0[fk].n++; }
            bySub0[fk].ms += segTo - segFrom; allStudy0 += segTo - segFrom;
            if(gk2 === startKey && !seenAll[it.id]){ seenAll[it.id] = 1; allCount0++; }
          }
          aggSeg(gk2, isStudy, fk, segTo - segFrom);
        }
      }
      for(var bk0 in bySub0) delete bySub0[bk0].seen;
      var dayKeys0 = Object.keys(dayAgg).sort(function(a, b){ return a < b ? 1 : (a > b ? -1 : 0); });
      sesPass = { key: sesKey, items: items0, bySub: bySub0, allStudy: allStudy0,
        allCount: allCount0, dayAgg: dayAgg, dayKeys: dayKeys0 };
      sesPassCache = sesPass;
    }
    var items = sesPass.items;
    var bySub = {}, allStudy = sesPass.allStudy, allCount = sesPass.allCount;
    for(var bk1 in sesPass.bySub) bySub[bk1] = { n: sesPass.bySub[bk1].n, ms: sesPass.bySub[bk1].ms };
    var totMs = sesFilter ? (bySub[sesFilter] ? bySub[sesFilter].ms : 0) : allStudy;
    var totN = sesFilter ? (bySub[sesFilter] ? bySub[sesFilter].n : 0) : allCount;
    var groupMeta = {}, groupKeys = [];
    for(var di = 0; di < sesPass.dayKeys.length; di++){
      var dk = sesPass.dayKeys[di], da2 = sesPass.dayAgg[dk];
      var gms, gbrk;
      if(!sesFilter){ gms = da2.ms; gbrk = da2.brk; }
      else {
        var ssub = da2.subs['s:' + sesFilter], bsub = da2.subs['b:' + sesFilter];
        gms = ssub ? ssub.ms : 0; gbrk = bsub ? bsub.brk : 0;
        if(!gms && !gbrk) continue;
      }
      groupMeta[dk] = { key: dk, ms: gms, brk: gbrk, list: null };
      groupKeys.push(dk);
    }
    // ST-5: the running interval obeys the same filter/day/overlap scope
    // as every completed row, and its minutes are in the total and the day
    // header — the screen used to show it unconditionally while the total
    // excluded it, disagreeing with home/stats for the whole session.
    var la0 = state.active;
    var livePass = !!(la0 && la0.s < now &&
      passesFilter({ kind: la0.type, sid: la0.sid }) &&
      (!sesDay || (la0.s < dayTo && now > dayFrom)) &&
      (!sesOverlap || ovInfo.ids['__live']));
    function liveScopedMs(now2){
      if(!livePass) return 0;
      var lf = sesDay ? Math.max(la0.s, dayFrom) : la0.s;
      var lt2 = sesDay ? Math.min(now2, dayTo) : now2;
      return Math.max(0, lt2 - lf);
    }
    var liveCounted = (livePass && la0.type === 'study' && liveScopedMs(now) > 0 &&
      (!sesDay || grpKeyAt(midnight(la0.s)) === sesDay)) ? 1 : 0;   // ST-4: counted on its start day
    if(livePass){
      var lcur = sesDay ? Math.max(la0.s, dayFrom) : la0.s;
      var lend = sesDay ? Math.min(now, dayTo) : now, lguard = 0;
      while(lcur < lend && lguard++ < 4){
        var lmid = midnight(lcur), lsegEnd = Math.min(lend, addDays(lmid, 1));
        if(lsegEnd > lcur){
          var lgk = sesDay || grpKeyAt(lmid);
          var lgm = groupMeta[lgk];
          if(!lgm){ lgm = groupMeta[lgk] = { key: lgk, ms: 0, brk: 0, list: null }; groupKeys.push(lgk); }
          if(la0.type === 'study') lgm.ms += lsegEnd - lcur; else lgm.brk += lsegEnd - lcur;
        }
        lcur = lsegEnd;
      }
      // pills count it too, on its start day, like a completed session
      if(la0.type === 'study' && (!sesDay || grpKeyAt(midnight(la0.s)) === sesDay)){
        var lfk = la0.sid || '__none';
        if(!bySub[lfk]) bySub[lfk] = { n: 0, ms: 0, seen: {} };
        bySub[lfk].n++; bySub[lfk].ms += liveScopedMs(now);
        allCount++; allStudy += liveScopedMs(now);
      }
    }
    groupKeys.sort(function(a, b){ return a < b ? 1 : (a > b ? -1 : 0); });
    var groups = groupKeys.map(function(k){ return groupMeta[k]; });
    function buildGroupLists(fromIdx, toIdx){
      // PF-6: built day-group lists ride the pass cache per filter, so
      // «show more» and filter clicks do not rescan the merged list for
      // groups already built this revision.
      if(!sesPass.lists) sesPass.lists = {};
      var listCache = sesPass.lists[sesFilter || ''] || (sesPass.lists[sesFilter || ''] = {});
      var want = {};
      for(var gi = fromIdx; gi < toIdx && gi < groups.length; gi++){
        if(!groups[gi].list && listCache[groups[gi].key]) groups[gi].list = listCache[groups[gi].key];
        if(!groups[gi].list){ groups[gi].list = []; want[groups[gi].key] = groups[gi]; }
      }
      if(!Object.keys(want).length) return;
      // items are newest-first: once starts fall a day before the oldest
      // wanted group, no later record can slice into it.
      var oldestWant = null;
      for(var wk in want) if(oldestWant === null || wk < oldestWant) oldestWant = wk;
      var stopBefore = sesDay ? 0 : (parseDay(oldestWant) - MAX_KEEP);
      for(var ii = 0; ii < items.length; ii++){
        var it2 = items[ii];
        if(stopBefore && it2.s < stopBefore) break;
        if(!passesFilter(it2)) continue;
        var sf = sesDay ? Math.max(it2.s, dayFrom) : it2.s;
        // ST-3: row slices cap at now like the totals do. Uncapped, a
        // future-ending record showed its full duration in the row, the
        // search total and the day header (data-ms), and a tomorrow-only
        // record appeared today whenever its day group existed.
        var st2 = Math.min(sesDay ? Math.min(it2.e, dayTo) : it2.e, now);
        var cur2 = sf, g2 = 0, made2 = false;
        while(cur2 < st2 && g2++ < 4){
          var mid2 = midnight(cur2);
          var segEnd2 = Math.min(st2, addDays(mid2, 1));
          if(segEnd2 > cur2){
            made2 = true;
            var gk3 = sesDay || grpKeyAt(mid2), grp = want[gk3];
            if(grp) grp.list.push({ kind: it2.kind, id: it2.id, sid: it2.sid, s: it2.s, e: Math.min(it2.e, now), note: it2.note, lid: it2.lid, clipMs: segEnd2 - cur2, grpKey: gk3 });
          }
          cur2 = segEnd2;
        }
        if(!made2 && st2 > sf){
          var gk4 = sesDay || grpKeyAt(midnight(it2.s)), grp4 = want[gk4];
          if(grp4) grp4.list.push({ kind: it2.kind, id: it2.id, sid: it2.sid, s: it2.s, e: Math.min(it2.e, now), note: it2.note, lid: it2.lid, clipMs: st2 - sf, grpKey: gk4 });
        }
      }
      for(var wk2 in want) listCache[wk2] = want[wk2].list;
    }
    buildGroupLists(0, Math.min(groups.length, sesWindow));
    var pillHtml = '';
    // v16 (A-09, B-12): every filter that is on says so, and says how to drop it.
    if(sesDay){
      pillHtml += '<button type="button" data-dayoff="1" aria-pressed="true" class="on">' + esc(fmtDayLong(parseDay(sesDay))) + ' <b>×</b></button>';
    }
    if(sesOverlap){
      pillHtml += '<button type="button" data-ovoff="1" aria-pressed="true" class="on">متداخلة <b>×</b></button>';
    }
    pillHtml += '<button type="button" data-flt="" aria-pressed="' + (sesFilter || sesDay || sesOverlap ? 'false' : 'true') + '" class="' + (sesFilter || sesDay || sesOverlap ? '' : 'on') + '">الكل <b>' + allCount + '</b></button>';
    var withRec = state.subjects.filter(function(x){ return bySub[x.id]; });
    for(var oi = 0; oi < withRec.length; oi++){
      var so = withRec[oi];
      pillHtml += '<button type="button" data-flt="' + esc(so.id) + '" aria-pressed="' + (sesFilter === so.id ? 'true' : 'false') + '" class="' + (sesFilter === so.id ? 'on' : '') + '">' +
        '<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:' + subjectColor(state, so.id) + ';margin-inline-end:6px;vertical-align:middle"></span>' +
        raw(esc(so.name)) + ' <b>' + bySub[so.id].n + '</b></button>';
    }
    if(bySub['__none']){
      pillHtml += '<button type="button" data-flt="__none" aria-pressed="' + (sesFilter === '__none' ? 'true' : 'false') + '" class="' + (sesFilter === '__none' ? 'on' : '') + '">مادة قديمة <b>' + bySub['__none'].n + '</b></button>';
    }
    function makeTotHtml(ms, n){
      return sesOverlap
        ? 'السجلات المتداخلة: <b>' + fmtDur(ms) + '</b> · ' + sesCount(n) + ' · ' + fmtDur(ovInfo.ms) + ' محسوبة مرتين' +
          (ovInfo.pairsCapped ? ' (قايمة الأزواج معروضة أول 500)' : '')   // ST-6: cap labelled, figures exact
        : (sesDay && sesFilter
          ? fmtDayLong(parseDay(sesDay)) + ' · ' + esc(subjectName(state, sesFilter)) + ': <b>' + fmtDur(ms) + '</b> · ' + sesCount(n)
          : (sesDay
            ? fmtDayLong(parseDay(sesDay)) + ' · <b>' + fmtDur(ms) + '</b> · ' + sesCount(n)
            : (sesFilter
              ? 'المادة المختارة: <b>' + fmtDur(ms) + '</b> · ' + sesCount(n)
              : 'إجمالي المذاكرة: <b>' + fmtDur(ms) + '</b> · ' + sesCount(n))));
    }
    var totHtml = makeTotHtml(totMs + (la0 && la0.type === 'study' ? liveScopedMs(now) : 0), totN + liveCounted);
    // ST-5: the ticker repaints this total (and the live row's data-ms)
    // so it moves with the session instead of freezing at render time.
    sesTotPaint = function(now2){
      var totEl2 = document.getElementById('sesTot');
      var searchEl2 = document.getElementById('sesSearch');
      if(searchEl2 && String(searchEl2.value || '').trim()) return;   // search owns the line while typing
      if(totEl2) totEl2.innerHTML = L(makeTotHtml(totMs + (la0 && la0.type === 'study' ? liveScopedMs(now2) : 0), totN + liveCounted));
      var liveRow2 = document.querySelector('.liveRow');
      if(liveRow2) liveRow2.setAttribute('data-ms', String(liveScopedMs(now2)));
    };

    // v15: one row builder, so the first thirty days and every appended batch
    // are made the same way (P-02). The screen no longer renders every record
    // ever stored: two years of study was about 2,000 rows in one string.
    // F2: lesson titles by id, built once; a dangling/cross-subject lid
    // shows nothing, exactly as every other reader treats it.
    var lesById = Object.create(null);
    (state.lessons || []).forEach(function(l){ lesById[l.id] = l; });
    function rowHtml(it, grpKey){
      var isB = it.kind === 'break';
      var les = (!isB && it.lid && lesById[it.lid] && lesById[it.lid].sid === it.sid) ? lesById[it.lid] : null;
      var col = isB ? 'var(--warn)' : (it.sid ? subjectColor(state, it.sid) : '#8B8778');
      var nm = isB ? 'استراحة' + (it.sid ? ' من ' + subjectName(state, it.sid) : '') : (it.sid ? subjectName(state, it.sid) : 'مادة قديمة');
      var sub = rangeTxt(it.s, it.e);
      if(les) sub += ' · ' + raw(esc(les.title));
      if(!isB && it.note) sub += ' · ' + raw(esc(it.note));
      // Everything the search box needs is carried on the row, so filtering is
      // a class toggle instead of a re-render that restarts the entrance.
      var qraw = normAr(nm + ' ' + fmtTime(it.s) + ' ' + fmtTime(it.e) + ' ' + (it.note || '') + ' ' + (les ? les.title : '') + ' ' + fmtDayLong(parseDay(grpKey)));
      // v18 (I7): a row that opens a sheet is a control, so it is announced and
      // reachable as one. It was a bare div with a click handler.
      return '<div class="sesRow' + (isB ? ' brk' : '') + '" role="button" tabindex="0" data-open="' + esc(it.id) + '" data-kind="' + it.kind + '"' +
        ' data-head="' + grpKey + '" data-ms="' + it.clipMs + '" data-study="' + (isB ? '0' : '1') + '" data-q="' + esc(qraw) + '">' +
        '<span class="dot" style="background:' + col + '"></span>' +
        '<div class="meta"><div class="nm">' + esc(nm) + '</div><div class="sub">' + sub + '</div></div>' +
        '<div class="dur">' + fmtDur(it.clipMs) + '</div>' +
      '</div>';
    }
    function groupHtml(grp){
      var lbl = fmtDayLong(parseDay(grp.key));
      var out = '<div class="dayHead" data-head="' + grp.key + '" data-lbl="' + esc(lbl) + '">' + esc(dayHeadText(lbl, grp.ms, grp.brk)) + '</div>';
      for(var r = 0; r < grp.list.length; r++) out += safeRow(function(it){ return rowHtml(it, grp.key); }, grp.list[r]);
      return out;
    }
    function bindRows(root){
      var rr = root.querySelectorAll('[data-open]');
      for(var w = 0; w < rr.length; w++){
        if(rr[w].getAttribute('data-bound')) continue;
        rr[w].setAttribute('data-bound', '1');
        rr[w].addEventListener('click', function(e){
          openIntervalSheet(e.currentTarget.getAttribute('data-open'), e.currentTarget.getAttribute('data-kind'));
        });
        rr[w].addEventListener('keydown', function(e){
          if(e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
          e.preventDefault();
          openIntervalSheet(e.currentTarget.getAttribute('data-open'), e.currentTarget.getAttribute('data-kind'));
        });
      }
    }

    var html = '<div class="wrap"><header class="nav">' +
      '<button class="navBack" type="button" id="sesBack">' + SVG.back + '<span>الرئيسية</span></button>' +
      '<h1 class="navTitle">الجلسات</h1>' + hdrTools() + '</header>' +
      '<div class="body">' +
      '<div class="twoBtns">' +
        '<button class="bigBtn pri" type="button" id="addSes">+ سجّل جلسة فاتت</button>' +
        '<button class="bigBtn" type="button" id="addBrk">+ سجّل استراحة فاتت</button>' +
      '</div>' +
      '<div class="sesSearch"><span class="ic">' + ICO.search + '</span><input id="sesSearch" type="search" inputmode="search" autocomplete="off" placeholder="ابحث في المعروض بالفلتر الحالي (مواد/ملاحظات/وقت/تاريخ)..." aria-label="بحث في الجلسات المعروضة"></div>' +
      '<div class="sesFilters">' + pillHtml + '</div>' +
      '<div class="sesTot" id="sesTot">' + totHtml + '</div><div class="srLive" id="sesTotLive" aria-live="polite"></div>';
    // ST-5: the running interval is the first row ONLY when it passes the
    // same filter/day/overlap scope as the completed rows, and it carries
    // data-q/data-ms/data-head so search treats it like any other row.
    if(livePass){
      var la = state.active, lBrk = la.type === 'break';
      var lLes = (!lBrk && la.lid) ? lessonFor(state, la.sid, la.lid) : null;
      var lHead = sesDay || grpKeyAt(midnight(la.s));
      var lQ = normAr((lBrk ? 'استراحة شغالة' : subjectName(state, la.sid)) + ' ' + fmtTime(la.s) + ' ' +
        (la.note || '') + ' ' + (lLes ? lLes.title : '') + ' ' + fmtDayLong(parseDay(lHead)));
      html += '<div class="sesRow liveRow" data-head="' + lHead + '" data-ms="' + liveScopedMs(now) +
        '" data-study="' + (lBrk ? '0' : '1') + '" data-q="' + esc(lQ) + '"><span class="dot" style="background:' + (lBrk ? 'var(--warn)' : (la.sid ? subjectColor(state, la.sid) : '#8B8778')) + '"></span>' +
        '<div class="meta"><div class="nm">' + (lBrk ? 'استراحة شغالة' : raw(esc(subjectName(state, la.sid)))) + '</div>' +
        '<div class="sub">شغالة دلوقتي · بدأت ' + fmtTime(la.s) + (lLes ? ' · ' + raw(esc(lLes.title)) : '') + '</div></div>' +
        '<div class="dur" id="liveRowDur">' + fmtClock(now - la.s) + '</div></div>';
    }

    var shownDays = Math.min(groups.length, sesWindow);
    if(!groups.length){
      html += '<div class="empty">' + ((sesFilter || sesDay || sesOverlap)
        ? 'مفيش جلسات متسجلة بالفلتر ده.'
        : 'مفيش جلسات لسه. اضغط على مادة في الرئيسية عشان تبدأ، أو سجّل جلسة فاتت من الزرار اللي فوق.') + '</div>';
    }else{
      var firstRows = '';
      for(var g = 0; g < shownDays; g++) firstRows += groupHtml(groups[g]);
      html += '<div id="sesList">' + firstRows + '</div>';
      html += '<div id="sesMoreWrap">' + (shownDays < groups.length
        ? '<div class="moreWrap"><button type="button" id="sesMore">عرض المزيد</button></div>' +
          '<div class="winNote">بتشوف آخر ' + shownDays + ' يوم · <button type="button" id="sesAll" class="winLink">عرض الكل</button></div>'
        : (groups.length > sesWindow ? '<div class="winNote">كل الأيام معروضة</div>' : '')) + '</div>';
      html += '<div class="sesTools"><button class="bigBtn withIco" type="button" id="sesCsv"><span class="btnIco">' + ICO.copy + '</span><span>تصدير CSV</span></button></div>';
      html += '<div class="subT" style="margin-top:18px">دوس على أي سجل عشان تعدّله أو تمسحه.</div>';
    }
    html += '</div></div>';
    app.innerHTML = L(html);
    staggerIn(app);
    paintedSig = screenSig();

    document.getElementById('sesBack').addEventListener('click', backToHome);
    document.getElementById('addSes').addEventListener('click', function(){ openIntervalSheet(null, 'study'); });
    document.getElementById('addBrk').addEventListener('click', function(){ openIntervalSheet(null, 'break'); });
    var fltBtns = app.querySelectorAll('[data-flt]');
    for(var fb = 0; fb < fltBtns.length; fb++){
      fltBtns[fb].addEventListener('click', function(e){
        sesFilter = e.currentTarget.getAttribute('data-flt') || null;
        haptic(10);
        renderSessions();
      });
    }
    var dayOff = app.querySelector('[data-dayoff]');
    if(dayOff) dayOff.addEventListener('click', function(){ sesDay = null; haptic(10); renderSessions(); });
    var ovOff = app.querySelector('[data-ovoff]');
    if(ovOff) ovOff.addEventListener('click', function(){ sesOverlap = false; haptic(10); renderSessions(); });
    if(focusKey){
      try{
        var backEl = document.querySelector(focusKey);
        // UI-6: the focused row was deleted — successor is the next row,
        // or the search box when the list is empty, never <body>.
        if(!backEl && focusKey.indexOf('[data-open=') === 0)
          backEl = document.querySelector('[data-open]') || document.getElementById('sesSearch');
        if(backEl && backEl.focus && backEl !== document.activeElement) backEl.focus({ preventScroll: true });
      }catch(e){}
    }
    var searchEl = document.getElementById('sesSearch');
    function paintSearchScope(){
      if(!searchEl) return;
      var lbl = 'ابحث في المعروض بالفلتر الحالي: آخر ' + shownDays + ' يوم فيه سجلات (مواد/ملاحظات/وقت/تاريخ)...';
      searchEl.placeholder = lbl;
      searchEl.setAttribute('aria-label', 'بحث في الجلسات المعروضة: ' + shownDays + ' يوم');
    }
    if(searchEl){
      var totEl = document.getElementById('sesTot');
      var applySearch = function(){
        var q = normAr(String(searchEl.value || '').trim());
        var rowsAll = app.querySelectorAll('.sesRow[data-q]');
        var visMs = 0, visN = 0, heads = {}, headMs = {}, headBrk = {}, seenVis = {};
        for(var i3 = 0; i3 < rowsAll.length; i3++){
          var row = rowsAll[i3];
          var hit = !q || row.getAttribute('data-q').indexOf(q) >= 0;
          row.classList.toggle('hidden', !hit);
          if(hit){
            if(row.getAttribute('data-study') === '1'){
              visMs += parseInt(row.getAttribute('data-ms'), 10) || 0;
              var oid = row.getAttribute('data-open');
              if(!seenVis[oid]){ seenVis[oid] = 1; visN++; }
            }
            heads[row.getAttribute('data-head')] = 1;
            var hk0 = row.getAttribute('data-head');
            if(row.getAttribute('data-study') === '1'){
              headMs[hk0] = (headMs[hk0] || 0) + (parseInt(row.getAttribute('data-ms'), 10) || 0);
            }else{
              headBrk[hk0] = (headBrk[hk0] || 0) + (parseInt(row.getAttribute('data-ms'), 10) || 0);
            }
          }
        }
        var hEls = app.querySelectorAll('[data-head]');
        for(var i4 = 0; i4 < hEls.length; i4++){
          var hk = hEls[i4].getAttribute('data-head');
          if(hEls[i4].classList.contains('sesRow')) continue;
          hEls[i4].classList.toggle('hidden', !!q && !heads[hk]);
          // v15: the header is the number people read first, so it is
          // recomputed from the rows actually visible instead of keeping the
          // whole day's total over a single matching row.
          if(q && heads[hk]){
            var lbl = hEls[i4].getAttribute('data-lbl') || '';
            hEls[i4].textContent = dayHeadText(lbl, headMs[hk] || 0, headBrk[hk] || 0);
          }else if(!q && hEls[i4].getAttribute('data-lbl')){
            hEls[i4].textContent = dayHeadText(hEls[i4].getAttribute('data-lbl'), headMs[hk] || 0, headBrk[hk] || 0);
          }
        }
        if(totEl){
          if(q){
            totEl.innerHTML = L('نتيجة البحث: <b>' + fmtDur(visMs) + '</b> · ' + sesCount(visN));
          }else{
            if(sesTotPaint) sesTotPaint(Date.now()); else totEl.innerHTML = L(totHtml);   // ST-5: live minutes current, not render-time
          }
        }
      };
      // UI-10: the total is announced debounced, not per keystroke.
      var sesAnnT = null;
      searchEl.addEventListener('input', function(){
        applySearch();
        clearTimeout(sesAnnT);
        sesAnnT = setTimeout(function(){
          var live = document.getElementById('sesTotLive');
          if(live && totEl) live.textContent = totEl.textContent;
        }, 700);
      });
    }
    var csvBtn = document.getElementById('sesCsv');
    if(csvBtn) csvBtn.addEventListener('click', doExportCsv);
    bindRows(app);
    // The next thirty days are appended in place: no re-render, no restarted
    // entrance animation, and the search keeps working over what is loaded.
    function wireMore(){
      var m = document.getElementById('sesMore');
      if(m) m.addEventListener('click', function(){ growList(false); });
      var al = document.getElementById('sesAll');
      if(al) al.addEventListener('click', function(){ growList(true); });
    }
    function growList(all){
      var target = all ? groups.length : Math.min(groups.length, shownDays + sesWindow);
      if(target <= shownDays) return;
      var list = document.getElementById('sesList');
      if(!list) return;
      buildGroupLists(shownDays, target);
      var frag = '';
      for(var i = shownDays; i < target; i++) frag += groupHtml(groups[i]);
      list.insertAdjacentHTML('beforeend', frag);
      shownDays = target;
      paintSearchScope();
      bindRows(list);
      var wrap = document.getElementById('sesMoreWrap');
      if(wrap){
        wrap.innerHTML = shownDays < groups.length
          ? '<div class="moreWrap"><button type="button" id="sesMore">عرض المزيد</button></div>' +
            '<div class="winNote">بتشوف آخر ' + shownDays + ' يوم · <button type="button" id="sesAll" class="winLink">عرض الكل</button></div>'
          : '<div class="winNote">كل الأيام معروضة</div>';
        wireMore();
      }
      if(searchEl) applySearch();
    }
    paintSearchScope();
    wireMore();
  }

  /* ---------- interval sheet (add / edit a past session or break) ---------- */
  var sheetSes = document.getElementById('shSes');
  var sesMode = 'study', sesEditId = null, sesPickSid = null, sesPickLid = null, sesForce = false, sesForceAmbig = false, sesClashKey = null;
  var sesOrigLid = null, sesOrigSid = null, sesLidTouched = false;   // L02
  var sesOrig = null;             // C04: the record being edited, seconds included
  var sesErr = document.getElementById('sesErr');

  function pad2(n){ return n < 10 ? '0' + n : String(n); }
  function dateVal(ms){ var d = new Date(ms); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function timeVal(ms){ var d = new Date(ms); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }

  // F2: the lesson picker follows the picked subject; changing subject
  // clears the lid unless the lesson belongs to the new subject.
  function paintSesLessons(){
    var field = document.getElementById('sesLessonField');
    var box = document.getElementById('sesLesson');
    if(!field || !box) return;
    var list = (sesMode === 'study' && sesPickSid && sesPickSid !== OLD_SID)
      ? lessonsOf(state, sesPickSid) : [];
    // L02: a dangling lid (lesson deleted) is not cleared by painting;
    // only an explicit pick or a subject change clears it.
    // LE-10: the picker must show the state save will keep. Untouched on
    // the original subject, a dangling link is preserved — so it gets its
    // own lit pick instead of «من غير درس» lit over a kept link. Changing
    // subject clears the pick immediately (save would drop the link), so
    // «من غير درس» relights at once instead of nothing being selected;
    // changing back restores the untouched original pick.
    var danglingKept = !!(sesOrigLid && !sesLidTouched && sesPickSid === sesOrigSid &&
      sesMode === 'study' && !list.some(function(l){ return l.id === sesOrigLid; }));
    if(!sesLidTouched && sesOrigLid){
      sesPickLid = (sesPickSid === sesOrigSid &&
        list.some(function(l){ return l.id === sesOrigLid; })) ? sesOrigLid : null;
    }
    if(sesPickLid && !list.some(function(l){ return l.id === sesPickLid; })) sesPickLid = null;
    field.classList.toggle('hidden', !list.length && !danglingKept);
    if(!list.length && !danglingKept){ box.innerHTML = ''; return; }
    var html = '<button class="pick' + (!sesPickLid && !danglingKept ? ' on' : '') + '" type="button" data-lpick="" aria-pressed="' +
      (!sesPickLid && !danglingKept ? 'true' : 'false') + '"><span class="nm">من غير درس</span></button>';
    if(danglingKept)
      html += '<button class="pick on" type="button" data-lpick="__dangling" aria-pressed="true">' +
        '<span class="nm">درس محذوف (الرابط محفوظ)</span></button>';
    html += list.map(function(l){
      return '<button class="pick' + (l.id === sesPickLid ? ' on' : '') + '" type="button" data-lpick="' + esc(l.id) +
        '" aria-pressed="' + (l.id === sesPickLid ? 'true' : 'false') + '"><span class="nm">' + raw(esc(l.title)) + '</span></button>';
    }).join('');
    box.innerHTML = html;
    var btns = box.querySelectorAll('[data-lpick]');
    for(var i = 0; i < btns.length; i++){
      btns[i].addEventListener('click', function(e){
        var pick = e.currentTarget.getAttribute('data-lpick');
        if(pick === '__dangling') return;   // LE-10: already the kept state; «من غير درس» is how it clears
        sesPickLid = pick || null;
        sesLidTouched = true;
        paintSesLessons();
        var cur = box.querySelector('[data-lpick="' + (sesPickLid || '') + '"]');
        if(cur) cur.focus();
      });
    }
  }
  function openIntervalSheet(id, kind){
    state = load();
    if(!state) return;
    sesMode = kind === 'break' ? 'break' : 'study';
    sesEditId = id;
    // C04: the sheet shows hours and minutes only, so an untouched save used to
    // cut the seconds off the record. The original is kept here and its seconds
    // are put back when the fields still say what they said.
    sesOrig = null;
    sesForce = false; sesForceAmbig = false;
    sesErr.textContent = '';
    var rec = null;
    if(id){
      var arr = sesMode === 'break' ? state.breaks : state.sessions;
      for(var i = 0; i < arr.length; i++){ if(arr[i].id === id){ rec = arr[i]; break; } }
      if(!rec){ showToast('السجل ده مش موجود'); return; }
      sesOrig = { s: rec.s, e: rec.e };
    }
    var now = Date.now();
    var startMs = rec ? rec.s : (now - HOUR);
    var endMs = rec ? rec.e : now;

    document.getElementById('sesTitle').textContent = rec
      ? (sesMode === 'break' ? 'تعديل استراحة' : 'تعديل جلسة')
      : (sesMode === 'break' ? 'استراحة فاتت' : 'جلسة فاتت');

    var picks = document.getElementById('sesSubj');
    var subjField = picks.parentElement;
    var live = state.subjects.filter(function(s){ return !s.archived; });
    // C04: with no live subjects an old record can still be edited/deleted;
    // only adding a new study session needs a subject first.
    if(sesMode === 'study' && !live.length && !rec){
      showToast('ضيف مادة الأول');
      openSubjectSheet(null);
      return;
    }
    subjField.classList.remove('hidden');
    var lbl = subjField.querySelector('label');
    if(lbl) setAr(lbl, sesMode === 'break' ? 'الاستراحة تابعة لمادة؟' : 'المادة');
    // A past break is never quietly attached to whatever is running now: it
    // starts as a general break, and the tie can be set or cleared here.
    if(sesMode === 'break') sesPickSid = rec ? (rec.sid || '') : '';
    else if(rec) sesPickSid = rec.sid;
    else { var prevPick = sesPickSid && subjectById(state, sesPickSid);
      sesPickSid = (prevPick && !prevPick.archived) ? sesPickSid : (live.length ? live[0].id : null); }
    var optHtml = '';
    if(sesMode === 'break'){
      optHtml += '<button class="pick' + (sesPickSid ? '' : ' on') + '" type="button" data-pick="" aria-pressed="' + (sesPickSid ? 'false' : 'true') + '"><span class="nm">استراحة عامة</span></button>';
    }
    // C04: the record's own archived/missing subject stays pickable and
    // visibly selected, so saving does not silently keep an invisible choice.
    var pickList = live.slice();
    if(rec && rec.sid && !pickList.some(function(x){ return x.id === rec.sid; })){
      var ownSub = subjectById(state, rec.sid);
      pickList.push(ownSub || { id: rec.sid, name: 'مادة قديمة', color: '#8B8778', archived: true });
    }
    optHtml += pickList.map(function(s, idx){
      var wide = (idx === pickList.length - 1 && pickList.length % 2 === 1) ? ' wide' : '';
      return '<button class="pick' + (s.id === sesPickSid ? ' on' : '') + wide + '" type="button" data-pick="' + esc(s.id) + '" aria-pressed="' + (s.id === sesPickSid ? 'true' : 'false') + '">' +
        '<span class="dot" style="background:' + subjectColor(state, s.id) + '"></span><span class="nm">' + raw(esc(s.name)) + (s.archived ? ' (مؤرشفة)' : '') + '</span></button>';
    }).join('');
    picks.innerHTML = optHtml;
    var pb = picks.querySelectorAll('[data-pick]');
    for(var p = 0; p < pb.length; p++){
      pb[p].addEventListener('click', function(e){
        sesPickSid = e.currentTarget.getAttribute('data-pick');
        var all = picks.querySelectorAll('[data-pick]');
        for(var z = 0; z < all.length; z++){
          var onPick = all[z].getAttribute('data-pick') === sesPickSid;
          all[z].classList.toggle('on', onPick);
          all[z].setAttribute('aria-pressed', onPick ? 'true' : 'false');
        }
        paintSesLessons();
      });
    }

    document.getElementById('sesDate').value = dateVal(startMs);
    document.getElementById('sesFrom').value = timeVal(startMs);
    document.getElementById('sesTo').value = timeVal(endMs);
    var noteEl = document.getElementById('sesNote');
    noteEl.value = rec && rec.note ? rec.note : '';
    noteEl.parentElement.classList.toggle('hidden', sesMode === 'break');
    sesOrigLid = (sesMode === 'study' && rec && rec.lid) ? rec.lid : null;
    sesOrigSid = sesPickSid;
    sesLidTouched = false;
    sesPickLid = (sesOrigLid && lessonFor(state, sesPickSid, sesOrigLid)) ? sesOrigLid : null;
    paintSesLessons();
    paintSesChips();
    document.getElementById('sesDel').classList.toggle('hidden', !rec);
    setAr(document.getElementById('sesDel'), sesMode === 'break' ? 'مسح الاستراحة' : 'مسح الجلسة');
    paintSesPreview();
    openSheet(sheetSes);
  }

  // The calculated duration is shown before saving, so an interval that runs
  // past midnight is visible as such instead of being a surprise afterwards.
  // C04: wall-clock construction that knows about DST. A nonexistent local
  // time (spring-forward gap) and a repeated one (fall-back) are detected
  // instead of silently shifting by an hour; an edit keeps the occurrence
  // nearest the original instant.
  function localInstant(y, mo, da, h, mi, origMs){
    var t = new Date(y, mo, da, h, mi, 0, 0).getTime();
    var cands = [];
    [t - HOUR, t, t + HOUR].forEach(function(c){
      var d = new Date(c);
      if(d.getFullYear() === y && d.getMonth() === mo && d.getDate() === da &&
         d.getHours() === h && d.getMinutes() === mi && cands.indexOf(c) < 0) cands.push(c);
    });
    if(!cands.length) return { ms: t, gap: true, repeat: false };
    var pick = cands[0];
    if(origMs){
      for(var i = 0; i < cands.length; i++){
        if(Math.abs(cands[i] - origMs) < Math.abs(pick - origMs)) pick = cands[i];
      }
    }
    return { ms: pick, gap: false, repeat: cands.length > 1 };
  }
  function paintSesPreview(){
    // (translated at the end, once the numbers are in place)
    var el = document.getElementById('sesPreview');
    if(!el) return;
    var dv = document.getElementById('sesDate').value;
    var fv = document.getElementById('sesFrom').value;
    var tv = document.getElementById('sesTo').value;
    if(!dv || !fv || !tv){ el.textContent = ''; return; }
    var dk = validDayKey(dv);
    var fm = /^(\d{1,2}):(\d{2})/.exec(fv), tm = /^(\d{1,2}):(\d{2})/.exec(tv);
    if(!dk || !fm || !tm){ el.textContent = ''; return; }
    var y = +dk.slice(0, 4), mo = +dk.slice(5, 7) - 1, da = +dk.slice(8, 10);
    var liS = localInstant(y, mo, da, +fm[1], +fm[2], sesOrig && sesOrig.s);
    var liE = localInstant(y, mo, da, +tm[1], +tm[2], sesOrig && sesOrig.e);
    var st = liS.ms, en = liE.ms;
    var crossed = false;
    if(sesOrig && midnight(sesOrig.s) === new Date(y, mo, da).getTime() &&
       +fm[1] === new Date(sesOrig.s).getHours() && +fm[2] === new Date(sesOrig.s).getMinutes() &&
       midnight(sesOrig.e) === midnight(sesOrig.s) &&
       +tm[1] === new Date(sesOrig.e).getHours() && +tm[2] === new Date(sesOrig.e).getMinutes()){
      st = sesOrig.s; en = sesOrig.e;
    }else if(en <= st){ liE = localInstant(y, mo, da + 1, +tm[1], +tm[2], sesOrig && sesOrig.e); en = liE.ms; crossed = true; }
    if(sesEditId && sesOrig){
      var os2 = new Date(sesOrig.s), oe2 = new Date(sesOrig.e);
      if(midnight(sesOrig.s) === new Date(y, mo, da).getTime() && +fm[1] === os2.getHours() && +fm[2] === os2.getMinutes()) st = sesOrig.s;
      var endDay2 = new Date(y, mo, da + (crossed ? 1 : 0)).getTime();
      if(midnight(sesOrig.e) === endDay2 && +tm[1] === oe2.getHours() && +tm[2] === oe2.getMinutes()) en = sesOrig.e;
    }
    if(liS.gap || liE.gap){ setAr(el, 'الوقت ده مش موجود في اليوم ده بسبب تغيير الساعة — اختار وقت تاني.'); return; }
    if(en <= st){ setAr(el, 'المدة المحسوبة: النهاية قبل البداية'); return; }
    setAr(el, 'المدة المحسوبة: ' + fmtDur(en - st) + (crossed ? ' (تعدّي منتصف الليل)' : '') +
      ((liS.repeat || liE.repeat) ? ' (الساعة دي مكررة في اليوم ده)' : ''));
  }

  function readInterval(){
    var dv = document.getElementById('sesDate').value;
    var fv = document.getElementById('sesFrom').value;
    var tv = document.getElementById('sesTo').value;
    if(!dv || !fv || !tv) return { err: 'كمّل التاريخ والوقتين.' };
    var dk = validDayKey(dv);
    if(!dk) return { err: 'التاريخ مش صحيح.' };
    var fm = /^(\d{1,2}):(\d{2})/.exec(fv), tm = /^(\d{1,2}):(\d{2})/.exec(tv);
    if(!fm || !tm) return { err: 'الوقت مش مفهوم.' };
    var y = +dk.slice(0, 4), mo = +dk.slice(5, 7) - 1, da = +dk.slice(8, 10);
    var liS = localInstant(y, mo, da, +fm[1], +fm[2], sesOrig && sesOrig.s);
    var liE = localInstant(y, mo, da, +tm[1], +tm[2], sesOrig && sesOrig.e);
    var s = liS.ms, e = liE.ms;
    var crossed = false;
    var origSameMinute = !!(sesEditId && sesOrig &&
      midnight(sesOrig.s) === new Date(y, mo, da).getTime() &&
      +fm[1] === new Date(sesOrig.s).getHours() && +fm[2] === new Date(sesOrig.s).getMinutes() &&
      midnight(sesOrig.e) === midnight(sesOrig.s) &&
      +tm[1] === new Date(sesOrig.e).getHours() && +tm[2] === new Date(sesOrig.e).getMinutes());
    if(origSameMinute){ s = sesOrig.s; e = sesOrig.e; }
    else if(e <= s){ liE = localInstant(y, mo, da + 1, +tm[1], +tm[2], sesOrig && sesOrig.e); e = liE.ms; crossed = true; }
    if(liS.gap || liE.gap) return { err: 'الوقت ده مش موجود في اليوم ده بسبب تغيير الساعة — اختار وقت تاني.' };
    // C04: the seconds a record was saved with are not the sheet's to drop. When
    // both fields still read the original minute, the original instants stand.
    if(sesEditId && sesOrig){
      var os = new Date(sesOrig.s), oe = new Date(sesOrig.e);
      if(midnight(sesOrig.s) === new Date(y, mo, da).getTime() && +fm[1] === os.getHours() && +fm[2] === os.getMinutes()) s = sesOrig.s;
      var endDay = new Date(y, mo, da + (crossed ? 1 : 0)).getTime();
      if(midnight(sesOrig.e) === endDay && +tm[1] === oe.getHours() && +tm[2] === oe.getMinutes()){
        e = sesOrig.e;
        crossed = midnight(sesOrig.e) !== midnight(sesOrig.s);
      }
    }
    if(e - s > MAX_SES) return { err: 'الجلسة أطول من ' + (MAX_SES / HOUR) + ' ساعة — راجع الأوقات.' };
    // C04: a 45-second record is a real record; only a non-positive span is
    // refused, so it can be saved unchanged and edited like any other.
    if(e <= s) return { err: 'وقت النهاية لازم يكون بعد البداية.' };
    if(s > Date.now()) return { err: 'الجلسة دي في المستقبل.' };
    // v18 (I4): a session that has not finished cannot be logged as finished.
    if(e > Date.now() + 60000) return { err: 'وقت النهاية لسه مجاش — سجّلها بعد ما تخلص.' };
    var ambig = (!sesEditId && (liS.repeat || liE.repeat))
      ? 'الساعة دي مكررة في اليوم ده بسبب تغيير الساعة، فالوقت ممكن يفرق ساعة. دوس حفظ تاني لو ده الوقت اللي تقصده.'
      : null;
    return { s: s, e: e, crossed: crossed, ambig: ambig };
  }

  // One overlap check for both kinds of record plus the running timer: any two
  // of them covering the same minutes would double the totals.
  function findClash(st, s1, e1, mode, editId, skipActive){
    var groups = [{ list: st.sessions, mode: 'study' }, { list: st.breaks, mode: 'break' }];
    for(var g = 0; g < groups.length; g++){
      var list = groups[g].list, m = groups[g].mode;
      for(var i = 0; i < list.length; i++){
        var o = list[i];
        if(editId && m === mode && o.id === editId) continue;
        if(s1 < o.e && e1 > o.s){
          var what = m === 'break' ? 'استراحة' : (o.sid ? subjectName(st, o.sid) : 'مادة قديمة');
          return 'فيه تداخل مع ' + what + ' ' + rangeTxt(o.s, o.e) +
            '. عدّل الأوقات، أو دوس حفظ تاني لو ده صح.';
        }
      }
    }
    if(st.active && !skipActive){
      // v15: the running timer is capped at its real maximum length, and an
      // interval that ends exactly when the timer started no longer collides
      // with it — that used to force a second press on a correct record.
      var a = st.active, aEnd = Math.min(Date.now(), a.s + MAX_KEEP);
      if(s1 < aEnd && e1 > a.s + 1000){
        var lbl = a.type === 'break' ? 'الاستراحة الشغالة دلوقتي'
          : 'الجلسة الشغالة دلوقتي (' + subjectName(st, a.sid) + ')';
        return 'الفترة دي بتتداخل مع ' + lbl + ' اللي بدأت ' + fmtTime(a.s) +
          '. وقّف المؤقت الأول، أو دوس حفظ تاني لو ده صح.';
      }
    }
    return null;
  }

  function saveInterval(){
    if(refuseNewer()) return;
    state = load();
    if(!state) return;
    var got = readInterval();
    if(got.err){ sesErr.textContent = got.err; return; }
    var sid = sesPickSid || null;
    if(sesMode === 'study' && !sid){ setAr(sesErr, 'اختار المادة.'); return; }
    var note = String(document.getElementById('sesNote').value || '').trim().slice(0, 40);
    var arr = sesMode === 'break' ? state.breaks : state.sessions;

    // Two records covering the same minutes would double every total, so the
    // clash is named first and only a second press on the SAME interval goes
    // through. Changing the times starts the check over.
    var clashKey = sesMode + '|' + got.s + '|' + got.e + '|' + (sid || '') + '|' + (got.ambig ? 'amb' : '');
    if(got.ambig && (!sesForceAmbig || clashKey !== sesClashKey)){
      sesErr.textContent = got.ambig;
      sesForceAmbig = true;   // U17: ambig confirm does not skip clash check
      sesClashKey = clashKey;
      return;
    }
    if(!sesForce || clashKey !== sesClashKey){
      var clash = findClash(state, got.s, got.e, sesMode, sesEditId);
      if(clash){
        sesErr.textContent = clash;
        sesForce = true;
        sesClashKey = clashKey;
        return;
      }
    }
    sesClashKey = null;

    if(sesEditId){
      var found = null;
      for(var j = 0; j < arr.length; j++){ if(arr[j].id === sesEditId){ found = arr[j]; break; } }
      if(!found){ setAr(sesErr, 'السجل ده مش موجود.'); return; }
      found.s = got.s; found.e = got.e; found.sid = sid;
      if(note) found.note = note; else delete found.note;
      if(sesMode === 'study' && sesPickLid && lessonFor(state, sid, sesPickLid)) found.lid = sesPickLid;
      else if(sesMode === 'study' && !sesLidTouched && sesOrigLid && sid === sesOrigSid) found.lid = sesOrigLid;   // L02: untouched dangling link survives
      else delete found.lid;
      found.upd = STORAGE.updNow();
      arr.sort(function(a, b){ return a.s - b.s; });
      bumpDirty();
      save(state);
      closeSheet();
      showToast('اتعدّل');
      renderSessions();
      return;
    }
    var rec = { id: uid(), sid: sid, s: got.s, e: got.e, upd: STORAGE.updNow() };
    if(note && sesMode === 'study') rec.note = note;
    // LE-10, documented behaviour: a manually logged lesson session links
    // its minutes to the lesson but does NOT move the lesson's status or
    // review ladder — it may be backdated, and only a live review session
    // (or «عملتها») advances the ladder. README states the same.
    if(sesMode === 'study' && sesPickLid && lessonFor(state, sid, sesPickLid)) rec.lid = sesPickLid;
    arr.push(rec);
    arr.sort(function(a, b){ return a.s - b.s; });
    bumpDirty();
    save(state);
    closeSheet();
    showToast('اتسجلت ' + fmtDur(got.e - got.s) + (got.crossed ? ' (عدّت نص الليل)' : ''));
    renderSessions();
  }

  function deleteInterval(){
    // R1.6: the same guard on the record deletes.
    if(refuseNewer()) return;
    if(!sesEditId) return;
    var id = sesEditId, mode = sesMode;
    // v15: a delete starts from what is stored right now, not from a copy that
    // may predate another tab's write (D-06).
    reload().then(function(st){
      if(!st) return;
      var arr = mode === 'break' ? st.breaks : st.sessions;
      var rec = null;
      for(var i = 0; i < arr.length; i++){ if(arr[i].id === id){ rec = arr[i]; break; } }
      if(!rec){ showToast('السجل ده مش موجود'); return; }
      askConfirm({
        title: mode === 'break' ? 'مسح الاستراحة' : 'مسح الجلسة',
        body: 'هيتشال سجل ' + fmtDur(rec.e - rec.s) + ' · ' + rangeTxt(rec.s, rec.e) + '.',
        yes: 'امسح',
        onYes: function(){
          // U-07: the snapshot has to be on disk before the delete it protects.
          // Ignoring the promise let the snapshot's write land after the
          // mutation's, so "the state before the delete" contained the delete.
          // A08: and a snapshot that did not land stops the delete until the user
          // says to go on without one.
          safetyGate('delete-interval', function(){
            markGone(id);
            var st2 = load();
            var list = (mode === 'break' ? st2.breaks : st2.sessions).filter(function(x){ return x.id !== id; });
            if(mode === 'break') st2.breaks = list; else st2.sessions = list;
            bumpDirty();
            save(st2);
            lastAction = { kind: 'restore', mode: mode, rec: rec };
            closeSheet();
            if(screen === 'sessions') renderSessions(); else refreshScreen();
            showToast('اتمسح', true);
          });
        }
      });
    }).catch(function(){ showToast('حصلت مشكلة، جرّب تاني'); });
  }

  /* ---------- fix the end of a long-running session ---------- */
  var sheetEnd = document.getElementById('shEnd');
  var endErr = document.getElementById('endErr');
  function openEndSheet(){
    state = load();
    if(!state || !state.active) return;
    endForceKey = null;
    endErr.textContent = '';
    var now = Date.now();
    document.getElementById('endHint').innerHTML = 'الجلسة بدأت ' + fmtTime(state.active.s) +
      ' وشغالة من ' + fmtDur(now - state.active.s) + '. حدّد الوقت اللي وقفت فيه فعلاً.';
    document.getElementById('endDate').value = dateVal(now);
    document.getElementById('endTime').value = timeVal(now);
    openSheet(sheetEnd);
  }
  var endForceKey = null;
  function saveEnd(){
    if(refuseNewer()) return;
    state = load();
    if(!state || !state.active){ closeSheet(); return; }
    var dv = document.getElementById('endDate').value, tv = document.getElementById('endTime').value;
    var dk = validDayKey(dv);
    var tm = /^(\d{1,2}):(\d{2})/.exec(tv || '');
    if(!dk || !tm){ setAr(endErr, 'كمّل التاريخ والوقت.'); return; }
    // D-07: the same construction readInterval() uses. Adding absolute
    // milliseconds to the start of the day is not wall-clock arithmetic across a
    // DST change: on the 23-hour day the two differ by an hour, and the same
    // 03:00 typed in the two sheets stored two different instants.
    var ey = +dk.slice(0, 4), emo = +dk.slice(5, 7) - 1, eda = +dk.slice(8, 10);
    // A repeated hour resolves to the occurrence nearest now: an end time
    // being typed is a recent moment, not the first of the two.
    var liEnd = localInstant(ey, emo, eda, +tm[1], +tm[2], Date.now());
    if(liEnd.gap){ setAr(endErr, 'الوقت ده مش موجود في اليوم ده بسبب تغيير الساعة — اختار وقت تاني.'); return; }
    var e = liEnd.ms;
    var now = Date.now();
    if(e <= state.active.s){ setAr(endErr, 'وقت النهاية لازم يكون بعد بداية الجلسة (' + fmtTime(state.active.s) + ').'); return; }
    // ST-15: an end in the future is refused, full stop — the old +60s
    // allowance wrote a record ending after now, which every total then
    // had to clip. (The field is minute-precise; the current minute's
    // start is never in the future.)
    if(e > now){ setAr(endErr, 'وقت النهاية في المستقبل.'); return; }
    var label = state.active.type === 'study' ? subjectName(state, state.active.sid) : 'الاستراحة';
    var dur = e - state.active.s;
    if(dur > MAX_SES){ setAr(endErr, 'المدة أطول من ' + (MAX_SES / HOUR) + ' ساعة — راجع الوقت.'); return; }
    // ST-15: stop/switch discard a sub-15s timer as a mis-tap; saveEnd
    // wrote it as a junk record. Same rule, with an explicit second press
    // for the rare real short record (the clash-confirm pattern).
    var endKey = state.active.s + '|' + e;
    // (endKey counts as junk-confirmed too: reaching the clash stage means
    // the junk press already happened, and the two confirms must not loop.)
    if(dur < MIN_JUNK && endForceKey !== 'junk|' + endKey && endForceKey !== endKey){
      endForceKey = 'junk|' + endKey;
      setAr(endErr, 'المدة أقل من 15 ثانية — دي غالباً دوسة غلط. دوس حفظ تاني لو عايز تسجلها زي ما هي.');
      return;
    }
    // C04: closing at a chosen end time is an edit like any other, so it
    // checks overlap before it writes, with the same second-press force.
    if(endForceKey !== endKey){
      var endClash = findClash(state, state.active.s, e, state.active.type, null, true);
      if(endClash){ endErr.textContent = endClash; endForceKey = endKey; return; }
    }
    endForceKey = null;
    closeActive(e);
    save(state);
    warnShownFor = null;
    closeSheet();
    render();
    showToastWithReview('اتقفلت ' + label + ' على ' + fmtDur(dur));   // F3: a review closed at a fixed end counts too
  }

  /* ---------- session target + overall daily goal ---------- */
  var sheetTarget = document.getElementById('shTarget');
  var sheetGoal = document.getElementById('shGoal');
  var tgtPick = 0;

  // v12: the same sheet serves a study target and a break target, so the
  // presets are rebuilt for the kind of session that is running.
  var TGT_PICKS_STUDY = [15, 25, 45, 50, 60, 90];
  var TGT_PICKS_BREAK = [5, 10, 15, 20];
  function buildTargetPicks(isBrk){
    var box = document.getElementById('tgtPicks');
    if(!box) return;
    var list = isBrk ? TGT_PICKS_BREAK : TGT_PICKS_STUDY, out = '';
    for(var i = 0; i < list.length; i++){
      out += '<button class="pick" type="button" data-t="' + list[i] + '" aria-pressed="false">' + list[i] + ' دقيقة</button>';
    }
    out += '<button class="pick wide" type="button" data-t="0">من غير هدف</button>';
    box.innerHTML = out;
    var btns = box.querySelectorAll('[data-t]');
    for(var j = 0; j < btns.length; j++){
      btns[j].addEventListener('click', function(e){
        tgtPick = parseInt(e.currentTarget.getAttribute('data-t'), 10) || 0;
        document.getElementById('tgtCustom').value = '';
        paintTargetPicks();
      });
    }
  }
  function paintTargetPicks(){
    var box = document.getElementById('tgtPicks');
    var btns = box.querySelectorAll('[data-t]');
    // While a custom duration is typed in the box, no preset stays lit — and
    // "من غير هدف" does not light up either, which tgtPick=0 alone would do.
    var custom = String(document.getElementById('tgtCustom').value || '').trim();
    for(var i = 0; i < btns.length; i++){
      var lit = !custom && String(tgtPick) === btns[i].getAttribute('data-t');
      btns[i].classList.toggle('on', lit);
      // D01: the chosen preset is a pressed state, not only a colour.
      btns[i].setAttribute('aria-pressed', lit ? 'true' : 'false');
    }
  }
  function openTargetSheet(){
    state = load();
    if(!state || !state.active) return;
    var isBrk = state.active.type === 'break';
    var tt = document.getElementById('tgtTitle');
    if(tt) setAr(tt, isBrk ? 'هدف الاستراحة' : 'هدف الجلسة');
    buildTargetPicks(isBrk);
    tgtPick = state.active.target || 0;
    fieldError('tgtCustom', 'tgtErr', '');
    document.getElementById('tgtCustom').value = state.active.target ? String(state.active.target) : '';
    paintTargetPicks();
    paintSnd();
    openSheet(sheetTarget);
  }
  // ST-15/UI-16: goal/target errors belong to the field (aria-invalid +
  // describedby + focus), like the subject/lesson/exam sheets — a toast
  // alone left the bad value in place with nothing tying the message to it.
  function fieldError(inputId, errId, msg){
    var inp = document.getElementById(inputId), err = document.getElementById(errId);
    if(err) setAr(err, msg || '');
    if(inp){
      if(msg){ inp.setAttribute('aria-invalid', 'true'); inp.setAttribute('aria-describedby', errId); }
      else inp.removeAttribute('aria-invalid');
    }
    if(msg && inp && inp.focus) inp.focus();
  }
  function setTarget(mins){
    if(refuseNewer()) return;
    state = load();
    if(!state || !state.active) return;
    var isBrk = state.active.type === 'break';
    if(mins){
      state.active.target = mins;
      state.active.targetHit = (Date.now() - state.active.s) >= mins * 60000;
      // Asking here rides on the tap that chose the target: the only moment a
      // browser shows the permission prompt instead of swallowing it.
      try{
        if('Notification' in window && Notification.permission === 'default'){
          var req = Notification.requestPermission();
          if(req && req.catch) req.catch(function(){});
        }
      }catch(e){}
    }else{
      delete state.active.target;
      delete state.active.targetHit;
    }
    var alreadyHit = !!(mins && state.active.targetHit);
    state.active.upd = STORAGE.updNow();
    save(state);
    closeSheet();
    render();
    // ST-15: a target already passed used to set targetHit silently.
    showToast(!mins ? (isBrk ? 'شلت هدف الاستراحة' : 'شلت هدف الجلسة')
      : alreadyHit ? 'الهدف ده عدى أصلاً — إنت فوق الـ' + mins + ' دقيقة، كمّل لو حابب'
      : (isBrk ? 'هدف الاستراحة ' : 'هدف الجلسة ') + mins + ' دقيقة');
  }
  function openGoalSheet(){
    fieldError('goalMin', 'goalErr', '');
    fieldError('weekGoalMin', 'goalErr', '');
    var g = dayGoal(), w = weekGoal();
    document.getElementById('goalMin').value = g ? String(g) : '';
    document.getElementById('weekGoalMin').value = w ? String(w) : '';
    document.getElementById('goalClear').classList.toggle('hidden', !g && !w);
    openSheet(sheetGoal);
  }
  function strictInt(raw){ return /^\d+$/.test(raw) ? parseInt(raw, 10) : NaN; }   // U16
  function saveGoal(){
    if(refuseNewer()) return;
    if(refuseNewer()) return;
    var raw = String(document.getElementById('goalMin').value || '').trim();
    var wraw = String(document.getElementById('weekGoalMin').value || '').trim();
    // Both fields are checked before either is written, so a bad weekly number
    // can never leave the daily goal cleared behind it.
    var dv = 0, wv = 0;
    if(raw){
      dv = strictInt(raw);
      if(!isFinite(dv) || dv <= 0 || dv > 1440){ fieldError('goalMin', 'goalErr', 'الهدف رقم صحيح من 1 لـ 1440 دقيقة'); return; }
    }
    fieldError('goalMin', 'goalErr', '');
    if(wraw){
      wv = strictInt(wraw);
      if(!isFinite(wv) || wv <= 0 || wv > 10080){ fieldError('weekGoalMin', 'goalErr', 'هدف الأسبوع رقم صحيح من 1 لـ 10080 دقيقة'); return; }
    }
    fieldError('weekGoalMin', 'goalErr', '');
    if((dv || 0) !== dayGoal() || wv !== weekGoal()) bumpDirty();
    settingsSet({ dayGoal: dv || 0, weekGoal: wv });
    closeSheet();
    render();
    showToast(raw || wraw ? 'الأهداف اتحددت' : 'شلت الأهداف');
  }

  /* ---------- sheets ---------- */
  // v15: one confirm sheet for the whole app. A native browser dialog shows the site
  // origin, the browser's language and a system font inside an otherwise fully
  // Arabic product, blocks the main thread and cannot be styled or focused.
  var sheetConfirm = document.getElementById('shConfirm');
  var cfOnYes = null, cfOnNo = null, cfOnAlt = null, cfGen = 0;
  // v16 (D-03d): a confirm sentence can embed the user's own words ("delete
  // «رياضيات»?"). The sentence is the app's and gets translated; the name is his
  // and must not. rawSeg marks it, confirmText translates around it.
  var RAWSEG = '\u0001';
  function rawSeg(x){ return RAWSEG + String(x == null ? '' : x) + RAWSEG; }
  // the raw parts become data-raw spans, so the sheet's repaint leaves them alone
  function confirmHtml(x){
    var parts = String(x == null ? '' : x).split(RAWSEG), out = '';
    for(var i = 0; i < parts.length; i++){
      out += (i % 2) ? '<span data-raw>' + esc(parts[i]) + '</span>' : esc(parts[i]);
    }
    return out;
  }
  function confirmText(x, vals){
    x = String(x == null ? '' : x);
    var active = false;
    try{ active = !!(window.MZK_LANG && window.MZK_LANG.active()); }catch(e){}
    var out;
    if(!active){ out = x.split(RAWSEG).join(''); }
    else {
      var parts = x.split(RAWSEG);
      out = '';
      for(var i = 0; i < parts.length; i++){
        out += (i % 2) ? parts[i] : window.MZK_LANG.conv(parts[i]);
      }
    }
    if(vals) out = out.replace(/\{\{(\w+)\}\}/g, function(m, k){
      return (vals[k] === undefined) ? m : RAWSEG + String(vals[k]) + RAWSEG;
    });
    return out;
  }
  function askConfirm(opt){
    opt = opt || {};
    // v16 (D-03): the confirm sheet's words are written by the caller, so they
    // go through the translator here like every other runtime string.
    function T(x){ return confirmText(x, opt.vals); }
    if(opt.title) opt.title = T(opt.title);
    if(opt.body) opt.body = T(opt.body);
    if(opt.yes) opt.yes = T(opt.yes);
    if(opt.no) opt.no = T(opt.no);
    if(opt.alt) opt.alt = T(opt.alt);
    if(opt.list) opt.list = opt.list.map(function(r){ return { k: T(r.k), v: r.v }; });
    setAr(document.getElementById('cfTitle'), opt.title || 'تأكيد');
    document.getElementById('cfBody').innerHTML = confirmHtml(opt.body || '');
    var listEl = document.getElementById('cfList');
    listEl.textContent = '';
    var rows = opt.list || [];
    for(var i = 0; i < rows.length; i++){
      var li = document.createElement('li');
      var k = document.createElement('span');
      k.textContent = rows[i].k;
      var v = document.createElement('b');
      v.textContent = String(rows[i].v);
      li.appendChild(k); li.appendChild(v);
      listEl.appendChild(li);
    }
    var yes = document.getElementById('cfYes'), no = document.getElementById('cfNo'), alt = document.getElementById('cfAlt');
    setAr(yes, opt.yes || 'تأكيد');
    yes.classList.toggle('danger', opt.danger !== false);
    yes.classList.toggle('pri', opt.danger === false);
    setAr(no, opt.no || 'إلغاء');
    if(opt.alt){ alt.textContent = opt.alt; alt.classList.remove('hidden'); }
    else { alt.classList.add('hidden'); }
    cfGen++;
    cfOnYes = opt.onYes || null; cfOnNo = opt.onNo || null; cfOnAlt = opt.onAlt || null;
    openSheet(sheetConfirm);
  }
  (function(){
    function fire(which){
      // D03: a late answer to a superseded confirm must not fire the new one.
      var gen = cfGen;
      var f = which === 'yes' ? cfOnYes : (which === 'no' ? cfOnNo : cfOnAlt);
      if(gen !== cfGen) return;
      cfGen++;
      cfOnYes = null; cfOnNo = null; cfOnAlt = null;
      closeSheet();
      if(f){ try{ f(); }catch(e){ pushError('confirm', e && e.message, 'askConfirm'); } }
    }
    document.getElementById('cfYes').addEventListener('click', function(){ fire('yes'); });
    document.getElementById('cfNo').addEventListener('click', function(){ fire('no'); });
    document.getElementById('cfAlt').addEventListener('click', function(){ fire('alt'); });
  })();

  var sheetFocusBack = null;
  var pendingRemoteRefresh = false;   // another tab changed the data while a sheet was open
  function focusablesIn(el){
    var sel = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select,textarea,[tabindex]:not([tabindex="-1"])';
    var list = el.querySelectorAll(sel), out = [];
    for(var i = 0; i < list.length; i++){
      var n = list[i];
      if(n.offsetWidth || n.offsetHeight || n.getClientRects().length) out.push(n);
    }
    return out;
  }
  // UI-7: the trap order of an open sheet, including a visible undo toast
  // above it (z 60) so «تراجع» is keyboard-reachable before it expires.
  function sheetFocusablesWithToast(open){
    var f = focusablesIn(open);
    if(undoBtn && toastEl && toastEl.classList.contains('on') &&
       undoBtn.style.display !== 'none') f.push(undoBtn);
    return f;
  }
  // v15: the page behind a sheet must not scroll (iOS before 16 ignores
  // overscroll-behavior), and the Android back button must close the sheet
  // instead of the app. One history entry per sheet, one for each sub-screen.
  var scrollLockY = 0;
  var popSelf = false;       // this popstate is our own history.back()
  function lockScroll(){
    if(document.documentElement.classList.contains('lock')) return;
    scrollLockY = window.scrollY || window.pageYOffset || 0;
    document.documentElement.classList.add('lock');
    document.body.style.top = '';
  }
  function unlockScroll(){
    if(!document.documentElement.classList.contains('lock')) return;
    document.documentElement.classList.remove('lock');
    try{ window.scrollTo(0, scrollLockY); }catch(e){}
  }
  var histDepth = 0;             // entries this page pushed and has not popped
  // B5 (UI-1/2/3): one history entry per UI LAYER. The screen layer is a
  // single entry (home is the base entry, no push); the sheet layer is a
  // single entry on top of it. Switching inside a layer — subject sheet to
  // lessons sheet, a form to its confirm, stats to sessions — REPLACES the
  // layer's entry instead of pushing another, so Back closes the layer and
  // never lands on a dead entry for a sheet that is already gone. Closing a
  // layer defers the physical traversal one tick: a close immediately
  // followed by an open in the same tick (confirm «رجوع» reopening its form,
  // a bot chip closing the sheet and opening a screen) reuses the entry being
  // vacated via replaceState instead of racing a queued history.back()
  // against a synchronous pushState, which desynced histStack from the
  // browser's current entry. Forward restores the screen (or the sheet a
  // user Back closed) instead of desyncing.
  var histGen = 0, histStack = [], selfPopGens = [];
  var curGen = 0;                // gen of the entry the browser is sitting on (0 = base)
  var pendingPop = null;         // {count, expect, timer} deferred self-traversal
  var forwardSheet = null;       // {id, gen} sheet a user Back closed, restorable by Forward
  function histKind(id){ return id.indexOf('screen:') === 0 ? 'screen' : 'sheet'; }
  function histTop(){ return histStack[histStack.length - 1] || null; }
  function pushSheetHistory(id){
    try{
      if(!window.history || !history.pushState) return;
      if(pendingPop){
        // close-then-open in one tick: reuse the vacated entry (UI-3)
        clearTimeout(pendingPop.timer); pendingPop = null;
        var gen0 = ++histGen;
        histStack.push({ id: id, gen: gen0, kind: histKind(id) });
        histDepth = histStack.length;
        history.replaceState({ mzk: id, gen: gen0 }, '');
        curGen = gen0; forwardSheet = null;
        return;
      }
      var top = histTop(), cur = history.state;
      if(top && top.id === id && cur && cur.mzk === id && cur.gen === top.gen) return;
      if(top && cur && cur.mzk === top.id &&
         (top.kind === histKind(id) || histKind(id) === 'screen')){
        // switch inside the layer: replace, never push (UI-2)
        var gen1 = ++histGen;
        if(histKind(id) === 'screen' && top.kind === 'sheet'){
          histStack.pop();
          histStack.push({ id: id, gen: gen1, kind: 'screen' });
        }else{ top.id = id; top.gen = gen1; }
        histDepth = histStack.length;
        history.replaceState({ mzk: id, gen: gen1 }, '');
        curGen = gen1; forwardSheet = null;
        return;
      }
      var gen = ++histGen;
      histStack.push({ id: id, gen: gen, kind: histKind(id) });
      histDepth = histStack.length;
      history.pushState({ mzk: id, gen: gen }, '');
      curGen = gen; forwardSheet = null;
    }catch(e){}
  }
  function flushPendingPop(){
    var pp = pendingPop; pendingPop = null;
    if(!pp) return;
    selfPopGens.push(pp.expect);
    try{ history.go(-pp.count); }
    catch(e){ try{ history.back(); }catch(e2){} }
  }
  function popOwnHistory(){
    var top = histStack.pop();
    if(!top) return false;
    histDepth = histStack.length;
    var expect = histStack.length ? histStack[histStack.length - 1].gen : 0;
    if(pendingPop){
      pendingPop.count++; pendingPop.expect = expect;
      clearTimeout(pendingPop.timer);
      pendingPop.timer = setTimeout(flushPendingPop, 0);
    }else{
      pendingPop = { count: 1, expect: expect, timer: setTimeout(flushPendingPop, 0) };
    }
    return true;
  }
  // UI-6: a screen change must not drop focus on <body>. If the render's
  // focus restore already landed somewhere real, keep it; otherwise focus
  // the back control (sub-screens) or the brand heading (home), which is
  // also what a screen reader announces as the new screen.
  function focusScreenStart(){
    try{
      var ae = document.activeElement;
      if(ae && ae !== document.body && document.contains(ae)) return;
      var el = document.querySelector('.navBack') || document.querySelector('.brand');
      if(el){
        if(!el.hasAttribute('tabindex') && el.tagName !== 'BUTTON') el.setAttribute('tabindex', '-1');
        el.focus({ preventScroll: true });
      }
    }catch(e){}
  }
  function paintScreenById(id){
    if(id === 'screen:stats'){ screen = 'stats'; renderStats(); }
    else if(id === 'screen:sessions'){ screen = 'sessions'; renderSessions(); }
    else if(id === 'screen:subjects'){ screen = 'subjects'; renderSubjects(); }
    else render();
    focusScreenStart();
  }
  // UI-1: the in-app back arrow paints home ITSELF, then consumes the screen
  // entry. The old code only popped and relied on popstate to render, but
  // the self-pop recognition swallowed that popstate — the arrow was dead.
  function backToHome(){
    render();
    focusScreenStart();
    var top = histTop();
    if(top && top.kind === 'screen'){
      if(topIsOurs()) popOwnHistory();
      else { histStack.pop(); histDepth = histStack.length; }
    }
  }
  function topIsOurs(){
    try{ var st = history.state; return !!(st && st.mzk); }catch(e){ return false; }
  }
  // A half-filled form is not thrown away by a stray tap on the scrim or a
  // swipe down: the first dismiss asks, and the sheet stays where it is.
  var sheetDirty = false;
  function sheetHasInput(el){
    if(!el) return false;
    var f = el.querySelectorAll('input,textarea');
    for(var i = 0; i < f.length; i++){
      var v = f[i];
      if(v.type === 'search' || v.type === 'file') continue;
      if(v.type === 'date' || v.type === 'time') continue;
      if(String(v.value || '').trim()) return true;
    }
    return false;
  }
  function requestClose(){
    var open = document.querySelector('.sheet.on');
    if(!open){ closeSheet(); return; }
    // UI-4: dismissing the confirm itself (scrim, ×, swipe) is its «رجوع»
    // answer, exactly like Escape and Android Back. The old path saw
    // sheetDirty=false and just closed, throwing the form under it away.
    if(open.id === 'shConfirm' && cfOnNo){
      var noFn = cfOnNo;
      cfOnYes = null; cfOnNo = null; cfOnAlt = null; cfGen++;
      closeSheet();
      try{ noFn(); }catch(err){ pushError('confirm', err && err.message, 'requestClose'); }
      return;
    }
    if(!sheetDirty){ closeSheet(); return; }   // U05: clearing/date/button edits count too
    // v18 (I9): the flag was cleared before the question was asked, so one
    // "رجوع" left the sheet marked clean and the next stray tap threw the
    // typing away without asking again. Worse, the question itself opens
    // #shConfirm through openSheet(), which closes the form it is asking
    // about, so "stay" had nothing to stay in. It is cleared only on the way
    // out, and «رجوع» puts the form back exactly as it was.
    var form = open;
    askConfirm({
      title: 'تسيبه من غير ما تحفظ؟',
      body: 'اللي كتبته في الشيت ده هيتشال.',
      yes: 'سيبه',
      no: 'رجوع',
      onYes: function(){ sheetDirty = false; closeSheet(); },
      onNo: function(){ if(form){ openSheet(form); sheetDirty = true; } }
    });
  }
  var sheetFocusBackKey = null;
  function openSheet(el, opts){
    var all = document.querySelectorAll('.sheet');
    for(var i = 0; i < all.length; i++){
      if(all[i] !== el){ all[i].classList.remove('on'); all[i].setAttribute('aria-hidden', 'true'); all[i].inert = true; }
    }
    scrim.classList.add('on');
    el.inert = false;
    el.setAttribute('aria-hidden', 'false');
    el.classList.add('on');
    lockScroll();
    sheetDirty = false;
    // v18 (I7): every sheet says aria-modal="true", and the page behind it was
    // neither inert nor hidden, so assistive technology could walk straight out
    // of the dialog. Focus moves to the sheet container (not to its input, which
    // would raise the keyboard) so the reading order starts inside.
    var appEl = document.getElementById('app');
    if(appEl){ appEl.inert = true; appEl.setAttribute('aria-hidden', 'true'); }
    var fabEl = document.getElementById('botFab');
    if(fabEl){ fabEl.inert = true; fabEl.setAttribute('aria-hidden', 'true'); }
    var updEl = document.getElementById('upd');
    // L05: toast (undo) stays reachable above the sheet (z 60 > 50). UI-8:
    // the update bar is hidden while a sheet is open (CSS), so it is inert
    // here too and never a visible-but-dead control over the sheet.
    if(updEl){ updEl.inert = true; updEl.setAttribute('aria-hidden', 'true'); }
    // D01: capture the invoking element BEFORE focus moves to the sheet
    // container; keep the original outside trigger when switching sheets.
    try{
      var prev = document.activeElement;
      if(prev && prev !== document.body && !(prev.closest && prev.closest('.sheet'))){
        sheetFocusBack = prev;
        sheetFocusBackKey = focusKeyOf(prev);
      }
    }catch(e){}
    if(!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
    try{ el.focus({ preventScroll: true }); }catch(e){}
    translateNow(el);
    if(!(opts && opts.noHistory)) pushSheetHistory(el.id || 'sheet');
  }
  function closeSheet(fromPop){
    scrim.classList.remove('on');
    var all = document.querySelectorAll('.sheet');
    var wasOpen = false;
    var appEl0 = document.getElementById('app');
    if(appEl0){ appEl0.inert = false; appEl0.removeAttribute('aria-hidden'); }
    var fabEl0 = document.getElementById('botFab');
    if(fabEl0){ fabEl0.inert = false; fabEl0.removeAttribute('aria-hidden'); }
    var updEl0 = document.getElementById('upd');
    if(updEl0){ updEl0.inert = false; updEl0.removeAttribute('aria-hidden'); }
    var wasId = null;
    for(var i = 0; i < all.length; i++){
      if(all[i].classList.contains('on')){ wasOpen = true; wasId = all[i].id; }
      all[i].classList.remove('on');
      all[i].setAttribute('aria-hidden', 'true');
      all[i].inert = true;
    }
    // v18 (I9): the dirty flag belongs to the form, not to the closing of a
    // sheet. requestClose() opens #shConfirm, and answering «رجوع» closed that
    // sheet through this function — which cleaned the form the question was
    // protecting. openSheet() resets it when a sheet opens instead.
    if(wasOpen && !fromPop){
      unlockScroll();
      var top = histTop();
      if(top && top.kind === 'sheet'){
        if(topIsOurs()) popOwnHistory();
        else { histStack.pop(); histDepth = histStack.length; }
      }
    }else if(wasOpen) unlockScroll();
    // UI-6: refresh FIRST, then restore focus — the refresh replaces the
    // element focus was returning to, so restoring before it landed on a
    // detached node and then on <body>. A replaced trigger is found again
    // by its focus key.
    if(pendingRemoteRefresh){ pendingRemoteRefresh = false; refreshScreen(); }
    else if(wasId === 'shLessons' || wasId === 'shExams' || wasId === 'shReviews') refreshScreen();   // L06
    var back = sheetFocusBack, backKey = sheetFocusBackKey;
    sheetFocusBack = null; sheetFocusBackKey = null;
    if(back && !(document.contains && document.contains(back)) && backKey){
      try{ back = document.querySelector(backKey); }catch(e){ back = null; }
    }
    if(back && back.focus && document.contains(back)){
      try{ back.focus({ preventScroll: true }); }catch(e){ try{ back.focus(); }catch(e2){} }
    }
  }
  // The Android back button: a sheet first, then a sub-screen, then the app.
  // Without this, back on a sheet exited the whole app, which is the most
  // common complaint about a web app installed on a home screen.
  window.addEventListener('popstate', function(e){
    var st = e && e.state;
    var gen = st && typeof st.gen === 'number' ? st.gen : 0;
    var landedId = st && st.mzk ? st.mzk : null;
    // The user pressed Back before our deferred self-traversal fired: that
    // press IS the traversal for one pending pop. Consume it, don't pop twice.
    if(pendingPop && gen === pendingPop.expect){
      pendingPop.count--;
      curGen = gen;
      if(pendingPop.count <= 0){ clearTimeout(pendingPop.timer); pendingPop = null; }
      else{
        pendingPop.expect = histStack.length ? histStack[histStack.length - 1].gen : 0;
        clearTimeout(pendingPop.timer);
        pendingPop.timer = setTimeout(flushPendingPop, 0);
      }
      return;
    }
    // Our own history.go(): the landed gen matches the expectation and the
    // UI was already painted by whoever closed the layer.
    if(selfPopGens.indexOf(gen) >= 0){
      selfPopGens.splice(selfPopGens.indexOf(gen), 1);
      curGen = gen;
      return;
    }
    if(popSelf){ popSelf = false; curGen = gen; return; }
    var forward = gen > curGen;
    var prevGen = curGen;
    curGen = gen;
    // Reconcile the stack with where the browser actually landed.
    var idx = -1;
    for(var i = histStack.length - 1; i >= 0; i--){
      if(histStack[i].gen === gen){ idx = i; break; }
    }
    if(idx >= 0) histStack.length = idx + 1;
    else if(forward && landedId)
      histStack.push({ id: landedId, gen: gen, kind: histKind(landedId) });
    else histStack = histStack.filter(function(en){ return en.gen < gen; });
    histDepth = histStack.length;
    if(forward){
      // UI-2: Forward restores what Back left instead of desyncing.
      if(landedId && histKind(landedId) === 'screen'){ paintScreenById(landedId); return; }
      if(landedId && forwardSheet && forwardSheet.gen === gen){
        var sh = document.getElementById(forwardSheet.id);
        forwardSheet = null;
        if(sh){ openSheet(sh, { noHistory: true }); return; }
      }
      // A forward entry for a sheet closed in-app: step back off it so the
      // next Back is not a dead press.
      if(landedId){
        histStack.pop(); histDepth = histStack.length;
        selfPopGens.push(prevGen);
        try{ history.back(); }catch(err){}
      }
      return;
    }
    var open = document.querySelector('.sheet.on');
    if(open){
      // U06: Back must not bypass the discard question. Re-push the
      // sheet entry and ask; «سيبه» closes through the normal path.
      if(sheetDirty && open.id !== 'shConfirm'){
        pushSheetHistory(open.id || 'sheet');
        requestClose();
        return;
      }
      if(open.id === 'shConfirm' && cfOnNo){
        var noFn2 = cfOnNo;
        cfOnYes = null; cfOnNo = null; cfOnAlt = null; cfGen++;
        closeSheet(true);
        try{ noFn2(); }catch(err){}
        return;
      }
      forwardSheet = { id: open.id, gen: prevGen };
      closeSheet(true); return;
    }
    paintScreenById(landedId);
  });

  // Any typing inside an open sheet marks it dirty; the flag drives the
  // "تسيبه من غير ما تحفظ؟" confirm above.
  // UI-5: dirty means "unsaved form state a dismiss would throw away".
  // Sheets whose controls apply immediately (shot size, bot, reviews list,
  // exams list) are never dirty; typed-but-unsent bot text is kept in the
  // sheet, not discarded, so it does not prompt either. Note chips, exam
  // subject picks, target presets and the exam-restart toggle ARE unsaved
  // choices and now mark dirty like every other pick.
  var APPLIED_SHEETS = { shShot: 1, shBot: 1, shReviews: 1, shExams: 1 };
  document.addEventListener('input', function(e){
    if(!e || !e.target) return;
    var sh = e.target.closest ? e.target.closest('.sheet.on') : null;
    if(sh && !APPLIED_SHEETS[sh.id]) sheetDirty = true;
  }, true);
  document.addEventListener('click', function(e){
    if(!e || !e.target || !e.target.closest) return;
    var pick = e.target.closest('[data-pick],[data-lpick],[data-col],[data-chip],[data-exam-sid],[data-t],#examRestart,.seg button,.sw');
    if(!pick) return;
    var sh2 = pick.closest('.sheet.on');
    if(sh2 && !APPLIED_SHEETS[sh2.id]) sheetDirty = true;   // U05 + UI-5
  }, true);
  // Tab and Shift+Tab stay inside the open sheet; focus that escaped the sheet
  // is pulled back to its first control.
  document.addEventListener('keydown', function(e){
    if(e.key !== 'Tab') return;
    var open = null, all = document.querySelectorAll('.sheet');
    for(var i = 0; i < all.length; i++){ if(all[i].classList.contains('on')){ open = all[i]; break; } }
    if(!open) return;
    var f = sheetFocusablesWithToast(open);
    if(!f.length){ e.preventDefault(); return; }
    var first = f[0], last = f[f.length - 1], cur = document.activeElement;
    if(cur === open || (!open.contains(cur) && cur !== undoBtn)){ e.preventDefault(); (e.shiftKey ? last : first).focus(); return; }
    if(e.shiftKey && cur === first){ e.preventDefault(); last.focus(); return; }
    if(!e.shiftKey && cur === last){ e.preventDefault(); first.focus(); }
  });
  // UI-11: chart bars, heat cells and ring rows are ONE Tab stop each
  // (roving tabindex); arrows move inside the widget. RTL: ArrowLeft moves
  // to the next item in reading order, ArrowRight back.
  document.addEventListener('keydown', function(e){
    if(e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
    var t = e.target && e.target.closest ? e.target.closest('[data-bar],[data-hour],[data-ring-sid]') : null;
    if(!t) return;
    var sel = t.hasAttribute('data-bar') ? '[data-bar]' : (t.hasAttribute('data-hour') ? '[data-hour]' : '[data-ring-sid]');
    var list = app.querySelectorAll(sel), idx = -1;
    for(var i = 0; i < list.length; i++) if(list[i] === t) idx = i;
    if(idx < 0 || list.length < 2) return;
    var next = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1
      : idx + (e.key === 'ArrowLeft' ? 1 : -1);
    if(next < 0 || next >= list.length) return;
    e.preventDefault();
    for(var j = 0; j < list.length; j++) list[j].setAttribute('tabindex', j === next ? '0' : '-1');
    list[next].focus();
  });
  scrim.addEventListener('click', requestClose);
  document.addEventListener('keydown', function(e){
    if(e.key !== 'Escape') return;
    // D01: Escape over the discard question answered it with silence — it closed
    // the confirm sheet and the form under it, throwing away what was typed.
    // It takes the «رجوع» branch now, the same as the button.
    var cf = document.getElementById('shConfirm');
    if(cf && cf.classList.contains('on') && cfOnNo){
      var noFn = cfOnNo;
      cfOnYes = null; cfOnNo = null; cfOnAlt = null;
      closeSheet();
      try{ noFn(); }catch(err){}
      return;
    }
    requestClose();
  });
  // v21: the card sheet. The size buttons re-render the preview; save and share
  // both go through the same blob so the two paths can never disagree.
  (function(){
    var sizes = document.getElementById('shotSizes');
    if(sizes){
      var btns = sizes.querySelectorAll('[data-shot]');
      for(var i = 0; i < btns.length; i++){
        btns[i].addEventListener('click', function(e){
          shotSize = e.currentTarget.getAttribute('data-shot') === 'square' ? 'square' : 'story';
          for(var j = 0; j < btns.length; j++){
            btns[j].classList.toggle('on', btns[j] === e.currentTarget);
            btns[j].setAttribute('aria-pressed', btns[j] === e.currentTarget ? 'true' : 'false');
          }
          refreshShotPreview();
        });
      }
    }
    var sv = document.getElementById('shotSave');
    if(sv) sv.addEventListener('click', saveShot);
    var sh = document.getElementById('shotShare');
    if(sh) sh.addEventListener('click', shareShot);
  })();

  var closeBtns = document.querySelectorAll('[data-close]');
  for(var cb = 0; cb < closeBtns.length; cb++) closeBtns[cb].addEventListener('click', requestClose);

  // Swipe a sheet down to dismiss it: the drag only starts from the handle or
  // the header, and only while the sheet is scrolled to its top, so scrolling
  // a long sheet still works. Past 75px it closes, short of that it snaps back.
  (function(){
    var sheets = document.querySelectorAll('.sheet');
    for(var i = 0; i < sheets.length; i++) swipeSheet(sheets[i]);
    function swipeSheet(sheet){
      var sy = 0, dy = 0, drag = false;
      sheet.addEventListener('touchstart', function(e){
        if(!sheet.classList.contains('on') || !e.touches || e.touches.length !== 1) return;
        if(sheet.scrollTop > 0) return;
        var t = e.touches[0], rect = sheet.getBoundingClientRect();
        var head = sheet.querySelector('.top');
        var limit = head ? head.getBoundingClientRect().bottom + 10 : rect.top + 60;
        if(t.clientY > limit) return;
        drag = true; sy = t.clientY; dy = 0;
        sheet.style.transition = 'none';
      }, { passive: true });
      sheet.addEventListener('touchmove', function(e){
        if(!drag || !e.touches || !e.touches.length) return;
        var d = e.touches[0].clientY - sy;
        if(d < 0) d = 0;
        dy = d;
        if(e.cancelable) e.preventDefault();
        sheet.style.transform = 'translateY(' + d + 'px)';
      }, { passive: false });
      function endSwipe(){
        if(!drag) return;
        drag = false;
        sheet.style.transition = '';
        sheet.style.transform = '';
        if(dy > 75) requestClose();
        dy = 0;
      }
      sheet.addEventListener('touchend', endSwipe);
      sheet.addEventListener('touchcancel', endSwipe);
    }
  })();


  /* ---------- F3: «مراجعات النهاردة» surfacing ----------
     A quiet card only when the queue is non-empty; empty means no card at
     all. No nav badges, no notifications, no guilt copy. Membership and
     order come from reviewQueue(); the tick never recomputes it — the
     card is built on render, and the existing midnight repaint (tick
     day-change + the 30s day watcher, both sheet-guarded) brings a
     tomorrow-due lesson in after midnight without yanking an open sheet. */
  function reviewRowHtml(item){
    var l = item.lesson, sub = item.sub;
    function btn(act, label){
      return '<button type="button" data-rev-act="' + act + '" data-rev-id="' + esc(l.id) +
        '" data-rev-key="' + act + ':' + esc(l.id) + '" aria-label="' + label + ': ' + esc(l.title) +
        '">' + label + '</button>';
    }
    return '<div class="revRow"><div class="revTop">' +
      '<span class="dot" style="background:' + subjectColor(state, l.sid) + '"></span>' +
      '<span class="revTitle">' + raw(esc(l.title)) + '</span>' +
      '<span class="revMeta">' + raw(esc(sub.name)) + ' · ' + reviewDueLabel(item) + '</span></div>' +
      '<div class="revActs" role="group" aria-label="مراجعة درس ' + esc(l.title) + '">' +
      btn('start', 'ابدأ مراجعة') + btn('done', 'عملتها') +
      btn('snooze', 'أجّل لبكرة') + btn('skip', 'تخطّي') +
      '</div></div>';
  }
  function reviewsCardHtml(st, now){
    var q = reviewQueue(st, now);
    if(!q.length) return '';
    var shown = q.slice(0, 5), html = '<section class="card revCard" aria-label="مراجعات النهاردة">' +
      '<h2 class="cardTitle">مراجعات النهاردة · ' + q.length + '</h2>';
    for(var i = 0; i < shown.length; i++) html += reviewRowHtml(shown[i]);
    if(q.length > shown.length)
      html += '<button class="bigBtn" type="button" id="btnAllReviews">و' + (q.length - shown.length) + ' كمان</button>';
    return html + '</section>';
  }
  function bindReviewRows(box){
    if(!box) return;
    var btns = box.querySelectorAll('[data-rev-act]');
    for(var i = 0; i < btns.length; i++){
      btns[i].addEventListener('click', function(e){
        applyReviewAction(e.currentTarget.getAttribute('data-rev-id'),
          e.currentTarget.getAttribute('data-rev-act'));
      });
    }
  }
  var sheetReviews = document.getElementById('shReviews');
  function renderReviews(){
    state = load();
    var q = reviewQueue(state, Date.now());
    var box = document.getElementById('reviewsList');
    if(!box) return;
    document.getElementById('reviewsTitle').textContent =
      q.length ? 'مراجعات النهاردة · ' + q.length : 'مراجعات النهاردة';
    box.innerHTML = q.length ? q.map(reviewRowHtml).join('')
      : L('<div class="empty">مفيش مراجعات مستحقة النهاردة.</div>');
    bindReviewRows(box);
  }
  function openReviews(){
    renderReviews();
    if(sheetReviews) openSheet(sheetReviews);
  }
  // F3: the queue row actions. «عملتها» and «تخطّي» advance through the
  // same reviewAdvance() a session uses (skip without revLast — no review
  // happened); every one of them is undoable to the exact previous fields.
  function applyReviewAction(lid, act){
    if(refuseNewer()) return;
    state = load();
    var l = lessonById(state, lid);
    if(!l){ showToast('الدرس ده مش موجود'); return; }
    // LE-2: the reviews card renders while a review timer runs. A manual
    // «عملتها»/«تخطّي»/«أجّل» here advanced the ladder now AND again when
    // the timer stopped (or the snooze was overwritten by the stop). The
    // running session owns this review until it closes.
    if(act !== 'start' && state.active && state.active.type === 'study' &&
       state.active.lid === lid){
      showToast('المراجعة شغالة دلوقتي — وقّف الجلسة الأول');
      return;
    }
    if(act === 'start'){
      if(sheetOpen()) closeSheet();
      startReview(l.sid, l.id);
      return;
    }
    var prev = revPrevOf(l), now = Date.now(), msg = null;
    if(act === 'done') msg = reviewAdvance(l, now, true);
    else if(act === 'skip'){
      msg = reviewAdvance(l, now, false);
      if(msg) msg = msg.replace('اتسجلت المراجعة', 'اتخطت المراجعة');
    }
    else if(act === 'snooze') msg = reviewSnooze(l, now);
    if(!msg) return;
    bumpDirty();
    save(state);
    lastAction = { kind: 'undo-review', lid: l.id, prev: prev };
    if(sheetReviews && sheetReviews.classList.contains('on')){
      renderReviews();
      var first = document.querySelector('#reviewsList [data-rev-act]') ||
        document.querySelector('#shReviews [data-close]');
      if(first && first.focus) first.focus();
    }else refreshScreen();
    showToast(msg, true);
  }

  /* ---------- F2: lessons per subject ---------- */
  var sheetLessons = document.getElementById('shLessons');
  var lessonsSid = null, lessonEditId = null;
  var LESSON_STATUS = [
    ['todo', 'لسه'], ['doing', 'بذاكره'], ['done', 'خلص'], ['review', 'محتاج مراجعة']
  ];
  function lessonStatusLabel(st){
    for(var i = 0; i < LESSON_STATUS.length; i++) if(LESSON_STATUS[i][0] === st) return LESSON_STATUS[i][1];
    return 'لسه';
  }
  function lessonsErr(msg, fieldId){
    var el = document.getElementById('lessonsErr');
    if(el) setAr(el, msg || '');
    var ids = ['lessonAdd', 'lessonBulk'];
    for(var i = 0; i < ids.length; i++){
      var f = document.getElementById(ids[i]);
      if(!f) continue;
      if(ids[i] === fieldId) f.setAttribute('aria-invalid', 'true');
      else f.removeAttribute('aria-invalid');
    }
    if(fieldId){ var t = document.getElementById(fieldId); if(t) t.focus(); }
  }
  function lessonsAnnounce(msg){
    var el = document.getElementById('lessonsLive');
    if(el) setAr(el, msg);
  }
  function nextLessonOrd(st, sid){
    var list = lessonsOf(st, sid);
    return list.length ? list[list.length - 1].ord + 1024 : 1024;
  }
  function makeLesson(st, sid, title){
    var now = Date.now();
    return { id: uid(), sid: sid, title: title, status: 'todo',
      ord: nextLessonOrd(st, sid), createdAt: now, upd: STORAGE.updNow(), doneAt: null,
      revStep: 0, revDue: null, revDueDay: null, revLast: null };   // F3: no ladder until it is done
  }
  function openLessons(sid){
    state = load();
    var sub = subjectById(state, sid);
    if(!sub || sid === OLD_SID){ showToast('المادة دي ملهاش دروس'); return; }
    if(sub.archived){ showToast('المادة مؤرشفة — رجّعها الأول عشان تشوف دروسها'); return; }
    lessonsSid = sid;
    lessonEditId = null;
    lessonsErr('');
    document.getElementById('lessonAdd').value = '';
    document.getElementById('lessonBulk').value = '';
    renderLessons();
    openSheet(sheetLessons);
  }
  function renderLessons(focusSel){
    state = load();
    var sub = subjectById(state, lessonsSid);
    if(!sub) return;
    document.getElementById('lessonsTitle').textContent = 'دروس ' + sub.name;
    var prog = lessonProgress(state, lessonsSid);
    var progEl = document.getElementById('lessonsProg');
    if(!prog.total) setAr(progEl, 'لسه مفيش دروس للمادة دي');
    else setAr(progEl, 'خلصت ' + prog.done + ' من ' + prog.total +
      (prog.review ? ' · ' + (prog.review === 1 ? '1 محتاج مراجعة' : prog.review + ' محتاجين مراجعة') : ''));
    var list = lessonsOf(state, lessonsSid);
    var box = document.getElementById('lessonsList');
    if(!list.length){
      box.innerHTML = L('<div class="empty">لسه مفيش دروس للمادة دي. ضيف أول درس من تحت.</div>');
    }else{
      box.innerHTML = list.map(function(l, idx){
        var head;
        if(lessonEditId === l.id){
          head = '<div class="lTop"><input class="lessonEditIn" id="lessonEditIn" type="text" maxlength="60" value="' +
            esc(l.title) + '" aria-label="اسم الدرس" aria-describedby="lessonsErr">' +
            '<button type="button" data-les-save="' + esc(l.id) + '">حفظ</button>' +
            '<button type="button" data-les-cancel="1">إلغاء</button></div>';
        }else{
          head = '<div class="lTop"><span class="dot" style="background:' + subjectColor(state, l.sid) +
            '"></span><span class="lTitle">' + raw(esc(l.title)) + '</span></div>';
        }
        var status = '<div class="lStatus" role="group" aria-label="حالة الدرس: ' + esc(l.title) + '">' +
          LESSON_STATUS.map(function(pair){
            return '<button type="button" data-les-status="' + pair[0] + '" data-les-id="' + esc(l.id) +
              '" aria-pressed="' + (l.status === pair[0] ? 'true' : 'false') + '"' +
              (l.status === pair[0] ? ' class="on"' : '') + '>' + pair[1] + '</button>';
          }).join('') + '</div>';
        var revLine = lessonReviewLine(l, Date.now());   // F3: next review, plainly, where it belongs
        var revHtml = revLine ? '<div class="lRev">' + revLine + '</div>' : '';
        var acts = '<div class="lActs">' +
          '<button type="button" data-les-start="' + esc(l.id) + '" aria-label="ابدأ درس ' + esc(l.title) + '">ابدأ</button>' +
          '<button type="button" data-les-edit="' + esc(l.id) + '" aria-label="تعديل درس ' + esc(l.title) + '">تعديل</button>' +
          '<button type="button" data-les-up="' + esc(l.id) + '" aria-label="نقل لفوق: ' + esc(l.title) + '"' +
            (idx === 0 ? ' disabled' : '') + '>نقل لفوق</button>' +
          '<button type="button" data-les-down="' + esc(l.id) + '" aria-label="نقل لتحت: ' + esc(l.title) + '"' +
            (idx === list.length - 1 ? ' disabled' : '') + '>نقل لتحت</button>' +
          '<button type="button" class="danger" data-les-del="' + esc(l.id) + '" aria-label="مسح درس ' + esc(l.title) + '">مسح</button>' +
          '</div>';
        return '<div class="lessonRow">' + head + revHtml + status + acts + '</div>';
      }).join('');
    }
    bindLessons(box);
    if(focusSel){
      var f = box.querySelector(focusSel) || document.querySelector(focusSel);
      if(f && f.disabled){
        // L11: at the end of the list the move button disables; focus
        // the opposite move button of the same row instead of body.
        var row = f.closest ? f.closest('.lessonRow') : null;
        f = row ? row.querySelector('[data-les-up]:not([disabled]),[data-les-down]:not([disabled])') : null;
      }
      if(f && f.focus) f.focus();
    }
  }
  function deleteLesson(id){
    if(refuseNewer()) return;
    state = load();
    var l = lessonById(state, id);
    if(!l) return;
    // LE-2: subject delete refuses while its timer runs; lesson delete
    // did not, leaving a dangling lid whose review could never advance
    // (even after undo, the close had already passed). Same refusal.
    if(state.active && state.active.type === 'study' && state.active.lid === id){
      showToast('جلسة الدرس ده شغالة دلوقتي — وقّفها الأول');
      return;
    }
    var sid0 = lessonsSid;
    // LE-13: cancelling returns to the lessons sheet as it was — typed
    // add/bulk text and an open inline rename survive. openLessons()
    // clears all three, so it is not the way back from a cancel.
    var editIn = document.getElementById('lessonEditIn');
    var typedRename = (lessonEditId && editIn) ? editIn.value : null;
    function backToLessons(){
      lessonsSid = sid0;
      renderLessons();
      if(typedRename !== null){
        var inp = document.getElementById('lessonEditIn');
        if(inp) inp.value = typedRename;
      }
      if(sheetLessons) openSheet(sheetLessons);
    }
    askConfirm({
      title: 'مسح الدرس',
      body: 'هيتشال درس «' + l.title + '». الجلسات اللي اتذاكرت عليه هتفضل موجودة.',
      yes: 'امسح',
      onYes: function(){
        safetyGate('delete-lesson', function(){
          state = load();
          var cur = lessonById(state, id);
          if(!cur){ showToast('الدرس ده مش موجود'); return; }
          if(state.active && state.active.type === 'study' && state.active.lid === id){
            showToast('جلسة الدرس ده شغالة دلوقتي — وقّفها الأول');
            backToLessons();
            return;
          }
          var rec = JSON.parse(JSON.stringify(cur));
          markGone(id);
          state.lessons = (state.lessons || []).filter(function(x){ return x.id !== id; });
          if(lessonEditId === id) lessonEditId = null;
          bumpDirty();
          save(state);
          lastAction = { kind: 'restore-lesson', rec: rec, sid: sid0 };
          closeSheet();
          refreshScreen();
          showToast('اتمسح الدرس', true);
        }, backToLessons);
      },
      onNo: backToLessons
    });
  }
  function bindLessons(box){
    function on(sel, fn){
      var btns = box.querySelectorAll(sel);
      for(var i = 0; i < btns.length; i++) btns[i].addEventListener('click', fn);
    }
    on('[data-les-status]', function(e){
      if(refuseNewer()) return;
      var id = e.currentTarget.getAttribute('data-les-id');
      var st = e.currentTarget.getAttribute('data-les-status');
      state = load();
      var l = lessonById(state, id);
      if(!l || l.status === st) return;
      // LE-2: same family — a status change while this lesson's timer
      // runs fights the close path over the ladder. Refuse until it stops.
      if(state.active && state.active.type === 'study' && state.active.lid === id){
        showToast('جلسة الدرس ده شغالة دلوقتي — وقّفها الأول');
        return;
      }
      // F2/F3: doneAt and the review ladder move together through one
      // door — entering done schedules/resumes, leaving it pauses.
      setLessonStatus(l, st, Date.now());
      l.upd = STORAGE.updNow();
      bumpDirty();
      save(state);
      lessonsAnnounce('درس «' + l.title + '» بقى ' + lessonStatusLabel(st));
      renderLessons('[data-les-id="' + id + '"][data-les-status="' + st + '"]');
    });
    on('[data-les-start]', function(e){
      var id = e.currentTarget.getAttribute('data-les-start');
      closeSheet();
      startSubject(lessonsSid, id);
    });
    on('[data-les-edit]', function(e){
      lessonEditId = e.currentTarget.getAttribute('data-les-edit');
      lessonsErr('');
      renderLessons('#lessonEditIn');
      var inp = document.getElementById('lessonEditIn');
      if(inp) inp.select();
    });
    on('[data-les-cancel]', function(){
      var id = lessonEditId;
      lessonEditId = null;
      lessonsErr('');
      renderLessons('[data-les-edit="' + id + '"]');
    });
    on('[data-les-save]', function(e){
      if(refuseNewer()) return;
      var id = e.currentTarget.getAttribute('data-les-save');
      var inp = document.getElementById('lessonEditIn');
      var title = String((inp && inp.value) || '').trim().slice(0, 60);
      if(!title){
        lessonsErr('اكتب اسم الدرس.', null);
        if(inp){ inp.setAttribute('aria-invalid', 'true'); inp.focus(); }
        return;
      }
      state = load();
      var l = lessonById(state, id);
      if(!l) return;
      // LE-12: an unchanged rename is a no-op — no dirty bump, no upd
      // stamp for a concurrent tab's real edit to lose against.
      if(l.title !== title){
        bumpDirty();
        l.title = title;
        l.upd = STORAGE.updNow();
      }
      lessonEditId = null;
      lessonsErr('');
      save(state);
      renderLessons('[data-les-edit="' + id + '"]');
    });
    function move(id, dir){
      if(refuseNewer()) return;
      state = load();
      var list = lessonsOf(state, lessonsSid), idx = -1, i;
      for(i = 0; i < list.length; i++) if(list[i].id === id) idx = i;
      var j = idx + dir;
      if(idx < 0 || j < 0 || j >= list.length) return;
      var a = list[idx], b = list[j];
      // LE-12: only the moved lesson is re-stamped. The old swap stamped
      // both rows, and a spacing renormalise stamped EVERY lesson of the
      // subject — a concurrent edit to any of them in another tab lost
      // the merge against this tab's stale copy. The moved lesson takes
      // the midpoint past its neighbour; renormalising is the last
      // resort when the gap has halved away, and even then only rows
      // whose ord actually changes are stamped.
      var lo, hi;
      if(dir > 0){ lo = b.ord; hi = (j + 1 < list.length) ? list[j + 1].ord : b.ord + 2048; }
      else{ hi = b.ord; lo = (j - 1 >= 0) ? list[j - 1].ord : b.ord - 2048; }
      if(hi - lo < 1e-9){
        for(i = 0; i < list.length; i++){
          var newOrd = (i + 1) * 1024;
          if(list[i].ord !== newOrd){ list[i].ord = newOrd; list[i].upd = STORAGE.updNow(); }
        }
        lo = dir > 0 ? b.ord : ((j - 1 >= 0) ? list[j - 1].ord : b.ord - 2048);
        hi = dir > 0 ? ((j + 1 < list.length) ? list[j + 1].ord : b.ord + 2048) : b.ord;
      }
      a.ord = (lo + hi) / 2;
      a.upd = STORAGE.updNow();
      bumpDirty();
      save(state);
      lessonsAnnounce('اتنقل درس «' + a.title + '» ' + (dir < 0 ? 'لفوق' : 'لتحت'));
      renderLessons('[data-les-' + (dir < 0 ? 'up' : 'down') + '="' + id + '"]');
    }
    on('[data-les-up]', function(e){ move(e.currentTarget.getAttribute('data-les-up'), -1); });
    on('[data-les-down]', function(e){ move(e.currentTarget.getAttribute('data-les-down'), 1); });
    on('[data-les-del]', function(e){ deleteLesson(e.currentTarget.getAttribute('data-les-del')); });
  }
  function addLessonFromField(){
    if(refuseNewer()) return;
    var inp = document.getElementById('lessonAdd');
    var title = String(inp.value || '').trim().slice(0, 60);
    if(!title){ lessonsErr('اكتب اسم الدرس الأول.', 'lessonAdd'); return; }
    state = load();
    if(!state.lessons) state.lessons = [];
    if(state.lessons.length >= 2000 || lessonsOf(state, lessonsSid).length >= 500){
      lessonsErr('وصلت للحد الأقصى للدروس.', 'lessonAdd');
      return;
    }
    state.lessons.push(makeLesson(state, lessonsSid, title));
    lessonsErr('');
    bumpDirty();
    save(state);
    inp.value = '';
    // UI-5: the add applied; only text still sitting in the bulk box is unsaved.
    sheetDirty = !!String((document.getElementById('lessonBulk') || {}).value || '').trim();
    renderLessons();
    inp.focus();   // F2: Enter/add keeps focus for the next lesson
    lessonsAnnounce('اتضاف درس «' + title + '»');
  }
  function addLessonsBulk(){
    if(refuseNewer()) return;
    var ta = document.getElementById('lessonBulk');
    var lines = String(ta.value || '').split('\n');
    state = load();
    if(!state.lessons) state.lessons = [];
    // LE-12: counts are disjoint — a line skipped by the cap is not also
    // counted as truncated, and truncation is reported even when nothing
    // was added. Duplicates (against the subject's lessons or earlier
    // lines of the same paste) are still added — titles may legitimately
    // repeat — but they are named, not silent. The whole paste is one
    // undoable action, like a single delete already was.
    var added = 0, skipped = 0, truncated = 0, duplicates = 0, longSkipped = 0, addedIds = [];
    var existing = lessonsOf(state, lessonsSid);
    var subjCount = existing.length;   // L09: once, not per line
    var seenTitles = Object.create(null);
    existing.forEach(function(l){ seenTitles[l.title] = 1; });
    for(var i = 0; i < lines.length; i++){
      var rawTitle = lines[i].trim();
      var title = rawTitle.slice(0, 60);
      if(!title){ continue; }
      if(state.lessons.length >= 2000 || subjCount >= 500){ skipped++; if(rawTitle.length > 60) longSkipped++; continue; }
      if(rawTitle.length > 60) truncated++;
      if(seenTitles[title]) duplicates++;
      seenTitles[title] = 1;
      var nl = makeLesson(state, lessonsSid, title);
      state.lessons.push(nl);
      addedIds.push(nl.id);
      subjCount++;
      added++;
    }
    if(!added){
      lessonsErr(skipped
        ? 'وصلت للحد الأقصى للدروس.' + (longSkipped ? ' وفيه ' + longSkipped + ' عنوان أطول من 60 حرف.' : '')
        : 'اكتب درس في كل سطر الأول.', 'lessonBulk');   // L10
      return;
    }
    lessonsErr('');
    bumpDirty();
    save(state);
    ta.value = '';
    sheetDirty = !!String((document.getElementById('lessonAdd') || {}).value || '').trim();   // UI-5
    renderLessons();
    var msg = 'اتضاف ' + lessonCount(added) + (skipped ? ' واتخطى ' + skipped : '') +
      (truncated ? ' واتقص ' + truncated + ' عنوان طويل' : '') +
      (duplicates ? ' وفيه ' + duplicates + ' عنوان مكرر' : '');
    lessonsAnnounce(msg);
    lastAction = { kind: 'bulk-lessons', ids: addedIds };
    showToast(msg, true);
  }
  (function(){
    var addBtn = document.getElementById('lessonAddBtn');
    if(addBtn) addBtn.addEventListener('click', addLessonFromField);
    var addInp = document.getElementById('lessonAdd');
    if(addInp) addInp.addEventListener('keydown', function(e){
      if(e.key === 'Enter'){ e.preventDefault(); addLessonFromField(); }
    });
    var bulkBtn = document.getElementById('lessonBulkBtn');
    if(bulkBtn) bulkBtn.addEventListener('click', addLessonsBulk);
    var subjBtn = document.getElementById('subjLessons');
    if(subjBtn) subjBtn.addEventListener('click', function(){
      if(!subjEditId) return;
      // F2: never silently drop unsaved subject edits to open lessons.
      if(sheetDirty){ showToast('احفظ تعديلات المادة الأول'); return; }
      openLessons(subjEditId);
    });
  })();

  /* ---------- F1: exams surface ---------- */
  var sheetExams = document.getElementById('shExams');
  var sheetExamEdit = document.getElementById('shExamEdit');
  var examsSid = null;          // subject filter when opened from a subject
  var examEditId = null, examPickSid = null, examRestartPlan = false;
  function examsErr(msg, fieldId){
    var el = document.getElementById('examErr');
    if(el) setAr(el, msg || '');
    var ids = ['examDate', 'examTitle', 'examTarget'];
    for(var i = 0; i < ids.length; i++){
      var f = document.getElementById(ids[i]);
      if(!f) continue;
      if(ids[i] === fieldId) f.setAttribute('aria-invalid', 'true');
      else f.removeAttribute('aria-invalid');
    }
    if(fieldId){ var t = document.getElementById(fieldId); if(t) t.focus(); }
  }
  function examRowHtml(item, now, past){
    var e = item.exam, sub = item.sub;
    var plan = examPlan(state, e, now);
    var line = past
      ? ('عدّى من ' + dayCount(-item.daysLeft) +
         (e.targetMins ? ' · ذاكرت ' + fmtDur(plan.studiedMins * 60000) + ' من ' + fmtDur(e.targetMins * 60000) : ''))
      : examPlanLine(plan);
    var name = raw(esc(sub.name)) + (e.title ? ' · ' + raw(esc(e.title)) : '');
    return '<div class="examRow"><div class="eTop">' +
      '<span class="dot" style="background:' + subjectColor(state, e.sid) + '"></span>' +
      '<span class="eTitle">' + name + '</span>' +
      '<span class="eWhen">' + (past ? fmtDayShort(e.date) : examCountdownLabel(item.daysLeft)) + '</span></div>' +
      '<div class="eMeta">' + fmtDayLong(e.date) + (line ? ' · ' + line : '') + '</div>' +
      '<div class="eActs">' +
      '<button type="button" data-exam-edit="' + esc(e.id) + '" aria-label="تعديل امتحان ' + esc(sub.name) + '">تعديل</button>' +
      '<button type="button" class="danger" data-exam-del="' + esc(e.id) + '" aria-label="مسح امتحان ' + esc(sub.name) + '">مسح</button>' +
      '</div></div>';
  }
  function renderExams(){
    state = load();
    var now = Date.now();
    var sub = examsSid ? subjectById(state, examsSid) : null;
    document.getElementById('examsTitle').textContent =
      sub ? 'امتحانات ' + sub.name : 'الامتحانات';
    var up = upcomingExams(state, now, examsSid);
    var past = pastExams(state, now, examsSid);
    var html = '';
    if(!up.length && !past.length)
      html = '<div class="empty">لسه مسجلتش امتحانات. ضيف أول امتحان من تحت.</div>';
    else if(!up.length)
      html = '<div class="empty">مفيش امتحانات جاية متسجلة.</div>';
    else html = up.map(function(item){ return examRowHtml(item, now, false); }).join('');
    if(past.length){
      html += '<details class="examPast"><summary>امتحانات عدّت · ' + past.length + '</summary>' +
        past.map(function(item){ return examRowHtml(item, now, true); }).join('') + '</details>';
    }
    var box = document.getElementById('examsList');
    box.innerHTML = L(html);
    bindExams(box);
    // UI-10: examsLive existed but was never written.
    var elive = document.getElementById('examsLive');
    if(elive) elive.textContent = up.length
      ? 'الامتحانات الجاية: ' + up.length + '، أقرب واحد بعد ' + up[0].daysLeft + ' يوم'
      : 'مفيش امتحانات جاية متسجلة';
  }
  function bindExams(box){
    function on(sel, fn){
      var btns = box.querySelectorAll(sel);
      for(var i = 0; i < btns.length; i++) btns[i].addEventListener('click', fn);
    }
    on('[data-exam-edit]', function(e){ openExamEdit(e.currentTarget.getAttribute('data-exam-edit')); });
    on('[data-exam-del]', function(e){ deleteExam(e.currentTarget.getAttribute('data-exam-del')); });
  }
  // F1: reachable from home (all subjects) and from the subject sheet
  // (that subject only, archived included when asked by name).
  function openExams(sid){
    state = load();
    if(sid){
      var sub = subjectById(state, sid);
      if(!sub || sid === OLD_SID){ showToast('المادة دي ملهاش امتحانات'); return; }
    }
    examsSid = sid || null;
    renderExams();
    if(sheetExams) openSheet(sheetExams);
  }
  function paintExamPicks(){
    var box = document.getElementById('examSubj');
    if(!box) return;
    var live = state.subjects.filter(function(x){ return !x.archived && x.id !== OLD_SID; });
    // Editing an archived subject's exam keeps its subject pickable.
    if(examPickSid && !live.some(function(x){ return x.id === examPickSid; })){
      var cur = subjectById(state, examPickSid);
      if(cur && cur.id !== OLD_SID) live = live.concat([cur]);
    }
    box.innerHTML = live.length ? live.map(function(x){
      var on = x.id === examPickSid;
      return '<button class="pick' + (on ? ' on' : '') + '" type="button" data-exam-sid="' + esc(x.id) +
        '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
        '<span class="dot" style="background:' + subjectColor(state, x.id) + '"></span>' +
        '<span class="nm">' + raw(esc(x.name)) + '</span></button>';
    }).join('') : '<div class="empty">ضيف مادة الأول من شاشة المواد.</div>';
    var btns = box.querySelectorAll('[data-exam-sid]');
    for(var i = 0; i < btns.length; i++){
      btns[i].addEventListener('click', function(e){
        examPickSid = e.currentTarget.getAttribute('data-exam-sid');
        paintExamPicks();
      });
    }
  }
  function openExamEdit(id){
    state = load();
    var e = id ? examById(state, id) : null;
    if(id && !e){ showToast('الامتحان ده مش موجود'); return; }
    examEditId = e ? e.id : null;
    examPickSid = e ? e.sid : (examsSid || null);
    examRestartPlan = false;
    examsErr('');
    setAr(document.getElementById('examEditTitle'), e ? 'تعديل الامتحان' : 'امتحان جديد');
    document.getElementById('examDate').value = e ? dayKey(e.date) : dayKey(addDays(midnight(Date.now()), 7));
    document.getElementById('examTitle').value = e ? (e.title || '') : '';
    document.getElementById('examTarget').value = e && e.targetMins ? String(e.targetMins) : '';
    var restart = document.getElementById('examRestart');
    if(restart){
      restart.classList.toggle('hidden', !e);
      restart.setAttribute('aria-pressed', 'false');
      restart.classList.remove('on');
    }
    var del = document.getElementById('examDel');
    if(del) del.classList.toggle('hidden', !e);
    paintExamPicks();
    if(sheetExamEdit) openSheet(sheetExamEdit);
  }
  function saveExam(confirmedDup){
    if(refuseNewer()) return;
    state = load();
    if(!state.exams) state.exams = [];
    var editing = examEditId ? examById(state, examEditId) : null;
    if(examEditId && !editing){ examsErr('الامتحان ده مش موجود.'); return; }
    var sub = examPickSid ? subjectById(state, examPickSid) : null;
    if(!sub || sub.id === OLD_SID){ examsErr('اختار المادة الأول.'); return; }
    var dateRaw = String(document.getElementById('examDate').value || '').trim();
    var key = validDayKey(dateRaw);
    if(!key){ examsErr('اختار يوم الامتحان.', 'examDate'); return; }
    var date = parseDay(key), today = midnight(Date.now());
    // F1: a past date is refused, unless this exam was already past and
    // only its title/target are being corrected.
    if(date < today && !(editing && editing.date < today && date === editing.date)){
      examsErr('يوم الامتحان عدى خلاص — اختار يوم جاي.', 'examDate');
      return;
    }
    if(date > Date.now() + 5 * 366 * 86400000){
      examsErr('اليوم ده بعيد قوي — اختار يوم أقرب.', 'examDate');
      return;
    }
    var title = String(document.getElementById('examTitle').value || '').trim().slice(0, 60);
    var targetRaw = String(document.getElementById('examTarget').value || '').trim();
    var target = null;
    if(targetRaw){
      var tv = parseInt(targetRaw, 10);
      if(!isFinite(tv) || String(tv) !== targetRaw.replace(/^0+(?=\d)/, '') || tv < 1 || tv > 100000){
        examsErr('الهدف من 1 لـ 100000 دقيقة، أو سيبه فاضي.', 'examTarget');
        return;
      }
      target = tv;
    }
    if(!editing && state.exams.length >= 200){
      examsErr('وصلت للحد الأقصى للامتحانات.');
      return;
    }
    // F1: a duplicate is warned about, never silently doubled and never
    // hard-blocked — the user may really have two exams that day.
    var dup = state.exams.some(function(x){
      return x.id !== examEditId && x.sid === sub.id && x.date === date;   // L07
    });
    if(dup && !confirmedDup){
      askConfirm({
        title: 'امتحان مكرر؟',
        body: 'في امتحان لنفس المادة في نفس اليوم. تضيفه كمان؟',
        yes: 'ضيفه',
        no: 'إلغاء',
        danger: false,
        onYes: function(){ saveExam(true); },
        onNo: function(){
          if(sheetExamEdit) openSheet(sheetExamEdit);
          sheetDirty = true;
        }
      });
      return;
    }
    var now = Date.now();
    if(editing){
      editing.sid = sub.id;
      editing.date = date;
      editing.dateDay = key;   // LE-3: the calendar day travels with the epoch
      editing.title = title;
      editing.targetMins = target;
      // F1: editing keeps the plan window unless the user explicitly
      // restarted it; moving the exam never rewrites studied minutes.
      if(examRestartPlan) editing.planStart = now;
      editing.upd = STORAGE.updNow();
    }else{
      state.exams.push({ id: uid(), sid: sub.id, date: date, dateDay: key, title: title,
        targetMins: target, planStart: now, createdAt: now, upd: STORAGE.updNow() });
    }
    examsErr('');
    bumpDirty();
    save(state);
    examEditId = null;
    renderExams();
    if(sheetExams) openSheet(sheetExams);
    showToast(editing ? 'اتحفظ الامتحان' : 'اتضاف الامتحان');
  }
  function deleteExam(id){
    if(refuseNewer()) return;
    state = load();
    var e = examById(state, id);
    if(!e) return;
    var sub = subjectById(state, e.sid);
    // LE-13: deleting from the edit sheet and cancelling returns to that
    // sheet with its typed fields intact (they are still in the DOM);
    // deleting from the list returns to the list.
    var fromEdit = !!(sheetExamEdit && sheetExamEdit.classList.contains('on') && examEditId === id);
    function backFromExamDelete(){
      if(fromEdit){
        if(sheetExamEdit) openSheet(sheetExamEdit);
        sheetDirty = true;
      }else openExams(examsSid);
    }
    askConfirm({
      title: 'مسح الامتحان',
      body: 'هيتشال امتحان ' + (sub ? sub.name : '') + (e.title ? ' · ' + e.title : '') + ' يوم ' + fmtDayLong(e.date) + '.',
      yes: 'امسح',
      onYes: function(){
        safetyGate('delete-exam', function(){
          state = load();
          var cur = examById(state, id);
          if(!cur){ showToast('الامتحان ده مش موجود'); return; }
          var rec = JSON.parse(JSON.stringify(cur));
          markGone(id);
          state.exams = (state.exams || []).filter(function(x){ return x.id !== id; });
          if(examEditId === id) examEditId = null;
          bumpDirty();
          save(state);
          lastAction = { kind: 'restore-exam', rec: rec };
          closeSheet();
          refreshScreen();
          showToast('اتمسح الامتحان', true);
        }, backFromExamDelete);
      },
      onNo: backFromExamDelete
    });
  }
  // F1: the home card appears only when an exam is within 14 days —
  // soonest one plus «وN كمان» — quiet otherwise. Built on render; the
  // per-second tick never recomputes it, midnight repaint rolls it over.
  function examsCardHtml(st, now){
    var up = upcomingExams(st, now, null).filter(function(x){ return x.daysLeft <= 14; });
    if(!up.length) return '';
    var first = up[0], e = first.exam;
    var line = examPlanLine(examPlan(st, e, now));
    var html = '<section class="card examCard" aria-label="الامتحانات">' +
      '<h2 class="cardTitle">الامتحانات</h2>' +
      '<div class="examRow"><div class="eTop">' +
      '<span class="dot" style="background:' + subjectColor(st, e.sid) + '"></span>' +
      '<span class="eTitle">' + raw(esc(first.sub.name)) +
        (e.title ? ' · ' + raw(esc(e.title)) : '') + '</span>' +
      '<span class="eWhen">' + examCountdownLabel(first.daysLeft) + '</span></div>' +
      '<div class="eMeta">' + fmtDayLong(e.date) + (line ? ' · ' + line : '') + '</div></div>';
    html += '<button class="bigBtn" type="button" id="btnAllExams">' +
      (up.length > 1 ? 'و' + (up.length - 1) + ' كمان' : 'كل الامتحانات') + '</button>';
    return html + '</section>';
  }
  (function(){
    var addBtn = document.getElementById('examAddBtn');
    if(addBtn) addBtn.addEventListener('click', function(){ openExamEdit(null); });
    var saveBtn = document.getElementById('examSave');
    if(saveBtn) saveBtn.addEventListener('click', function(){ saveExam(false); });
    var delBtn = document.getElementById('examDel');
    if(delBtn) delBtn.addEventListener('click', function(){ if(examEditId) deleteExam(examEditId); });
    var restart = document.getElementById('examRestart');
    if(restart) restart.addEventListener('click', function(){
      examRestartPlan = !examRestartPlan;
      restart.setAttribute('aria-pressed', examRestartPlan ? 'true' : 'false');
      restart.classList.toggle('on', examRestartPlan);
    });
    var subjBtn = document.getElementById('subjExams');
    if(subjBtn) subjBtn.addEventListener('click', function(){
      if(!subjEditId) return;
      if(sheetDirty){ showToast('احفظ تعديلات المادة الأول'); return; }
      openExams(subjEditId);
    });
  })();

  /* ---------- subjects ---------- */
  var sheetSubj = document.getElementById('shSubj');
  var subjEditId = null, subjColor = COLORS[0];
  var subjErr = document.getElementById('subjErr');

  function buildSwatches(){
    var box = document.getElementById('swatches');
    box.innerHTML = COLORS.map(function(c){
      var sel = c.toUpperCase() === String(subjColor || '').toUpperCase();
      return '<button class="sw' + (sel ? ' on' : '') + '" type="button" data-col="' + c + '" style="background:' + c + '" aria-label="لون ' + colorName(c) + '" aria-pressed="' + (sel ? 'true' : 'false') + '"></button>';
    }).join('');
    var btns = box.querySelectorAll('[data-col]');
    for(var i = 0; i < btns.length; i++){
      btns[i].addEventListener('click', function(e){
        subjColor = e.currentTarget.getAttribute('data-col');
        var all = box.querySelectorAll('[data-col]');
        for(var j = 0; j < all.length; j++){ var on2 = all[j].getAttribute('data-col') === subjColor; all[j].classList.toggle('on', on2); all[j].setAttribute('aria-pressed', on2 ? 'true' : 'false'); }
      });
    }
  }

  function openSubjectSheet(id){
    state = load();
    if(!state) return;
    subjEditId = id || null;
    setSubjErr('');
    var sub = id ? subjectById(state, id) : null;
    setAr(document.getElementById('subjTitle'), sub ? 'تعديل المادة' : 'مادة جديدة');
    document.getElementById('subjName').value = sub ? sub.name : '';
    document.getElementById('subjGoal').value = sub && sub.goal ? String(sub.goal) : '';
    document.getElementById('subjWeeklyGoal').value = sub && sub.weeklyGoal ? String(sub.weeklyGoal) : '';
    subjColor = sub ? sub.color : COLORS[state.subjects.length % COLORS.length];
    buildSwatches();
    // F2: lessons entry lives in the sheet too; a new/archived/old subject
    // has none to open.
    var lesBtn = document.getElementById('subjLessons');
    if(lesBtn){
      var lesSub = id ? subjectById(state, id) : null;
      var showLes = !!(lesSub && !lesSub.archived && id !== OLD_SID);
      lesBtn.classList.toggle('hidden', !showLes);
      if(showLes){
        var lp = lessonProgress(state, id);
        setAr(lesBtn, lp.total ? 'الدروس · خلصت ' + lp.done + ' من ' + lp.total : 'ضيف دروس المادة');
      }
    }
    // F1: exams entry lives in the sheet too; a new/old subject has none.
    var exBtn = document.getElementById('subjExams');
    if(exBtn){
      var exSub = id ? subjectById(state, id) : null;
      var showEx = !!(exSub && id !== OLD_SID);
      exBtn.classList.toggle('hidden', !showEx);
      if(showEx){
        var nx = nextExamFor(state, id, Date.now());
        setAr(exBtn, nx ? 'الامتحانات · ' + examCountdownLabel(nx.daysLeft) : 'الامتحانات');
      }
    }
    var del = document.getElementById('subjDel');
    if(sub){
      var used = state.sessions.filter(function(x){ return x.sid === sub.id; }).length;
      del.classList.remove('hidden');
      setAr(del, used > 0 ? 'أرشفة المادة (' + used + ' جلسة هتفضل محفوظة)' : 'مسح المادة');
    }else{
      del.classList.add('hidden');
    }
    openSheet(sheetSubj);
    setTimeout(function(){ var n = document.getElementById('subjName'); if(!sub && sheetSubj.classList.contains('on') && n && document.contains(n)) n.focus(); }, prefersReduced() ? 0 : 80);
  }

  function setSubjErr(msg, fieldId){
    setAr(subjErr, msg || '');
    var ids = ['subjName', 'subjGoal', 'subjWeeklyGoal'];
    for(var i = 0; i < ids.length; i++){
      var f = document.getElementById(ids[i]);
      if(!f) continue;
      if(ids[i] === fieldId) f.setAttribute('aria-invalid', 'true');
      else f.removeAttribute('aria-invalid');
    }
    if(fieldId){ var t = document.getElementById(fieldId); if(t) t.focus(); }
  }
  function saveSubject(){
    if(refuseNewer()) return;
    if(refuseNewer()) return;
    state = load();
    if(!state) return;
    var name = String(document.getElementById('subjName').value || '').trim().slice(0, 24);
    if(!name){ setSubjErr('اكتب اسم المادة.', 'subjName'); return; }
    var goalRaw = String(document.getElementById('subjGoal').value || '').trim();
    var goal = null;
    if(goalRaw){
      var g = strictInt(goalRaw);
      if(!isFinite(g) || g <= 0 || g > 1440){ setSubjErr('الهدف اليومي من 1 لـ 1440 دقيقة.', 'subjGoal'); return; }
      goal = g;
    }
    var wGoalRaw = String(document.getElementById('subjWeeklyGoal').value || '').trim();
    var wGoal = null;
    if(wGoalRaw){
      var wgv = strictInt(wGoalRaw);
      if(!isFinite(wgv) || wgv <= 0 || wgv > 10080){ setSubjErr('الهدف الأسبوعي من 1 لـ 10080 دقيقة.', 'subjWeeklyGoal'); return; }
      wGoal = wgv;
    }
    var clash = state.subjects.filter(function(s){
      return s.id !== subjEditId && !s.archived && s.name.trim().toLowerCase() === name.toLowerCase();
    });
    if(clash.length){ setSubjErr('فيه مادة بنفس الاسم.', 'subjName'); return; }

    // U-06: the reader is the boundary and stays strict, so the writer hands it
    // a value it will keep. Same colour, lower case, no substitution later.
    var color = STORAGE.cleanColor(subjColor) || subjColor;
    if(subjEditId){
      if(subjEditId === OLD_SID) return;   // LE-5
      var sub = subjectById(state, subjEditId);
      if(!sub){ setAr(subjErr, 'المادة مش موجودة.'); return; }
      if(sub.name !== name || sub.color !== color || sub.goal !== goal || sub.weeklyGoal !== wGoal) bumpDirty();
      sub.name = name; sub.color = color; sub.goal = goal; sub.weeklyGoal = wGoal;
      sub.upd = STORAGE.updNow();
      save(state);
      closeSheet();
      showToast('اتحفظت المادة');
      refreshScreen();
      return;
    }
    state.subjects.push({ id: uid(), name: name, color: color, goal: goal, weeklyGoal: wGoal, archived: false, upd: STORAGE.updNow() });
    bumpDirty();
    save(state);
    closeSheet();
    showToast('اتضافت ' + name);
    refreshScreen();
  }

  function deleteSubject(){
    if(refuseNewer()) return;
    if(!subjEditId || subjEditId === OLD_SID) return;   // LE-5
    var subId = subjEditId;
    reload().then(function(st){
      if(!st) return;
      var sub = subjectById(st, subId);
      if(!sub) return;
      // A running timer (study or the break tied to it) is still attached to
      // this subject: archiving or deleting it would leave the live card
      // pointing at a subject that no longer exists.
      if(st.active && st.active.sid === sub.id){
        showToast('وقّف الجلسة الشغالة على المادة دي الأول');
        return;
      }
      // v18 (V18-25): the decision counted sessions only, so a subject with
      // breaks and no sessions was deleted outright and the normaliser then
      // re-pointed its break minutes to «مادة قديمة» — the minutes changed
      // owner, and the sentence the user approved was about sessions.
      var subLessons = lessonsOf(st, sub.id);   // F2: warned about, tombstoned
      var subExams = examsOf(st, sub.id);   // F1: same
      var usedS = st.sessions.filter(function(x){ return x.sid === sub.id; }).length;
      var usedB = st.breaks.filter(function(x){ return x.sid === sub.id; }).length;
      var used = usedS + usedB;
      if(used > 0){
        askConfirm({
          title: 'أرشفة المادة',
          body: 'فيه {{c}} متسجلة على «{{n}}». الأرشفة بتشيلها من الرئيسية وبتسيب السجلات في الإحصائيات.' +
            (subLessons.length ? ' ودروسها (' + lessonCount(subLessons.length) + ') هتفضل معاها وترجع لما ترجّع المادة.' : '') +
            (subExams.length ? ' وامتحاناتها (' + examCount(subExams.length) + ') هتفضل معاها وترجع لما ترجّع المادة.' : ''),
          vals: { c: L(sesCount(usedS) + (usedB ? ' و' + brkCount(usedB) : '')), n: sub.name },
          yes: 'أرشفة',
          onYes: function(){
            var cur = load();
            var t = subjectById(cur, subId);
            if(!t) return;
            // LE-13: recheck at execution — a timer started on this
            // subject in another tab since the confirm must not be
            // archived under.
            if(cur.active && cur.active.sid === subId){
              showToast('وقّف الجلسة الشغالة على المادة دي الأول');
              return;
            }
            t.archived = true; t.upd = STORAGE.updNow();
            bumpDirty();
            save(cur);
            closeSheet();
            showToast('اتأرشفت — جلساتها لسه في الإحصائيات');
            refreshScreen();
          }
        });
        return;
      }
      askConfirm({
        title: 'مسح المادة',
        body: 'تمسح «{{n}}»؟ مفيش جلسات ولا استراحات متسجلة عليها.' +
          (subLessons.length || subExams.length
            ? ' وهيتمسح معاها ' + [subLessons.length ? lessonCount(subLessons.length) : '',
                subExams.length ? examCount(subExams.length) : ''].filter(Boolean).join(' و') + '.' : ''),
        vals: { n: sub.name },
        yes: 'امسح',
        onYes: function(){
          // U-07: same ordering as the interval delete. A08: same gate.
          safetyGate('delete-subject', function(){
            // LE-13: the warned counts came from the reload snapshot;
            // another tab may have added sessions/lessons/exams (or
            // started a timer) between confirm and this gate. Recount
            // against what is stored NOW and re-warn with fresh numbers
            // instead of cascading past what the user approved.
            var nowSt = load();
            var nowUsed = nowSt.sessions.filter(function(x){ return x.sid === subId; }).length +
              nowSt.breaks.filter(function(x){ return x.sid === subId; }).length;
            if((nowSt.active && nowSt.active.sid === subId) || nowUsed > 0 ||
               lessonsOf(nowSt, subId).length !== subLessons.length ||
               examsOf(nowSt, subId).length !== subExams.length){
              showToast('حصل تغيير على المادة دي من تبويب تاني — راجع الأرقام من جديد');
              subjEditId = subId;
              deleteSubject();
              return;
            }
            markGone(subId);
            // F2: lessons go with their subject, tombstoned like any record.
            lessonsOf(load(), subId).forEach(function(l){ markGone(l.id); });
            examsOf(load(), subId).forEach(function(x){ markGone(x.id); });   // F1
            var cur = load();
            cur.lessons = (cur.lessons || []).filter(function(l){ return l.sid !== subId; });
            cur.exams = (cur.exams || []).filter(function(x){ return x.sid !== subId; });
            cur.subjects = cur.subjects.filter(function(x){ return x.id !== subId; });
            bumpDirty();
            save(cur);
            closeSheet();
            showToast('اتمسحت');
            refreshScreen();
          });
        }
      });
    }).catch(function(){ showToast('حصلت مشكلة، جرّب تاني'); });
  }

  function openSubjects(){ screen = 'subjects'; pushSheetHistory('screen:subjects'); renderSubjects(); focusScreenStart(); }

  /* ---------- v15: the data card (D-01, D-02, M-01, M-05) ---------- */
  // Where the app answers the three questions it could never answer before:
  // is this origin allowed to keep my history, how much room is left, and what
  // was saved before the last destructive tap.
  var installEvt = null;
  if(window.addEventListener){
    window.addEventListener('beforeinstallprompt', function(e){
      try{ e.preventDefault(); }catch(err){}
      installEvt = e;
      var row = document.getElementById('dInstall');
      if(row){
        row.classList.remove('hidden');
        var h = document.getElementById('dInstallHint'); if(h) setAr(h, 'دوس «ثبّت» واختار «تثبيت».');
        if(!document.getElementById('dInstallBtn')){
          var wrap = document.createElement('div'); wrap.className = 'dA';
          var btn = document.createElement('button');
          btn.type = 'button'; btn.className = 'pri'; btn.id = 'dInstallBtn'; btn.textContent = 'ثبّت';
          btn.addEventListener('click', function(){
            if(!installEvt) return;
            // UI-21: dismissal keeps the row (the event may be offered
            // again); only an accepted install or appinstalled hides it.
            try{
              var pr = installEvt.prompt();
              if(pr && pr.catch) pr.catch(function(){});
              installEvt.userChoice.then(function(choice){
                if(choice && choice.outcome === 'accepted'){ installEvt = null; row.classList.add('hidden'); }
                else { var h2 = document.getElementById('dInstallHint');
                  if(h2) setAr(h2, 'مفيش مشكلة — تقدر تثبته في أي وقت من هنا.'); }
              }).catch(function(){});
            }catch(err){}
          });
          wrap.appendChild(btn); row.appendChild(wrap);
        }
      }
    });
    window.addEventListener('appinstalled', function(){
      installEvt = null;
      var row = document.getElementById('dInstall');
      if(row) row.classList.add('hidden');
    });
  }
  function isStandalone(){
    try{
      if(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true;
      if(navigator.standalone === true) return true;
    }catch(e){}
    return false;
  }
  function isSafariIOS(){
    try{ return isiOS() && /Safari/.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(navigator.userAgent); }
    catch(e){ return false; }
  }
  function isiOS(){
    try{ return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }catch(e){ return false; }
  }
  function mbText(b){
    if(b < 1048576) return Math.max(1, Math.round(b / 1024)) + ' كيلو';
    return (Math.round((b / 1048576) * 10) / 10) + ' ميجا';
  }
  function relTime(ms){
    var d = Math.max(0, Date.now() - ms);
    if(d < 60000) return 'دلوقتي';
    if(d < 3600000) return 'قبل ' + Math.round(d / 60000) + ' دقيقة';
    if(d < DAY) return 'قبل ' + Math.round(d / 3600000) + ' ساعة';
    return 'قبل ' + Math.round(d / DAY) + ' يوم';
  }
  function snapLabel(l){
    var m = { 'import': 'قبل الاستيراد', 'delete-interval': 'قبل مسح جلسة', 'delete-subject': 'قبل مسح مادة', 'delete-lesson': 'قبل مسح درس', 'delete-exam': 'قبل مسح امتحان', 'pre-restore': 'قبل الاسترجاع' };
    return m[l] || 'قبل تعديل';
  }
  function dataCardHtml(){
    var st = state || STORAGE.emptyState();
    var le = lastExport();
    var stand = isStandalone();
    var ios = isiOS();
    var installRow = stand ? '' :
      '<div class="dRow' + (installEvt || ios ? '' : ' hidden') + '" id="dInstall">' +
        '<div class="dBody"><div class="dK">ثبّت التطبيق</div>' +
        '<div class="dV" id="dInstallHint">' + (installEvt ? 'دوس «ثبّت» واختار «تثبيت».'
          : (ios ? (isSafariIOS()
              ? 'من Safari: زرار المشاركة ⤴ وبعدين «إضافة إلى الشاشة الرئيسية».'
              : 'التثبيت على آيفون بيتم من Safari: افتح اللينك فيه، وبعدين زرار المشاركة ⤴ و«إضافة إلى الشاشة الرئيسية».')
            : 'المتصفح ده مش بيعرض زرار التثبيت. جرّب من Chrome.')) + '</div></div>' +
        (installEvt ? '<div class="dA"><button type="button" class="pri" id="dInstallBtn">ثبّت</button></div>' : '') +
      '</div>';
    return '<div class="card dataCard" id="dCard">' +
      '<h2 class="cardTitle">البيانات</h2>' +
      '<div class="dRow first"><div class="dBody"><div class="dK">الإصدار</div><div class="dV">' + APP_VERSION + ' · بناء ' + APP_VERSION + '</div></div></div>' +
      '<div class="dRow"><div class="dBody"><div class="dK">حالة الحفظ</div><div class="dV" id="dPersist">بيتحسب…</div></div></div>' +
      '<div class="dRow"><div class="dBody"><div class="dK">المساحة</div><div class="dV" id="dSpace">—</div></div></div>' +
      '<div class="dRow"><div class="dBody"><div class="dK">السجلات</div><div class="dV"><span>' + sesCount(st.sessions.length) + '</span> · <span>' + brkCount(st.breaks.length) + '</span> · <span>' + subjCount(st.subjects.length) + '</span></div></div></div>' +
      '<div class="dRow"><div class="dBody"><div class="dK">آخر نسخة احتياطية</div><div class="dV">' + (le ? fmtDayLong(le) + ' · ' + fmtTime(le) : 'لسه ماعملتش') + '</div></div>' +
        '<div class="dA"><button type="button" class="pri" id="dExport">اعمل نسخة</button></div></div>' +
      (function(){
        // v16 (B-12): overlapping records are the one way a user can silently
        // inflate his own history, so the card that owns the data says it.
        var ov = findOverlaps(st);
        if(!ov.recs){
          return '<div class="dRow"><div class="dBody"><div class="dK">سجلات متداخلة</div>' +
            '<div class="dV">مفيش — كل دقيقة محسوبة مرة واحدة</div></div></div>';
        }
        return '<div class="dRow"><div class="dBody"><div class="dK">سجلات متداخلة</div>' +
          '<div class="dV">' + sesCount(ov.recs) + ' · ' + fmtDur(ov.ms) + ' محسوبة مرتين</div></div>' +
          '<div class="dA"><button type="button" class="pri" id="dOverlap">اعرضها</button></div></div>';
      })() +
      '<div class="dRow"><div class="dBody"><div class="dK">النسخ السابقة</div>' +
        '<div class="dV">الوضع قبل آخر ' + snapKeepFor((state.sessions || []).length + (state.breaks || []).length) + ' عمليات مسح أو استيراد. ترجّعها لو غلطت.</div>' +
        '<div class="snapList" id="dSnaps"><div class="snapEmpty">بيتحمّل…</div></div></div></div>' +
      installRow +
      '<div class="dNote">البيانات كلها على الجهاز ده. النسخة الاحتياطية هي الطريقة الوحيدة تنقلها لجهاز تاني.</div>' +
    '</div>';
  }
  // v16 (D-03c): the save state and the storage line are written from a promise,
  // after any scan of the screen has run. One helper builds them, so the English
  // check can test the exact strings that will land on the card.
  function dataCardText(info){
    info = info || {};
    var persist = !info.supported ? 'المتصفح ده مش بيدعم تثبيت البيانات — اعمل نسخة احتياطية كل فترة.'
      : info.persisted === true ? 'محفوظ بشكل دائم'
      : info.persisted === false ? 'المتصفح ممكن يمسح البيانات لو مفتحتش التطبيق فترة'
      : 'المتصفح مش بيقول';
    var space = (info.usage === null || info.usage === undefined || info.quota === null || info.quota === undefined)
      ? 'مش متاح في المتصفح ده'
      : mbText(info.usage) + ' من ' + mbText(info.quota);
    // U-05: a page whose writes are failing says so where the user looks for
    // the state of their data. No existing branch of this function changes.
    if(saveHealth === 'failed') persist = SAVE_FAIL_MSG;
    return { persist: persist, space: space };
  }
  function paintDataCard(){
    var pers = document.getElementById('dPersist');
    storageInfo().then(function(info){
      var p = document.getElementById('dPersist');
      if(!p) return;
      var t = dataCardText(info);
      setAr(p, t.persist);
      var sp = document.getElementById('dSpace');
      if(sp) setAr(sp, t.space);
    }).catch(function(){ if(pers) setAr(pers, 'مش متاح في المتصفح ده'); });
    listSnapshots().then(function(list){
      var box = document.getElementById('dSnaps');
      if(!box) return;
      // R4/D03: a read that failed says so; "no snapshots yet" is a different
      // thing and the user cannot tell them apart otherwise.
      if(list.__error){ box.innerHTML = L('<div class="snapEmpty">مش قادر أقرأ النسخ دلوقتي — جرّب تفتح الشاشة تاني.</div>'); return; }
      if(!list.length){ box.innerHTML = L('<div class="snapEmpty">مفيش نسخ سابقة لسه.</div>'); return; }
      var out = '';
      for(var i = 0; i < list.length; i++){
        var r = list[i];
        var snapCtx = snapLabel(r.label) + ' · ' + relTime(r.at) + ' · ' + sesCount(r.counts.sessions);
        out += '<div class="snapRow"><span class="snL">' + snapCtx + '</span>' +
          '<button type="button" data-snap="' + esc(String(r.id)) + '" aria-label="استرجاع نسخة: ' + esc(snapCtx) + '">رجّع</button>' +
          '<button type="button" class="warnB" data-snapdel="' + esc(String(r.id)) + '" aria-label="حذف نسخة: ' + esc(snapCtx) + '">امسح</button></div>';
      }
      box.innerHTML = out;
      var bs = box.querySelectorAll('[data-snap]');
      for(var j = 0; j < bs.length; j++){
        bs[j].addEventListener('click', function(e){
          var id = e.currentTarget.getAttribute('data-snap');
          askConfirm({
            title: 'استرجاع نسخة',
            body: 'هيترجع الشكل اللي كان قبل العملية دي. الوضع الحالي هيتحفظ كنسخة «قبل الاسترجاع» الأول.',
            yes: 'رجّع',
            onYes: function(){
              restoreSnapshot(id).then(function(ok){
                showToast(ok ? 'رجعت النسخة' : 'مش قادر أرجع النسخة');
                if(ok) renderSubjects();
              });
            }
          });
        });
      }
      var ds = box.querySelectorAll('[data-snapdel]');
      for(var k = 0; k < ds.length; k++){
        ds[k].addEventListener('click', function(e){
          var id = e.currentTarget.getAttribute('data-snapdel');
          // A01: the delete is reported only when the store said it happened.
          deleteSnapshot(id).then(function(ok){ paintDataCard(); showToast(ok ? 'اتمسحت النسخة' : 'مش قادر أمسح النسخة — جرّب تاني'); });
        });
      }
    }).catch(function(){
      // D03: a failed read left the card on «بيتحمّل…» for ever. It says so now.
      var box2 = document.getElementById('dSnaps');
      if(box2) box2.innerHTML = L('<div class="snapEmpty">مش قادر أقرأ النسخ دلوقتي — جرّب تفتح الكارت تاني.</div>');
    });
  }
  function bindDataCard(){
    var ex = document.getElementById('dExport');
    if(ex) ex.addEventListener('click', doExport);
    var ovb = document.getElementById('dOverlap');
    if(ovb) ovb.addEventListener('click', function(){
      sesFilter = null; sesDay = null; sesOverlap = true;
      openSessions(true);
    });
    var ib = document.getElementById('dInstallBtn');
    if(ib) ib.addEventListener('click', function(){
      if(!installEvt) return;
      try{
        var pr2 = installEvt.prompt();
        if(pr2 && pr2.catch) pr2.catch(function(){});
        installEvt.userChoice.then(function(choice){
          var row = document.getElementById('dInstall');
          if(choice && choice.outcome === 'accepted'){ installEvt = null; if(row) row.classList.add('hidden'); }
          else { var h3 = document.getElementById('dInstallHint');
            if(h3) setAr(h3, 'مفيش مشكلة — تقدر تثبته في أي وقت من هنا.'); }
        }).catch(function(){});
      }catch(e){}
    });
    paintDataCard();
  }

  function renderSubjects(){
    syncWakeLock();   // ST-12
    var fkSubj = captureFocus();   // UI-6: a re-render must not drop focus on <body>
    state = load();
    if(!state) state = { v: 1, subjects: [], sessions: [], breaks: [], active: null };
    var live = state.subjects.filter(function(s){ return !s.archived; });
    var arch = state.subjects.filter(function(s){ return s.archived; });
    // v15: the all-time index is already memoised against rev, so twelve
    // subjects cost twelve lookups instead of twelve passes over every session
    // ever stored (which was O(subjects x sessions) for twelve numbers).
    var allIdx = accAll(state, 'study', Date.now());
    function totalsFor(sid){
      return { ms: allIdx.bySubj[sid] || 0, n: (allIdx.startedSubjCount && allIdx.startedSubjCount[sid]) || 0 };
    }
    var lesAggSub = lessonAgg(state);   // F2: one pass, tick never recomputes
    var examNextSub = Object.create(null);   // F1: next exam per subject, one pass
    upcomingExams(state, Date.now(), null).forEach(function(x){
      if(!examNextSub[x.exam.sid]) examNextSub[x.exam.sid] = x;
    });
    var html = '<div class="wrap"><header class="nav">' +
      '<button class="navBack" type="button" id="subjBack">' + SVG.back + '<span>الرئيسية</span></button>' +
      '<h1 class="navTitle">المواد</h1>' + hdrTools() + '</header>' +
      '<div class="body">' +
      '<button class="bigBtn pri" type="button" id="addSubj">+ مادة جديدة</button>';
    if(!live.length){
      html += '<div class="empty">ضيف المواد اللي بتذاكرها، لكل مادة اسم ولون. تقدر كمان تحط هدف يومي اختياري.</div>';
    }else{
      for(var i = 0; i < live.length; i++){
        var s = live[i], t = totalsFor(s.id);
        var liveBase = t.ms - (state.active && state.active.type === 'study' && state.active.sid === s.id ? Math.max(0, Date.now() - state.active.s) : 0);
        html += '<div class="sesRow">' +
          // UI-9: ONE edit control per row. No aria-label override, so the
          // name, sessions, total, goal and exam line are all announced;
          // the chevron is decorative. The old row had three tab stops,
          // two doing the same thing with identical names.
          '<button type="button" class="subMain" data-sub="' + esc(s.id) + '">' +
          '<span class="dot" style="background:' + subjectColor(state, s.id) + '"></span>' +
          '<span class="meta"><span class="nm">' + raw(esc(s.name)) + '</span><span class="sub">' +
            (t.n || liveBase > 0 || (state.active && state.active.type === 'study' && state.active.sid === s.id) ? sesCount(t.n) + ' · <span id="subjAll_' + esc(s.id) + '" data-base="' + liveBase + '">' + fmtDur(t.ms) + '</span>' : 'لسه مفيش جلسات') +
            (s.goal ? ' · هدف ' + s.goal + 'د/يوم' : '') +
            (examNextSub[s.id] && examNextSub[s.id].daysLeft <= 30
              ? ' · ' + (examNextSub[s.id].daysLeft === 0 ? 'امتحان النهاردة'
                : examNextSub[s.id].daysLeft === 1 ? 'امتحان بكرة'
                : 'امتحان بعد ' + examNextSub[s.id].daysLeft + ' يوم') : '') +
            '</span></span><span class="subChev" aria-hidden="true">‹</span></button>' +
          '<button class="lesBtn" type="button" data-lessons="' + esc(s.id) + '" aria-label="دروس ' + esc(s.name) + '">' +
            (lesAggSub[s.id] && lesAggSub[s.id].total ? 'الدروس ' + lesAggSub[s.id].done + '/' + lesAggSub[s.id].total : 'الدروس') +
          '</button>' +
        '</div>';
      }
    }
    if(arch.length){
      html += '<div class="dayHead">مواد مؤرشفة</div>';
      for(var a = 0; a < arch.length; a++){
        var ar = arch[a], at = totalsFor(ar.id);
        // LE-5: «مادة قديمة» is a permanent archive bucket, never unarchived.
        var isOld = ar.id === OLD_SID;
        html += '<div class="sesRow" style="opacity:.88">' +
          '<button type="button" class="subMain" data-sub="' + esc(ar.id) + '"' + (isOld ? ' aria-disabled="true"' : '') + '>' +
          '<span class="dot" style="background:' + subjectColor(state, ar.id) + '"></span>' +
          '<span class="meta"><span class="nm">' + esc(ar.name) + '</span><span class="sub">' + (at.n ? sesCount(at.n) + ' · ' + fmtDur(at.ms) : 'بدون جلسات') +
            (isOld ? '' : ' · دوس عشان ترجّعها') + '</span></span>' +
          (isOld ? '' : '<span class="subChev" aria-hidden="true">رجّع ‹</span>') + '</button>' +
        '</div>';
      }
    }
    html += '<div class="subT" style="margin-top:18px">مسح مادة عندها جلسات بيأرشفها بدل ما يمسح الجلسات، عشان الإحصائيات تفضل صح.</div>';
    html += dataCardHtml();
    html += '</div></div>';
    app.innerHTML = L(html);
    staggerIn(app);
    paintedSig = screenSig();
    document.getElementById('subjBack').addEventListener('click', backToHome);
    document.getElementById('addSubj').addEventListener('click', function(){ openSubjectSheet(null); });
    bindDataCard();
    var rows = app.querySelectorAll('.sesRow');
    for(var r = 0; r < rows.length; r++){
      (function(row){
        function go(){
          var btn = row.querySelector('[data-sub]');
          var id = btn && btn.getAttribute('data-sub');
          var sub = subjectById(load(), id);
          if(id === OLD_SID) return;   // LE-5
          if(sub && sub.archived){
            if(refuseNewer()) return;
            state = load();
            var target = subjectById(state, id);
            if(target){ target.archived = false; target.upd = STORAGE.updNow(); bumpDirty(); save(state); showToast('رجعت ' + target.name); renderSubjects(); }
            return;
          }
          openSubjectSheet(id);
        }
        row.addEventListener('click', function(e){
          if(e.target && e.target.closest && e.target.closest('[data-lessons]')) return;
          go();
        });
      })(rows[r]);
    }
    var lesBtns = app.querySelectorAll('[data-lessons]');
    for(var lb = 0; lb < lesBtns.length; lb++){
      lesBtns[lb].addEventListener('click', function(e){
        e.stopPropagation();
        openLessons(e.currentTarget.getAttribute('data-lessons'));
      });
    }
    restoreFocus(fkSubj);   // UI-6
    startTick();
  }

  /* ---------- backup ---------- */
  // CSV for Excel and Google Sheets: UTF-8 BOM so Arabic never turns to mojibake,
  // CRLF line ends, and quotes doubled inside a field.
  // A note that starts with = + - @ TAB or CR is a formula to Excel and Sheets,
  // not text. A leading apostrophe keeps it text and is invisible in the cell.
  function csvCell(v){
    var t = String(v == null ? '' : v);
    if(/^[=+\-@\t\r]/.test(t)) t = "'" + t;
    if(/[",\r\n]/.test(t)) t = '"' + t.replace(/"/g, '""') + '"';
    return t;
  }

  /* ---------- v11: signed backups ---------- */
  // The canonical form the checksum is taken over: same field order, same
  // normalised values, so export -> import -> export always agrees.
  function canonRec(r){
    var o = { id: r.id, sid: r.sid, s: r.s, e: r.e };
    if(r.note) o.note = r.note;
    return o;
  }
  function canonSubj(x, withWeekly){
    var o = { id: x.id, name: x.name, color: x.color, goal: x.goal === undefined ? null : x.goal };
    if(withWeekly) o.weeklyGoal = x.weeklyGoal === undefined ? null : x.weeklyGoal;
    o.archived = x.archived === true;
    return o;
  }
  function canonicalState(st, dg, wg){
    return JSON.stringify({
      subjects: st.subjects.map(function(x){ return canonSubj(x, true); }),
      sessions: st.sessions.map(canonRec),
      breaks: st.breaks.map(canonRec),
      dayGoal: dg || null,
      weekGoal: wg || null
    });
  }
  // D-08: the checksum covered the records and the two goals, while the file
  // also carries the running timer and the settings record: editing `active.s`
  // or `settings.mute` in the file was accepted as untouched. canon: 2 covers
  // both, and the two older shapes are still checked below, so an old backup
  // imports exactly as it did.
  function canonActive(a){
    if(!a || typeof a !== 'object') return null;
    var sid = (typeof a.sid === 'string' && a.sid) ? a.sid : null;
    return [a.type === 'break' ? 'break' : 'study', sid, STORAGE.numStamp(a.s, 0),
      STORAGE.numStamp(a.target, 0), a.targetHit === true ? 1 : 0,
      typeof a.note === 'string' ? a.note : ''];
  }
  function canonSettings(s){
    var d = (s && typeof s === 'object') ? s : {};
    function pos(v, cap){ var x = typeof v === 'number' && isFinite(v) ? Math.round(v) : 0; if(x < 0) x = 0; return x > cap ? cap : x; }
    return { dayGoal: pos(d.dayGoal, 1440), weekGoal: pos(d.weekGoal, 10080),
      mute: d.mute ? 1 : 0, snooze: pos(d.snooze, 1e15), bannerDismiss: d.bannerDismiss ? 1 : 0 };
  }
  // D-01 (v24.6.7): `rawColors` is optional and only ever passed by the one
  // extra attempt in verifyImport below. When it is given, each subject's
  // colour is written exactly as the file spelled it, so a file exported by
  // v24.6.6 from a store holding an uppercase colour still matches its own
  // checksum. With no argument the string is byte-for-byte what it was.
  function canonicalStateV2(st, dg, wg, active, settings, rawColors){
    return JSON.stringify({
      canon: 2,
      subjects: st.subjects.map(function(x){
        if(!rawColors) return canonSubj(x, true);
        return { id: x.id, name: x.name, color: rawColors[x.id] !== undefined ? rawColors[x.id] : x.color,
          goal: x.goal === undefined ? null : x.goal, weeklyGoal: x.weeklyGoal === undefined ? null : x.weeklyGoal,
          archived: x.archived === true };
      }),
      sessions: st.sessions.map(canonRec),
      breaks: st.breaks.map(canonRec),
      dayGoal: dg || null,
      weekGoal: wg || null,
      active: canonActive(active),
      settings: canonSettings(settings)
    });
  }
  // v11.1 signed a canonical form with no weekly fields. A backup made by that
  // build still has to import, so the old form stays for the fallback check.
  // A08: canon 3 covers the clear stamp as well, so a file whose `clearedAt`
  // was edited no longer matches its own checksum. The two older shapes are
  // still checked below, so every file this app ever wrote still imports.
  function canonicalStateV3(st, dg, wg, active, settings, clearedAt){
    return JSON.stringify({
      canon: 3,
      clearedAt: STORAGE.numStamp(clearedAt, 0),
      subjects: st.subjects.map(function(x){ return canonSubj(x, true); }),
      sessions: st.sessions.map(canonRec),
      breaks: st.breaks.map(canonRec),
      dayGoal: dg || null,
      weekGoal: wg || null,
      active: canonActive(active),
      settings: canonSettings(settings)
    });
  }
  // A08: the settings a backup carries are applied through this whitelist, with
  // a type and a bound per key, so a file cannot install dayGoal = 100000 while
  // its checksum still matches (canonSettings clamps, the app used to apply raw).
  function settingsFromBackup(src){
    var out = {}, d = (src && typeof src === 'object') ? src : null;
    if(!d) return out;
    function intIn(v, lo, hi){ return (typeof v === 'number' && isFinite(v) && v >= lo && v <= hi) ? Math.round(v) : undefined; }
    function flag(v){ return (v === true || v === 1) ? 1 : ((v === false || v === 0) ? 0 : undefined); }
    var defaults = settingsDefaults(), k, v, ok;
    for(k in defaults){
      if(k === 'v') continue;
      if(d[k] === undefined) continue;
      v = d[k];
      ok = undefined;
      if(k === 'dayGoal') ok = intIn(v, 0, 1440);
      else if(k === 'weekGoal') ok = intIn(v, 0, 10080);
      else if(k === 'mute' || k === 'bannerDismiss' || k === 'persisted' || k === 'migrated') ok = flag(v);
      else if(k === 'snooze' || k === 'lastExport') ok = intIn(v, 0, 1e15);
      else if(k === 'dirtyCount') ok = intIn(v, 0, 1e9);
      if(ok !== undefined) out[k] = ok;
    }
    return out;
  }
  // R1.5: canon 4. The checksum used to cover the records' content but not
  // their stamps, and the settings record only partly, so a file could have its
  // `upd` or its `persisted`/`migrated` flags edited and still verify. This shape
  // covers everything the import applies: record stamps, the applied settings,
  // the clear stamp, the counts and the schema. The older shapes are still
  // checked below, so every file this app ever wrote still imports.
  function canonRec4(r){
    var o = canonRec(r);
    if(r.upd) o.upd = r.upd;
    return o;
  }
  function canonSubj4(x){
    var o = canonSubj(x, true);
    // The synthetic «مادة قديمة» subject is created when it is needed, so its
    // stamp is the moment of the read, not something the file carries. Hashing
    // it would make a file fail its own checksum on the next import.
    if(x.upd && x.id !== OLD_SID) o.upd = x.upd;
    return o;
  }
  function canonSettingsFull(s){
    var c = canonSettings(s), d = (s && typeof s === 'object') ? s : {};
    function pos(v, cap){ var x = typeof v === 'number' && isFinite(v) ? Math.round(v) : 0; if(x < 0) x = 0; return x > cap ? cap : x; }
    c.lastExport = pos(d.lastExport, 1e15);
    c.dirtyCount = pos(d.dirtyCount, 1e9);
    c.persisted = d.persisted ? 1 : 0;
    c.migrated = d.migrated ? 1 : 0;
    return c;
  }
  function canonicalStateV4(st, dg, wg, active, settings, clearedAt, counts, schema){
    var c = (counts && typeof counts === 'object') ? counts : {};
    function cnt(v){ var x = typeof v === 'number' && isFinite(v) ? Math.round(v) : 0; return x < 0 ? 0 : x; }
    return JSON.stringify({
      canon: 4,
      schema: (typeof schema === 'number' && isFinite(schema)) ? schema : SCHEMA,
      clearedAt: STORAGE.numStamp(clearedAt, 0),
      counts: { subjects: cnt(c.subjects), sessions: cnt(c.sessions), breaks: cnt(c.breaks) },
      subjects: st.subjects.map(canonSubj4),
      sessions: st.sessions.map(canonRec4),
      breaks: st.breaks.map(canonRec4),
      dayGoal: dg || null,
      weekGoal: wg || null,
      active: canonActive(active),
      settings: canonSettingsFull(settings)
    });
  }
  // F2: canon 5 = canon 4 + lessons + lid (session and active) + extended
  // counts. F1: exams populate the exams array Stage A/B already wrote as
  // [] explicitly, under the same declared-version rule — so a Stage-B
  // canon-5 file (exams: [], counts.exams 0, schema 4) still verifies
  // against its own hash, and nothing applied sits outside the checksum.
  function canonRec5(r){
    var o = { id: r.id, sid: r.sid, s: r.s, e: r.e };
    if(r.note) o.note = r.note;
    if(r.lid) o.lid = r.lid;
    if(r.upd) o.upd = r.upd;
    return o;
  }
  function canonLesson(x){
    var o = { id: x.id, sid: x.sid, title: x.title, status: x.status, ord: x.ord,
      createdAt: x.createdAt || 0, upd: x.upd || 0, doneAt: x.doneAt || null };
    // F3: review fields are inside the checksum whenever they carry
    // anything. A default (step 0, no due, no last) is omitted, which is
    // exactly the Stage-A canonical form — so a Stage-A canon-5 file,
    // whose lessons have no review fields at all, still verifies against
    // its own hash, while editing a real revStep/revDue/revLast in a
    // Stage-B file changes the canonical text and is refused.
    if(revStepOf(x)) o.revStep = revStepOf(x);
    if(revDueOf(x) !== null) o.revDue = revDueOf(x);
    // LE-3: the calendar day joins the checksum when present, like the
    // review fields above — a file written before it existed hashes
    // byte-identically, and editing the day in a new file is refused.
    if(revDueOf(x) !== null && typeof x.revDueDay === 'string' && x.revDueDay)
      o.revDueDay = x.revDueDay;
    if(x.revLast) o.revLast = x.revLast;
    return o;
  }
  // F1: the canonical exam, fixed field order, upd included. Title is ''
  // when there is none and targetMins null when unset, exactly as
  // normalisation produces them, so export -> import -> export agrees.
  function canonExam(x){
    var o = { id: x.id, sid: x.sid, date: x.date, title: x.title || '',
      targetMins: (x.targetMins === undefined ? null : x.targetMins),
      planStart: x.planStart || 0, createdAt: x.createdAt || 0, upd: x.upd || 0 };
    // LE-3: same rule as revDueDay — present means hashed, absent means
    // the old canonical form, so every earlier canon-5 file still verifies.
    if(typeof x.dateDay === 'string' && x.dateDay) o.dateDay = x.dateDay;
    return o;
  }
  function canonActive5(a){
    var base = canonActive(a);
    if(!base) return null;
    var lid = (a && typeof a.lid === 'string' && a.lid) ? a.lid : '';
    base.push(lid);
    // F3: the review marker joins the checksum only when set, mirroring
    // normalisation (it means nothing without its lesson link); a
    // Stage-A file's active form is byte-identical to what it was.
    if(lid && a.rev === 1) base.push(1);
    // DI-12: the timer stamp joins the checksum when the file carries it.
    // Files written before it existed hash exactly as they did; a file
    // carrying it is refused by older builds (the one-way door).
    if(a && a.upd) base.push(a.upd);
    // LE-2: the review-marking instant joins the checksum only when
    // present; a file carrying it is refused by older builds (the
    // one-way door) rather than silently losing when the review began.
    if(lid && a.rev === 1 && a.revAt) base.push(['revAt', STORAGE.numStamp(a.revAt, 0)]);
    // ST-7: the resume stash joins the checksum only when present, so every
    // earlier canon-5 file hashes byte-identically; a file carrying it is
    // refused by older builds rather than silently losing the sitting.
    if(a && (a.rlid || a.rnote || a.rtarget)){
      base.push(['r', typeof a.rlid === 'string' ? a.rlid : '',
        typeof a.rnote === 'string' ? a.rnote : '',
        STORAGE.numStamp(a.rtarget, 0), a.rrev === 1 ? 1 : 0]);
    }
    return base;
  }
  function canonicalStateV5(st, dg, wg, active, settings, clearedAt, counts, schema){
    var c = (counts && typeof counts === 'object') ? counts : {};
    function cnt(v){ var x = typeof v === 'number' && isFinite(v) ? Math.round(v) : 0; return x < 0 ? 0 : x; }
    return JSON.stringify({
      canon: 5,
      schema: (typeof schema === 'number' && isFinite(schema)) ? schema : SCHEMA,
      clearedAt: STORAGE.numStamp(clearedAt, 0),
      counts: { subjects: cnt(c.subjects), sessions: cnt(c.sessions), breaks: cnt(c.breaks),
        lessons: cnt(c.lessons), exams: cnt(c.exams) },
      subjects: st.subjects.map(canonSubj4),
      sessions: st.sessions.map(canonRec5),
      breaks: st.breaks.map(canonRec4),
      lessons: (st.lessons || []).map(canonLesson),
      exams: (st.exams || []).map(canonExam),
      dayGoal: dg || null,
      weekGoal: wg || null,
      active: canonActive5(active),
      settings: canonSettingsFull(settings)
    });
  }
  function canonicalStateV111(st, dg){
    return JSON.stringify({
      subjects: st.subjects.map(function(x){ return canonSubj(x, false); }),
      sessions: st.sessions.map(canonRec),
      breaks: st.breaks.map(canonRec),
      dayGoal: dg || null
    });
  }
  // D02: canonical text built in chunks with yields, byte-identical to
  // canonicalStateV4 (same key order, same per-record shapes), so a 250k
  // export no longer builds two multi-megabyte strings in one task.
  function yieldTask(){ return new Promise(function(r){ setTimeout(r, 0); }); }
  // PF-8: chunked builders return PARTS, never a joined full string.
  // The old shape joined several ~24 MB strings at the cap (canonical
  // text, file JSON) and then copied them into a Blob and a TextEncoder
  // buffer. Parts go straight to Blob / the chunked encoder below.
  function stringifyArrayChunked(list, mapFn){
    var parts = ['['], i = 0;
    function step(){
      var end = Math.min(list.length, i + 5000);
      for(; i < end; i++){ if(i) parts.push(','); parts.push(JSON.stringify(mapFn ? mapFn(list[i]) : list[i])); }
      if(i < list.length) return yieldTask().then(step);
      parts.push(']');
      return Promise.resolve(parts);
    }
    return step();
  }
  function canonicalStateV4Chunked(st, dg, wg, active, settings, clearedAt, counts, schema){
    var c = (counts && typeof counts === 'object') ? counts : {};
    function cnt(v){ var x = typeof v === 'number' && isFinite(v) ? Math.round(v) : 0; return x < 0 ? 0 : x; }
    var head = '{"canon":4,"schema":' + JSON.stringify((typeof schema === 'number' && isFinite(schema)) ? schema : SCHEMA) +
      ',"clearedAt":' + JSON.stringify(STORAGE.numStamp(clearedAt, 0)) +
      ',"counts":{"subjects":' + cnt(c.subjects) + ',"sessions":' + cnt(c.sessions) + ',"breaks":' + cnt(c.breaks) + '},"subjects":';
    return stringifyArrayChunked(st.subjects, canonSubj4).then(function(subj){
      return stringifyArrayChunked(st.sessions, canonRec4).then(function(sess){
        return stringifyArrayChunked(st.breaks, canonRec4).then(function(brk){
          return [head].concat(subj, [',"sessions":'], sess, [',"breaks":'], brk,
            [',"dayGoal":' + JSON.stringify(dg || null) +
            ',"weekGoal":' + JSON.stringify(wg || null) +
            ',"active":' + JSON.stringify(canonActive(active)) +
            ',"settings":' + JSON.stringify(canonSettingsFull(settings)) + '}']);
        });
      });
    });
  }
  // F2: chunked canon 5, byte-identical to canonicalStateV5.
  function canonicalStateV5Chunked(st, dg, wg, active, settings, clearedAt, counts, schema){
    var c = (counts && typeof counts === 'object') ? counts : {};
    function cnt(v){ var x = typeof v === 'number' && isFinite(v) ? Math.round(v) : 0; return x < 0 ? 0 : x; }
    var head = '{"canon":5,"schema":' + JSON.stringify((typeof schema === 'number' && isFinite(schema)) ? schema : SCHEMA) +
      ',"clearedAt":' + JSON.stringify(STORAGE.numStamp(clearedAt, 0)) +
      ',"counts":{"subjects":' + cnt(c.subjects) + ',"sessions":' + cnt(c.sessions) + ',"breaks":' + cnt(c.breaks) +
      ',"lessons":' + cnt(c.lessons) + ',"exams":' + cnt(c.exams) + '},"subjects":';
    return stringifyArrayChunked(st.subjects, canonSubj4).then(function(subj){
      return stringifyArrayChunked(st.sessions, canonRec5).then(function(sess){
        return stringifyArrayChunked(st.breaks, canonRec4).then(function(brk){
          return stringifyArrayChunked(st.lessons || [], canonLesson).then(function(les){
            return stringifyArrayChunked(st.exams || [], canonExam).then(function(exs){
            return [head].concat(subj, [',"sessions":'], sess, [',"breaks":'], brk,
              [',"lessons":'], les, [',"exams":'], exs,
              [',"dayGoal":' + JSON.stringify(dg || null) +
              ',"weekGoal":' + JSON.stringify(wg || null) +
              ',"active":' + JSON.stringify(canonActive5(active)) +
              ',"settings":' + JSON.stringify(canonSettingsFull(settings)) + '}']);
            });
          });
        });
      });
    });
  }
  // Compact body JSON in chunks. Whitespace was never part of the checksum
  // (import parses either shape); dropping the indent also shrinks the file.
  // PF-8: chunked canonical text for the legacy shapes too, byte-identical
  // to canonicalState / V111 / V2 / V3 — import verification of a cap-size
  // old file no longer builds its canonical string in one synchronous task.
  function canonicalLegacyChunked(st, dg, wg, active, settings, clearedAt, declared, rawColors){
    var head, tail;
    if(declared === 3){
      head = '{"canon":3,"clearedAt":' + JSON.stringify(STORAGE.numStamp(clearedAt, 0)) + ',"subjects":';
      tail = ',"dayGoal":' + JSON.stringify(dg || null) + ',"weekGoal":' + JSON.stringify(wg || null) +
        ',"active":' + JSON.stringify(canonActive(active)) +
        ',"settings":' + JSON.stringify(canonSettings(settings)) + '}';
    }else if(declared === 2){
      head = '{"canon":2,"subjects":';
      tail = ',"dayGoal":' + JSON.stringify(dg || null) + ',"weekGoal":' + JSON.stringify(wg || null) +
        ',"active":' + JSON.stringify(canonActive(active)) +
        ',"settings":' + JSON.stringify(canonSettings(settings)) + '}';
    }else if(declared === 111){
      head = '{"subjects":';
      tail = ',"dayGoal":' + JSON.stringify(dg || null) + '}';
    }else{
      head = '{"subjects":';
      tail = ',"dayGoal":' + JSON.stringify(dg || null) + ',"weekGoal":' + JSON.stringify(wg || null) + '}';
    }
    var subjFn = declared === 111
      ? function(x){ return canonSubj(x, false); }
      : function(x){
          if(!rawColors) return canonSubj(x, true);
          return { id: x.id, name: x.name, color: rawColors[x.id] !== undefined ? rawColors[x.id] : x.color,
            goal: x.goal === undefined ? null : x.goal, weeklyGoal: x.weeklyGoal === undefined ? null : x.weeklyGoal,
            archived: x.archived === true };
        };
    return stringifyArrayChunked(st.subjects, subjFn).then(function(subj){
      return stringifyArrayChunked(st.sessions, canonRec).then(function(sess){
        return stringifyArrayChunked(st.breaks, canonRec).then(function(brk){
          return [head].concat(subj, [',"sessions":'], sess, [',"breaks":'], brk, [tail]);
        });
      });
    });
  }
  function stringifyBodyChunked(body){
    var keys = Object.keys(body), parts = ['{'], ki = 0;
    function step(){
      if(ki >= keys.length){ parts.push('}'); return Promise.resolve(parts); }
      var k = keys[ki++];
      if(ki > 1) parts.push(',');
      parts.push(JSON.stringify(k) + ':');
      var v = body[k];
      if(Array.isArray(v) && v.length > 5000){
        return stringifyArrayChunked(v, null).then(function(sub){ parts = parts.concat(sub); return step(); });
      }
      parts.push(JSON.stringify(v === undefined ? null : v));
      return step();
    }
    return step();
  }
  function sha256Hex(text){
    if(!(window.crypto && window.crypto.subtle && window.crypto.subtle.digest)) return Promise.resolve(null);
    // PF-8: accept parts; encode in ~256 KB chunks with yields instead of
    // one TextEncoder pass over a joined multi-megabyte string. WebCrypto
    // digest is one-shot, so the encoded chunks are concatenated once —
    // bytes, never a second full string.
    var parts = Array.isArray(text) ? text : [text];
    var enc = new TextEncoder(), chunks = [], total = 0, pi = 0, buf = '';
    function encStep(){
      while(pi < parts.length && buf.length < 262144) buf += parts[pi++];
      if(buf){
        var b = enc.encode(buf); chunks.push(b); total += b.length; buf = '';
      }
      if(pi < parts.length) return yieldTask().then(encStep);
      var bytes = new Uint8Array(total), off = 0;
      for(var ci = 0; ci < chunks.length; ci++){ bytes.set(chunks[ci], off); off += chunks[ci].length; }
      return Promise.resolve(bytes);
    }
    return encStep().then(function(bytes){
      return window.crypto.subtle.digest('SHA-256', bytes);
    }).then(function(buf){
      var b = new Uint8Array(buf), out = '';
      for(var i = 0; i < b.length; i++) out += (b[i] < 16 ? '0' : '') + b[i].toString(16);
      return out;
    }).catch(function(){ return null; });
  }
  function goalFromBackup(data){
    return (typeof data.dayGoal === 'number' && isFinite(data.dayGoal) && data.dayGoal > 0 && data.dayGoal <= 1440) ? Math.round(data.dayGoal) : null;
  }
  function weekGoalFromBackup(data){
    return (typeof data.weekGoal === 'number' && isFinite(data.weekGoal) && data.weekGoal > 0 && data.weekGoal <= 10080) ? Math.round(data.weekGoal) : null;
  }
  // Older v1 backups carry no checksum: they import exactly as they always did.
  function verifyImport(data){
    if(!data || typeof data !== 'object') return Promise.resolve({ ok: false, why: 'bad' });
    if(typeof data.integrity === 'undefined') return Promise.resolve({ ok: true, legacy: true });
    if(typeof data.integrity !== 'string' || !/^sha256-[0-9a-f]{64}$/i.test(data.integrity)) return Promise.resolve({ ok: false, why: 'bad' });
    // LE-18: array-length pre-caps BEFORE normalize loops over them. Every
    // bound is far past what the app itself can produce (500 subjects,
    // 250k records, 2,000 lessons, 200 exams), so a genuine file never
    // trips one; a hostile 64 MiB file of millions of tiny lesson/exam
    // objects is refused here instead of churning before the confirm.
    var preCaps = { subjects: 10000, sessions: 400000, breaks: 400000, lessons: 20000, exams: 2000 };
    for(var pk in preCaps){
      if(Array.isArray(data[pk]) && data[pk].length > preCaps[pk])
        return Promise.resolve({ ok: false, why: 'toobig' });
    }
    var norm = STORAGE.normalizeState(data);
    if(!norm) return Promise.resolve({ ok: false, why: 'bad' });
    var want = data.integrity.replace(/^sha256-/, '').toLowerCase();
    var dg = goalFromBackup(data), wg = weekGoalFromBackup(data);
    var clearedAt = (typeof data.clearedAt === 'number' && isFinite(data.clearedAt)) ? data.clearedAt : 0;
    // S1.5: the declared canonical version is enforced. Only that shape is
    // tried, so editing `canon: 4` down to 2 (or any other value) cannot
    // make a tampered file verify under a weaker shape. Files with no
    // declared version are the pre-canon legacy shapes only.
    var declared = data.canon;
    if(declared !== undefined && declared !== 2 && declared !== 3 && declared !== 4 && declared !== 5)
      return Promise.resolve({ ok: false, why: 'tampered' });
    // LE-16: exportedAt/appVersion are unhashed metadata (hashing them now
    // would refuse every genuine older file). Their shape is validated so
    // nonsense is refused, but they are never trusted for a decision.
    if(data.exportedAt !== undefined &&
       (typeof data.exportedAt !== 'string' || !isFinite(Date.parse(data.exportedAt))))
      return Promise.resolve({ ok: false, why: 'tampered' });
    if(data.appVersion !== undefined &&
       (typeof data.appVersion !== 'string' || !/^v\d+\.\d+\.\d+$/.test(data.appVersion)))
      return Promise.resolve({ ok: false, why: 'tampered' });
    // LE-4: stamps are bounded against the file's own export moment (plus
    // tolerance), not this device's clock — a backup written by a clock an
    // hour ahead verifies, and its stamps are capped on apply.
    var exportedMs = data.exportedAt ? Date.parse(data.exportedAt) : 0;
    if(!(exportedMs > 0) || exportedMs > Date.now() + 5 * 366 * 86400000) exportedMs = 0;
    var stampBound = Math.max(Date.now(), exportedMs) + 2 * 86400000;
    // LE-1: a file declaring an old canon (or pre-canon) cannot carry
    // fields that canon never hashed. Lessons/exams/lid/rev did not exist
    // in those builds, so their presence is injection, refused outright.
    // Fields genuine old files may carry outside the hash (pre-canon
    // clearedAt/settings, canon-2 clearedAt) are stripped and reported
    // instead of applied.
    var strip = null;
    if(declared !== 5){
      var injected = (Array.isArray(data.lessons) && data.lessons.length > 0) ||
                     (Array.isArray(data.exams) && data.exams.length > 0);
      [data.sessions, data.breaks].forEach(function(list){
        if(Array.isArray(list)) list.forEach(function(r){
          if(r && (r.lid !== undefined || r.rev !== undefined)) injected = true;
        });
      });
      if(data.active && (data.active.lid !== undefined || data.active.rev !== undefined ||
         data.active.revAt !== undefined ||
         data.active.rlid !== undefined || data.active.rnote !== undefined ||
         data.active.rtarget !== undefined || data.active.rrev !== undefined)) injected = true;   // ST-7
      if(injected) return Promise.resolve({ ok: false, why: 'tampered' });
      strip = {};
      if(declared === undefined || declared === 2){
        if(data.clearedAt !== undefined) strip.clearedAt = true;
      }
      if(declared === undefined && data.settings !== undefined) strip.settings = true;
      if(!strip.clearedAt && !strip.settings) strip = null;
    }
    // S1.5: applied values must already be in range and integral. Clamping
    // them into the canonical form let tampering that normalises to the
    // same value verify (dayGoal 1440 -> 100000, mute 1 -> 3, ...).
    function intOk(v, lo, hi){ return typeof v === 'number' && isFinite(v) && Math.floor(v) === v && v >= lo && v <= hi; }
    if(data.dayGoal !== undefined && data.dayGoal !== null && !intOk(data.dayGoal, 0, 1440)) return Promise.resolve({ ok: false, why: 'tampered' });
    if(data.weekGoal !== undefined && data.weekGoal !== null && !intOk(data.weekGoal, 0, 10080)) return Promise.resolve({ ok: false, why: 'tampered' });
    if(data.clearedAt !== undefined && !intOk(data.clearedAt, 0, 1e15)) return Promise.resolve({ ok: false, why: 'tampered' });
    if(data.settings !== undefined){
      if(!data.settings || typeof data.settings !== 'object') return Promise.resolve({ ok: false, why: 'tampered' });
      var applied = settingsFromBackup(data.settings), sk;
      for(sk in data.settings){
        if(sk === 'v'){ if((declared === 4 || declared === 5) && data.settings.v !== 1) return Promise.resolve({ ok: false, why: 'tampered' }); continue; }
        if(!(sk in settingsDefaults())){ if(declared === 4 || declared === 5) return Promise.resolve({ ok: false, why: 'tampered' }); continue; }
        if(applied[sk] === undefined || applied[sk] !== data.settings[sk])
          return Promise.resolve({ ok: false, why: 'tampered' });
      }
    }
    if(declared === 5){
      if(data.app !== 'mzakerati' || data.v !== 1) return Promise.resolve({ ok: false, why: 'tampered' });
      if(!intOk(data.schema, 1, SCHEMA)) return Promise.resolve({ ok: false, why: 'tampered' });
      var c5 = data.counts;
      if(!c5 || !intOk(c5.subjects, 0, 1e9) || !intOk(c5.sessions, 0, 1e9) || !intOk(c5.breaks, 0, 1e9) ||
         !intOk(c5.lessons, 0, 1e9) || !intOk(c5.exams, 0, 1e9))
        return Promise.resolve({ ok: false, why: 'tampered' });
      // F2: counts match the normalised state AND the raw arrays; a record
      // normalisation would drop must not verify under the original hash.
      if(c5.subjects !== norm.subjects.length || c5.sessions !== norm.sessions.length ||
         c5.breaks !== norm.breaks.length || c5.lessons !== (norm.lessons || []).length || c5.exams !== (norm.exams || []).length)
        return Promise.resolve({ ok: false, why: 'tampered' });
      if(!Array.isArray(data.subjects) || !Array.isArray(data.sessions) || !Array.isArray(data.breaks) ||
         !Array.isArray(data.lessons) || !Array.isArray(data.exams) ||
         c5.subjects !== data.subjects.length || c5.sessions !== data.sessions.length ||
         c5.breaks !== data.breaks.length || c5.lessons !== data.lessons.length || c5.exams !== data.exams.length)
        return Promise.resolve({ ok: false, why: 'tampered' });
      // F2: applied values already in range and integral — no clamp-then-verify.
      var lists5 = [data.subjects, data.sessions, data.breaks, data.lessons, data.exams], li5, ri5;
      for(li5 = 0; li5 < lists5.length; li5++){
        for(ri5 = 0; ri5 < lists5[li5].length; ri5++){
          var rec5 = lists5[li5][ri5];
          if(rec5 && rec5.upd !== undefined && !intOk(rec5.upd, 0, 1e15))
            return Promise.resolve({ ok: false, why: 'tampered' });
        }
      }
      for(var lj = 0; lj < data.lessons.length; lj++){
        var lr = data.lessons[lj];
        if(!lr || typeof lr !== 'object' || typeof lr.id !== 'string' || !lr.id || lr.id.length > 24 ||
           typeof lr.sid !== 'string' || !lr.sid ||
           typeof lr.title !== 'string' || !lr.title.trim() || lr.title !== lr.title.trim() || lr.title.length > 60 ||
           (lr.status !== 'todo' && lr.status !== 'doing' && lr.status !== 'done' && lr.status !== 'review') ||
           typeof lr.ord !== 'number' || !isFinite(lr.ord) ||
           !intOk(lr.createdAt, 0, 1e15) ||
           !(lr.doneAt === null || intOk(lr.doneAt, 0, 1e15)) ||
           (lr.status === 'done' && !intOk(lr.doneAt, 0, 1e15)) ||
           (lr.status !== 'done' && lr.doneAt !== null) ||
           // F3: applied review values already in range — absent means the
           // Stage-A default, anything present must be exactly applicable.
           (lr.revStep !== undefined && !intOk(lr.revStep, 0, 5)) ||
           (lr.revDue !== undefined && lr.revDue !== null &&
             !intOk(lr.revDue, 946684800000, Date.now() + 5 * 366 * 86400000)) ||
           // LE-3: the calendar day, when present, is an exact padded
           // YYYY-MM-DD real date riding with its epoch — never alone.
           (lr.revDueDay !== undefined && lr.revDueDay !== null &&
             !(validDayKey(lr.revDueDay) === lr.revDueDay &&
               intOk(lr.revDue, 946684800000, Date.now() + 5 * 366 * 86400000))) ||
           (lr.revLast !== undefined && lr.revLast !== null && !intOk(lr.revLast, 1, stampBound)))
          return Promise.resolve({ ok: false, why: 'tampered' });
      }
      // F1: applied exam values already in range and integral. L08: the
      // date need not be local midnight HERE — it was local midnight in
      // the timezone that wrote the file; normalize snaps it to the
      // nearest local midnight and the fingerprint below is computed on
      // the raw declared values, so a moved date still fails the hash.
      for(var ej = 0; ej < data.exams.length; ej++){
        var er5 = data.exams[ej];
        if(!er5 || typeof er5 !== 'object' || typeof er5.id !== 'string' || !er5.id || er5.id.length > 24 ||
           typeof er5.sid !== 'string' || !er5.sid ||
           !intOk(er5.date, 946684800000, Date.now() + 5 * 366 * 86400000) ||
           (er5.dateDay !== undefined && er5.dateDay !== null &&
             validDayKey(er5.dateDay) !== er5.dateDay) ||
           typeof er5.title !== 'string' || er5.title !== er5.title.trim() || er5.title.length > 60 ||
           !(er5.targetMins === null || intOk(er5.targetMins, 1, 100000)) ||
           !intOk(er5.planStart, 0, stampBound) ||
           !intOk(er5.createdAt, 0, 1e15))
          return Promise.resolve({ ok: false, why: 'tampered' });
      }
      for(var sj5 = 0; sj5 < data.sessions.length; sj5++){
        var sr5 = data.sessions[sj5];
        if(sr5 && sr5.lid !== undefined &&
           (typeof sr5.lid !== 'string' || !sr5.lid || sr5.lid.length > 24))
          return Promise.resolve({ ok: false, why: 'tampered' });
      }
      if(data.active && data.active.lid !== undefined &&
         (typeof data.active.lid !== 'string' || !data.active.lid || data.active.lid.length > 24))
        return Promise.resolve({ ok: false, why: 'tampered' });
      // F3: the review marker is applied only as exactly 1 with its lesson.
      if(data.active && data.active.rev !== undefined &&
         !(data.active.rev === 1 && typeof data.active.lid === 'string' && data.active.lid))
        return Promise.resolve({ ok: false, why: 'tampered' });
      // LE-2: the marking instant is applied only as a real instant at or
      // after the session start, riding with the marker it belongs to.
      if(data.active && data.active.revAt !== undefined &&
         !(data.active.rev === 1 && typeof data.active.lid === 'string' && data.active.lid &&
           intOk(data.active.revAt, 946684800000, stampBound) &&
           typeof data.active.s === 'number' && data.active.revAt >= data.active.s))
        return Promise.resolve({ ok: false, why: 'tampered' });
      // ST-7: resume stash, applied values already in range.
      if(data.active && (data.active.rlid !== undefined || data.active.rnote !== undefined ||
         data.active.rtarget !== undefined || data.active.rrev !== undefined)){
        var ra = data.active;
        if(ra.type !== 'break' ||
           (ra.rlid !== undefined && (typeof ra.rlid !== 'string' || !ra.rlid || ra.rlid.length > 24)) ||
           (ra.rnote !== undefined && (typeof ra.rnote !== 'string' || ra.rnote.length > 40)) ||
           (ra.rtarget !== undefined && !intOk(ra.rtarget, 1, 600)) ||
           (ra.rrev !== undefined && !(ra.rrev === 1 && typeof ra.rlid === 'string' && ra.rlid)))
          return Promise.resolve({ ok: false, why: 'tampered' });
      }
      // LE-16: canon 5 is a closed shape. Unknown keys anywhere, a break
      // carrying a lid, fractional instants, or a subject name/colour the
      // exporter could never have written are tampering, not tolerance —
      // normalisation would otherwise silently rewrite them into the hash.
      var topKeys = { app: 1, v: 1, canon: 1, schema: 1, appVersion: 1, exportedAt: 1,
        counts: 1, subjects: 1, sessions: 1, breaks: 1, lessons: 1, exams: 1,
        active: 1, clearedAt: 1, dayGoal: 1, weekGoal: 1, settings: 1, integrity: 1 };
      for(var tk in data) if(!topKeys[tk]) return Promise.resolve({ ok: false, why: 'tampered' });
      for(var ck in c5) if(['subjects','sessions','breaks','lessons','exams'].indexOf(ck) < 0)
        return Promise.resolve({ ok: false, why: 'tampered' });
      var recKeys = [
        { id: 1, name: 1, color: 1, goal: 1, weeklyGoal: 1, archived: 1, upd: 1 },
        { id: 1, sid: 1, s: 1, e: 1, note: 1, lid: 1, upd: 1 },
        { id: 1, sid: 1, s: 1, e: 1, note: 1, upd: 1 },
        { id: 1, sid: 1, title: 1, status: 1, ord: 1, createdAt: 1, upd: 1, doneAt: 1, revStep: 1, revDue: 1, revDueDay: 1, revLast: 1 },
        { id: 1, sid: 1, date: 1, dateDay: 1, title: 1, targetMins: 1, planStart: 1, createdAt: 1, upd: 1 }
      ];
      for(var lk = 0; lk < lists5.length; lk++){
        for(var rk = 0; rk < lists5[lk].length; rk++){
          var rr = lists5[lk][rk];
          if(!rr || typeof rr !== 'object') return Promise.resolve({ ok: false, why: 'tampered' });
          for(var kk in rr) if(!recKeys[lk][kk]) return Promise.resolve({ ok: false, why: 'tampered' });
        }
      }
      for(var sb5 = 0; sb5 < data.subjects.length; sb5++){
        var su5 = data.subjects[sb5];
        if(typeof su5.id !== 'string' || !su5.id || su5.id.length > 24 ||
           typeof su5.name !== 'string' || !su5.name || su5.name !== su5.name.trim() || su5.name.length > 24 ||
           STORAGE.cleanColor(su5.color) !== su5.color)
          return Promise.resolve({ ok: false, why: 'tampered' });
      }
      var fracBad = false;
      [data.sessions, data.breaks].forEach(function(list){
        list.forEach(function(r){
          if(!intOk(r.s, 946684800000, stampBound) || !intOk(r.e, 946684800000, stampBound + 86400000))
            fracBad = true;
        });
      });
      if(fracBad) return Promise.resolve({ ok: false, why: 'tampered' });
      if(data.active !== null && data.active !== undefined){
        var aa5 = data.active, actKeys = { type: 1, sid: 1, s: 1, target: 1, targetHit: 1, note: 1, lid: 1, rev: 1, revAt: 1, upd: 1, rlid: 1, rnote: 1, rtarget: 1, rrev: 1 };   // ST-7 + LE-2
        if(!aa5 || typeof aa5 !== 'object' ||
           (aa5.type !== 'study' && aa5.type !== 'break') ||
           !intOk(aa5.s, 946684800000, stampBound) ||
           !(aa5.sid === null || aa5.sid === undefined || (typeof aa5.sid === 'string' && aa5.sid.length <= 24)) ||
           (aa5.upd !== undefined && !intOk(aa5.upd, 0, 1e15)) ||
           (aa5.target !== undefined && aa5.target !== null && !intOk(aa5.target, 1, 600)) ||
           (aa5.note !== undefined && aa5.note !== null && typeof aa5.note !== 'string'))
          return Promise.resolve({ ok: false, why: 'tampered' });
        for(var ak in aa5) if(!actKeys[ak]) return Promise.resolve({ ok: false, why: 'tampered' });
      }
    }
    if(declared === 4){
      if(data.app !== 'mzakerati' || data.v !== 1) return Promise.resolve({ ok: false, why: 'tampered' });
      if(!intOk(data.schema, 1, SCHEMA)) return Promise.resolve({ ok: false, why: 'tampered' });
      var c = data.counts;
      if(!c || !intOk(c.subjects, 0, 1e9) || !intOk(c.sessions, 0, 1e9) || !intOk(c.breaks, 0, 1e9))
        return Promise.resolve({ ok: false, why: 'tampered' });
      if(c.subjects !== norm.subjects.length || c.sessions !== norm.sessions.length || c.breaks !== norm.breaks.length)
        return Promise.resolve({ ok: false, why: 'tampered' });
      // Counts must also match the raw arrays: adding a record that
      // normalisation drops must not verify under the original hash.
      if(!Array.isArray(data.subjects) || !Array.isArray(data.sessions) || !Array.isArray(data.breaks) ||
         c.subjects !== data.subjects.length || c.sessions !== data.sessions.length || c.breaks !== data.breaks.length)
        return Promise.resolve({ ok: false, why: 'tampered' });
      var lists = [data.subjects, data.sessions, data.breaks], li, ri2;
      for(li = 0; li < lists.length; li++){
        if(!Array.isArray(lists[li])) continue;
        for(ri2 = 0; ri2 < lists[li].length; ri2++){
          var rec = lists[li][ri2];
          if(rec && rec.upd !== undefined && !intOk(rec.upd, 0, 1e15))
            return Promise.resolve({ ok: false, why: 'tampered' });
        }
      }
    }
    var rawColors = Object.create(null);   // DI-11
    if(data && Array.isArray(data.subjects)){
      for(var ri = 0; ri < data.subjects.length; ri++){
        var rs = data.subjects[ri];
        if(rs && typeof rs.id === 'string') rawColors[rs.id] = rs.color;
      }
    }
    function check(canonText, legacy){
      return sha256Hex(canonText).then(function(hex){
        if(!hex) return { ok: false, why: 'nocrypto' };
        return want === hex ? { ok: true, legacy: !!legacy, strip: strip } : { ok: false, why: 'tampered' };
      });
    }
    // LE-4: fingerprint the RAW declared stamps (what the exporting build
    // hashed) while the applied state carries them capped to this clock.
    function fpWithRawStamps(){
      var raw = Object.create(null);
      [data.subjects, data.sessions, data.breaks, data.lessons || [], data.exams || []].forEach(function(list){
        if(Array.isArray(list)) list.forEach(function(r){ if(r && typeof r.id === 'string') raw[r.id] = r; });
      });
      function cp(list, fields, dropAbsent){
        return (list || []).map(function(r){
          var src = raw[r.id];
          if(!src) return r;
          var c = {}, k;
          for(k in r) c[k] = r[k];
          fields.forEach(function(f){ if(src[f] !== undefined) c[f] = src[f]; });
          // LE-3: normalize derives a calendar day for records that never
          // carried one; the fingerprint must not invent it, or every
          // pre-field canon-5 file would fail its own checksum.
          (dropAbsent || []).forEach(function(f){ if(src[f] === undefined) delete c[f]; });
          return c;
        });
      }
      return { subjects: cp(norm.subjects, ['upd']),
        sessions: cp(norm.sessions, ['upd']),
        breaks: cp(norm.breaks, ['upd']),
        lessons: cp(norm.lessons, ['createdAt', 'upd', 'doneAt', 'revLast', 'revDue', 'revDueDay'], ['revDueDay']),
        exams: cp(norm.exams, ['date', 'dateDay', 'planStart', 'createdAt', 'upd'], ['dateDay']) };
    }
    // PF-8: every declared shape verifies through its chunked builder.
    function checkP(promise, legacy){
      return promise.then(function(parts){ return check(parts, legacy); });
    }
    if(declared === 5){
      // L08 + LE-4: raw declared dates/stamps are fingerprinted; the
      // applied state is the snapped/capped normalize.
      return checkP(canonicalStateV5Chunked(fpWithRawStamps(), dg, wg, data.active, data.settings, clearedAt, data.counts, data.schema));
    }
    if(declared === 4) return checkP(canonicalStateV4Chunked(fpWithRawStamps(), dg, wg, data.active, data.settings, clearedAt, data.counts, data.schema));
    if(declared === 3) return checkP(canonicalLegacyChunked(norm, dg, wg, data.active, data.settings, clearedAt, 3));
    if(declared === 2){
      return checkP(canonicalLegacyChunked(norm, dg, wg, data.active, data.settings, clearedAt, 2)).then(function(v){
        if(v.ok || v.why === 'nocrypto') return v;
        return checkP(canonicalLegacyChunked(norm, dg, wg, data.active, data.settings, clearedAt, 2, rawColors));
      });
    }
    return checkP(canonicalLegacyChunked(norm, dg, wg, null, null, 0, 0)).then(function(v){
      if(v.ok || v.why === 'nocrypto') return v;
      return checkP(canonicalLegacyChunked(norm, dg, wg, null, null, 0, 111), true);
    });
  }
  function doExportCsv(){
    if(refuseNewer()) return Promise.resolve(false);
    if(!hydrated){ showToast('التطبيق لسه بيقرأ بياناتك — استنى لحظة وجرّب تاني'); return Promise.resolve(false); }
    state = load();
    if(!state) return Promise.resolve(false);
    // LE-14: the lesson rides along (a dangling link says so), overnight
    // rows carry their end date, and the toast counts sessions and
    // breaks separately instead of calling breaks «جلسات». Times are
    // device-local; the toast states the scope.
    // PF-8: rows are built in chunks with yields and handed to Blob as
    // parts — the old build sorted a merged 250k-row array and joined
    // one string synchronously (~2.1 s on the audit VM). Both lists are
    // start-sorted, so the merge is two pointers; a tie takes the
    // session first, as the stable sort did.
    var lessonTitles = Object.create(null);
    (state.lessons || []).forEach(function(l){ lessonTitles[l.id] = l.title; });
    var ses = state.sessions, brk = state.breaks;
    var nSes = ses.length, nBrk = brk.length;
    var parts = ['\uFEFFالتاريخ,النوع,المادة,الدرس,من,إلى,تاريخ النهاية,المدة بالدقائق,المدة المقروءة,ملاحظة'];
    var i = 0, j = 0;
    function rowFor(r, isStudy){
      var ms = r.e - r.s;
      return [
        dayKey(r.s), isStudy ? 'مذاكرة' : 'استراحة',
        r.sid ? subjectName(state, r.sid) : (isStudy ? 'مادة قديمة' : 'استراحة عامة'),
        isStudy && r.lid ? (lessonTitles[r.lid] || 'درس محذوف') : '',
        fmtTime(r.s), fmtTime(r.e),
        dayKey(r.e) !== dayKey(r.s) ? dayKey(r.e) : '',
        // Two decimals, rounded: flooring to 0.1 undercounted every sum
        // built on the column (20s read 0.3, not 0.33).
        Math.round(ms / 600) / 100, fmtDur(ms), isStudy ? (r.note || '') : ''
      ].map(csvCell).join(',');
    }
    function step(){
      var rows = [], n = 0;
      while(n < 5000 && (i < nSes || j < nBrk)){
        if(j >= nBrk || (i < nSes && ses[i].s <= brk[j].s)) rows.push(rowFor(ses[i++], true));
        else rows.push(rowFor(brk[j++], false));
        n++;
      }
      if(rows.length) parts.push('\r\n' + rows.join('\r\n'));
      if(i < nSes || j < nBrk) return yieldTask().then(step);
      var blob = new Blob(parts, { type: 'text/csv;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'mzakerati-sessions-' + dayKey(Date.now()) + '.csv';
      document.body.appendChild(a);
      a.click();
      setTimeout(function(){ URL.revokeObjectURL(url); try{ a.remove(); }catch(e){} }, 1500);
      showToast('اتصدّر ملف CSV بـ ' + sesCount(nSes) +
        (nBrk ? ' و' + brkCount(nBrk) : '') +
        ' · المواعيد بتوقيت الجهاز');
      return Promise.resolve(true);
    }
    return step();
  }

  // Signed with a SHA-256 checksum over the data (not over the file), so a
  // truncated or edited backup is caught on import instead of quietly landing.
  // v18 (V18-26): the one place that records a backup, called only after the
  // user confirms the file landed.
  function recordExport(dirtyAtExport, exportedAtMs){
    // 13: edits made while the file was hashing / awaiting confirmation
    // are not in the file; subtract only what the snapshot carried.
    if(typeof dirtyAtExport === 'number')
      settingsSet({ lastExport: exportedAtMs || Date.now(), bannerDismiss: 0 }, { dirtySubtract: dirtyAtExport });
    else settingsSet({ lastExport: Date.now(), dirtyCount: 0, bannerDismiss: 0 });
    showToast('تمام — سجّلت النسخة');
    if(screen === 'home') render();
  }
  // U-21: the body the backup file is made of, in one place, so a check can
  // read exactly what an export would carry.
  // A12: the file is built from a copy taken before the digest, so an edit that
  // lands while the hash is being computed cannot leave the file disagreeing
  // with its own checksum.
  function copyRecOut(r){
    var o = { id: r.id, sid: r.sid, s: r.s, e: r.e };
    if(r.note) o.note = r.note;
    if(r.lid) o.lid = r.lid;
    // R1.5: the record stamp travels with the file. It was dropped here, so no
    // checksum could cover it and an edited `upd` decided the merge after import.
    if(r.upd) o.upd = r.upd;
    return o;
  }
  function copySubjOut(x){
    var o = { id: x.id, name: x.name, color: x.color, goal: x.goal === undefined ? null : x.goal,
      weeklyGoal: x.weeklyGoal === undefined ? null : x.weeklyGoal, archived: x.archived === true };
    if(x.upd) o.upd = x.upd;
    return o;
  }
  function exportBody(){
    var raw = state || STORAGE.emptyState();
    var st = STORAGE.normalizeState(raw, { keepFuture: true }) || raw;   // Cloud D-02: export every stored record
    var cleanSettings = settingsFromBackup(settingsCopy());
    cleanSettings.v = 1;
    if(cleanSettings.migrated === undefined) cleanSettings.migrated = 1;
    var dg = cleanSettings.dayGoal || null, wg = cleanSettings.weekGoal || null;
    return {
        app: 'mzakerati', v: 1,
        // D-08: which canonical shape the checksum was taken over. Older builds
        // wrote no such field, which is how their files are still recognised.
        // A08: 3 adds the clear stamp to the covered fields. R1.5: 4 adds the
        // record stamps, the applied settings and the counts.
        canon: 5,   // F2: 5 adds lessons, lid and the extended counts; F1 populates exams
        // v15: the file says which build made it and how much it holds, so an
        // import from a future version can be refused politely instead of
        // landing half-understood.
        schema: SCHEMA, appVersion: APP_VERSION,
        exportedAt: new Date().toISOString(),
        counts: { subjects: st.subjects.length, sessions: st.sessions.length, breaks: st.breaks.length, lessons: (st.lessons || []).length, exams: (st.exams || []).length },
        subjects: st.subjects.map(copySubjOut), sessions: st.sessions.map(copyRecOut), breaks: st.breaks.map(copyRecOut),
        lessons: (st.lessons || []).map(canonLesson), exams: (st.exams || []).map(canonExam),
        active: st.active ? { type: st.active.type, sid: st.active.sid, s: st.active.s, target: st.active.target, targetHit: st.active.targetHit, note: st.active.note, lid: st.active.lid, rev: st.active.rev, revAt: st.active.revAt, upd: st.active.upd, rlid: st.active.rlid, rnote: st.active.rnote, rtarget: st.active.rtarget, rrev: st.active.rrev } : null,   // F3: rev rides inside canon 5; DI-12: upd too; ST-7: resume stash too
        // A08: the clear stamp travels with the file, so restoring a backup
        // cannot bring back a timer this build had already closed.
        clearedAt: STORAGE.numStamp(st.clearedAt, 0),
        dayGoal: dg, weekGoal: wg,
        // U-21: the whole settings record, additive. dayGoal and weekGoal stay
        // exactly where they were so an older build still reads this file.
        settings: cleanSettings
    };
  }
  function doExport(){
    // R1.6: a page reading a newer record writes nothing, a file included.
    if(refuseNewer()) return Promise.resolve();
    state = load();
    // D-16: a state that has not been read yet is not an empty history. This
    // used to return a resolved promise and nothing else: the user tapped
    // "backup" and the app did nothing at all, without a word.
    // A04: and a page that has not finished reading is not a page that can
    // write a complete backup.
    if(!state || !hydrated){
      showToast('مش قادر أقرأ بياناتك دلوقتي — استنى لحظة وجرّب تاني');
      return Promise.resolve();
    }
    // D-08: the hash is taken over exactly what the file carries, timer and
    // settings included. A12: and the body is built once, here, before the
    // digest, so an edit during the hash cannot produce a file that fails its
    // own checksum.
    var body;
    try{
      body = exportBody();
    }catch(e){
      showToast('مش قادر أجهّز ملف النسخة الاحتياطية — جرّب تاني');
      return Promise.resolve();
    }
    // PF-8: the body is already built from a normalised state and its
    // copies carry exactly the canonical fields, so the checksum is taken
    // over the body directly — normalising it a second time was a whole
    // extra cap-scale pass. (b6-export-canon-parts locks byte-equality
    // against the normalised form on a rich fixture.)
    var canonState = body;
    var canHash = !!(window.crypto && window.crypto.subtle && window.crypto.subtle.digest);
    var wroteOut = false;
    function writeOut(hex){
      if(wroteOut) return;
      wroteOut = true;
      if(hex) body.integrity = 'sha256-' + hex;
      return stringifyBodyChunked(body).then(function(parts){
      var blob = new Blob(parts, { type: 'application/json' });   // PF-8: parts, no join
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'mzakerati-' + dayKey(Date.now()) + '.json';
      document.body.appendChild(a);
      a.click();
      setTimeout(function(){ URL.revokeObjectURL(url); a.remove(); }, 1500);
      // v18 (V18-26): a.click() on a blob URL is fire-and-forget. In an
      // installed PWA on iOS it can open a preview instead of saving, and the
      // user can dismiss it — and the app then stopped nudging for a backup and
      // printed a date for a file that does not exist. The nudge is cleared
      // only when the user says the file landed.
      showToast('اتعمل ملف النسخة الاحتياطية');
      askConfirm({
        title: 'النسخة اتحفظت؟',
        body: 'لو الملف نزل على جهازك، دوس «اتحفظ» وأنا أسجّل إن عندك نسخة. لو اتقفل أو مكانش فيه مكان للحفظ، دوس «لسه» وأنا هفضل أذكّرك.',
        yes: 'اتحفظ',
        no: 'لسه',
        onYes: function(){ recordExport(body.settings ? body.settings.dirtyCount : dirtyCount(), Date.parse(body.exportedAt) || Date.now()); },
        onNo: function(){ showToast('لسه من غير نسخة — هفضل أذكّرك'); }
      });
      });
    }
    // A12: a browser without WebCrypto used to write the file with no warning at
    // all, and the app promised a signed backup. It says so instead.
    if(!canHash){
      showToast('المتصفح ده مش بيدعم بصمة الملف — النسخة هتتحفظ من غير تحقق');
      return writeOut(null);
    }
    return canonicalStateV5Chunked(canonState, body.dayGoal, body.weekGoal, body.active, body.settings, body.clearedAt, body.counts, SCHEMA)
    .then(function(canon){ return sha256Hex(canon); }).then(function(hex){
      if(!hex) showToast('مش قادر أحسب بصمة الملف — النسخة هتتحفظ من غير تحقق');
      return writeOut(hex);
    }).catch(function(){
      // S1.6: an unsigned file is never written silently.
      showToast('مش قادر أحسب بصمة الملف — النسخة هتتحفظ من غير تحقق');
      return writeOut(null);
    });
  }

  // R1.8: the largest file this app can produce: 250,000 records across the two
  // lists, a 40-character note each, a 24-character id each, indented one space.
  // Measured at about 37 MB; 64 MiB leaves room for the subjects and the rest.
  var MAX_BACKUP_BYTES = 67108864;
  var fileIn = document.getElementById('fileIn');
  // A08: the destructive operations share one gate. A safety copy that did not
  // land is not a safety net, so the operation waits for an explicit "continue
  // without one" instead of running under a promise nobody checked.
  function safetyGate(label, onGo, onCancel){
    snapshot(label).then(function(ok){
      if(ok){ onGo(); return; }
      askConfirm({
        title: 'مفيش نسخة أمان',
        body: 'مش قادر أحفظ نسخة من الوضع الحالي قبل التغيير ده. لو كمّلت من غير نسخة، مش هينفع أرجّع اللي هيتغيّر.',
        yes: 'كمّل من غير نسخة',
        no: 'بلاش',
        onYes: onGo,
        onNo: function(){ if(onCancel) onCancel(); }
      });
    }).catch(function(){
      showToast('مش قادر أحفظ نسخة أمان — جرّب تاني');
      if(onCancel) onCancel();
    });
  }
  fileIn.addEventListener('change', function(){
    var f = fileIn.files && fileIn.files[0];
    if(!f) return;
    // A04: a file cannot be imported into a history that has not been read yet.
    if(!hydrated){
      fileIn.value = '';
      showToast('التطبيق لسه بيقرأ بياناتك — استنى لحظة وجرّب تاني');
      return;
    }
    // A12: a file larger than any real backup is refused before it is read into
    // memory, and a read that fails says so instead of doing nothing.
    // R1.8: the cap is the app's own ceiling, not a round number. 250,000
    // records with a note each is about 37 MB of JSON, so a 25 MiB cap refused
    // backups this app had written itself.
    if(f.size > MAX_BACKUP_BYTES){
      fileIn.value = '';
      showToast('الملف أكبر من الحد الأقصى للنسخ الاحتياطية — مش هينفع أقراه');
      return;
    }
    var r = new FileReader();
    r.onerror = function(){ fileIn.value = ''; showToast('مش قادر أقرأ الملف'); };
    r.onabort = function(){ fileIn.value = ''; };
    r.onload = function(){
      var data = null, norm = null;
      try{ data = JSON.parse(String(r.result)); }catch(e){}
      // D-10: the schema is read before the file is normalised. normalize()
      // refuses a newer file by returning state:null, so the shape check below
      // answered "الملف مش صالح" and the newer-build message was unreachable for
      // exactly the file it was written for.
      var fileSchema = (data && typeof data.schema === 'number' && isFinite(data.schema)) ? data.schema : 1;
      if(data && typeof data === 'object' && fileSchema > SCHEMA){
        fileIn.value = '';
        showToast('الملف ده من نسخة أحدث من التطبيق، حدّث الأول');
        return;
      }
      try{
        if(data && typeof data === 'object' && Array.isArray(data.sessions)) norm = STORAGE.normalize(data);
      }catch(e){}
      var s = norm ? norm.state : null;
      // D-15: a file this app wrote that carries settings, goals or a running
      // timer and no records yet is a valid backup — a new user's first export
      // is exactly that. The emptiness test stays for a file that is not ours at
      // all; the checksum below still decides whether it is intact.
      var ours = !!(data && typeof data === 'object' && data.app === 'mzakerati');
      if(!s || (!ours && !s.subjects.length && !s.sessions.length && !s.breaks.length)){
        fileIn.value = '';
        showToast('الملف مش صالح');
        return;
      }
      // The checksum is checked before anything is touched: a tampered or
      // truncated file stops here, and an old unsigned backup still imports.
      // D-01 / D-14: verifyImport reads the file through the normaliser and the
      // crypto call, and either can throw on a shape it did not expect. A throw
      // used to end this handler before any promise existed: no message, and a
      // button that looks broken. It is a rejected file now.
      try{
        verifyImport(data).then(function(v){
          if(!v.ok){
            fileIn.value = '';
            showToast(v.why === 'nocrypto' ? 'المتصفح مش بيدعم التحقق من بصمة الملف — مش هيتستورد'
              : v.why === 'toobig' ? 'الملف أكبر من اللي التطبيق يقدر يستورده — مش هيتستورد'
              : 'الملف متغيّر أو ناقص — مش هيتستورد');
            return;
          }
          // LE-1: fields outside an old file's checksum are stripped,
          // never applied, and the report says so.
          if(v.strip){
            if(v.strip.clearedAt) s.clearedAt = 0;
            if(v.strip.settings) delete data.settings;
          }
          takeImport(s, data, norm.report, v.strip);
        }).catch(function(){
          // A08: a verification that threw is a rejected file, not a reason to
          // import it. This catch used to import it.
          fileIn.value = '';
          showToast('الملف مش صالح');
        });
      }catch(e){
        fileIn.value = '';
        showToast('الملف مش صالح');
      }
    };

    function doImport(s, data, openAsk){
      if(refuseNewer()){ fileIn.value = ''; return; }
      safetyGate('import', function(){
        var pendingPatch = {}, sk;
        if(data && data.settings && typeof data.settings === 'object'){
          var clean = settingsFromBackup(data.settings);
          // S1.5: an older canonical shape only covered some settings;
          // only covered fields are applied from such a file.
          var covered = (data.canon === 4 || data.canon === 5) ? null
            : { dayGoal: 1, weekGoal: 1, mute: 1, snooze: 1, bannerDismiss: 1 };
          for(sk in clean) if(!covered || covered[sk]) pendingPatch[sk] = clean[sk];
        }else if(data && typeof data.dayGoal === 'number' && data.dayGoal > 0 && data.dayGoal <= 1440){
          pendingPatch.dayGoal = Math.round(data.dayGoal);
        }
        var wg = data ? weekGoalFromBackup(data) : null;
        if(wg !== null) pendingPatch.weekGoal = wg;
        // The reset wins over the file, not the other way round.
        pendingPatch.dirtyCount = 0;
        pendingPatch.bannerDismiss = 0;
        fileIn.value = '';
        replaceStateAtomic(s, pendingPatch).then(function(r){
          if(!r || !r.ok){
            paintSaveWarning(SAVE_FAIL_MSG);
            showToast(SAVE_FAIL_MSG);
            return;
          }
          sesFilter = null;
          refreshScreen();
          if(r.settingsOk === false){
            paintSaveWarning(SAVE_FAIL_MSG);
            showToast('رجعت البيانات بس الإعدادات ما اتحفظتش — جرّب تاني');
          }
          else if(!s.sessions.length && !s.subjects.length) showToast('مفيش جلسات في النسخة — رجعت الإعدادات بس');
          else showToast('رجعت ' + sesCount(s.sessions.length));
          if(openAsk) setTimeout(openEndSheet, 120);
        }, function(){
          paintSaveWarning(SAVE_FAIL_MSG);
          showToast(SAVE_FAIL_MSG);
        });
      }, function(){ fileIn.value = ''; });
    }

    // v15: the import says exactly what it will keep and what it will drop,
    // before it commits. A silent drop on restore is the worst failure this app
    // can have; the old flow said "رجعت البيانات" either way.
    function takeImport(s, data, report, strip){
      var d = (report && report.dropped) ? report.dropped : null;
      var removed = d ? (d.badShape + d.before2000 + d.future + d.endBeforeStart + d.tooLong + d.capped) : 0;
      var rows = [];
      if(d){
        if(d.badShape) rows.push({ k: 'سجلات شكلها مش مفهوم', v: d.badShape });
        if(d.before2000) rows.push({ k: 'تواريخ قبل سنة 2000', v: d.before2000 });
        if(d.future) rows.push({ k: 'تواريخ في المستقبل', v: d.future });
        if(d.endBeforeStart) rows.push({ k: 'نهاية قبل البداية', v: d.endBeforeStart });
        if(d.tooLong) rows.push({ k: 'أطول من 24 ساعة', v: d.tooLong });
        // U-13: when a file was too large, that row is the first thing the
        // user reads. It is the one row that says records were dropped.
        if(d.capped){ rows.unshift({ k: 'زيادة عن الحد الأقصى', v: d.capped }); }
        if(d.orphanSubject) rows.push({ k: 'جلسات من غير مادة (اتحفظت في «مادة قديمة»)', v: d.orphanSubject });
        if(d.duplicate) rows.push({ k: 'سجلات بنفس الرقم (اتصلّح رقمها)', v: d.duplicate });
        if(d.lessons) rows.push({ k: 'دروس مش صالحة اتشالت', v: d.lessons });
        if(d.exams) rows.push({ k: 'امتحانات مش صالحة اتشالت', v: d.exams });
      }
      if(strip) rows.push({ k: 'حقول مش مغطاة ببصمة الملف اتشالت', v: '✓' });
      if(data && data.counts && typeof data.counts === 'object'){
        // LE-8: every list's declared count is checked against what lands.
        var real = { subjects: s.subjects.length, sessions: s.sessions.length, breaks: s.breaks.length,
          lessons: (s.lessons || []).length, exams: (s.exams || []).length };
        var countNames = { subjects: 'المواد', sessions: 'الجلسات', breaks: 'الاستراحات', lessons: 'الدروس', exams: 'الامتحانات' };
        for(var ck2 in real){
          if(typeof data.counts[ck2] === 'number' && data.counts[ck2] !== real[ck2])
            rows.push({ k: 'عدد ' + countNames[ck2] + ' في الملف مش مطابق', v: data.counts[ck2] + ' → ' + real[ck2] });
        }
      }
      var head = importHead(s, removed, load());
      askConfirm({
        title: 'استيراد نسخة احتياطية',
        body: head + '\nالبيانات الحالية هتتستبدل بالنسخة دي.',
        list: rows,
        yes: 'استورد',
        // R1.8: a cancelled confirmation left the chosen file in the input, so
        // picking the same file again fired no change event.
        onNo: function(){ fileIn.value = ''; },
        onYes: function(){
          if(s.active){
            askConfirm({
              title: 'فيها مؤقت مفتوح',
              body: 'النسخة فيها مؤقت بدأ ' + fmtTime(s.active.s) + ' (منذ ' + fmtDur(Math.max(0, Date.now() - s.active.s)) + '). تحدد وقت نهايته؟',
              yes: 'حدّد النهاية',
              no: 'شيله من النسخة',
              onYes: function(){ doImport(s, data, true); },
              onNo: function(){ s.active = null; doImport(s, data, false); }
            });
            return;
          }
          doImport(s, data, false);
        }
      });
    }
    r.readAsText(f);
  });

  /* ---------- summary text ---------- */
  // v16 (B-10): the summary is the artefact that leaves the app, so it names the
  // period it actually covers — navigator offset included — and carries its own
  // date range. It used to print "الأسبوع ده" over last week's numbers.
  // ===== v21: the period card (see the comment at the top of this block) =====
/* مذاكرتي — v21 infographic renderer.

   The card is built as SVG markup and rasterised through an Image into a
   1080-wide canvas, then handed to toBlob as a PNG. It is SVG rather than
   ctx.fillText because Chrome's canvas text path drops letters of this Arabic
   subset ('مذاكرتي' renders as 'مذاكري'), while the same font in SVG text
   shapes correctly — verified by an A/B at the exact footer size.

   Everything is offline: the four weights of the app's own woff2 files are
   read from the same origin (already cached by the service worker) and
   embedded as data URIs inside the SVG, because an SVG loaded as an image
   cannot reach the document's fonts.

   renderInfographic({ size, facts, palette }) -> Promise<{canvas, facts}>
*/
  var SIZES = {
    story: {
      w: 1080, h: 1920, m: 76,
      head: 168, labelPx: 60, rangePx: 32, headGap: 52,
      heroPx: 168, heroGap: 30, subPx: 34, heroBlock: 62,
      pillH: 84, pillPx: 32, pillGap: 56,
      secPx: 34, secGap: 44, rowH: 118, rowPx: 38, durPx: 32, trackH: 14,
      chartMin: 240, chartGap: 26, seriesPx: 28, durCol: 172,
      footPx: 32, footGap: 70, sub2Px: 22
    },
    square: {
      w: 1080, h: 1080, m: 68,
      head: 96, labelPx: 46, rangePx: 26, headGap: 40,
      heroPx: 112, heroGap: 22, subPx: 28, heroBlock: 40,
      pillH: 66, pillPx: 26, pillGap: 34,
      secPx: 27, secGap: 32, rowH: 84, rowPx: 30, durPx: 26, trackH: 11,
      chartMin: 150, chartGap: 14, seriesPx: 23, durCol: 142,
      footPx: 25, footGap: 52, sub2Px: 17
    }
  };

  var AR_RANGE = 'U+0600-06FF, U+0750-077F, U+0870-0891, U+0897-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC';
  var LA_RANGE = 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD';
  var WEIGHTS = [400, 500, 600, 700];

  function toB64(buf){
    var a = new Uint8Array(buf), s = '', chunk = 0x8000;
    for (var i = 0; i < a.length; i += chunk){
      s += String.fromCharCode.apply(null, a.subarray(i, i + chunk));
    }
    return btoa(s);
  }

  // The four weights, both subsets, read from the app's own files.
  async function loadFonts(){
    var out = {}, jobs = [];
    WEIGHTS.forEach(function(w){
      ['arabic', 'latin'].forEach(function(sub){
        var url = './ibm-plex-arabic-' + w + '-' + sub + '.woff2';
        jobs.push(fetch(url).then(function(r){
          if (!r.ok) throw new Error('font ' + url + ' ' + r.status);
          return r.arrayBuffer();
        }).then(function(buf){
          out[w] = out[w] || {};
          out[w][sub] = toB64(buf);
        }));
      });
    });
    await Promise.all(jobs);
    return out;
  }

  function faceCss(fonts){
    var css = '';
    WEIGHTS.forEach(function(w){
      if (!fonts[w]) return;
      if (fonts[w].arabic) css += '@font-face{font-family:Card;font-weight:' + w + ';src:url(data:font/woff2;base64,' + fonts[w].arabic + ') format("woff2");unicode-range:' + AR_RANGE + ';}';
      if (fonts[w].latin) css += '@font-face{font-family:Card;font-weight:' + w + ';src:url(data:font/woff2;base64,' + fonts[w].latin + ') format("woff2");unicode-range:' + LA_RANGE + ';}';
    });
    return css;
  }

  // one text run. Arabic-led strings carry direction:rtl so the bidi pass keeps
  // digits in order; a digits-only run is ltr.
  // SVG anchors are relative to the run's own direction: in RTL the start edge
  // is the RIGHT edge. Callers here always mean visual right ('end') or visual
  // left ('start'), so the anchor is flipped for RTL runs.
  function t(x, y, size, weight, fill, anchor, text, rtl){
    var isRtl = rtl !== false;
    var svgAnchor = isRtl ? (anchor === 'end' ? 'start' : 'end') : anchor;
    return '<text x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" font-size="' + size +
      '" font-weight="' + weight + '" fill="' + fill + '" text-anchor="' + svgAnchor +
      '" direction="' + (isRtl ? 'rtl' : 'ltr') + '">' + esc(text) + '</text>';
  }

  function buildSVG(o, fonts){
    var K = SIZES[o.size] || SIZES.story;
    var W = K.w, H = K.h, M = K.m, f = o.facts, P = o.palette || {};
    var ink = P.ink || '#f4efe6', muted = P.muted || 'rgba(244,239,230,.62)';
    var gold = P.gold || '#e3c888', goldSoft = P.goldSoft || 'rgba(227,200,136,.40)';
    var surface = P.surface || 'rgba(255,255,255,.07)';
    var out = [];

    out.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">');
    out.push('<defs><style type="text/css">' + faceCss(fonts) +
      'text{font-family:Card;}</style>' +
      '<linearGradient id="bg" x1="0" y1="0" x2="0.4" y2="1">' +
        '<stop offset="0" stop-color="' + (P.bg0 || '#0e1412') + '"/>' +
        '<stop offset="1" stop-color="' + (P.bg1 || '#141a17') + '"/>' +
      '</linearGradient>' +
      '<radialGradient id="glow" cx="0.16" cy="0.08" r="0.95">' +
        '<stop offset="0" stop-color="' + (P.glow || 'rgba(227,200,136,.15)') + '"/>' +
        '<stop offset="1" stop-color="rgba(227,200,136,0)"/>' +
      '</radialGradient>' +
      '<linearGradient id="bar" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0" stop-color="' + gold + '"/>' +
        '<stop offset="1" stop-color="' + goldSoft + '"/>' +
      '</linearGradient>' +
      '<linearGradient id="track" x1="0" y1="0" x2="1" y2="0">' +
        '<stop offset="0" stop-color="' + goldSoft + '"/>' +
        '<stop offset="1" stop-color="' + gold + '"/>' +
      '</linearGradient>' +
      '</defs>');

    // ---- ground -------------------------------------------------------
    out.push('<rect width="' + W + '" height="' + H + '" fill="url(#bg)"/>');
    out.push('<rect width="' + W + '" height="' + H + '" fill="url(#glow)"/>');

    // ---- header -------------------------------------------------------
    var y = K.head;
    out.push(t(W - M, y, K.labelPx, 700, gold, 'end', f.label));
    out.push(t(W - M, y + K.headGap, K.rangePx, 500, muted, 'end', f.range));

    // ---- hero ---------------------------------------------------------
    y += K.headGap + K.heroPx * 0.84 + K.heroGap;
    out.push(t(W - M, y, K.heroPx, 700, ink, 'end', f.total));
    y += K.subPx + Math.round(K.heroPx * 0.26) + 12;
    out.push(t(W - M, y, K.subPx, 500, muted, 'end', f.sessionsLine));
    y += K.heroBlock;

    // ---- streak pills -------------------------------------------------
    var pillH = K.pillH, gap = 18, pillW = (W - 2 * M - gap) / 2;
    function pill(x, label, value){
      out.push('<rect x="' + x + '" y="' + y + '" width="' + pillW + '" height="' + pillH +
        '" rx="' + (pillH / 2) + '" fill="' + surface + '" stroke="rgba(227,200,136,.22)" stroke-width="2"/>');
      var base = y + pillH / 2 + K.pillPx * 0.36;
      out.push(t(x + pillW - 24, base, K.pillPx, 500, muted, 'end', label));
      out.push(t(x + 24, base, K.pillPx + 2, 700, ink, 'start', value));
    }
    pill(W - M - pillW, f.streakLabel || 'سلسلة الأيام', f.streakNow);
    pill(M, 'أطول سلسلة', f.streakBest);
    y += pillH + K.pillGap;

    // ---- top three ----------------------------------------------------
    out.push(t(W - M, y, K.secPx, 600, muted, 'end', 'أكتر مواد'));
    y += K.secGap;
    var rows = (f.top || []).slice(0, 3);
    for (var i = 0; i < rows.length; i++){
      var row = rows[i], rowBase = y + K.rowPx;
      // the duration owns the far-right edge; the name ends before it
      out.push(t(W - M, rowBase, K.durPx, 500, muted, 'end', row.dur));
      var nameX = W - M - K.durCol;   // a fixed column, so the names line up
      out.push(t(nameX, rowBase, K.rowPx, 600, ink, 'end', row.name));
      out.push(t(M, rowBase, K.durPx - 2, 500, muted, 'start', row.pct, false));
      var tw = W - 2 * M, ty = y + K.rowPx + 18, th = K.trackH;
      out.push('<rect x="' + M + '" y="' + ty + '" width="' + tw + '" height="' + th +
        '" rx="' + (th / 2) + '" fill="rgba(255,255,255,.07)"/>');
      var wv = Math.max(0, Math.min(1, row.w));
      out.push('<rect x="' + M + '" y="' + ty + '" width="' + Math.max(th, tw * wv) + '" height="' + th +
        '" rx="' + (th / 2) + '" fill="url(#track)"/>');
      y += K.rowH;
    }
    y += K.chartGap;

    // ---- chart --------------------------------------------------------
    var footY = H - K.footGap;
    var chartTop = y + K.seriesPx + 10;
    var chartH = Math.max(K.chartMin, footY - K.sub2Px - K.footPx - 34 - chartTop);
    var base = chartTop + chartH;
    var s = f.series || [], max = 1;
    for (var k = 0; k < s.length; k++) if (s[k] > max) max = s[k];
    var n = s.length || 1, bw = (W - 2 * M) / n, barW = Math.max(6, bw * 0.58);
    for (var b = 0; b < s.length; b++){
      var hgt = s[b] <= 0 ? 4 : Math.max(10, (s[b] / max) * (chartH - 8));
      var bx = W - M - (b + 1) * bw + (bw - barW) / 2;
      out.push('<rect x="' + bx.toFixed(1) + '" y="' + (base - hgt).toFixed(1) + '" width="' + barW.toFixed(1) +
        '" height="' + hgt.toFixed(1) + '" rx="' + Math.min(barW / 2, 8) + '" fill="' +
        (s[b] <= 0 ? 'rgba(255,255,255,.08)' : 'url(#bar)') + '"/>');
    }
    out.push('<rect x="' + M + '" y="' + base + '" width="' + (W - 2 * M) + '" height="2" fill="rgba(255,255,255,.12)"/>');
    out.push(t(W - M, y + K.seriesPx, K.seriesPx, 500, muted, 'end', f.seriesLabel || ''));

    // ---- footer: one wordmark, Arabic over Latin ----------------------
    out.push(t(W - M, footY, K.footPx, 600, 'rgba(244,239,230,.62)', 'end', f.appName || 'مذاكرتي'));
    out.push(t(W - M, footY + K.sub2Px + 6, K.sub2Px, 500, 'rgba(244,239,230,.34)', 'end', f.tagline || 'mzakerati', false));

    out.push('</svg>');
    return { svg: out.join(''), W: W, H: H };
  }

  async function renderInfographic(o){
    var fonts = await loadFonts();
    var built = buildSVG(o, fonts);
    var url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(built.svg);
    var img = new Image();
    await new Promise(function(ok, bad){
      img.onload = ok;
      img.onerror = function(){ bad(new Error('infographic svg failed to load')); };
      img.src = url;
    });
    var c = document.createElement('canvas');
    c.width = built.W; c.height = built.H;
    var ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    return { canvas: c, facts: o.facts, w: built.W, h: built.H, svg: built.svg };
  }


  function summaryText(st, cmp, stk, kind){
    // C05: the screen compares a running period against the same elapsed part of
    // the previous one; the copied text compared it against the previous period
    // in full, so the same numbers disagreed. It reads the same field now, and
    // the range stops at today like the image does.
    var r = cmp.r, cur = cmp.cur, prev = cmp.partial ? cmp.prev : cmp.prevFull;
    var clipEnd = Math.min(r.to, addDays(midnight(Date.now()), 1));
    var lines = [];
    var rng = kind === 'day'
      ? fmtDayLong(r.from)
      : fmtDayShort(parseDay(dayKey(r.from))) + ' – ' + fmtDayShort(parseDay(dayKey(clipEnd - 1)));
    lines.push('📊 مذاكرتي — ' + r.label + ' · ' + rng);
    lines.push('⏱️ مذاكرة: ' + fmtDur(cur.study.ms) + ' في ' + sesCount(cur.study.startedCount));
    // C05: this string is copied as plain text, so it carries no markup.
    lines.push('☕ راحة: ' + fmtDur(cur.brk.ms) + ' · ' + pctTxt(cur.breakPct) + ' من إجمالي الوقت');
    if(prev){
      var diff = cur.study.ms - prev.study.ms;
      var vsWhat = cmp.partial ? 'نفس المدة من الفترة اللي فاتت' : 'الفترة اللي فاتت';
      lines.push(diff > 0 ? '📈 أكتر من ' + vsWhat + ' بـ ' + fmtDur(diff)
        : (diff < 0 ? '📉 أقل من ' + vsWhat + ' بـ ' + fmtDur(-diff) : '🔁 نفس ' + vsWhat));
    }
    var keys = [];
    for(var k in cur.study.bySubj){ if(cur.study.bySubj[k] > 0) keys.push(k); }
    keys.sort(function(a, b){ return cur.study.bySubj[b] - cur.study.bySubj[a]; });
    for(var i = 0; i < keys.length; i++){
      var v = cur.study.bySubj[keys[i]];
      lines.push('• ' + (keys[i] === '__none' ? 'مادة قديمة' : subjectName(st, keys[i])) + ': ' + fmtDur(v) + ' · ' + Math.round((v / cur.study.ms) * 100) + '%');
    }
    lines.push('🔥 سلسلة الأيام: ' + dayCount(stk.current) + ' · أطول سلسلة: ' + dayCount(stk.best));
    if(cur.bestDay) lines.push('⭐ أفضل يوم: ' + fmtDayShort(parseDay(cur.bestDay.key)) + ' بـ ' + fmtDur(cur.bestDay.ms));
    return lines.join('\n');
  }
  // The facts the card draws. Every value is read from the same periodCompare
  // and streaks the statistics screen already uses, and formatted through the
  // app's own formatters — the card computes nothing itself.
  function infographicFacts(st, cmp, stk, kind){
    var r = cmp.r, cur = cmp.cur, ms = cur.study.ms;
    var keys = [];
    for(var k in cur.study.bySubj){ if(cur.study.bySubj[k] > 0) keys.push(k); }
    keys.sort(function(a, b){ return cur.study.bySubj[b] - cur.study.bySubj[a]; });
    var top = [];
    // LE-15: truncation counts graphemes, not UTF-16 units — slicing at
    // 17 units could split a surrogate pair (an emoji in a subject name)
    // and draw a replacement box on the card.
    function truncName(nm){
      var parts = null;
      try{
        if(window.Intl && Intl.Segmenter){
          parts = [];
          var seg = new Intl.Segmenter('ar', { granularity: 'grapheme' }).segment(nm);
          for(var it = seg[Symbol.iterator](), nx = it.next(); !nx.done; nx = it.next())
            parts.push(nx.value.segment);
        }
      }catch(e){ parts = null; }
      if(!parts){
        parts = [];
        for(var ci = 0; ci < nm.length; ci++){
          var cu = nm.charCodeAt(ci);
          if(cu >= 0xD800 && cu <= 0xDBFF && ci + 1 < nm.length){
            var lo = nm.charCodeAt(ci + 1);
            if(lo >= 0xDC00 && lo <= 0xDFFF){ parts.push(nm.slice(ci, ci + 2)); ci++; continue; }
          }
          parts.push(nm[ci]);
        }
      }
      return parts.length > 18 ? parts.slice(0, 17).join('') + '…' : nm;
    }
    for(var i = 0; i < keys.length && top.length < 3; i++){
      var v = cur.study.bySubj[keys[i]];
      top.push({
        name: truncName(keys[i] === '__none' ? 'مادة قديمة' : subjectName(st, keys[i])),
        dur: fmtDur(v), pct: Math.round((v / ms) * 100) + '%',
        w: ms > 0 ? v / ms : 0
      });
    }
    // a contiguous run of days ending at the period end, capped at 30 so the
    // bars stay readable on a year-long period
    // C05: the current week or month runs to its end on the calendar, but the
    // days after today have no figure yet. They were drawn as zero bars and the
    // range named them; the series and the range stop at today instead.
    var clipEnd = Math.min(r.to, addDays(midnight(Date.now()), 1));
    var end = midnight(clipEnd), start = Math.max(midnight(r.from), addDays(end, -29));
    var series = [];
    for(var t = start; t < clipEnd; t = addDays(t, 1)){ series.push(cur.study.byDay[dayKey(t)] || 0); }
    var rng = kind === 'day'
      ? fmtDayLong(r.from)
      : fmtDayShort(parseDay(dayKey(r.from))) + ' – ' + fmtDayShort(parseDay(dayKey(clipEnd - 1)));
    // LE-15: the label says what the bars are. A month/all series capped
    // at 30 days is «آخر 30 يوم», not the whole period; a day period is
    // one bar, named as the day's total; and the streak pills are
    // as-of-now even on a past-period card, so they say «دلوقتي» there.
    var capped = midnight(r.from) < addDays(end, -29);
    var seriesLabel = kind === 'day' ? 'إجمالي اليوم'
      : capped ? 'آخر 30 يوم من الفترة' : 'أيام الفترة';
    var pastPeriod = clipEnd <= midnight(Date.now());
    return {
      label: r.label, range: rng,
      total: fmtDur(ms),
      sessionsLine: 'مذاكرة في ' + sesCount(cur.study.startedCount),
      streakNow: dayCount(stk.current), streakBest: dayCount(stk.best),
      streakLabel: pastPeriod ? 'سلسلة الأيام دلوقتي' : 'سلسلة الأيام',
      top: top, series: series, seriesLabel: seriesLabel,
      appName: 'مذاكرتي', tagline: 'mzakerati'
    };
  }
  function shotPalette(){
    var cs = getComputedStyle(document.documentElement);
    function v(n, fb){ var x = (cs.getPropertyValue(n) || '').trim(); return x || fb; }
    return {
      gold: v('--gold', '#e3c888'), goldSoft: 'rgba(227,200,136,.40)',
      ink: v('--ink', '#f4efe6'), muted: v('--muted', 'rgba(244,239,230,.62)'),
      bg0: v('--bg', '#0e1412'), bg1: '#141a17'
    };
  }
  var shotSize = 'story', shotCanvas = null, shotBusy = false;
  // R1.8: the canvas knows which size it was built for, and every build carries
  // a generation, so a resize during a build cannot leave the old picture under
  // the new size's file name.
  var shotCanvasSize = 'story', shotGen = 0, shotCanvasKey = '';
  // LE-7: rev does not move while a live session accumulates, so a
  // preview built at 1س was still the canvas saved an hour later. The
  // live-minute bucket joins the key while a timer runs: waitShot()
  // rebuilds when the bucket has moved since the preview.
  function shotKey(size){
    var st = load();
    var live = (st && st.active)
      ? '|live' + st.active.s + ':' + Math.floor((Date.now() - st.active.s) / 60000)
      : '';
    return size + '|' + statsKind + '|' + periodOffset + '|' + rev + '|' + dayKey(Date.now()) + live;
  }
  async function buildShot(size){
    var key = shotKey(size);
    var now = Date.now(), st = state;
    var cmp = periodCompare(st, statsKind, periodOffset, now);
    var stk = streaks(st, now);
    var facts = infographicFacts(st, cmp, stk, statsKind);
    var r = await renderInfographic({ size: size, facts: facts, palette: shotPalette() });
    shotCanvas = r.canvas;
    shotCanvasSize = size;
    shotCanvasKey = key;
    return r;
  }
  function shotBlob(canvas, cb){
    if(!canvas){ cb(null); return; }
    canvas.toBlob(function(b){ cb(b); }, 'image/png');
  }
  var shotSaving = false;
  function shotName(size){ return 'mzakerati-' + (size === 'square' ? '1080x1080' : '1080x1920') + '-' + dayKey(Date.now()) + '.png'; }
  function waitShot(){
    // S1.6/C05: saving during a build waits for the chosen size, with a
    // bounded wait: a failed or stuck build says so instead of delivering
    // the previous picture or looping forever. Resolves true only when the
    // canvas in hand is the chosen size.
    var tries = 0;
    function step(){
      if(shotBusy){
        if(tries++ >= 200) return Promise.resolve(false);
        return new Promise(function(res){ setTimeout(res, 50); }).then(step);
      }
      if(shotCanvasSize !== shotSize || shotCanvasKey !== shotKey(shotSize)){
        if(tries++ >= 200) return Promise.resolve(false);
        return refreshShotPreview().then(function(ok){ return ok ? step() : false; });
      }
      return Promise.resolve(!!shotCanvas);
    }
    return step();
  }
  async function saveShot(){
    if(shotSaving) return;
    shotSaving = true;
    var okShot = await waitShot();
    if(!okShot){ shotSaving = false; showToast('الصورة لسه بتجهّز أو مش قادر أجهّزها، جرّب تاني'); return; }
    var capCanvas = shotCanvas, capSize = shotCanvasSize;
    shotBlob(capCanvas, function(b){
      shotSaving = false;
      if(!b){ showToast('مش قادر أجهّز الصورة، جرّب تاني'); return; }
      try{
        var url = URL.createObjectURL(b);
        var a = document.createElement('a');
        a.href = url; a.download = shotName(capSize);
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function(){ URL.revokeObjectURL(url); }, 4000);
        showToast('بدأ تنزيل الصورة');   // LE-15: a.click() is fire-and-forget; do not claim the save landed
      }catch(e){ showToast('مش قادر أحفظ الصورة هنا، جرّب من متصفح تاني'); }
    });
  }
  async function shareShot(){
    if(shotSaving) return;
    shotSaving = true;
    var okShot2 = await waitShot();
    if(!okShot2){ shotSaving = false; showToast('الصورة لسه بتجهّز أو مش قادر أجهّزها، جرّب تاني'); return; }
    var capCanvas2 = shotCanvas, capSize2 = shotCanvasSize;
    shotBlob(capCanvas2, async function(b){
      shotSaving = false;
      if(!b){ showToast('مش قادر أجهّز الصورة، جرّب تاني'); return; }
      try{
        var file = new File([b], shotName(capSize2), { type: 'image/png' });
        if(navigator.canShare && navigator.canShare({ files: [file] })){
          await navigator.share({ files: [file], title: 'ملخص مذاكرتي' });
          return;
        }
        saveShot();
      }catch(e){
        if(e && e.name === 'AbortError') return;
        showToast('المشاركة مش متاحة هنا، جرّب تحفظ الصورة');
      }
    });
  }
  async function refreshShotPreview(){
    // R1.8: a resize during a build used to be dropped, leaving the old canvas
    // on screen and its old picture saved under the new size's name. Each request
    // takes a generation; the build repeats for the current size until the newest
    // request is the one that paints.
    var gen = ++shotGen;
    var want = shotSize;
    if(shotBusy) return false;
    shotBusy = true;
    var box = document.getElementById('shotPrev');
    if(box) box.innerHTML = '<span>بجهّز الصورة…</span>';
    try{
      while(true){
        var r = await buildShot(want);
        if(gen === shotGen){
          if(box){
            box.innerHTML = '';
            var img = document.createElement('img');
            img.alt = 'معاينة صورة الملخص';
            img.src = r.canvas.toDataURL('image/png');
            box.appendChild(img);
          }
          break;
        }
        gen = shotGen;
        want = shotSize;
      }
      shotBusy = false;
      return true;
    }catch(e){
      shotCanvas = null; shotCanvasSize = ''; shotCanvasKey = '';
      if(box) box.innerHTML = '<span>مش قادر أجهّز الصورة، جرّب تاني</span>';
      shotBusy = false;
      return false;
    }
  }
  function copySummary(st, cmp, stk, kind){
    // LE-7: the button's closure captured the render-time comparison; a
    // running session kept accumulating behind it and the copied text
    // quoted the stale total. Recompute at click time, like buildShot.
    var now = Date.now();
    st = load() || st;
    cmp = periodCompare(st, kind, periodOffset, now);
    stk = streaks(st, now);
    var txt = summaryText(st, cmp, stk, kind);
    var done = function(){ showToast('اتنسخ الملخص'); };
    var fallback = function(){
      try{
        var ta = document.createElement('textarea');
        ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select(); var okc = document.execCommand('copy'); ta.remove();
        if(okc) done(); else showToast('مش قادر أنسخ هنا، جرّب من المتصفح');
      }catch(e){ showToast('مش قادر أنسخ هنا، جرّب من المتصفح'); }
    };
    if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, fallback);
    else fallback();
  }

  /* ---------- wiring ---------- */
  document.getElementById('sesSave').addEventListener('click', saveInterval);
  // Editing the times clears the "press save again to force it" state, so a
  // second clash has to be confirmed on its own instead of riding the first.
  (function(){
    var f = ['sesDate', 'sesFrom', 'sesTo'];
    for(var i = 0; i < f.length; i++){
      var el = document.getElementById(f[i]);
      if(!el) continue;
      el.addEventListener('input', function(){ sesForce = false; sesForceAmbig = false; sesErr.textContent = ''; });
      el.addEventListener('change', function(){ sesForce = false; sesForceAmbig = false; sesErr.textContent = ''; });
    }
  })();
  document.getElementById('sesDel').addEventListener('click', deleteInterval);
  document.getElementById('endSave').addEventListener('click', saveEnd);
  document.getElementById('endCancel').addEventListener('click', function(){ closeSheet(false); });   // U02
  document.getElementById('subjSave').addEventListener('click', saveSubject);
  document.getElementById('subjDel').addEventListener('click', deleteSubject);
  document.getElementById('subjName').addEventListener('keydown', function(e){
    if(e.key === 'Enter'){ e.preventDefault(); document.getElementById('subjSave').click(); }
  });
  document.getElementById('subjGoal').addEventListener('keydown', function(e){
    if(e.key === 'Enter'){ e.preventDefault(); document.getElementById('subjSave').click(); }
  });
  document.getElementById('tgtCustom').addEventListener('keydown', function(e){
    if(e.key === 'Enter'){ e.preventDefault(); document.getElementById('tgtSave').click(); }
  });
  document.getElementById('goalMin').addEventListener('keydown', function(e){
    if(e.key === 'Enter'){ e.preventDefault(); document.getElementById('goalSave').click(); }
  });
  // UI-11: Enter saves from every sheet field, not just some of them.
  [['subjWeeklyGoal', 'subjSave'], ['weekGoalMin', 'goalSave'],
   ['examTitle', 'examSave'], ['examTarget', 'examSave'], ['examDate', 'examSave'],
   ['sesDate', 'sesSave'], ['endTime', 'endSave'], ['endDate', 'endSave']].forEach(function(pair){
    var f = document.getElementById(pair[0]);
    if(f) f.addEventListener('keydown', function(e){
      if(e.key === 'Enter'){ e.preventDefault(); document.getElementById(pair[1]).click(); }
    });
  });
  (function(){
    var f = ['sesDate', 'sesFrom', 'sesTo'];
    for(var i = 0; i < f.length; i++){
      var el = document.getElementById(f[i]);
      el.addEventListener('input', paintSesPreview);
      el.addEventListener('change', paintSesPreview);
    }
  })();
  document.getElementById('sesNote').addEventListener('keydown', function(e){
    if(e.key === 'Enter'){ e.preventDefault(); document.getElementById('sesSave').click(); }
  });
  // Quick tags: one tap fills the note (or clears it when it is already the
  // note), so a session can be labelled without opening the keyboard.
  (function(){
    var box = document.getElementById('sesChips');
    if(!box) return;
    var note = document.getElementById('sesNote');
    var btns = box.querySelectorAll('[data-chip]');
    for(var i = 0; i < btns.length; i++){
      btns[i].addEventListener('click', function(e){
        var t = e.currentTarget.getAttribute('data-chip');
        note.value = String(note.value || '').trim() === t ? '' : t;
        paintSesChips();
        haptic(8);
      });
    }
    note.addEventListener('input', paintSesChips);
    note.addEventListener('change', paintSesChips);
  })();

  document.getElementById('tgtSave').addEventListener('click', function(){
    // ST-15: strict integer, like goals (U16). parseInt turned 40.5 into
    // 40 silently, and -5 / non-numeric / Arabic-Indic digits fell through
    // to tgtPick=0 and CLEARED the target with a success toast. A typed
    // value that is not a whole number in range is a field error and the
    // existing target is untouched.
    var rawCustom = String(document.getElementById('tgtCustom').value || '').trim();
    if(rawCustom){
      var custom = strictInt(rawCustom);
      if(!isFinite(custom) || custom < 1 || custom > 600){
        fieldError('tgtCustom', 'tgtErr', 'الهدف رقم صحيح من 1 لـ 600 دقيقة');
        return;
      }
      fieldError('tgtCustom', 'tgtErr', '');
      setTarget(custom);
      return;
    }
    fieldError('tgtCustom', 'tgtErr', '');
    setTarget(tgtPick || 0);
  });
  // Typing a custom duration drops the preset highlight, so the sheet never
  // shows two answers at once.
  document.getElementById('tgtCustom').addEventListener('input', function(){
    tgtPick = 0;
    paintTargetPicks();
  });
  document.getElementById('sndToggle').addEventListener('click', function(){
    var m = !isMuted();
    setMuted(m);
    haptic(10);
    if(!m) chime();   // preview only when switching the sound back on
  });
  document.getElementById('goalSave').addEventListener('click', saveGoal);
  document.getElementById('goalClear').addEventListener('click', function(){
    if(dayGoal() || weekGoal()) bumpDirty();
    settingsSet({ dayGoal: 0, weekGoal: 0 });
    closeSheet();
    render();
    showToast('شلت الأهداف');
  });

  undoBtn.addEventListener('click', function(){
    if(!lastAction) return;
    if(refuseNewer()) return;
    if(lastAction.kind === 'resume'){
      state = load();
      if(state && !state.active && lastAction.act){
        state.active = lastAction.act;
        state.active.upd = STORAGE.updNow();
        save(state);
        warnShownFor = null;
        hideToast();
        refreshScreen();
        showToast('رجعت الجلسة زي ما كانت');
        return;
      }
      hideToast();
      return;
    }
    if(lastAction.kind === 'undo-review'){
      // F3: the exact previous scheduling back. A session that really ran
      // stays recorded — undo un-advances the ladder, it does not un-study.
      // LE-9: if the lesson is gone (deleted in another tab meanwhile),
      // say so — the old code toasted success over nothing.
      var ul = lastAction;
      state = load();
      var l3 = lessonById(state, ul.lid);
      hideToast();
      if(!l3 || !ul.prev){
        if(sheetReviews && sheetReviews.classList.contains('on')) renderReviews();
        else refreshScreen();
        showToast('الدرس ده مش موجود، فمفيش مراجعة أرجّعها');
        return;
      }
      l3.revStep = ul.prev.revStep;
      setRevDue(l3, ul.prev.revDue);
      if(ul.prev.revDueDay) l3.revDueDay = ul.prev.revDueDay;
      l3.revLast = ul.prev.revLast;
      l3.status = ul.prev.status; l3.doneAt = ul.prev.doneAt;
      l3.upd = STORAGE.updNow();
      bumpDirty(); save(state);
      if(sheetReviews && sheetReviews.classList.contains('on')) renderReviews();
      else refreshScreen();
      showToast('رجعت المراجعة زي ما كانت');
      return;
    }
    if(lastAction.kind === 'restore-lesson'){
      // F2: exact record back, tombstone lifted — session lids re-link.
      // LE-9: the restored copy carries a FRESH upd (session restore
      // always did; lesson/exam restore kept the old stamp, so a newer
      // stored copy from another tab could silently win over the undo),
      // and cap/subject existence are rechecked before claiming success.
      var rl = lastAction.rec;
      state = load();
      if(!state.lessons) state.lessons = [];
      hideToast();
      if(lessonById(state, rl.id)){
        refreshScreen();
        showToast('الدرس موجود أصلاً');
        return;
      }
      if(!subjectById(state, rl.sid) || rl.sid === OLD_SID){
        refreshScreen();
        showToast('مادة الدرس ده مش موجودة، فمش هينفع أرجّعه');
        return;
      }
      if(state.lessons.length >= 2000 || lessonsOf(state, rl.sid).length >= 500){
        refreshScreen();
        showToast('وصلت للحد الأقصى للدروس، فمش هينفع أرجّعه دلوقتي');
        return;
      }
      unmarkGone(rl.id);
      rl.upd = STORAGE.updNow();
      state.lessons.push(rl);
      bumpDirty(); save(state);
      refreshScreen();
      showToast('رجع الدرس');
      return;
    }
    if(lastAction.kind === 'restore-exam'){
      // F1: exact record back, tombstone lifted. LE-9: fresh upd and the
      // same existence/cap honesty as the lesson restore above.
      var re = lastAction.rec;
      state = load();
      if(!state.exams) state.exams = [];
      hideToast();
      if(examById(state, re.id)){
        refreshScreen();
        showToast('الامتحان موجود أصلاً');
        return;
      }
      if(!subjectById(state, re.sid) || re.sid === OLD_SID){
        refreshScreen();
        showToast('مادة الامتحان ده مش موجودة، فمش هينفع أرجّعه');
        return;
      }
      if(state.exams.length >= 200){
        refreshScreen();
        showToast('وصلت للحد الأقصى للامتحانات، فمش هينفع أرجّعه دلوقتي');
        return;
      }
      unmarkGone(re.id);
      re.upd = STORAGE.updNow();
      state.exams.push(re);
      bumpDirty(); save(state);
      refreshScreen();
      showToast('رجع الامتحان');
      return;
    }
    if(lastAction.kind === 'bulk-lessons'){
      // LE-12: undo a bulk paste as one action. Only lessons still
      // present are removed (another tab may have deleted some), each
      // tombstoned so the removal itself merges; the toast counts what
      // actually went.
      var bulkIds = lastAction.ids || [];
      state = load();
      var idSet = Object.create(null);
      bulkIds.forEach(function(id){ idSet[id] = 1; });
      var before = (state.lessons || []).length;
      state.lessons = (state.lessons || []).filter(function(l){ return !idSet[l.id]; });
      var removed = before - state.lessons.length;
      bulkIds.forEach(function(id){ markGone(id); });
      hideToast();
      if(removed){ bumpDirty(); save(state); }
      if(sheetLessons && sheetLessons.classList.contains('on')) renderLessons();
      else refreshScreen();
      showToast(removed ? 'اتشال ' + lessonCount(removed) + ' اللي ضفتهم' : 'الدروس دي مش موجودة أصلاً');
      return;
    }
    if(lastAction.kind === 'restore'){
      state = load();
      if(state){
        // R1.1: the undo removed the id from this tab's map only, so meta/tomb
        // still held it and the next reload deleted the record again. Removing
        // it is a change like any other, and it goes out with this write.
        if(lastAction.rec && lastAction.rec.id) unmarkGone(lastAction.rec.id);
        lastAction.rec.upd = STORAGE.updNow();
        if(lastAction.mode === 'break') state.breaks.push(lastAction.rec);
        else state.sessions.push(lastAction.rec);
        if(lastAction.mode === 'break') state.breaks.sort(function(a, b){ return a.s - b.s; });
        else state.sessions.sort(function(a, b){ return a.s - b.s; });
        bumpDirty();
        save(state);
      }
      hideToast();
      refreshScreen();
      showToast('رجعت تاني');
      return;
    }
    hideToast();
  });

  function sheetOpen(){
    var all = document.querySelectorAll('.sheet');
    for(var i = 0; i < all.length; i++){ if(all[i].classList.contains('on')) return true; }
    return false;
  }

  function refreshScreen(){
    if(screen === 'stats') renderStats();
    else if(screen === 'sessions') renderSessions();
    else if(screen === 'subjects') renderSubjects();
    else render();
    paintedSig = screenSig();
    // ST-12: a remote start/stop landing on any screen acquires/releases
    // the wake lock, not only a home render or a visibility edge.
    syncWakeLock();
    startTick();
  }

  /* ---------- keep the numbers honest over time ---------- */
  // Midnight, or a session left open in the background, changes what "today"
  // means. Recompute from storage when the app comes back, but never over a form.
  var lastSeenDay = dayKey(Date.now());
  var hiddenAt = 0;
  var staleTimer = null;
  // v15: this function used to have no staleness test at all, so every focus,
  // every visibility edge and every pageshow rebuilt the screen. Now it repaints
  // only when something the screen shows has actually moved.
  function refreshIfStale(){
    if(sheetOpen()){ pendingRemoteRefresh = true; return; }
    var now = Date.now();
    var k = dayKey(now);
    var wasHiddenLong = hiddenAt && (now - hiddenAt) > 60000;
    hiddenAt = 0;
    if(!wasHiddenLong && k === lastSeenDay && screenSig(now) === paintedSig) return;
    lastSeenDay = k;
    refreshScreen();
  }
  // D-05: a read that failed before the page was hydrated is retried here, on
  // the same visibility and pageshow edges the staleness check already uses.
  // It lands the way lateReopen() does: merge what this page holds with what is
  // stored, then write the union once.
  var readFailed = false;
  function retryRead(){
    if(!readFailed || hydrated) return;
    hydrateState().then(function(res){
      if(!res || res.source === 'failed') return;
      // D09: an empty/local/newer answer is an answer. Returning here
      // left the page unhydrated for ever, parking every save.
      if(res.source === 'newer'){
        readFailed = false; hydrated = true; readOnlyNewer = true;
        if(!sheetOpen()) refreshScreen();
        return;
      }
      var diskState = res.state || STORAGE.emptyState();
      readFailed = false;
      var epochMoved = !res.fallbackEpochAhead && bootEpoch !== null && loadedEpoch > bootEpoch;
      var merged;
      if(epochMoved){
        tombstones = Object.create(null); tombRemoved = Object.create(null);
        absorbTomb(tombStored);
        pendingClosedList = []; pendingClosed = null;
        merged = applyTombstones(diskState);
      }else{
        // DI-6: an empty disk does not waive the epoch gate, and a
        // same-epoch early edit merges into the empty state.
        merged = mergeStates(store || STORAGE.emptyState(), diskState);
        mergePendingClosed(merged);   // DI-1
      }
      store = merged; mem = merged; state = merged;
      lastWritten = stampMapOf(res.diskState || diskState);
      replaceEpoch = Math.max(replaceEpoch, loadedEpoch);
      lastActiveS = (merged.active && merged.active.s) || 0;
      rev++; accCacheClear();
      hydrated = true;
      if(pendingState) pendingState = merged;
      if(epochMoved){ mirrorWrite(merged); clearSaveWarning(); if(!sheetOpen()) refreshScreen(); return; }
      if(res.fallbackEpochAhead) replaceNextWrite = { state: merged };
      var seq = ++writeSeq;
      var ackIds = pendingClosedIdsIn(merged);
      persistNow(merged).then(function(r){
        noteWriteResult(r, merged, seq, ackIds);
        if(r && r.ok){ clearSaveWarning(); storeEmit(); }
      }, function(){ noteWriteResult({ ok: false, code: 'abort' }, merged, seq, ackIds); });
      if(!sheetOpen()) refreshScreen();
    }).catch(function(){});
  }
  // focus and visibilitychange fire one after the other on iOS: one repaint
  function scheduleStale(){
    if(staleTimer) clearTimeout(staleTimer);
    staleTimer = setTimeout(function(){ staleTimer = null; if(readFailed) retryRead(); refreshIfStale(); }, 60);
  }
  // The language layer asks for a repaint instead of reloading the page: a
  // reload during a running session is a scary flash for no reason.
  document.addEventListener('mzk-lang', function(){
    paintedSig = '';
    refreshScreen();
  });
  // ST-13: the note debounce is 400ms; a kill inside that window used to
  // lose the tail because pagehide flushed only queued persists. Capture
  // the field, write the mirror synchronously (save does), then flush.
  function flushLiveNote(){
    try{
      if(!state || !state.active) return;
      var el = document.getElementById('liveNote');
      var changed = false;
      if(el){
        var v = String(el.value || '').slice(0, 40);
        if(v !== (state.active.note || '')){ state.active.note = v; state.active.upd = STORAGE.updNow(); changed = true; }
      }
      if(noteTimer){ clearTimeout(noteTimer); noteTimer = null; changed = true; }
      if(changed) save(state);
    }catch(e){}
  }
  window.addEventListener('pagehide', function(){ flushLiveNote(); flushPersist(); });
  document.addEventListener('visibilitychange', function(){
    syncWakeLock();
    if(document.hidden){ hiddenAt = Date.now(); flushLiveNote(); }
    startTick();
    if(!document.hidden) scheduleStale();
  });
  window.addEventListener('focus', scheduleStale);
  window.addEventListener('pageshow', scheduleStale);
  // A background tab has no reason to watch the date change.
  setInterval(function(){
    if(document.hidden) return;
    var k = dayKey(Date.now());
    if(k !== lastSeenDay){ if(sheetOpen()){ pendingRemoteRefresh = true; } else { lastSeenDay = k; refreshIfStale(); } }
  }, 30000);

  /* ---------- M-03: manifest shortcuts ---------- */
  // A long-press on the installed icon offers ابدأ مذاكرة and إحصائياتي. Both
  // land here as ?go=..., are handled once, and the query is dropped so a
  // reload does not repeat the action.
  var goDone = false;
  function goIntent(q){ var m = /[?&]go=(start|stats)/.exec(String(q || '')); return m ? m[1] : null; }
  // v16.1: a launch URL never starts a timer. A home-screen icon keeps the URL
  // it was installed from (iOS restores it on every launch, and an icon added
  // from a shortcut keeps its query), so a ?go=start captured at install time
  // started a session on every single open, on the last-studied subject. The
  // query is still recognised and stripped, but it can only take the app
  // somewhere: a session needs a tap on a subject.
  function handleGo(){
    if(goDone) return;
    var kind = goIntent(location.search);
    if(!kind) return;
    goDone = true;
    try{
      if(window.history && history.replaceState) history.replaceState(null, '', location.pathname + location.hash);
    }catch(e){}
    if(kind === 'stats'){ statsKind = 'week'; openStats(); return; }
    if(!(store || load()).subjects.length) openSubjectSheet(null);
  }

  /* ---------- go ---------- */
  // Frame one comes from the fast-boot mirror, so the active timer and the
  // subject cards are on screen before IndexedDB has answered. Hydration lands
  // in the same tick or the next, and re-renders once with the full history.
  var booted = false;
  // v18 (V18-24): the launch intent was read only after hydration answered, so
  // a ?go=stats cold open painted the whole home screen first and then switched
  // — up to 2.5s of the wrong screen on a slow open. It is read here, before
  // the first paint, and it chooses the first screen.
  var bootIntent = null;
  try{ bootIntent = goIntent(location.search); }catch(e){ bootIntent = null; }
  function boot(){
    if(booted) return;
    booted = true;
    // U-20: a recovery route that needs no working screen. The data card with
    // export, import and snapshots lives inside the subjects screen, and that
    // screen is reachable only through a home screen that renders. If the
    // render is what broke, ?safe=1 is the way in.
    if(/[?&]safe=1/.test(location.search)){
      try{
        if(window.history && history.replaceState) history.replaceState(null, '', location.pathname + location.hash);
      }catch(e){}
      openSubjects();
      if(!bootTimes.mirrorPaint) bootTimes.mirrorPaint = bootClock() - bootTimes.start;
      return;
    }
    if(bootIntent === 'stats'){
      goDone = true;
      try{
        if(window.history && history.replaceState) history.replaceState(null, '', location.pathname + location.hash);
      }catch(e){}
      statsKind = 'week';
      openStats();
      if(!bootTimes.mirrorPaint) bootTimes.mirrorPaint = bootClock() - bootTimes.start;
      return;
    }
    render();
    if(!bootTimes.mirrorPaint) bootTimes.mirrorPaint = bootClock() - bootTimes.start;
  }
  if(window.requestAnimationFrame) requestAnimationFrame(boot); else boot();
  hydrateState().then(function(res){
    if(!bootTimes.idbRead) bootTimes.idbRead = bootClock() - bootTimes.start;
    // D-05: the read never answered. The page stays un-hydrated, so no write is
    // allowed against a database it has not read, and the warning says so. The
    // read is retried on the next visibility change or pageshow.
    if(res && res.source === 'failed'){
      readFailed = true;
      paintSaveWarning(SAVE_FAIL_MSG);
      return;
    }
    var first = !booted;
    // DI-1: read the mirror (and its pendingClosedList) before any boot
    // mirrorWrite can overwrite it, even if hydrate beat first paint.
    if(!store) load();
    if(res && res.state){
      // R1.3: what is on disk is the state as read, before this tab's early
      // edits are merged into it. Building lastWritten from the merged copy told
      // the diff that the early record was already written, so it never went to
      // IndexedDB and was gone after a reload.
      var onDiskMap = stampMapOf(res.diskState || res.state);
      // R1.2: the replace counter this page must never go below.
      replaceEpoch = Math.max(replaceEpoch, loadedEpoch);
      var epochMovedBoot = !res.fallbackEpochAhead && bootEpoch !== null && loadedEpoch > bootEpoch;
      if(epochMovedBoot){
        // D05: history was replaced after the mirror was written; the
        // mirror (and early edits against it) must not union back in.
        tombstones = Object.create(null); tombRemoved = Object.create(null);
        absorbTomb(tombStored);
        res.state = applyTombstones(res.state);
        pendingClosedList = []; pendingClosed = null;
      }else if(store && !mutatedBeforeHydrate){
        // Cloud D-03: a change followed by an immediate reload/kill inside
        // the 140ms persist debounce was lost: save() wrote the mirror
        // synchronously, but boot discarded it for the older disk state
        // (only pendingClosed survived). Merge the mirror's subjects,
        // lessons, exams and active timer into the disk state here.
        // mergeStates is upd-gated and tombstone-aware, and clearedAt
        // keeps a stopped timer stopped, so a stale mirror cannot undo
        // another tab's newer edit, delete or clear. Sessions/breaks are
        // not in the mirror (pendingClosed below carries just-closed
        // ones), so an edit to an old session inside the window can
        // still be lost — that residue is documented, not hidden.
        var mirrorPart = { v: SCHEMA, subjects: store.subjects || [], sessions: [], breaks: [],
          lessons: store.lessons || [], exams: store.exams || [],
          active: store.active || null, clearedAt: store.clearedAt || 0 };
        var mergedMirror = mergeStates(mirrorPart, res.state);
        if(stateSig(mergedMirror) !== stateSig(res.state)){
          res.state = mergedMirror;
          deferredPersist = true;
        }
      }else if(mutatedBeforeHydrate && store){
        // A04: a tap that landed inside the hydration window used to keep only
        // its live timer; a session stopped in that window was dropped when the
        // stored history replaced the in-memory copy. The merge keeps both, and
        // tombstones keep a delete made in that window deleted.
        res.state = mergeStates(store, res.state);
      }
      // DI-1: closed records the mirror carried are merged and written; the
      // list is ack-dropped only after that write confirms.
      if(!epochMovedBoot && mergePendingClosed(res.state) > 0) deferredPersist = true;
      if(res.fallback){
        deferredPersist = true;   // DI-2: confirming write consumes study.v1
        if(res.fallbackEpochAhead) replaceNextWrite = { state: res.state };
        if(stateSig(res.state) !== stateSig(res.diskState || STORAGE.emptyState()))
          try{ showToast('رجعنا تعديلات كانت محفوظة مؤقتًا'); }catch(e){}
      }
      store = res.state;
      mem = res.state;
      state = res.state;
      lastWritten = onDiskMap;
      lastActiveS = (res.state.active && res.state.active.s) || 0;
      rev++;
      accCacheClear();
    }
    // S1.3: an intentionally emptied database must not reacquire the mirror's
    // subjects/timer on the next edit. A user who already acted in the
    // hydration window keeps what they did.
    if(res && res.source === 'empty' && bootEpoch !== null && loadedEpoch > bootEpoch){
      // DI-6: the disk is blank because another tab replaced it. The epoch
      // gate applies to an empty source too — an early tap against the
      // pre-replace mirror must not resurrect its subjects, and the pending
      // list from before the replace is dropped.
      tombstones = Object.create(null); tombRemoved = Object.create(null);
      absorbTomb(tombStored);
      pendingClosedList = []; pendingClosed = null;
      store = STORAGE.emptyState(); mem = store; state = store;
      lastWritten = stampMapOf(store);
      replaceEpoch = Math.max(replaceEpoch, loadedEpoch);
      lastActiveS = 0;
      rev++; accCacheClear();
    }else if(res && res.source === 'empty' && mutatedBeforeHydrate){
      // DI-6 same epoch: a genuinely new early edit merges into the empty
      // disk and is written (lastWritten is the empty disk map).
      mergePendingClosed(store);
      mem = store; state = store;
      lastWritten = stampMapOf(STORAGE.emptyState());
      replaceEpoch = Math.max(replaceEpoch, loadedEpoch);
      rev++; accCacheClear();
      deferredPersist = true;
    }else if(res && res.source === 'empty' && pendingClosedList.length){
      // DI-1: pending closed records land even on an empty disk; the
      // mirror's subjects do not come back with them (S1.3).
      store = STORAGE.emptyState();
      mergePendingClosed(store);
      mem = store; state = store;
      lastWritten = stampMapOf(STORAGE.emptyState());
      replaceEpoch = Math.max(replaceEpoch, loadedEpoch);
      lastActiveS = 0;
      rev++; accCacheClear();
      deferredPersist = true;
    }else if(res && res.source === 'empty' && !mutatedBeforeHydrate){
      store = STORAGE.emptyState(); mem = store; state = store;
      lastWritten = stampMapOf(store);
      lastActiveS = 0;
      rev++; accCacheClear();
    }
    hydrated = true;
    // U-21: the eight settings keys become one record, once, after hydration.
    // U-03: a page that opened a newer record writes nothing, not even this.
    try{ if(!readOnlyNewer) settingsMigrate(); }catch(e){}
    // U-03: a newer record keeps its mirror too. This page reads what the newer
    // build left and writes none of it.
    if(!readOnlyNewer) mirrorWrite(store || STORAGE.emptyState());
    // U-03: the page changed mode, so the painted frame is stale by definition.
    if(readOnlyNewer){ rev++; accCacheClear(); }
    if(first) boot();
    else if((res && res.state) || readOnlyNewer) refreshScreen();
    handleGo();
    // A tap that landed inside the hydration window parked its write instead of
    // overwriting the stored history. The merge above is done, so land it now.
    if(!bootTimes.firstFullPaint) bootTimes.firstFullPaint = bootClock() - bootTimes.start;
    if(deferredPersist){ deferredPersist = false; persist(store); }
  }).catch(function(){
    // R-03: the same rule at the last line of defence. If the state never
    // landed, this is a failed read: no hydration, no write, and the warning.
    // A throw after hydration is not a read failure and is left as it was.
    if(hydrated) return;
    readFailed = true;
    paintSaveWarning(SAVE_FAIL_MSG);
  });

  /* ==========================================================================
     v11 · LAYER 5 — Diagnostics (?debug=1 only)
     Non-destructive checks of the four things a storage rewrite can get wrong:
     the migration, the memo, the clash math, the signature.
     ========================================================================== */
  function dEq(a, b){ return JSON.stringify(a) === JSON.stringify(b); }
  /* ==========================================================================
     v18 · the checks this audit asks for, one per defect.
     Every one of them fails on the v17 file and passes here, and every `detail`
     carries the number that was measured — a stored name, a minute count, an
     instant — never a bare true/false. They run last, after the write counter
     has been read, because the storage checks deliberately write: to a scratch
     record key, never to the student's own record.
     ========================================================================== */
  // The diagnostics swap the live store for fixtures. Everything the app derives
  // from the store (the running totals and the day buckets) must follow it, or
  // a fixture is answered from the real history. runDiagnostics() re-reads the
  // real database afterwards, which puts all of it back.
  // S1.1: every live global a check can touch, snapshotted and restored as
  // one unit. Deep copies for the object graphs, plain values for scalars.
  function diagClone(v){ return v === null || v === undefined ? v : JSON.parse(JSON.stringify(v)); }
  // PF-11: cloning the globals JSON-round-tripped the whole store three
  // times (store/mem/state are usually one object) plus rollup/allTime/
  // lastWritten, in the exact cap scenario diagnostics exist for. State
  // records are flat: shallow-copy them; identical references clone once.
  function diagCloneState(v){
    if(!v || typeof v !== 'object' || !Array.isArray(v.sessions)) return diagClone(v);
    var out = {}, k;
    for(k in v) out[k] = v[k];
    ['subjects', 'sessions', 'breaks', 'lessons', 'exams'].forEach(function(name){
      if(!Array.isArray(v[name])) return;
      out[name] = v[name].map(function(r){
        if(!r || typeof r !== 'object') return r;
        var c = {}, rk; for(rk in r) c[rk] = r[rk]; return c;
      });
    });
    if(v.active && typeof v.active === 'object'){
      out.active = {}; for(k in v.active) out.active[k] = v.active[k];
    }
    return out;
  }
  function diagCloneMap(m){
    if(!m || typeof m !== 'object') return m;
    var out = Object.create(null);
    for(var k in m) out[k] = m[k];
    return out;
  }
  function diagCloneRollup(ru){
    if(!ru || typeof ru !== 'object') return ru;
    var out = { v: ru.v, updatedAt: ru.updatedAt, days: {} };
    for(var dk in (ru.days || {})){
      var d = ru.days[dk], c = {}, k;
      for(k in d) c[k] = d[k];
      c.byHour = (d.byHour || []).slice(); c.brkByHour = (d.brkByHour || []).slice();
      c.bySubj = diagCloneMap(d.bySubj); c.sessBySubj = diagCloneMap(d.sessBySubj);
      c.brkBySubj = diagCloneMap(d.brkBySubj); c.brkSessBySubj = diagCloneMap(d.brkSessBySubj);
      out.days[dk] = c;
    }
    return out;
  }
  function diagCloneAgg(agg){
    if(!agg || typeof agg !== 'object') return agg;
    function one(a){
      if(!a) return a;
      var c = {}, k; for(k in a) c[k] = a[k];
      c.byDay = diagCloneMap(a.byDay); c.bySubj = diagCloneMap(a.bySubj);
      c.subjCount = diagCloneMap(a.subjCount); c.startedSubjCount = diagCloneMap(a.startedSubjCount);
      c.byHour = (a.byHour || []).slice();
      if(a.items) c.items = a.items.slice();
      if(a.streakDays) c.streakDays = a.streakDays.slice();
      return c;
    }
    return { study: one(agg.study), breaks: one(agg.breaks) };
  }
  function diagSnapshotGlobals(){
    var storeClone = diagCloneState(store);
    return {
      store: storeClone,
      mem: mem === store ? storeClone : diagCloneState(mem),
      state: state === store ? storeClone : diagCloneState(state),
      tombstones: diagCloneMap(tombstones), tombRemoved: diagCloneMap(tombRemoved),
      tombDirty: tombDirty, tombSeq: tombSeq,
      loadedEpoch: loadedEpoch, replaceEpoch: replaceEpoch, epochStored: epochStored, nextEpoch: nextEpoch,
      tombStored: tombStored ? { v: tombStored.v, ids: diagCloneMap(tombStored.ids) } : tombStored,
      lastWritten: (function(){
        if(!lastWritten) return lastWritten;
        var c = {}, k; for(k in lastWritten) c[k] = lastWritten[k];
        c.subjects = diagCloneMap(lastWritten.subjects);
        c.sessions = diagCloneMap(lastWritten.sessions);
        c.breaks = diagCloneMap(lastWritten.breaks);
        if(lastWritten.counts){ c.counts = {}; for(k in lastWritten.counts) c.counts[k] = lastWritten.counts[k]; }
        return c;
      })(),
      settingsRec: diagClone(settingsRec), settingsTouched: settingsTouched,
      pendingSettingsPatch: diagClone(pendingSettingsPatch), settingsSeq: settingsSeq,
      replaceNextWrite: replaceNextWrite, pendingState: pendingState === store ? storeClone : diagCloneState(pendingState),
      deferredPersist: deferredPersist, hydrated: hydrated, readOnlyNewer: readOnlyNewer,
      mutatedBeforeHydrate: mutatedBeforeHydrate, activeClearedAt: activeClearedAt, lastActiveS: lastActiveS,
      rollupState: diagCloneRollup(rollupState), rollupFirst: rollupFirst, rollupLast: rollupLast,
      rollupStoredV: rollupStoredV, allTimeAgg: diagCloneAgg(allTimeAgg),
      saveHealth: saveHealth, saveFailures: saveFailures, saveRetries: saveRetries,
      rev: rev, screen: screen, prefCache: diagClone(prefCache),
      pendingClosed: diagClone(pendingClosed), pendingClosedList: diagClone(pendingClosedList),
      tombBase: diagCloneMap(tombBase), bootEpoch: bootEpoch, replaceInFlight: replaceInFlight,
      errSeen: diagCloneMap(errSeen), errSeenOrder: errSeenOrder.slice(),
      pendingReview: diagClone(pendingReview),   // F3
      // DI-7: view/filter globals a check can move, restored with the rest.
      sesFilter: sesFilter, sesDay: sesDay, sesOverlap: sesOverlap,
      statsKind: statsKind, periodOffset: periodOffset, chartSpan: chartSpan,
      heatScope: heatScope, goalTab: goalTab, errRing: diagClone(errRing),
      paintedSig: paintedSig, pendingRemoteRefresh: pendingRemoteRefresh,
      lastAction: diagClone(lastAction), rollupNeedsRebuild: rollupNeedsRebuild,
      replaceTargetState: replaceTargetState,
      sheetWasOpen: (typeof sheetOpen === 'function') ? sheetOpen() : false,
      histDepth: histDepth,
      quarantineReported: quarantineReported,
      bootRejects: bootRejects, lastWriteRecords: lastWriteRecords, STATE_KEY: STATE_KEY
    };
  }
  // DI-7: diagClone's JSON round-trip plain-ifies null-prototype id maps;
  // a restored '__proto__' tombstone would vanish into the prototype.
  // Re-null-prototype every id-keyed map before it goes live again.
  function diagReProto(g){
    function np(o){
      if(!o || typeof o !== 'object') return o;
      var out = Object.create(null);
      for(var k in o) out[k] = o[k];
      return out;
    }
    g.tombstones = np(g.tombstones); g.tombRemoved = np(g.tombRemoved);
    g.tombBase = np(g.tombBase);
    if(g.tombStored) g.tombStored.ids = np(g.tombStored.ids);
    if(g.lastWritten){
      g.lastWritten.subjects = np(g.lastWritten.subjects);
      g.lastWritten.sessions = np(g.lastWritten.sessions);
      g.lastWritten.breaks = np(g.lastWritten.breaks);
    }
    if(g.rollupState && g.rollupState.days){
      for(var dk in g.rollupState.days){
        var d = g.rollupState.days[dk];
        if(!d) continue;
        d.bySubj = np(d.bySubj); d.sessBySubj = np(d.sessBySubj);
        d.brkBySubj = np(d.brkBySubj); d.brkSessBySubj = np(d.brkSessBySubj);
      }
    }
    if(g.allTimeAgg){
      [g.allTimeAgg.study, g.allTimeAgg.breaks].forEach(function(a){
        if(!a) return;
        a.byDay = np(a.byDay); a.bySubj = np(a.bySubj);
        a.subjCount = np(a.subjCount); a.startedSubjCount = np(a.startedSubjCount);
      });
    }
    return g;
  }
  function diagRestoreGlobals(g){
    if(!g) return;
    diagReProto(g);
    store = g.store; mem = g.mem; state = g.state;
    tombstones = g.tombstones || Object.create(null);
    tombRemoved = g.tombRemoved || Object.create(null);
    tombDirty = g.tombDirty; tombSeq = g.tombSeq;
    loadedEpoch = g.loadedEpoch; replaceEpoch = g.replaceEpoch;
    epochStored = g.epochStored; nextEpoch = g.nextEpoch;
    tombStored = g.tombStored; lastWritten = g.lastWritten;
    settingsRec = g.settingsRec; settingsTouched = g.settingsTouched;
    pendingSettingsPatch = g.pendingSettingsPatch || {}; settingsSeq = g.settingsSeq;
    replaceNextWrite = g.replaceNextWrite; pendingState = g.pendingState;
    deferredPersist = g.deferredPersist; hydrated = g.hydrated;
    readOnlyNewer = g.readOnlyNewer; mutatedBeforeHydrate = g.mutatedBeforeHydrate;
    activeClearedAt = g.activeClearedAt; lastActiveS = g.lastActiveS;
    rollupState = g.rollupState; rollupFirst = g.rollupFirst; rollupLast = g.rollupLast;
    rollupStoredV = g.rollupStoredV; allTimeAgg = g.allTimeAgg;
    saveHealth = g.saveHealth; saveFailures = g.saveFailures; saveRetries = g.saveRetries;
    rev = g.rev + 1; screen = g.screen; prefCache = g.prefCache;
    pendingClosed = g.pendingClosed; pendingClosedList = g.pendingClosedList || [];
    tombBase = g.tombBase || Object.create(null); bootEpoch = (g.bootEpoch === undefined ? null : g.bootEpoch);
    replaceInFlight = !!g.replaceInFlight;
    pendingReview = g.pendingReview || null;   // F3
    errSeen = g.errSeen || Object.create(null); errSeenOrder = g.errSeenOrder || [];
    sesFilter = g.sesFilter; sesDay = g.sesDay; sesOverlap = !!g.sesOverlap;
    statsKind = g.statsKind; periodOffset = g.periodOffset; chartSpan = g.chartSpan;
    heatScope = g.heatScope; goalTab = g.goalTab; errRing = g.errRing || [];
    paintedSig = g.paintedSig || ''; pendingRemoteRefresh = !!g.pendingRemoteRefresh;
    lastAction = g.lastAction || null; rollupNeedsRebuild = !!g.rollupNeedsRebuild;
    replaceTargetState = g.replaceTargetState || null;
    quarantineReported = g.quarantineReported;
    bootRejects = g.bootRejects; lastWriteRecords = g.lastWriteRecords;
    STATE_KEY = g.STATE_KEY;
    accCacheClear();
  }
  function adoptForDiagnostics(st){
    try{
      rollupState = rollupRebuild(st);
      rollupFirst = '9999-12-31'; rollupLast = '0000-00-00';
      for(var fk in rollupState.days){ if(fk < rollupFirst) rollupFirst = fk; if(fk > rollupLast) rollupLast = fk; }
    }catch(e){}
    allTimeRebuild(st);
  }
  function runV18Checks(add, addSkip){
    var chain = Promise.resolve();
    function step(fn){
      chain = chain.then(fn).catch(function(e){
        add('v18-check-crashed', false, 'threw: ' + String((e && e.message) || e));
      });
      return chain;
    }
    // A storage check runs on STATE_KEY = 'diag-v18' and puts the mirror, the
    // legacy key, the live state and the page back exactly as it found them.
    function lsSnapshot(){ return diagLsSnapshot(); }
    function lsRestore(o){ diagLsRestore(o); }
    function scratch(fn){
      var ls0 = lsSnapshot();
      var g0 = diagSnapshotGlobals(), store0 = g0.store;
      STATE_KEY = 'diag-v18';
      hydrated = true;
      function back(){
        try{ closeSheet(true); }catch(e){}
        diagRestoreGlobals(g0);
        lsRestore(ls0);
        try{ if(typeof refreshScreen === 'function') refreshScreen(); }catch(e){}
        return STORAGE.dbDelete('state', 'diag-v18').catch(function(){ return false; });
      }
      return Promise.resolve().then(fn).then(
        function(v){ return back().then(function(){ return v; }); },
        function(e){ return back().then(function(){ throw e; }); });
    }
    function seed(st){
      store = st; mem = st; rev++; accCacheClear(); adoptForDiagnostics(st);
      // v24.6.3: the app reads per-record stores now, so a fixture is written
      // the same way (into the scratch database the run is inside), not as the
      // old single record that nothing reads any more.
      return writeAll(st).then(function(r){ lastWritten = stampMapOf(st); return r; });
    }
    function baseState(){
      var st = STORAGE.emptyState();
      st.subjects = [{ id: 's1', name: 'رياضيات', color: '#D2AE62', goal: 60, weeklyGoal: null, archived: false, upd: STORAGE.updNow() }];
      return st;
    }
    function yday(h){ return addDays(midnight(Date.now()), -1) + h * HOUR; }
    function setSes(s, e, note){
      document.getElementById('sesDate').value = dateVal(s);
      document.getElementById('sesFrom').value = timeVal(s);
      document.getElementById('sesTo').value = timeVal(e);
      document.getElementById('sesNote').value = note || '';
    }
    function minsOf(r){ return Math.round((((r && r.e) || 0) - ((r && r.s) || 0)) / 60000); }
    // Render the home screen with the clock pinned to `at`, read what it
    // actually painted, then put the clock and the screen back. Reading the
    // painted text is the point: a check that only asked the same function the
    // screen asks would agree with itself while the screen was wrong.
    function renderAt(st, at){
      var store0 = store, mem0 = mem, rev0 = rev, screen0 = screen, sig0 = paintedSig;
      var dom = { hero: '', week: '' };
      store = st; mem = st; rev++; accCacheClear(); adoptForDiagnostics(st);
      var real = Date.now;
      Date.now = function(){ return at; };
      try{
        screen = 'home';
        paintedSig = '';
        render();
        var n = document.getElementById('heroNum'), c = document.getElementById('heroCur'), w = document.getElementById('weekMs');
        dom.hero = (n && c) ? (n.textContent + c.textContent) : '';
        dom.week = w ? w.textContent : '';
      }finally{
        Date.now = real;
        store = store0; mem = mem0; rev = rev0 + 1; screen = screen0; accCacheClear(); adoptForDiagnostics(store0);
        paintedSig = sig0;
        try{ render(); }catch(e){}
      }
      return dom;
    }
    function fxWith(list){
      var fx = STORAGE.emptyState();
      fx.subjects = [{ id: 's1', name: 'رياضيات', color: '#D2AE62', goal: null, weeklyGoal: null, archived: false, upd: 1 }];
      fx.sessions = list;
      return fx;
    }

    /* ---- Pillar 0 · storage truth (V18-01 … V18-05) ---- */

    // V18-01: a rename, a colour change and both goals reach the database.
    step(function(){
      return scratch(function(){
        return seed(baseState()).then(function(){
          openSubjectSheet('s1');
          document.getElementById('subjName').value = 'رياضيات متقدمة';
          document.getElementById('subjGoal').value = '120';
          document.getElementById('subjWeeklyGoal').value = '600';
          subjColor = '#5FD0A8';
          saveSubject();
          var p = flushPersist();
          return p || null;
        }).then(function(){ return loadAll(); }).then(function(saved){
          var got = saved ? STORAGE.normalizeState(saved) : null;
          var s = (got && got.subjects[0]) || {};
          add('subject-edit-survives',
            s.name === 'رياضيات متقدمة' && s.goal === 120 && s.weeklyGoal === 600 &&
            String(s.color).toLowerCase() === '#5fd0a8',
            'stored after the edit: "' + s.name + '" goal=' + s.goal + ' weekly=' + s.weeklyGoal +
            ' colour=' + s.color + ' — v17 stored "رياضيات" goal=60');
        });
      });
    });

    // V18-02: shortening an over-recorded session sticks.
    step(function(){
      var s0 = yday(10), e0 = yday(12);
      var st = baseState();
      st.sessions = [{ id: 'r1', sid: 's1', s: s0, e: e0, note: 'مراجعة', upd: STORAGE.updNow() }];
      return scratch(function(){
        return seed(st).then(function(){
          openIntervalSheet('r1');
          setSes(s0, yday(11));
          saveInterval();
          var p = flushPersist(); return p || null;
        }).then(function(){ return loadAll(); }).then(function(saved){
          var got = STORAGE.normalizeState(saved) || { sessions: [] };
          var m = minsOf(got.sessions[0]);
          add('session-edit-shortens', m === 60,
            'stored session after shortening 120 -> 60: ' + m + ' min — v17 stored 120 min');
        });
      });
    });

    // V18-02, the mirror: lengthening must keep working, so a future "fix"
    // cannot simply invert the rule.
    step(function(){
      var s0 = yday(10), e0 = yday(12);
      var st = baseState();
      st.sessions = [{ id: 'r1', sid: 's1', s: s0, e: e0, upd: STORAGE.updNow() }];
      return scratch(function(){
        return seed(st).then(function(){
          openIntervalSheet('r1');
          setSes(s0, yday(13) + 1800000);          // 120 -> 210
          saveInterval();
          var p = flushPersist(); return p || null;
        }).then(function(){ return loadAll(); }).then(function(saved){
          var got = STORAGE.normalizeState(saved) || { sessions: [] };
          var m = minsOf(got.sessions[0]);
          add('session-edit-lengthens', m === 210,
            'stored session after lengthening 120 -> 210: ' + m + ' min');
        });
      });
    });

    // V18-03: after a shortening is persisted, a note-only edit persists too.
    step(function(){
      var s0 = yday(10), e0 = yday(12);
      var st = baseState();
      st.sessions = [{ id: 'r1', sid: 's1', s: s0, e: e0, note: 'مراجعة', upd: STORAGE.updNow() }];
      return scratch(function(){
        return seed(st).then(function(){
          openIntervalSheet('r1');
          setSes(s0, yday(11));
          saveInterval();
          var p = flushPersist(); return p || null;
        }).then(function(){
          return loadAll();
        }).then(function(saved){
          var got = STORAGE.normalizeState(saved) || { sessions: [] };
          store = got; mem = got;
          openIntervalSheet('r1');
          document.getElementById('sesNote').value = 'تلخيص';
          saveInterval();
          var p = flushPersist(); return p || null;
        }).then(function(){ return loadAll(); }).then(function(saved){
          var got = STORAGE.normalizeState(saved) || { sessions: [] };
          var r = got.sessions[0] || {};
          add('session-note-after-shorten', r.note === 'تلخيص' && minsOf(r) === 60,
            'after a persisted shortening, the stored note is "' + (r.note || '') + '" at ' + minsOf(r) + ' min — v17 kept "مراجعة"');
        });
      });
    });

    // V18-04: the clear lives in the data, so both merge orders agree and a
    // timer started after the clear still survives.
    step(function(){
      var subj = [{ id: 'm1', name: 'x', color: '#D2AE62', goal: null, weeklyGoal: null, archived: false, upd: 1 }];
      var t0 = Date.now() - 3600000, cleared = Date.now() - 1000;
      var A = { v: SCHEMA, subjects: subj, sessions: [], breaks: [], active: { type: 'study', sid: 'm1', s: t0 }, clearedAt: 0 };
      var B = { v: SCHEMA, subjects: subj, sessions: [], breaks: [], active: null, clearedAt: cleared };
      var C = { v: SCHEMA, subjects: subj, sessions: [], breaks: [], active: { type: 'study', sid: 'm1', s: cleared + 2000 }, clearedAt: 0 };
      var m1 = mergeStates(A, B, 0), m2 = mergeStates(B, A, 0), m3 = mergeStates(C, B, 0);
      add('clear-survives-second-tab', !m1.active && !m2.active && !!m3.active,
        'clear stamped at ' + cleared + ': live-then-stored active=' + !!m1.active +
        ', stored-then-live active=' + !!m2.active +
        ', a timer started 2000ms after the clear survives=' + !!m3.active);
    });

    // V18-05: the fallback write merges instead of overwriting.
    step(function(){
      return scratch(function(){
        var seeded = { v: SCHEMA, subjects: baseState().subjects,
          sessions: [{ id: 'a', sid: 's1', s: yday(8), e: yday(9), upd: 1 },
                     { id: 'b', sid: 's1', s: yday(9), e: yday(10), upd: 2 }],
          breaks: [], active: null, clearedAt: 0 };
        try{ localStorage.setItem(KEY, JSON.stringify(seeded)); }catch(e){}
        var mine = STORAGE.emptyState();
        mine.subjects = baseState().subjects;
        mine.sessions = [{ id: 'c', sid: 's1', s: yday(11), e: yday(12), upd: STORAGE.updNow() }];
        var hyd = hydrated;
        hydrated = false;                     // persistTarget -> 'fallback'
        persistNow(mine);
        hydrated = hyd;
        var after = null;
        try{ after = JSON.parse(localStorage.getItem(KEY) || 'null'); }catch(e){}
        var ids = after && after.sessions ? after.sessions.map(function(x){ return x.id; }).sort().join(',') : '';
        add('fallback-merges', ids === 'a,b,c',
          'study.v1 after a fallback write: ' + (ids || 'nothing') + ' (seeded a,b + wrote c) — v17 left only c');
      });
    });

    /* ---- Pillar 1 · a day is a calendar day (V18-06 … V18-08) ---- */

    // V18-06: on both DST days the home screen and the statistics screen read
    // the same minutes for the same instant, and the home window is the whole
    // calendar day — 25 hours long in October, 23 in April.
    step(function(){
      var cases = [[2026, 4, 24], [2026, 10, 29]], out = [], ok = true;
      for(var i = 0; i < cases.length; i++){
        var y = cases[i][0], mo = cases[i][1], dd = cases[i][2];
        var dayStart = midnight(new Date(y, mo - 1, dd, 12, 0, 0).getTime());
        var dayEnd = addDays(dayStart, 1);
        var lenMin = Math.round((dayEnd - dayStart) / 60000);
        var at = dayEnd - 60000;                       // one minute before midnight
        var sA = dayEnd - 55 * 60000, eA = dayEnd - 5 * 60000;   // the last hour of the day
        var sB = dayEnd + 20 * 60000, eB = dayEnd + 50 * 60000;  // the next day's first half hour
        var fx = fxWith([{ id: 'a', sid: 's1', s: sA, e: eA, upd: 1 },
                         { id: 'b', sid: 's1', s: sB, e: eB, upd: 1 }]);
        var W = homeWindows(fx, at);
        var homeMs = accStudy(fx, W.day.from, W.day.to, at).ms;
        var stR = rangeOf('day', fx, at);
        var statsMs = accStudy(fx, stR.from, stR.to, at).ms;
        var dom = renderAt(fx, at);
        var good = homeMs === 3000000 && statsMs === 3000000 && dom.hero === fmtDur(3000000) &&
          W.day.from === stR.from && W.day.to === stR.to;
        ok = ok && good;
        out.push(dd + '/' + mo + ' (' + lenMin + 'min day): window ' +
          new Date(W.day.from).toISOString().slice(11, 16) + 'Z->' + new Date(W.day.to).toISOString().slice(11, 16) +
          'Z, home ' + Math.round(homeMs / 60000) + 'min, stats ' + Math.round(statsMs / 60000) +
          'min, hero "' + dom.hero + '"');
      }
      add('dst-window-day', ok, out.join(' | '));
    });

    // V18-07: the same for the week — the home week card against the
    // statistics week, at both ends of the year's two odd weeks.
    step(function(){
      var cases = [[2026, 4, 24], [2026, 10, 29]], out = [], ok = true;
      for(var i = 0; i < cases.length; i++){
        var anchor = new Date(cases[i][0], cases[i][1] - 1, cases[i][2], 12, 0, 0).getTime();
        var ws = startOfWeek(anchor), we = addDays(ws, 7);
        var at = we - 60000;
        // 30 minutes in the last hour of the calendar week
        var fx = fxWith([{ id: 'w', sid: 's1', s: we - 50 * 60000, e: we - 20 * 60000, upd: 1 }]);
        var W = homeWindows(fx, at).week;
        var homeMs = accStudy(fx, W.from, W.to, at).ms;
        var stR = rangeOf('week', fx, at);
        var statsMs = accStudy(fx, stR.from, stR.to, at).ms;
        var dom = renderAt(fx, at);
        // and 30 minutes in the first hour of the NEXT week must count for neither
        var fx2 = fxWith([{ id: 'n', sid: 's1', s: we + 10 * 60000, e: we + 40 * 60000, upd: 1 }]);
        var homeMs2 = accStudy(fx2, W.from, W.to, at).ms;
        var good = homeMs === 1800000 && statsMs === 1800000 && homeMs2 === 0 &&
          dom.week === fmtDur(1800000) && W.from === stR.from && W.to === stR.to;
        ok = ok && good;
        out.push('week of ' + new Date(ws).toISOString().slice(0, 10) + ': home ' + Math.round(homeMs / 60000) +
          'min, stats ' + Math.round(statsMs / 60000) + 'min, card "' + dom.week + '", the next week counted ' +
          Math.round(homeMs2 / 60000) + 'min');
      }
      add('dst-window-week', ok, out.join(' | '));
    });

    // V18-08: a record that ends in the future contributes nothing that has
    // not happened, and the sheet refuses to create one.
    step(function(){
      var now = Date.now();
      var fx = fxWith([{ id: 'f', sid: 's1', s: now - 60 * 60000, e: now + 180 * 60000, upd: 1 }]);
      var r = accStudy(fx, now - 24 * HOUR, now + 24 * HOUR, now);
      var m = Math.round(r.ms / 60000);
      add('no-future-minutes', m === 60,
        'a record running from 60 min ago to 3h from now contributed ' + m + ' min (v17 counted 240)');
    });

    step(function(){
      var now = Date.now();
      return scratch(function(){
        return seed(baseState()).then(function(){
          openIntervalSheet(null);
          setSes(now - 60 * 60000, now + 3 * HOUR);
          saveInterval();
          var err = String((document.getElementById('sesErr') || {}).textContent || '');
          var made = (store.sessions || []).length;
          add('interval-rejects-future-end', made === 0 && err.length > 0,
            'the sheet answered "' + err + '" and created ' + made + ' record(s) — v17 created 1 and counted 240 min');
        });
      });
    });

    /* ---- Pillar 2 · the English layer must be able to go back (V18-09 … V18-11) ---- */

    // V18-09: one round trip through English leaves every sheet in Arabic, read
    // from each sheet's own subtree. The v17 check read document.body.innerText
    // and could not see a closed sheet at all.
    step

    // V18-11: every placeholder, aria-label and title is back to the value it
    // had in Arabic before the round trip.
    step

    /* ---- Pillar 3 · what the screen draws must be what the data says (V18-12 … V18-16) ---- */

    // V18-12: each subject's daily goal bar is as long as its badge says.
    step(function(){
      var at = midnight(Date.now()) + 23 * HOUR + 30 * 60000;   // end of today
      var base = midnight(Date.now());
      var fx = STORAGE.emptyState();
      fx.subjects = [
        { id: 'a', name: 'رياضيات', color: '#D2AE62', goal: 120, weeklyGoal: null, archived: false, upd: 1 },
        { id: 'b', name: 'فيزياء', color: '#7FB3E8', goal: 60, weeklyGoal: null, archived: false, upd: 1 },
        { id: 'c', name: 'كيميا', color: '#5FD0A8', goal: 45, weeklyGoal: null, archived: false, upd: 1 }
      ];
      fx.sessions = [
        { id: 's1', sid: 'b', s: base + 9 * HOUR, e: base + 9 * HOUR + 15 * 60000, upd: 1 },     // 25% of 60
        { id: 's2', sid: 'c', s: base + 10 * HOUR, e: base + 10 * HOUR + 45 * 60000, upd: 1 }     // 100% of 45
      ];
      var store0 = store, mem0 = mem, rev0 = rev, tab0 = goalTab, sig0 = paintedSig;
      var out = [], bad = 0;
      store = fx; mem = fx; rev++; accCacheClear(); adoptForDiagnostics(fx);
      var real = Date.now; Date.now = function(){ return at; };
      try{
        screen = 'home'; goalTab = 'day'; paintedSig = '';
        render();
        var want = { a: 0, b: 25, c: 100 };
        for(var k in want){
          var row = document.querySelector('[data-goal-sid="' + k + '"]');
          if(!row){ out.push(k + ': no row'); bad++; continue; }
          var track = row.querySelector('.track'), bar = row.querySelector('.track i');
          var tw = track.getBoundingClientRect().width, bw = bar.getBoundingClientRect().width;
          var pctNow = tw > 0 ? Math.round((bw / tw) * 100) : -1;
          var badge = row.querySelector('.pc');
          var ok = Math.abs(bw - tw * want[k] / 100) <= 2 &&
            (want[k] === 100 ? track.classList.contains('full') && /var\(--green\)/.test(bar.getAttribute('style') || '') : !track.classList.contains('full'));
          if(!ok) bad++;
          out.push(k + ': bar ' + Math.round(bw) + '/' + Math.round(tw) + 'px = ' + pctNow + '% want ' + want[k] +
            '% (badge ' + (badge ? badge.textContent : '?') + ')');
        }
      }finally{
        Date.now = real;
        store = store0; mem = mem0; rev = rev0 + 1; goalTab = tab0; accCacheClear(); adoptForDiagnostics(store0); paintedSig = sig0;
        try{ render(); }catch(e){}
      }
      add('subject-goal-bar', bad === 0, out.join(' | '));
    });

    // V18-13: the bar still matches its badge after the session stops.
    step(function(){
      var now = Date.now(), base = midnight(now);
      var fx = STORAGE.emptyState();
      fx.subjects = [{ id: 's1', name: 'رياضيات', color: '#D2AE62', goal: 60, weeklyGoal: null, archived: false, upd: 1 }];
      fx.sessions = [{ id: 'p1', sid: 's1', s: base + 8 * HOUR, e: base + 8 * HOUR + 30 * 60000, upd: 1 }];
      return scratch(function(){
        return seed(fx).then(function(){
          var at = base + 9 * HOUR;                    // 30 of 60 minutes done
          var store0 = store, mem0 = mem, rev0 = rev, sig0 = paintedSig;
          store = fx; mem = fx; rev++; accCacheClear(); adoptForDiagnostics(fx);
          var real = Date.now; Date.now = function(){ return at; };
          var w1 = -1, w2 = -1, b1 = '', b2 = '';
          function measure(){
            var row = document.querySelector('[data-goal-sid="s1"]');
            if(!row) return [-1, ''];
            var track = row.querySelector('.track'), bar = row.querySelector('.track i');
            var tw = track.getBoundingClientRect().width, bw = bar.getBoundingClientRect().width;
            var badge = row.querySelector('.pc');
            return [tw > 0 ? Math.round((bw / tw) * 100) : -1, badge ? badge.textContent : ''];
          }
          try{
            screen = 'home'; goalTab = 'day'; paintedSig = '';
            render();
            var m1 = measure(); w1 = m1[0]; b1 = m1[1];
            store.active = { type: 'study', sid: 's1', s: at - 60000 };
            rev++; accCacheClear(); paintedSig = '';
            render();
            store.active = null;
            rev++; accCacheClear(); paintedSig = '';
            render();
            var m2 = measure(); w2 = m2[0]; b2 = m2[1];
          }finally{
            Date.now = real;
            store = store0; mem = mem0; rev = rev0 + 1; accCacheClear(); adoptForDiagnostics(store0); paintedSig = sig0;
            try{ render(); }catch(e){}
          }
          add('goal-bar-after-stop', w1 === 50 && w2 === 50 && b1 === b2,
            'bar before stop ' + w1 + '% (badge ' + b1 + '), after stop ' + w2 + '% (badge ' + b2 + ')');
        });
      });
    });

    // V18-14: a percentage inside an assistant bubble is its own LTR run.
    step(function(){
      var now = midnight(Date.now()) + 23 * HOUR + 30 * 60000;
      var fx = botFx('F1', now), cases = [], out = [], bad = 0;
      var corpus = BOT_CORPUS || [];
      for(var i = 0; i < corpus.length; i++){
        if(corpus[i].intent === 'rest-ratio' || corpus[i].intent === 'tags') cases.push(corpus[i]);
      }
      if(!cases.length) cases.push({ q: 'نسبة الراحة', intent: 'rest-ratio' }, { q: 'اكتر نشاط', intent: 'tags' });
      for(var c = 0; c < cases.length; c++){
        var r = null;
        try{ r = botAnswer(cases[c].q, fx, now, {}); }catch(e){ r = null; }
        if(!r){ out.push(cases[c].intent + ': no reply'); bad++; continue; }
        var box = document.createElement('div');
        box.innerHTML = botHtml(r, false);
        var tw = document.createTreeWalker(box, 4), node, found = 0, loose = 0;
        while((node = tw.nextNode())){
          var v = node.nodeValue || '';
          if(v.indexOf('%') < 0) continue;
          found++;
          var p = node.parentNode, ok = false;
          if(p && p.closest){ ok = !!(p.closest('.pctn') || p.closest('[dir="ltr"]')); }
          if(!ok && v.indexOf('\u2066') > -1) ok = true;
          if(!ok) loose++;
        }
        if(loose) bad++;
        out.push(cases[c].intent + ': ' + found + ' percentage node(s), ' + loose + ' unisolated');
      }
      var pctFound = 0;
      out.forEach(function(x){ var m = /: (\d+) percentage/.exec(x); if(m) pctFound += parseInt(m[1], 10); });
      // PF-15: zero percentage nodes used to pass vacuously.
      add('bot-pct-isolated', bad === 0 && pctFound > 0, out.join(' | ') + (pctFound ? '' : ' · NO percentage node found — vacuous'));
    });

    // V18-15: the import sentence uses the dual and the plural.
    step(function(){
      var two = importHead({ sessions: [], breaks: [{}, {}] }, 0);
      var three = importHead({ sessions: [{}, {}], breaks: [{}, {}, {}] }, 2);
      var ok = two.indexOf('استراحتين') > -1 && three.indexOf('3 استراحات') > -1 &&
        three.indexOf('جلستين') > -1 && three.indexOf('سجلين') > -1 && two.indexOf('2 استراحة') < 0;
      add('import-copy-plural', ok, '"' + two + '" / "' + three + '"');
    });

    // V22: Home never shows a backup nudge, at any change count; the change
    // counter is still worded honestly where it is shown (the assistant line).
    step(function(){
      var ls0 = lsSnapshot(), d0 = dirtyCount();
      var found = [], line = '';
      try{
        var counts = [0, 3, 5, 12, 40];
        var store0 = store, rev0 = rev, sig0 = paintedSig;
        try{
          for(var k = 0; k < counts.length; k++){
            try{ settingsSet({ dirtyCount: counts[k], lastExport: 0 }); }catch(e){}
            rev++; accCacheClear(); paintedSig = '';
            screen = 'home'; render();
            if(document.getElementById('bannerBk') || document.getElementById('btnBkNow') || document.getElementById('btnBkLater')) found.push(counts[k]);
          }
        }finally{ store = store0; rev = rev0 + 1; accCacheClear(); adoptForDiagnostics(store0); paintedSig = sig0; }
        // PF-16: the assistant line reads the fixture's own counter,
        // injected here — not the live dirtyCount it used to inherit.
        var now = Date.now(), fx = botFx('F1', now);
        fx.dirtyCount = 12; fx.lastExport = 0; rev++; accCacheClear();
        var r = botAnswer('ايه حالة نسختي الاحتياطية؟', fx, now, {});
        if(r) line = botPlain(r, false);
      }finally{ lsRestore(ls0); }
      var ok = found.length === 0 && typeof backupDue === 'undefined' && line.indexOf('تغيير') > -1 && line.indexOf('متسجلة') < 0;
      add('home-no-backup-nudge', ok, 'banner seen at counts: [' + found.join(',') + '] · assistant: "' +
        line.replace(/\s+/g, ' ').slice(0, 70) + '" (dirty was ' + d0 + ')');
    });

    /* ---- Pillar 4 · reachability, targets and motion (V18-17 … V18-20) ---- */

    // V18-17: every clickable row is reachable and opens the same sheet on
    // Enter as on a click.
    step(function(){
      var fx = STORAGE.emptyState();
      fx.subjects = [{ id: 's1', name: 'رياضيات', color: '#D2AE62', goal: null, weeklyGoal: null, archived: false, upd: 1 },
        { id: 's2', name: 'كيميا', color: '#4FB39B', goal: null, weeklyGoal: null, archived: true, upd: 1 }];
      var base = addDays(midnight(Date.now()), -1);   // Cloud T-02: yesterday, never future
      fx.sessions = [{ id: 'r1', sid: 's1', s: base + 8 * HOUR, e: base + 9 * HOUR, upd: 1 }];
      return scratch(function(){
        return seed(fx).then(function(){
          var out = [], bad = 0;
          function scan(sel, screenName){
            var rows = document.querySelectorAll(sel), n = 0, noRole = 0, noTab = 0, noHit = 0, blockers = [];
            for(var i = 0; i < rows.length; i++){
              n++;
              if(rows[i].tagName !== 'BUTTON' && rows[i].getAttribute('role') !== 'button') noRole++;
              if(!(rows[i].tabIndex >= 0)) noTab++;
              var r = rows[i].getBoundingClientRect();
              if(r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight){
                var hit = diagHit(r.left + r.width / 2, r.top + r.height / 2);
                if(!hit || (hit !== rows[i] && !rows[i].contains(hit))){
                  noHit++;
                  blockers.push(hit ? hit.tagName.toLowerCase() + (hit.id ? '#' + hit.id : '') +
                    (hit.className && hit.className.baseVal === undefined ? '.' + String(hit.className).split(' ')[0] : '') : 'null');
                }
              }
            }
            if(noRole || noTab || noHit || !n) bad++;
            out.push(screenName + ': ' + n + ' row(s), ' + noRole + ' without role, ' + noTab + ' unreachable, ' + noHit + ' not hit-testable at centre' +
              (blockers.length ? ' (hit: ' + blockers.join(',') + ')' : ''));
          }
          screen = 'sessions'; refreshScreen();
          scan('[data-open]', 'sessions');
          screen = 'subjects'; refreshScreen();
          scan('[data-sub]', 'subjects');
          // Enter must open what a click opens
          screen = 'sessions'; refreshScreen();
          var row = document.querySelector('[data-open]');
          var opened = '';
          if(row){
            row.focus();
            if(document.activeElement !== row) bad++;
            var ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
            row.dispatchEvent(ev);
            var on = document.querySelector('.sheet.on');
            opened = on ? (on.querySelector('.top h2') || {}).textContent || on.id : '';
            closeSheet(true);
          }
          var sub = document.querySelector('[data-sub]');
          var opened2 = '';
          screen = 'subjects'; refreshScreen();
          sub = document.querySelector('[data-sub]');
          if(sub){
            sub.focus();
            if(document.activeElement !== sub) bad++;
            sub.click();   // native button: Enter/Space fire click in a real browser
            var on2 = document.querySelector('.sheet.on');
            opened2 = on2 ? (on2.querySelector('.top h2') || {}).textContent || on2.id : '';
            closeSheet(true);
          }
          if(opened !== 'تعديل جلسة') bad++;
          if(opened2 !== 'تعديل المادة') bad++;
          out.push('Enter opened «' + opened + '» and «' + opened2 + '»');
          // PF-16: the archived row was scanned but never activated.
          screen = 'subjects'; refreshScreen();
          var arch = document.querySelector('[data-sub="s2"]');
          var archOpened = '';
          if(arch){
            arch.focus();
            if(document.activeElement !== arch) bad++;
            arch.click();
            var on3 = document.querySelector('.sheet.on');
            archOpened = on3 ? (on3.querySelector('.top h2') || {}).textContent || on3.id : '';
            closeSheet(true);
          } else bad++;
          if(!archOpened) bad++;
          out.push('archived row opened «' + archOpened + '»');
          screen = 'home'; refreshScreen();
          add('row-reachability', bad === 0, out.join(' | '));
        });
      });
    });

    // ===== v21: the period card =========================================
    function pngInfo(cv){
      var url = cv.toDataURL('image/png');
      var bin = atob(url.split(',')[1]);
      var sig = true, want = [137, 80, 78, 71, 13, 10, 26, 10];
      for(var i = 0; i < 8; i++){ if(bin.charCodeAt(i) !== want[i]) sig = false; }
      function u32(o){ return ((bin.charCodeAt(o) << 24) | (bin.charCodeAt(o + 1) << 16) | (bin.charCodeAt(o + 2) << 8) | bin.charCodeAt(o + 3)) >>> 0; }
      var w = u32(16), h = u32(20), ink = 0, n = 0;
      var d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
      for(var y = 0; y < cv.height; y += 13){
        for(var x = 0; x < cv.width; x += 13){
          var k = (y * cv.width + x) * 4;
          n++;
          if(d[k] > 150 && d[k + 1] > 140) ink++;
        }
      }
      return { sig: sig, w: w, h: h, ink: n ? ink / n : 0, bytes: bin.length };
    }
    step(function(){
      return buildShot('story').then(function(a){
        return buildShot('square').then(function(b){
          var A = pngInfo(a.canvas), B = pngInfo(b.canvas);
          var ok = A.sig && B.sig && A.w === 1080 && A.h === 1920 && B.w === 1080 && B.h === 1080 &&
                   A.ink > 0.004 && B.ink > 0.004 && A.bytes > 20000 && B.bytes > 20000;
          add('export-png-sizes', ok,
            'story ' + A.w + '×' + A.h + ' ' + Math.round(A.bytes / 1024) + 'KB ink ' + (A.ink * 100).toFixed(1) + '% · ' +
            'square ' + B.w + '×' + B.h + ' ' + Math.round(B.bytes / 1024) + 'KB ink ' + (B.ink * 100).toFixed(1) + '%');
        });
      });
    });
    step(function(){
      return buildShot('story').then(function(r){
        var now = Date.now(), st = state;
        var cmp = periodCompare(st, statsKind, periodOffset, now), stk = streaks(st, now);
        var f = infographicFacts(st, cmp, stk, statsKind);
        var want = [];
        want.push(['total', fmtDur(cmp.cur.study.ms)]);
        want.push(['streak', dayCount(stk.current)]);
        want.push(['best', dayCount(stk.best)]);
        var keys = [];
        for(var k in cmp.cur.study.bySubj){ if(cmp.cur.study.bySubj[k] > 0) keys.push(k); }
        keys.sort(function(a, b){ return cmp.cur.study.bySubj[b] - cmp.cur.study.bySubj[a]; });
        for(var i = 0; i < keys.length && i < 3; i++){
          var tnm = keys[i] === '__none' ? 'مادة قديمة' : subjectName(st, keys[i]);
          want.push(['top' + (i + 1), tnm.length > 18 ? tnm.slice(0, 17) + '…' : tnm]);
          want.push(['topdur' + (i + 1), fmtDur(cmp.cur.study.bySubj[keys[i]])]);
        }
        var bad = [];
        if(f.total !== want[0][1]) bad.push('total ' + f.total + ' ≠ ' + want[0][1]);
        if(f.streakNow !== want[1][1]) bad.push('streak ' + f.streakNow + ' ≠ ' + want[1][1]);
        if(f.streakBest !== want[2][1]) bad.push('best ' + f.streakBest + ' ≠ ' + want[2][1]);
        for(var j = 3; j < want.length; j++){
          var pair = want[j], val = pair[0].indexOf('topdur') === 0
            ? (f.top[parseInt(pair[0].replace('topdur', ''), 10) - 1] || {}).dur
            : (f.top[parseInt(pair[0].replace('top', ''), 10) - 1] || {}).name;
          if(val !== pair[1]) bad.push(pair[0] + ' ' + val + ' ≠ ' + pair[1]);
        }
        // and the strings must be on the card itself, not only in the facts object
        var svg = r.svg || '';
        var missing = [];
        [f.total, f.streakNow, f.streakBest].forEach(function(v){ if(svg.indexOf(v.replace(/&/g, '&amp;')) < 0) missing.push(v); });
        f.top.forEach(function(row){ if(svg.indexOf(row.name.replace(/&/g, '&amp;')) < 0) missing.push(row.name); });
        if(!(cmp.cur.study.ms > 0) || !f.top.length){
          addSkip('export-numbers-match', 'no study in the current period on this store; card numbers would be vacuous');
          return;
        }
        add('export-numbers-match', bad.length === 0 && missing.length === 0,
          (bad.length ? 'mismatch: ' + bad.slice(0, 3).join(' / ') : 'total, streak, best and ' + f.top.length + ' subjects equal the screen') +
          (missing.length ? ' · not on the card: ' + missing.slice(0, 3).join(' / ') : ''));
      });
    });
    step(function(){
      return buildShot('story').then(function(r){
        var svg = r.svg || '';
        var embedded = svg.indexOf('data:font/woff2;base64,') > 0;
        // strip the @font-face rules and rasterise again: if the two rasters are
        // identical the app font was never used
        var stripped = svg.replace(/@font-face\{[^}]*\}/g, '');
        var url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(stripped);
        return new Promise(function(ok){
          var img = new Image();
          img.onload = function(){
            var c = document.createElement('canvas');
            c.width = r.w; c.height = r.h;
            c.getContext('2d').drawImage(img, 0, 0);
            var a = r.canvas.getContext('2d').getImageData(0, 0, r.w, r.h).data;
            var b = c.getContext('2d').getImageData(0, 0, r.w, r.h).data;
            var diff = 0, n = 0;
            for(var i = 0; i < a.length; i += 4 * 7){
              n++;
              if(Math.abs(a[i] - b[i]) > 12 || Math.abs(a[i + 1] - b[i + 1]) > 12) diff++;
            }
            var frac = n ? diff / n : 0;
            add('export-font-real', embedded && frac > 0.01,
              (embedded ? 'font embedded' : 'font NOT embedded') + ' · ' + (frac * 100).toFixed(1) +
              '% of sampled pixels differ from a no-font render');
            ok();
          };
          img.onerror = function(){ add('export-font-real', false, 'stripped svg failed to load'); ok(); };
          img.src = url;
        });
      });
    });

    // V18-18: every visible control on every screen reaches 43.5x43.5, measured
    // with its ::after hit area — not a hand-written selector list.
    step(function(){
      // PF-16: measure a seeded fixture, not whatever the real store
      // happens to hold — same controls on an empty and a full device.
      var ttStore0 = store, ttRev0 = rev, ttSig0 = paintedSig;
      var ttBase = midnight(Date.now());
      var ttFx = STORAGE.emptyState();
      ttFx.subjects = [
        { id: 's1', name: 'رياضيات', color: '#D2AE62', goal: 60, weeklyGoal: 300, archived: false, upd: 1 },
        { id: 's2', name: 'كيميا', color: '#4FB39B', goal: null, weeklyGoal: null, archived: true, upd: 1 }];
      ttFx.sessions = [
        { id: 'r1', sid: 's1', s: ttBase + 8 * HOUR, e: ttBase + 9 * HOUR, upd: 1 },
        { id: 'r2', sid: 's1', s: addDays(ttBase, -1) + 8 * HOUR, e: addDays(ttBase, -1) + 9 * HOUR, upd: 1 }];
      ttFx.breaks = [{ id: 'b1', sid: 's1', s: ttBase + 9 * HOUR, e: ttBase + 9 * HOUR + 900000, upd: 1 }];
      ttFx.lessons = [{ id: 'L1', sid: 's1', title: 'الكسور', status: 'done', ord: 1024,
        createdAt: ttBase - 86400000, upd: 1, doneAt: ttBase - 86400000, revStep: 1, revDue: ttBase, revLast: null }];
      ttFx.exams = [{ id: 'X1', sid: 's1', date: addDays(ttBase, 7), title: 'نص السنة',
        targetMins: 600, planStart: ttBase, createdAt: ttBase, upd: 1 }];
      store = ttFx; mem = ttFx; state = ttFx; rev++; accCacheClear(); adoptForDiagnostics(ttFx); paintedSig = '';
      var screens = ['home', 'stats', 'sessions', 'subjects'], bad = [], checked = 0, smallest = 999, marks = 0;
      function measure(root){
        var list = root.querySelectorAll('button,[role="button"],a[href],input:not([type="hidden"]):not([type="file"])');
        for(var i = 0; i < list.length; i++){
          var el = list[i];
          if(!el.getClientRects().length) continue;
          if(el.closest('[inert]')) continue;
          if(el.getAttribute('data-mark')) marks++;   // D01: chart columns are 44px now, measured like everything else
          var r = el.getBoundingClientRect();
          if(r.width === 0 && r.height === 0) continue;
          var af = getComputedStyle(el, '::after');
          var l = parseFloat(af.left) || 0, rt = parseFloat(af.right) || 0;
          var tp = parseFloat(af.top) || 0, bt = parseFloat(af.bottom) || 0;
          if(af.content === 'none' || af.content === 'normal'){ l = rt = tp = bt = 0; }
          var w = r.width + Math.abs(l) + Math.abs(rt), h = r.height + Math.abs(tp) + Math.abs(bt);
          checked++;
          if(Math.min(w, h) < smallest) smallest = Math.min(w, h);
          if(w < 43.5 || h < 43.5){
            try{ (window.__tt = window.__tt || []).push({w: Math.round(w), h: Math.round(h), html: el.outerHTML.slice(0, 160)}); }catch(e){}
            bad.push((el.id ? '#' + el.id : (el.className || el.tagName).toString().split(' ')[0]) +
              ' ' + Math.round(w) + 'x' + Math.round(h));
          }
        }
      }
      for(var i = 0; i < screens.length; i++){
        screen = screens[i]; refreshScreen();
        measure(document);
      }
      var ids = ['shSubj', 'shSes', 'shEnd', 'shTarget', 'shGoal', 'shBot', 'shConfirm', 'shShot', 'shLessons', 'shExams', 'shExamEdit', 'shReviews'];   // UI-12/PF-20
      for(var j = 0; j < ids.length; j++){
        var sh = document.getElementById(ids[j]);
        if(!sh) continue;
        // populate the content sheets from the fixture, not empty shells
        if(ids[j] === 'shLessons') openLessons('s1');
        else if(ids[j] === 'shExams') openExams('s1');
        else if(ids[j] === 'shReviews') openReviews();
        else openSheet(sh);
        measure(sh);
        closeSheet(true);
      }
      store = ttStore0; mem = ttStore0; state = ttStore0; rev = ttRev0 + 1; accCacheClear();
      adoptForDiagnostics(ttStore0); paintedSig = ttSig0;
      screen = 'home'; refreshScreen();
      add('tap-targets-all', checked > 0 && bad.length === 0,
        checked + ' controls on ' + screens.length + ' screens and ' + ids.length + ' sheets, smallest ' +
        (isFinite(smallest) ? Math.round(smallest) : '?') + 'px' +
        (bad.length ? ', under 44: ' + bad.slice(0, 6).join(' / ') : '') +
        (marks ? ' · ' + marks + ' chart column(s) included' : ''));
    });

    // S4 (D01-D03): contrast token, activity-scan equivalence, chunked
    // export byte-equality, snapshot metadata listing, toast/history guards.
    step(function(){
      function lum(hex){
        var c = [1, 3, 5].map(function(i){ return parseInt(hex.substr(i, 2), 16) / 255; })
          .map(function(v){ return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
      }
      function ratio(a, b){ var x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
      var cs = getComputedStyle(document.documentElement);
      var muted2 = cs.getPropertyValue('--muted-2').trim(), card2 = cs.getPropertyValue('--card-2').trim();
      var r1 = ratio(muted2, card2);
      add('s4-contrast-muted2', r1 >= 4.5, '--muted-2 ' + muted2 + ' on --card-2 ' + card2 + ' = ' + r1.toFixed(2) + ':1');
      var undo = document.getElementById('undo');
      add('s4-toast-undo-hidden', !!undo && undo.style.display === 'none',
        'hidden toast undo display: ' + (undo && undo.style.display));
      var nowD = Date.now(), d0 = midnight(nowD);
      var fx = { v: SCHEMA, subjects: [{ id: 's1', name: 'رياضيات', color: '#D2AE62', goal: null, weeklyGoal: null, archived: false, upd: 1 }],
        sessions: [
          { id: 'a', sid: 's1', s: d0 - 3600000, e: d0 + 3600000, note: 'مراجعة', upd: 2 },
          { id: 'b', sid: 's1', s: d0 + 7200000, e: Math.min(nowD, d0 + 10800000), note: '', upd: 3 }
        ], breaks: [], active: null };
      var viaScan = activityBreakdown(null, activityFor(fx, d0, addDays(d0, 1), nowD));
      var viaItems = activityBreakdown(periodStats(fx, d0, addDays(d0, 1), nowD, true));
      add('s4-activity-scan-equivalence', viaScan.total === viaItems.total && viaScan.rows.length === viaItems.rows.length,
        'scan total ' + viaScan.total + ' vs items total ' + viaItems.total);
      var body = { subjects: fx.subjects, sessions: fx.sessions, breaks: [] };
      return canonicalStateV5Chunked(body, null, null, null, {}, 0, { subjects: 1, sessions: 2, breaks: 0, lessons: 0, exams: 0 }, SCHEMA)
        .then(function(chunked){
          var sync = canonicalStateV5(body, null, null, null, {}, 0, { subjects: 1, sessions: 2, breaks: 0, lessons: 0, exams: 0 }, SCHEMA);
          var joined = Array.isArray(chunked) ? chunked.join('') : chunked;
          add('s4-export-chunk-equality', joined === sync, 'chunked canonical ' + joined.length + ' bytes in ' + (Array.isArray(chunked) ? chunked.length : 1) + ' parts, sync ' + sync.length);
          return listSnapshots();
        }).then(function(snaps){
          // PF-15: every listed row must be a real meta row (id/at/counts),
          // and a ghost row (meta without snapshot) must not be listed —
          // listSnapshots intersects with existing keys (DI-13).
          var rowsOk = Array.isArray(snaps) && !snaps.__error && snaps.every(function(r){
            return r && r.id !== undefined && typeof r.at === 'number' && r.counts &&
              typeof r.counts.sessions === 'number';
          });
          add('s4-snapshot-meta-list', rowsOk,
            'metadata rows: ' + (snaps && snaps.length) + ', all with id/at/counts: ' + rowsOk);
        });
    });

    // V18-19: with prefers-reduced-motion: reduce, the decorative animations
    // compute to none. Run the suite under the emulated media to exercise this.
    step(function(){
      var rm = false;
      try{ rm = window.matchMedia('(prefers-reduced-motion: reduce)').matches; }catch(e){}
      var sels = ['.live .who .dot', '.dial', '.subj .onBadge i'], out = [], bad = 0;
      if(rm){
        var fx = STORAGE.emptyState();
        fx.subjects = [{ id: 's1', name: 'رياضيات', color: '#D2AE62', goal: null, weeklyGoal: null, archived: false, upd: 1 }];
        fx.active = { type: 'study', sid: 's1', s: Date.now() - 60000 };
        var store0 = store, rev0 = rev, sig0 = paintedSig;
        store = fx; mem = fx; rev++; accCacheClear(); adoptForDiagnostics(fx); paintedSig = '';
        try{
          screen = 'home'; render();
          for(var i = 0; i < sels.length; i++){
            var el = document.querySelector(sels[i]);
            var before = el ? getComputedStyle(el, '::before') : null;
            var after = el ? getComputedStyle(el, '::after') : null;
            var own = el ? getComputedStyle(el) : null;
            var names = [own && own.animationName, before && before.animationName, after && after.animationName];
            var live = names.filter(function(x){ return x && x !== 'none'; });
            if(live.length) bad++;
            out.push(sels[i] + ' ' + (live.length ? live.join('/') : 'none'));
          }
        }finally{
          store = store0; rev = rev0 + 1; accCacheClear(); adoptForDiagnostics(store0); paintedSig = sig0;
          try{ render(); }catch(e){}
        }
        add('reduced-motion', bad === 0, 'emulated reduce: ' + out.join(', '));
      }else{
        // the media query is not on in this run: prove the rule exists so the
        // check is not silently decorative, and say which mode it read.
        var found = 0;
        var sheets = document.styleSheets;
        for(var q = 0; q < sheets.length; q++){
          var rules = null;
          try{ rules = sheets[q].cssRules; }catch(e){ continue; }
          for(var w = 0; w < rules.length; w++){
            var r = rules[w];
            if(r.media && String(r.media.mediaText || '').indexOf('prefers-reduced-motion') > -1) found++;
          }
        }
        // PF-15: a stylesheet grep is not behaviour. Unemulated = skip.
        if(found > 0) addSkip('reduced-motion', 'media not emulated in this run: ' + found + ' prefers-reduced-motion block(s) exist but computed values were not read (run with the media on)');
        else add('reduced-motion', false, 'no prefers-reduced-motion block in the stylesheet at all');
      }
    });

    // V18-20: a dialog hides the page behind it and puts focus inside.
    step(function(){
      var sh = document.getElementById('shGoal');
      openSheet(sh);
      var appEl = document.getElementById('app');
      var inside = !!(document.activeElement && sh.contains(document.activeElement));
      var okOpen = !!appEl && appEl.inert === true && appEl.getAttribute('aria-hidden') === 'true' && inside;
      var detail = 'open: #app inert=' + (!!appEl && appEl.inert) + ' aria-hidden="' + (appEl ? appEl.getAttribute('aria-hidden') : '') +
        '" focus inside=' + inside;
      closeSheet(true);
      var okClosed = !!appEl && appEl.inert === false && appEl.getAttribute('aria-hidden') === null;
      detail += '; closed: inert=' + (!!appEl && appEl.inert) + ' aria-hidden=' + (appEl ? appEl.getAttribute('aria-hidden') : 'null');
      add('dialog-modal', okOpen && okClosed, detail);
    });

    /* ---- Pillar 5 · state that outlives the screen, and the hygiene items ---- */

    // V18-21: the footer entry point opens every session, whatever filter the
    // week strip set an hour ago.
    step(function(){
      return scratch(function(){
        var fx = STORAGE.emptyState();
        fx.subjects = [{ id: 's1', name: 'رياضيات', color: '#D2AE62', goal: null, weeklyGoal: null, archived: false, upd: 1 }];
        var base = addDays(midnight(Date.now()), -1);   // Cloud T-02: never future
        fx.sessions = [{ id: 'r1', sid: 's1', s: base + 8 * HOUR, e: base + 9 * HOUR, upd: 1 },
                       { id: 'r2', sid: 's1', s: addDays(base, -1) + 8 * HOUR, e: addDays(base, -1) + 9 * HOUR, upd: 1 }];
        return seed(fx).then(function(){
          var total = document.querySelectorAll('[data-open]').length;
          sesDay = dayKey(base); sesOverlap = true;
          screen = 'home'; refreshScreen();
          openSessions();                       // the footer path
          var rows = document.querySelectorAll('[data-open]').length;
          var kept = sesDay;
          screen = 'home'; refreshScreen();
          add('sessions-entry-unfiltered', kept === null && rows === 2,
            'after setting a day filter and an overlap filter, the footer entry point opened ' + rows +
            ' row(s) of ' + 2 + ', sesDay=' + String(kept));
        });
      });
    });

    // V18-22: going back and forth between two screens does not pile up history.
    step(function(){
      // Cloud T-03: normalize first — a leftover sheet entry from an
      // earlier check popping mid-cycle read as depth loss (1 -> 0).
      closeSheet(true);
      if(histTop() && histTop().kind === 'sheet') popOwnHistory();
      return new Promise(function(res){ setTimeout(res, 250); }).then(function(){
      var h0 = history.length;
      screen = 'home'; refreshScreen();
      var painted = [];
      function cycle(){
        openSessions();
        painted.push(screen === 'sessions' && !!document.getElementById('sesBack'));
        backToHome();
        // UI-1: assert the PAINTED screen, not just the length — the dead
        // back arrow passed the old length-only check.
        painted.push(screen === 'home' && !!document.querySelector('.brand'));
        return new Promise(function(res){ setTimeout(res, 150); });
      }
      var d0 = histDepth;
      return cycle().then(cycle).then(function(){
        var h2 = history.length;
        // PF-15: history.length only grows, so +1/run was invisible
        // cumulatively. The app's own depth counter must return to start.
        add('history-depth', histDepth === d0 && painted.every(function(x){ return x; }),
          'histDepth ' + d0 + ' -> ' + histDepth + ' across two Home->Sessions->back cycles (history.length ' +
          h0 + ' -> ' + h2 + '), painted ' + painted.join('/'));
        screen = 'home'; refreshScreen();
      });
      });
    });

    // V18-23: answering "رجوع" to the discard question keeps the sheet dirty.
    step(function(){
      return scratch(function(){
        return seed(baseState()).then(function(){
          openIntervalSheet(null);
          var note = document.getElementById('sesNote');
          note.value = 'مراجعة';
          note.dispatchEvent(new Event('input', { bubbles: true }));
          document.getElementById('scrim').click();
          var first = document.getElementById('shConfirm').classList.contains('on');
          document.getElementById('cfNo').click();
          document.getElementById('scrim').click();
          var second = document.getElementById('shConfirm').classList.contains('on');
          document.getElementById('cfNo').click();
          closeSheet(true);
          add('dirty-survives-no', first && second,
            'asked on the first dismiss: ' + first + ', asked again after «رجوع»: ' + second);
        });
      });
    });

    // V18-25: a subject with breaks and no sessions is archived, not deleted.
    step(function(){
      return scratch(function(){
        var fx = STORAGE.emptyState();
        fx.subjects = [{ id: 'b1', name: 'كيميا', color: '#5FD0A8', goal: null, weeklyGoal: null, archived: false, upd: 1 }];
        var base = midnight(Date.now());
        fx.breaks = [{ id: 'k1', sid: 'b1', s: base + 10 * HOUR, e: base + 10 * HOUR + 10 * 60000, upd: 1 },
                     { id: 'k2', sid: 'b1', s: base + 11 * HOUR, e: base + 11 * HOUR + 5 * 60000, upd: 1 }];
        var asked = '';
        return seed(fx).then(function(){
          openSubjectSheet('b1');
          document.getElementById('subjDel').click();
          return new Promise(function(res){ setTimeout(res, 300); });   // reload() is async
        }).then(function(){
          asked = document.getElementById('cfTitle').textContent;
          document.getElementById('cfYes').click();
          return new Promise(function(res){ setTimeout(res, 300); });
        }).then(function(){
          return loadAll();
        }).then(function(saved){
          var st = STORAGE.normalizeState(saved) || { subjects: [], breaks: [] };
          var sub = null;
          for(var i = 0; i < st.subjects.length; i++) if(st.subjects[i].id === 'b1') sub = st.subjects[i];
          var kept = st.breaks.filter(function(x){ return x.sid === 'b1'; }).length;
          closeSheet(true);
          add('delete-subject-counts-breaks', !!sub && sub.archived === true && kept === 2,
            'asked «' + asked + '», stored: archived=' + (sub ? sub.archived : 'gone') + ', breaks still on b1: ' + kept + '/2');
        });
      });
    });

    // V18-26: exporting does not record a backup until the user says it landed.
    step(function(){
      var ls0 = lsSnapshot();
      var before = null;
      var before = settingsGet('lastExport');   // ls-ok: read through the adapter
      screen = 'home'; refreshScreen();
      var btn = document.getElementById('btnExport');
      if(!btn){ lsRestore(ls0); return add('backup-not-assumed', false, 'no export button on Home'); }
      // the download itself is stubbed: the question is whether the app records
      // a backup it never saw land, not whether Chrome can write a file here.
      var realClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function(){};
      btn.click();
      return new Promise(function(res){ setTimeout(res, 700); }).then(function(){
        HTMLAnchorElement.prototype.click = realClick;
        var during = settingsGet('lastExport');   // ls-ok: read through the adapter
        var asked = document.getElementById('shConfirm').classList.contains('on');
        var no = document.getElementById('cfNo');
        if(asked) no.click();
        var after = settingsGet('lastExport');   // ls-ok: read through the adapter
        lsRestore(ls0);
        add('backup-not-assumed', asked && during === before && after === before,
          'asked «النسخة اتحفظت؟»: ' + asked + ', study.lastExport before/during/after ' +
          String(before) + '/' + String(during) + '/' + String(after));
        screen = 'home'; refreshScreen();
      });
    });

    // V18-31: an unchanged setHTML is no write at all.
    step(function(){
      screen = 'home'; refreshScreen();
      /* v20: the hero's subline is gone, so the guard watches a node the ticker
         writes every second in whichever state Home is in: the dial's unit when
         idle, the running clock while a session runs. */
      var tid = document.getElementById('heroCur') ? 'heroCur' : (document.getElementById('liveClock') ? 'liveClock' : null);
      if(!tid) return add('tick-no-html-writes', false, 'no ticked node on the home screen');
      var el = document.getElementById(tid);
      var n = 0, proto = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
      Object.defineProperty(el, 'innerHTML', {
        configurable: true,
        set: function(){ n++; },
        get: function(){ return proto.get.call(this); }
      });
      var v = proto.get.call(el);
      setHTML(tid, v);                // the first call seeds the guard
      n = 0;
      for(var i = 0; i < 60; i++) setHTML(tid, v);
      delete el.innerHTML;
      add('tick-no-html-writes', n === 0, '60 identical setHTML writes to #' + tid + ' after the first: ' + n + ' innerHTML write(s)');
    });

    /* ---- Pillar 7 · the debug surface is a contract (V18-27) ---- */

    step(function(){
      var names = ['mergeStates', 'mergeRecords', 'listSnapshots', 'restoreSnapshot', 'deleteSnapshot',
        'storageInfo', 'persistTarget', 'shouldDeferWrite', 'liveTotals', 'accBase', 'screenSig',
        'tickCanPaint', 'askConfirm', 'errors'];
      var missing = [];
      for(var i = 0; i < names.length; i++){
        if(!window.APP || typeof window.APP[names[i]] !== 'function') missing.push(names[i]);
      }
      var keys = window.APP ? Object.keys(window.APP).length : 0;
      add('debug-surface', missing.length === 0,
        names.length + ' documented hooks checked on window.APP (' + keys + ' keys), missing: ' +
        (missing.length ? missing.join(', ') : 'none'));
    });

    // V18-09/10/11 (both directions): every screen and every sheet, in Arabic
    // and in English, and again after a round trip. A leftover in either
    // direction fails, and the detail names the region and the word.
    step

    return chain;
  }


  /* ==========================================================================
     v24.8 · the A-phase checks: one per data-integrity defect this round fixed.
     Each one measures the thing it claims — a stored id, a resurrected record,
     an applied setting — and prints it.
     ========================================================================== */
  function runAuditChecks(add){
    var chain = Promise.resolve();
    function step(fn){
      chain = chain.then(fn).catch(function(e){
        add('audit-check-crashed', false, 'threw: ' + String((e && e.message) || e));
      });
      return chain;
    }
    var savedLs = {}, key0 = null;
    function lsSave(){ savedLs = diagLsSnapshot(); }
    function lsBack(){ diagLsRestore(savedLs); }
    function scratch(fn){
      var g0 = diagSnapshotGlobals();
      key0 = STATE_KEY;
      lsSave();
      STATE_KEY = 'diag-audit';
      hydrated = true;
      function back(){
        try{ closeSheet(true); }catch(e){}   // DI-7
        diagRestoreGlobals(g0);
        lsBack();
        return Promise.resolve();
      }
      return Promise.resolve().then(fn).then(
        function(v){ return back().then(function(){ return v; }); },
        function(e){ return back().then(function(){ throw e; }); });
    }
    function oneSubj(){ return [{ id: 's1', name: 'رياضيات', color: '#d2ae62', goal: null, weeklyGoal: null, archived: false, upd: 1 }]; }

    // A01: the snapshot id arrives from a DOM attribute as a string, and the
    // store keys it as a number.
    step(function(){
      return scratch(function(){
        var st = STORAGE.emptyState();
        st.subjects = oneSubj();
        store = st; mem = st; hydrated = true;
        return writeAll(st).then(function(){ return snapshot('audit'); }).then(function(ok){
          return listSnapshots().then(function(list){
            if(!ok || !list.length){ add('snapshot-id-type', false, 'the snapshot was not written at all'); return; }
            var id = list[0].id, strId = String(id);
            return STORAGE.dbGet('snapshots', strId).then(function(byString){
              return restoreSnapshot(strId).then(function(restored){
                return deleteSnapshot(strId).then(function(deleted){
                  add('snapshot-id-type', byString === null && restored === true && deleted === true,
                    'snapshot ' + id + ': read by its attribute string = ' + (byString === null ? 'nothing' : 'found') +
                    ', restore by it = ' + restored + ', delete by it = ' + deleted);
                });
              });
            });
          });
        });
      });
    });

    // A01: a delete that did not happen never reports that it did.
    step(function(){
      return deleteSnapshot('not-an-id').then(function(ok){
        add('snapshot-delete-truthful', ok === false, 'delete of an id that is not there reported: ' + ok);
      });
    });

    // A05: an emptied database is not an uninitialised one.
    step(function(){
      return scratch(function(){
        var st = STORAGE.emptyState();
        store = st; mem = st; hydrated = true;
        return writeAll(st).then(function(){
          try{
            localStorage.setItem(KEY, JSON.stringify({ v: 1, subjects: [{ id: 'L1', name: 'قديمة', color: '#d2ae62' }],
              sessions: [{ id: 'lx', sid: 'L1', s: Date.now() - 7200000, e: Date.now() - 3600000 }], breaks: [] }));
          }catch(e){}
          return hydrateState().then(function(res){
            add('legacy-no-resurrect', !!res && res.source === 'empty' && !res.state,
              'a deliberately empty database with the legacy key present reopened as: ' + (res && res.source) +
              (res && res.state ? ' carrying ' + res.state.sessions.length + ' sessions' : ''));
          });
        });
      });
    });

    // A08: canon 3 covers the clear stamp, and an edited stamp no longer matches.
    step(function(){
      var st = STORAGE.emptyState();
      st.subjects = oneSubj();
      st.sessions = [{ id: 'a', sid: 's1', s: 1700000000000, e: 1700003600000, upd: 1 }];
      var body = { app: 'mzakerati', v: 1, canon: 3, schema: SCHEMA, subjects: st.subjects, sessions: st.sessions,
        breaks: [], active: null, clearedAt: 0, dayGoal: null, weekGoal: null, settings: {} };
      return sha256Hex(canonicalStateV3(st, null, null, null, {}, 0)).then(function(hex){
        body.integrity = 'sha256-' + hex;
        return verifyImport(body).then(function(good){
          var edited = JSON.parse(JSON.stringify(body));
          edited.clearedAt = Date.now();
          return verifyImport(edited).then(function(bad){
            add('canon3-covers-clearedAt', good.ok === true && bad.ok === false,
              'untouched file accepted: ' + good.ok + ', the same file with clearedAt edited accepted: ' + bad.ok);
          });
        });
      });
    });

    // A08: a setting outside its bound is not applied.
    step(function(){
      var s = settingsFromBackup({ dayGoal: 100000, weekGoal: -5, mute: 3, dirtyCount: 4 });
      add('backup-settings-bounded', !('dayGoal' in s) && !('weekGoal' in s) && !('mute' in s) && s.dirtyCount === 4,
        'applied from a file asking for dayGoal 100000, weekGoal -5, mute 3: ' + JSON.stringify(s));
    });

    // A10: reserved names, prototype names, long ids and a future record.
    step(function(){
      var now = Date.now();
      var st = STORAGE.normalizeState({
        v: SCHEMA,
        subjects: [
          { id: 'toString', name: 'A' },
          { id: 'ok1', name: 'B' },
          { id: 'abcdefghijklmnopqrstuvwx1', name: 'C' },
          { id: 'abcdefghijklmnopqrstuvwx2', name: 'D' },
          { id: '__none', name: 'E' }
        ],
        sessions: [
          { id: 'r1', sid: 'ok1', s: now - 3600000, e: now - 1800000 },
          { id: 'r2', sid: 'ok1', s: now + 3 * 86400000, e: now + 3 * 86400000 + 60000 }
        ],
        breaks: []
      });
      var names = st.subjects.map(function(x){ return x.name; }).sort().join('');
      var uniq = {};
      for(var i = 0; i < st.subjects.length; i++) uniq[st.subjects[i].id] = 1;
      // R1.7: a subject whose id is a built-in name keeps its name and goals
      // instead of being dropped, so all five survive now, each with its own id.
      var e = st.subjects.filter(function(x){ return x.name === 'E'; })[0];
      var aId = e ? e.id : '';
      add('reserved-and-long-ids', names === 'ABCDE' && st.sessions.length === 1 &&
        Object.keys(uniq).length === st.subjects.length && aId && aId !== '__none' && aId.length <= 24,
        'subjects kept: ' + names + ' (' + st.subjects.length + ', unique ids ' + Object.keys(uniq).length + '), records kept: ' + st.sessions.length + ', repaired id: ' + aId + ' (' + aId.length + ')');
    });

    // A03: a delete is written with the data and survives a fresh read.
    step(function(){
      return scratch(function(){
        var st = STORAGE.emptyState();
        st.subjects = oneSubj();
        var t0 = midnight(Date.now()) - 7200000;
        st.sessions = [{ id: 'a', sid: 's1', s: t0, e: t0 + 3600000, upd: 1 },
                       { id: 'b', sid: 's1', s: t0 + 3600000, e: t0 + 7200000, upd: 2 }];
        store = st; mem = st; hydrated = true;
        return writeAll(st).then(function(){
          markGone('b');
          st.sessions = st.sessions.filter(function(x){ return x.id !== 'b'; });
          store = st; mem = st;
          return persistNow(st);
        }).then(function(){
          tombstones = Object.create(null);   // this page forgets; the database must not
          tombDirty = false;
          return loadAll();
        }).then(function(back){
          var ids = back.sessions.map(function(x){ return x.id; }).sort().join(',');
          add('tombstone-survives-reload', ids === 'a', 'after deleting b and reading the store fresh it holds: ' + (ids || 'nothing'));
        });
      });
    });

    // R2.3: a two-letter subject name answers a question about itself, and the
    // same matcher is used by both engines.
    step(function(){
      var now = new Date(2026, 11, 19, 21, 30, 0).getTime();
      var day = midnight(now), H = HOUR;
      var st = { v: SCHEMA, subjects: [
        { id: 'm1', name: 'رياضيات', color: '#d2ae62', goal: null, weeklyGoal: null, archived: false, upd: 1 },
        { id: 'm2', name: 'AI', color: '#8fd6a8', goal: null, weeklyGoal: null, archived: false, upd: 1 },
        { id: 'm3', name: 'كيميا', color: '#d59fb3', goal: null, weeklyGoal: null, archived: true, upd: 1 }
      ], sessions: [
        { id: 'q1', sid: 'm2', s: day + 9 * H, e: day + 10 * H, upd: 2 },
        { id: 'q2', sid: 'm3', s: day + 11 * H, e: day + 12 * H, upd: 2 }
      ], breaks: [], active: null, clearedAt: 0 };
      rev++; accCacheClear();
      var ai = botAnswer('ذاكرت AI قد ايه النهارده؟', st, now, {});
      var arch = botAnswer('ذاكرت كيميا قد ايه النهارده؟', st, now, {});
      var cnt = botAnswer('كام مره ذاكرت كيميا؟', st, now, {});
      var ast = botAnswer('ابدا كيميا', st, now, {});
      var astTxt = botPlain(ast, false);
      var ok = ai.slots && ai.slots.subject === 'm2' && arch.slots && arch.slots.subject === 'm3' && cnt.slots && cnt.slots.subject === 'm3' &&
        ast.intent === 'start' && astTxt.indexOf('مؤرشفة') > -1;
      add('assistant-subject-one-matcher', ok,
        'two-letter AI: ' + (ai.slots && ai.slots.subject) + ', archived كيميا in a total: ' + (arch.slots && arch.slots.subject) +
        ', the same subject in a count: ' + (cnt.slots && cnt.slots.subject) +
        ', starting an archived subject says so: ' + (astTxt.indexOf('مؤرشفة') > -1));
    });

    // B06: a start never guesses. A name too short to match (AI) is asked about.
    step(function(){
      var now = new Date(2026, 11, 19, 21, 30, 0).getTime();
      var st = { v: SCHEMA, subjects: [
        { id: 'm1', name: 'رياضيات', color: '#d2ae62', goal: null, weeklyGoal: null, archived: false, upd: 1 },
        { id: 'm2', name: 'AI', color: '#8fd6a8', goal: null, weeklyGoal: null, archived: false, upd: 1 }
      ], sessions: [], breaks: [], active: null, clearedAt: 0 };
      rev++; accCacheClear();
      var r = botAnswer('ابدا AI', st, now, {});
      var neg = botAnswer('مش عايز ابدا رياضيات', st, now, {});
      var started = (r.chips || []).filter(function(c){ return c.op === 'start'; });
      add('assistant-start-never-guesses',
        r.intent === 'ambiguous' && started.length > 0 && started[0].sid === 'm2' && neg.intent === 'start' && !(neg.chips || []).some(function(c){ return c.op === 'start'; }),
        '«ابدا AI» -> ' + r.intent + ' with ' + started.length + ' start chip(s) for ' + (started[0] ? started[0].sid : 'none') +
        '; «مش عايز ابدا رياضيات» -> ' + neg.intent + ' with ' + (neg.chips || []).length + ' chip(s)');
    });

    // B09: the weekly plan spreads the rest of the goal over the days left in a
    // week that starts on Saturday.
    step(function(){
      var sat = new Date(2026, 11, 19, 21, 30, 0).getTime();   // a Saturday
      var st = { v: SCHEMA, subjects: [
        { id: 'm1', name: 'رياضيات', color: '#d2ae62', goal: null, weeklyGoal: 600, archived: false, upd: 1 }
      ], sessions: [], breaks: [], active: null, clearedAt: 0 };
      rev++; accCacheClear();
      var r = botAnswer('اقترح خطة لرياضيات', st, sat, {});
      var txt = botPlain(r, false);
      add('assistant-saturday-plan', txt.indexOf('7 أيام') > -1 && txt.indexOf('1س 25د') > -1,
        'on a Saturday with 600 minutes left the plan says: ' + txt.replace(/\n/g, ' | ').slice(0, 200));
    });

    // C02: a session that crosses midnight is one session for its subject in
    // both paths — the day rollup and the direct scan.
    step(function(){
      var t0 = midnight(Date.now()) - 86400000;
      var st = STORAGE.emptyState();
      st.subjects = oneSubj();
      st.sessions = [{ id: 'x1', sid: 's1', s: t0 + 23 * HOUR, e: t0 + 25 * HOUR, upd: 1 }];
      var ru = rollupRebuild(st), fromRollup = 0, k;
      for(k in ru.days) fromRollup += (ru.days[k].sessBySubj && ru.days[k].sessBySubj.s1) || 0;
      var ps = periodStats(st, t0, addDays(t0, 2), Date.now());
      var fromScan = ps.study.startedSubjCount.s1 || 0;
      var d2 = periodStats(st, addDays(t0, 1), addDays(t0, 2), Date.now());
      var rw2 = rollupWindow(ru, addDays(t0, 1), addDays(t0, 2));
      var ok2 = d2.study.ms === HOUR && d2.study.startedCount === 0 && d2.study.count === 1 &&
        (d2.study.subjCount.s1 || 0) === 1 && (d2.study.startedSubjCount.s1 || 0) === 0 &&
        d2.avg === HOUR && d2.study.longest === HOUR &&
        rw2.studyMs === HOUR && rw2.startedSessions === 0 && rw2.longest === HOUR;
      add('cross-midnight-count', fromRollup === fromScan && fromScan === 1 && ok2,
        'one 23:00-01:00 session: started count rollup ' + fromRollup + ' scan ' + fromScan +
        '; day 2 clipped ' + Math.round(d2.study.ms / 60000) + 'د, started ' + d2.study.startedCount +
        ', overlapping ' + d2.study.count + ', avg ' + Math.round(d2.avg / 60000) + 'د');
    });

    // C03: a day opened from the week strip counts the part of a crossing
    // session that falls inside it, and never prints 0 over its own rows.
    step(function(){
      var t0 = midnight(Date.now());
      var st = STORAGE.emptyState();
      st.subjects = oneSubj();
      st.sessions = [{ id: 'c1', sid: 's1', s: t0 - HOUR, e: t0 + HOUR, upd: 1 }];
      var s0 = store, m0 = mem, scr = screen, day0 = sesDay;
      store = st; mem = st;
      try{
        screen = 'sessions';
        sesDay = dayKey(t0);
        renderSessions();
        var totEl = document.getElementById('sesTot');
        var tot = totEl ? String(totEl.textContent || '') : '';
        var rows = document.querySelectorAll('.sesRow[data-open]').length;
        add('sessions-day-total', rows >= 1 && tot.indexOf('0د ·') < 0 && tot.indexOf('1س') > -1,
          'a 23:00-01:00 session opened on its second day: header "' + tot.replace(/\s+/g, ' ').slice(0, 60) + '", rows ' + rows);
      }finally{
        sesDay = day0; screen = scr; store = s0; mem = m0; rev++; accCacheClear();
        try{ refreshScreen(); }catch(e){ pushError('tick', e && e.message, 'tickPaint'); }
      }
    });

    // B10: a break that runs into the window is one break there, and its time
    // is the same slice the total already used.
    step(function(){
      var now = new Date(2026, 11, 19, 10, 0, 0).getTime();
      var t0 = midnight(now) - 86400000;
      var st = { v: SCHEMA, subjects: oneSubj(), sessions: [],
        breaks: [{ id: 'b1', sid: null, s: t0 + 23 * HOUR + 30 * 60000, e: t0 + 24 * HOUR + 30 * 60000, upd: 1 }],
        active: null, clearedAt: 0 };
      rev++; accCacheClear();
      var r = botAnswer('كام استراحه النهارده؟', st, now, {});
      var txt = botPlain(r, false);
      add('assistant-crossing-break', txt.indexOf('0 استراحة') < 0 && txt.indexOf('30د') > -1,
        'one 23:30-00:30 break asked about today: ' + txt.replace(/\n/g, ' | ').slice(0, 120));
    });

    // A07: the fallback write answers a promise with a result.
    step(function(){
      var h0 = hydrated;
      hydrated = false;                       // persistTarget -> 'fallback'
      var p = persistNow(store || STORAGE.emptyState());
      var isPromise = !!(p && typeof p.then === 'function');
      hydrated = h0;
      return Promise.resolve(p).then(function(r){
        add('fallback-write-promise', isPromise && !!r && r.ok === true,
          'the fallback write returned a promise: ' + isPromise + ', and its result says ok: ' + (r && r.ok));
      });
    });

    // --- R1: the data layer. Each of these leaves the stores as it found them
    // (scratch puts the record key, the tombstones and the counter back).

    // R1.1: an undo that only removed the id from this tab's map left it in
    // meta/tomb, so the next reload deleted the record again.
    step(function(){
      return scratch(function(){
        var t0 = Date.now();
        var subj = oneSubj();
        var ses = { id: 'u1', sid: 's1', s: t0 - 3600000, e: t0 - 1800000, upd: 1 };
        var full = { v: SCHEMA, subjects: subj, sessions: [ses], breaks: [], active: null, clearedAt: 0 };
        var gone = { v: SCHEMA, subjects: subj, sessions: [], breaks: [], active: null, clearedAt: 0 };
        store = full; mem = full; hydrated = true;
        tombstones = Object.create(null); tombDirty = false;
        return writeAll(full).then(function(){
          tombstones['u1'] = Date.now(); tombDirty = true;
          store = gone; mem = gone; save(gone);
          return flushPersist();
        }).then(function(){ return hydrateState(); }).then(function(r1){
          var goneOk = !(r1 && r1.state && r1.state.sessions.length);
          // what the undo does now
          store = full; mem = full;
          unmarkGone('u1');
          save(full);
          return flushPersist().then(function(){ return hydrateState(); }).then(function(r2){
            var backOk = !!(r2 && r2.state && r2.state.sessions.length === 1);
            add('undo-tombstone-clears', goneOk && backOk,
              'deleted then reloaded: ' + (goneOk ? 'gone' : 'still there') +
              '; undone then reloaded: ' + (backOk ? 'back' : 'lost again'));
          });
        });
      });
    });

    // R1.2: the replace counter only moves forward, whatever this tab knew.
    step(function(){
      return scratch(function(){
        var st = STORAGE.emptyState(); st.subjects = oneSubj();
        store = st; mem = st; hydrated = true;
        function ep(){ return STORAGE.dbGet('meta', 'epoch').then(function(r){ return (r && typeof r.n === 'number') ? r.n : 0; }); }
        var seen = [];
        function bump(){ replaceEpoch = 0; loadedEpoch = 0; replaceNextWrite = { state: st }; return writeAll(st).then(ep).then(function(v){ seen.push(v); }); }
        return bump().then(bump).then(bump).then(function(){
          add('replace-epoch-monotonic', seen[0] > 0 && seen[1] > seen[0] && seen[2] > seen[1],
            'epoch after three replaces with a blank counter each time: ' + seen.join(' -> '));
        });
      });
    });

    // R1.3: a record added before the page finished hydrating must still reach
    // the store. lastWritten built from the merged copy said it was already
    // written; built from what was on disk, the delta carries it.
    step(function(){
      return scratch(function(){
        var t0 = Date.now();
        var subj = oneSubj();
        var disk = { v: SCHEMA, subjects: subj, sessions: [{ id: 'a1', sid: 's1', s: t0 - 3600000, e: t0 - 1800000, upd: 1 }], breaks: [], active: null, clearedAt: 0 };
        var early = { id: 'b1', sid: 's1', s: t0 - 1800000, e: t0 - 600000, upd: 1 };
        var merged = { v: SCHEMA, subjects: subj, sessions: disk.sessions.concat([early]), breaks: [], active: null, clearedAt: 0 };
        function ids(r){ var o = [], l = (r && r.state && r.state.sessions) || [], i; for(i = 0; i < l.length; i++) o.push(l[i].id); return o; }
        store = disk; mem = disk; hydrated = true;
        return writeAll(disk).then(function(){
          // the old line
          store = merged; mem = merged;
          return writeDelta(stampMapOf(merged), merged);
        }).then(function(){ return hydrateState(); }).then(function(r1){
          var bad = ids(r1);
          // the fixed line
          store = merged; mem = merged;
          return writeDelta(stampMapOf(disk), merged).then(function(){ return hydrateState(); }).then(function(r2){
            var good = ids(r2);
            add('hydration-early-record',
              bad.indexOf('b1') < 0 && good.indexOf('b1') > -1 && good.indexOf('a1') > -1,
              'early record with the merged map: ' + (bad.indexOf('b1') > -1 ? 'written' : 'lost') +
              '; with the disk map: ' + (good.indexOf('b1') > -1 ? 'written' : 'lost'));
          });
        });
      });
    });

    // R1.5: a restore asks before it replaces the history, and a pre-restore
    // snapshot that did not land is not a safety net.
    step(function(){
      // The app code lives in external app.js since v24.8.16, so inline
      // script text is empty; read the functions themselves instead. This
      // still proves the shipped restore path goes through the gate.
      var body = String(restoreSnapshot);
      var gateBody = String(safetyGate);
      add('restore-needs-snapshot', body.indexOf("safetyGate('pre-restore'") > -1 && gateBody.indexOf('onCancel()') > -1,
        body.length ? ('restore asks first: ' + (body.indexOf("safetyGate('pre-restore'") > -1) + ', the gate can answer no: ' + (gateBody.indexOf('onCancel()') > -1)) : 'restoreSnapshot body not found');
    });

    // R2.7: a subject name that is also markup cannot break the reply. Names are
    // substituted in one pass now, so «span» and «data-raw» are text, not tags.
    step(function(){
      var now = new Date(2026, 11, 19, 21, 30, 0).getTime();
      var day = midnight(now), H = HOUR;
      var st = { v: SCHEMA, subjects: [
          { id: 'x1', name: 'span', color: '#d2ae62', goal: null, weeklyGoal: null, archived: false, upd: 1 },
          { id: 'x2', name: 'data-raw', color: '#7fb3e8', goal: null, weeklyGoal: null, archived: false, upd: 1 }
        ],
        sessions: [{ id: 'z1', sid: 'x1', s: day + 9 * H, e: day + 10 * H, upd: 2 }],
        breaks: [], active: null, clearedAt: 0 };
      rev++; accCacheClear();
      var r = botAnswer('كام مره ذاكرت span؟', st, now, {});
      var html = botHtml(r, false);
      var mk = botMarkNames('span and data-raw', ['span', 'data-raw']);
      var d = document.createElement('div');
      d.innerHTML = mk;
      // the only corruption that matters: a span opened inside a marked span
      var nested = mk.indexOf('<span data-raw><span') > -1 || mk.indexOf('</span></span>') > -1;
      var spans = d.getElementsByTagName('span').length;
      add('bot-mark-names', !!mk && !nested && spans === 2 && d.textContent === 'span and data-raw' && html.indexOf('[object Object]') < 0,
        'names «span» and «data-raw» marked: ' + spans + ' span(s), nested markup: ' + nested +
        ', text unchanged: ' + (d.textContent === 'span and data-raw'));
    });

    // R2.7: the start hour is one pass over the sessions, and it is the earliest
    // start of each day, not the earliest record overall.
    step(function(){
      var now = new Date(2026, 11, 19, 21, 30, 0).getTime();
      var day = midnight(now), H = HOUR, D = 86400000;
      var st = { v: SCHEMA, subjects: [{ id: 'w1', name: 'رياضيات', color: '#d2ae62', goal: null, weeklyGoal: null, archived: false, upd: 1 }],
        sessions: [
          { id: 'w1a', sid: 'w1', s: day - 3 * D + 9 * H, e: day - 3 * D + 10 * H, upd: 1 },
          { id: 'w1b', sid: 'w1', s: day - 3 * D + 15 * H, e: day - 3 * D + 16 * H, upd: 1 },
          { id: 'w2a', sid: 'w1', s: day - 2 * D + 8 * H, e: day - 2 * D + 9 * H, upd: 1 },
          { id: 'w3a', sid: 'w1', s: day - 1 * D + 10 * H, e: day - 1 * D + 11 * H, upd: 1 }
        ], breaks: [], active: null, clearedAt: 0 };
      rev++; accCacheClear();
      var r = botAnswer('بتبدا مذاكرتي الساعه كام؟', st, now, {});
      var txt = botPlain(r, false);
      add('assistant-start-hour', r.intent === 'start-hour' && txt.indexOf('9 ص') > -1 && txt.indexOf('8 ص') > -1,
        'first starts 9, 8, 10 -> median 9 ص and earliest 8 ص: ' + txt.slice(0, 90));
    });

    // R2.1: a tie is a state, not a winner, and it renders as words in both the
    // HTML and the plain text — the value was wrapped in S() twice and the screen
    // printed «[object Object]».
    step(function(){
      var now = new Date(2026, 11, 19, 21, 30, 0).getTime();
      var day = midnight(now), H = HOUR;
      var st = { v: SCHEMA, subjects: [
          { id: 't1', name: 'رياضيات', color: '#d2ae62', archived: false, upd: 1 },
          { id: 't2', name: 'فيزياء', color: '#7fb3e8', archived: false, upd: 1 }],
        sessions: [{ id: 'y1', sid: 't1', s: day + 9 * H, e: day + 10 * H, upd: 2 },
                   { id: 'y2', sid: 't2', s: day + 11 * H, e: day + 12 * H, upd: 2 }],
        breaks: [], active: null, clearedAt: 0 };
      rev++; accCacheClear();
      var r = botAnswer('قارن بين رياضيات وفيزياء النهارده', st, now, {});
      var html = botHtml(r, false), plain = botPlain(r, false);
      add('assistant-tie-renders',
        r.intent === 'compare' && html.indexOf('متعادلين') > -1 && plain.indexOf('متعادلين') > -1 &&
        html.indexOf('[object Object]') < 0 && plain.indexOf('[object Object]') < 0,
        '60د each: html says «متعادلين» ' + (html.indexOf('متعادلين') > -1) + ', plain says it ' +
        (plain.indexOf('متعادلين') > -1) + ', [object Object] in either: ' + (html.indexOf('[object Object]') > -1 || plain.indexOf('[object Object]') > -1));
    });

    // R1.5: canon 4 covers the stamps and the settings the import applies, and
    // the export carries them so its own checksum can be recomputed.
    step(function(){
      return scratch(function(){
        var st = STORAGE.emptyState();
        st.subjects = [{ id: 'c1', name: 'رياضيات', color: '#d2ae62', goal: 60, weeklyGoal: null, archived: false, upd: 1700000000000 }];
        st.sessions = [{ id: 's1', sid: 'c1', s: 1700000000000, e: 1700000600000, note: 'x', upd: 1700000600000 }];
        st.breaks = []; st.active = null; st.clearedAt = 0;
        var settings = { v: 1, dayGoal: 60, weekGoal: 600, mute: 0, snooze: 0, bannerDismiss: 0,
          lastExport: 1700000000000, dirtyCount: 3, persisted: 1, migrated: 1 };
        var counts = { subjects: 1, sessions: 1, breaks: 0 };
        state = st; store = st; mem = st;
        var b = exportBody();
        var carries = !!(b && b.canon === 5 && b.sessions[0] && b.sessions[0].upd === 1700000600000 && b.subjects[0].upd === 1700000000000);
        var body = { app: 'mzakerati', v: 1, canon: 4, schema: SCHEMA, counts: counts,
          subjects: st.subjects, sessions: st.sessions, breaks: [], active: null,
          clearedAt: 0, dayGoal: 60, weekGoal: 600, settings: settings };
        return sha256Hex(canonicalStateV4(st, 60, 600, null, settings, 0, counts, SCHEMA)).then(function(hex){
          body.integrity = 'sha256-' + hex;
          function tamper(fn){ var c = JSON.parse(JSON.stringify(body)); fn(c); return verifyImport(c); }
          return verifyImport(body).then(function(v1){
            return tamper(function(c){ c.sessions[0].upd = 1; }).then(function(v2){
            return tamper(function(c){ c.subjects[0].upd = 5; }).then(function(v3){
            return tamper(function(c){ c.settings.persisted = 0; }).then(function(v4){
            return tamper(function(c){ c.counts.sessions = 99; }).then(function(v5){
              add('canon4-covers-stamps',
                carries && v1.ok && !v2.ok && !v3.ok && !v4.ok && !v5.ok,
                'export carries the stamps: ' + carries + ', own file verifies: ' + v1.ok +
                ', edited session stamp: ' + (v2.ok ? 'accepted' : 'refused') +
                ', edited subject stamp: ' + (v3.ok ? 'accepted' : 'refused') +
                ', edited settings flag: ' + (v4.ok ? 'accepted' : 'refused') +
                ', edited count: ' + (v5.ok ? 'accepted' : 'refused'));
            });});});});
          });
        });
      });
    });

    // R1.6: a page reading a newer record deletes nothing.
    step(function(){
      var ro0 = readOnlyNewer;
      readOnlyNewer = true;
      var p;
      try{ p = deleteSnapshot('1'); }catch(e){ p = Promise.resolve('threw: ' + e.message); }
      return Promise.resolve(p).then(function(v){
        readOnlyNewer = ro0;
        add('readonly-delete-refused', v === false, 'delete of a snapshot while read-only answered: ' + v);
      }, function(e){
        readOnlyNewer = ro0;
        add('readonly-delete-refused', false, 'threw: ' + String((e && e.message) || e));
      });
    });


    // S1.3: undo before commit survives a pull absorbing the stored tombstone.
    step(function(){
      return scratch(function(){
        markGone('u1');
        unmarkGone('u1');
        absorbTomb({ v: 1, ids: { u1: Date.now() } });
        var st = STORAGE.emptyState();
        st.sessions = [{ id: 'u1', sid: 's1', s: 1000, e: 2000 }];
        applyTombstones(st);
        add('s1-undo-pull-before-commit', st.sessions.length === 1 && !tombstones.u1,
          'record after undo + pull absorbing stored tomb: ' + st.sessions.length + ' kept');
      });
    });

    // S1.3: tombstones are not evicted at 2000.
    step(function(){
      return scratch(function(){
        for(var i = 0; i < 2005; i++) tombstones['t' + i] = i + 1;
        var rec = tombRecord();
        add('s1-tomb-no-eviction', Object.keys(rec.ids).length === 2005,
          'persisted tombstones: ' + Object.keys(rec.ids).length + ' of 2005');
      });
    });

    // S1.6: normalize id repair, future stamps, cap keeps newest.
    step(function(){
      var now = Date.now();
      var longId = 'abcdefghijklmnopqrstuvwx99';
      var st = STORAGE.normalizeState({ v: SCHEMA,
        subjects: [{ id: longId, name: 'طويلة' }, { id: '__none', name: 'محجوزة' }],
        sessions: [
          { id: 'a1', sid: longId, s: now - 7200000, e: now - 3600000, upd: now + 3600000 },
          { id: 'a2', sid: '__none', s: now - 3600000, e: now - 1800000 }
        ], breaks: [], active: null, clearedAt: now + 3600000 });
      var byName = {};
      st.subjects.forEach(function(x){ byName[x.name] = x.id; });
      var okLong = st.sessions[0].sid === byName['طويلة'];
      var okReserved = st.sessions[1].sid === byName['محجوزة'];
      add('s1-normalize-id-repair', okLong && okReserved && st.sessions[0].upd <= now && st.clearedAt <= now,
        'long-id session follows subject: ' + okLong + ', reserved-id session follows: ' + okReserved +
        ', future upd clamped: ' + (st.sessions[0].upd <= now) + ', clearedAt clamped: ' + (st.clearedAt <= now));
    });

    // S1.5: canon equivalence tampering and declared-version downgrade refused.
    step(function(){
      return scratch(function(){
        var st = STORAGE.emptyState();
        st.subjects = [{ id: 'c1', name: 'رياضيات', color: '#d2ae62', goal: 60, weeklyGoal: null, archived: false, upd: 1700000000000 }];
        st.sessions = [{ id: 's1', sid: 'c1', s: 1700000000000, e: 1700000600000, upd: 1700000600000 }];
        var settings = { v: 1, dayGoal: 1440, weekGoal: 600, mute: 1, snooze: 0, bannerDismiss: 0,
          lastExport: 0, dirtyCount: 1000000000, persisted: 1, migrated: 1 };
        var counts = { subjects: 1, sessions: 1, breaks: 0 };
        var body = { app: 'mzakerati', v: 1, canon: 4, schema: SCHEMA, counts: counts,
          subjects: st.subjects, sessions: st.sessions, breaks: [], active: null,
          clearedAt: 0, dayGoal: 1440, weekGoal: 600, settings: settings };
        return sha256Hex(canonicalStateV4(st, 1440, 600, null, settings, 0, counts, SCHEMA)).then(function(hex){
          body.integrity = 'sha256-' + hex;
          function tamper(fn){ var c = JSON.parse(JSON.stringify(body)); fn(c); return verifyImport(c); }
          return verifyImport(body).then(function(v0){
          return tamper(function(c){ c.settings.dayGoal = 100000; }).then(function(v1){
          return tamper(function(c){ c.settings.mute = 3; }).then(function(v2){
          return tamper(function(c){ c.settings.dirtyCount = 2000000000; }).then(function(v3){
          return tamper(function(c){ c.counts.sessions = 1.4; }).then(function(v4){
          return tamper(function(c){ c.canon = 2; }).then(function(v5){
            add('s1-canon-equivalence', v0.ok && !v1.ok && !v2.ok && !v3.ok && !v4.ok && !v5.ok,
              'own file: ' + v0.ok + ', dayGoal 100000: ' + v1.ok + ', mute 3: ' + v2.ok +
              ', dirtyCount over cap: ' + v3.ok + ', fractional count: ' + v4.ok + ', canon downgrade: ' + v5.ok);
          });});});});});
          });
        });
      });
    });

    // S1.4: settings concurrent field patches both survive; one queue order.
    step(function(){
      return scratch(function(){
        hydrated = true;
        return settingsSet({ dayGoal: 111 }).then(function(){
          var p1 = settingsSet({ mute: 1 });
          var p2 = settingsSet({ snooze: 12345 });
          return Promise.all([p1, p2]);
        }).then(function(){
          return STORAGE.dbGet('meta', 'settings');
        }).then(function(rec){
          add('s1-settings-rmw-atomic', !!rec && rec.dayGoal === 111 && rec.mute === 1 && rec.snooze === 12345,
            'stored settings after concurrent patches: ' + JSON.stringify(rec && { dayGoal: rec.dayGoal, mute: rec.mute, snooze: rec.snooze }));
        });
      });
    });

    // S1.4: snapshot is cloned at gate time.
    step(function(){
      return scratch(function(){
        var st = STORAGE.emptyState();
        st.subjects = oneSubj();
        store = st; mem = st; hydrated = true;
        return writeAll(st).then(function(){
          var p = snapshot('s1-clone');
          st.subjects[0].name = 'اتغيّرت بعدين';
          return p;
        }).then(function(ok){
          return STORAGE.dbAll('snapshots').then(function(all){
            var last = all && all.length ? all[all.length - 1] : null;
            var name = last && last.state && last.state.subjects[0] && last.state.subjects[0].name;
            add('s1-snapshot-gate-clone', !!ok && name === 'رياضيات',
              'snapshot subject name after post-gate mutation: ' + name);
          });
        });
      });
    });

    // S1.3/S1.4: fallback epoch/tombstone round-trip through study.v1.
    step(function(){
      return scratch(function(){
        var st = STORAGE.emptyState();
        st.subjects = oneSubj();
        store = st; mem = st;
        replaceNextWrite = { state: st };   // DI-14: bound form
        var r = persistFallback(st);
        var raw = null;
        try{ raw = JSON.parse(localStorage.getItem(KEY)); }catch(e){}
        add('s1-fallback-epoch-tomb', !!(r && raw && raw._epoch >= 1 && raw._tomb && raw._tomb.ids),
          'fallback payload epoch: ' + (raw && raw._epoch) + ', tomb record: ' + !!(raw && raw._tomb));
      });
    });

    // S1.6: CSV export refuses before hydration.
    step(function(){
      return scratch(function(){
        hydrated = false;
        var src = '';
        try{ src = doExportCsv.toString(); }catch(e){}
        add('s1-csv-hydration-guard', src.indexOf('!hydrated') > -1,
          'doExportCsv checks hydration before reading the mirror');
      });
    });

    // F2: lesson normalisation — caps, enum, bad sid, title, ord, doneAt, ids.
    step(function(){
      var many = [], i;
      for(i = 0; i < 501; i++) many.push({ id: 'c' + i, sid: 's1', title: 'درس ' + i, status: 'todo', ord: (i + 1) * 1024, createdAt: 1, upd: 1, doneAt: null });
      var raw = { v: 4, subjects: oneSubj(), sessions: [], breaks: [], active: null, lessons: many.concat([
        { id: 'bad1', sid: 'nope', title: 'يتيم', status: 'todo', ord: 1, createdAt: 1, upd: 1, doneAt: null },
        { id: 'bad2', sid: OLD_SID, title: 'قديم', status: 'todo', ord: 1, createdAt: 1, upd: 1, doneAt: null },
        { id: 'bad3', sid: 's1', title: '   ', status: 'todo', ord: 1, createdAt: 1, upd: 1, doneAt: null }
      ]) };
      var norm = STORAGE.normalize(raw);
      var st2 = STORAGE.normalizeState({ v: 4, subjects: oneSubj(), breaks: [], active: null,
        sessions: [{ id: 'x1', sid: 's1', s: 1700000000000, e: 1700003600000, upd: 1, lid: 's1' }],
        lessons: [
          { id: 's1', sid: 's1', title: '  عنوان طويل ' + new Array(70).join('ا') + '  ', status: 'weird', ord: 'x', createdAt: 5, upd: 5, doneAt: 9 },
          { id: 'd1', sid: 's1', title: 'خلص', status: 'done', ord: 2048, createdAt: 5, upd: 6, doneAt: null }
        ] });
      var first = st2.lessons[0], done = st2.lessons[1];
      var ok = norm.state.lessons.length === 500 && norm.report.dropped.lessons >= 4 &&
        first.id !== 's1' && st2.sessions[0].lid === first.id &&
        first.status === 'todo' && first.doneAt === null && first.title.length === 60 &&
        first.ord > 0 && done.doneAt === 6;
      add('f2-lesson-normalize', ok,
        'per-subject cap kept ' + norm.state.lessons.length + '/501, dropped ' + norm.report.dropped.lessons +
        '; id collision repaired to ' + first.id + ' and lid followed; enum/title/ord/doneAt normalised');
    });

    // F2: a tombstoned lesson stays deleted through merge, undo restores it.
    step(function(){
      return scratch(function(){
        var les = { id: 'L1', sid: 's1', title: 'درس', status: 'doing', ord: 1024, createdAt: 1, upd: 2, doneAt: null };
        var a = STORAGE.emptyState(); a.subjects = oneSubj(); a.lessons = [JSON.parse(JSON.stringify(les))];
        var b = STORAGE.emptyState(); b.subjects = oneSubj(); b.lessons = [];
        markGone('L1');
        var m1 = mergeStates(a, b, 0), m2 = mergeStates(b, a, 0);
        var goneOk = !m1.lessons.length && !m2.lessons.length &&
          !applyTombstones(JSON.parse(JSON.stringify(a))).lessons.length;
        unmarkGone('L1');
        var m3 = mergeStates(b, a, 0);
        var backOk = m3.lessons.length === 1 && m3.lessons[0].id === 'L1' &&
          m3.lessons[0].ord === 1024 && m3.lessons[0].status === 'doing';
        add('f2-lesson-merge-tombstone', goneOk && backOk,
          'tombstoned lesson absent after merge both ways: ' + goneOk +
          '; exact record back after unmark: ' + backOk);
      });
    });

    // F2: old states gain an empty lessons array; dangling/cross-subject lid
    // is kept in storage and reads as no lesson.
    step(function(){
      var old = STORAGE.normalizeState({ v: 3, subjects: oneSubj(), breaks: [], active: null,
        sessions: [{ id: 'x1', sid: 's1', s: 1700000000000, e: 1700003600000, upd: 1 }] });
      var st = STORAGE.normalizeState({ v: 4,
        subjects: oneSubj().concat([{ id: 's2', name: 'فيزياء', color: '#7fb3e8', goal: null, weeklyGoal: null, archived: false, upd: 1 }]),
        breaks: [], lessons: [{ id: 'L1', sid: 's2', title: 'درس', status: 'todo', ord: 1024, createdAt: 1, upd: 1, doneAt: null }],
        sessions: [
          { id: 'x1', sid: 's1', s: 1700000000000, e: 1700003600000, upd: 1, lid: 'L1' },
          { id: 'x2', sid: 's1', s: 1700007200000, e: 1700010800000, upd: 1, lid: 'ghost' },
          { id: 'x3', sid: 's2', s: 1700014400000, e: 1700018000000, upd: 1, lid: 'L1' }
        ],
        active: { type: 'study', sid: 's2', s: Date.now() - 60000, lid: 'L1', upd: 1 } });
      var ok = old.v === SCHEMA && Array.isArray(old.lessons) && !old.lessons.length &&
        st.sessions[0].lid === 'L1' && !lessonFor(st, 's1', 'L1') &&
        st.sessions[1].lid === 'ghost' && !lessonFor(st, 's1', 'ghost') &&
        !!lessonFor(st, 's2', 'L1') && st.active.lid === 'L1';
      add('f2-lid-compat', ok,
        'v3 state -> v' + old.v + ' with lessons []; cross-subject and dangling lid kept in storage, read as null; valid lid reads');
    });

    // F2: canon 5 round-trips, canon 4 still verifies, tamper/downgrade refuse.
    step(function(){
      var st = STORAGE.emptyState();
      st.subjects = oneSubj();
      st.lessons = [{ id: 'L1', sid: 's1', title: 'درس', status: 'done', ord: 1024, createdAt: 1, upd: 2, doneAt: 2 }];
      st.sessions = [{ id: 'x1', sid: 's1', s: 1700000000000, e: 1700003600000, upd: 1, lid: 'L1' }];
      var counts5 = { subjects: 1, sessions: 1, breaks: 0, lessons: 1, exams: 0 };
      var body5 = { app: 'mzakerati', v: 1, canon: 5, schema: SCHEMA, counts: counts5,
        subjects: st.subjects, sessions: st.sessions, breaks: [], lessons: st.lessons, exams: [],
        active: null, clearedAt: 0, dayGoal: null, weekGoal: null, settings: { v: 1 } };
      var norm5 = STORAGE.normalizeState(body5);
      return canonicalStateV5Chunked(norm5, null, null, null, { v: 1 }, 0, counts5, SCHEMA).then(function(chunked){
        var sync = canonicalStateV5(norm5, null, null, null, { v: 1 }, 0, counts5, SCHEMA);
        return sha256Hex(sync).then(function(hex){
          body5.integrity = 'sha256-' + hex;
          return verifyImport(body5).then(function(good){
            var tampered = JSON.parse(JSON.stringify(body5));
            tampered.lessons[0].title = 'معدّل';
            return verifyImport(tampered).then(function(bad){
              var down = JSON.parse(JSON.stringify(body5));
              down.canon = 4;
              return verifyImport(down).then(function(downRes){
                var counts4 = { subjects: 1, sessions: 1, breaks: 0 };
                var body4 = { app: 'mzakerati', v: 1, canon: 4, schema: 3, counts: counts4,
                  subjects: st.subjects, sessions: [{ id: 'x1', sid: 's1', s: 1700000000000, e: 1700003600000, upd: 1 }],
                  breaks: [], active: null, clearedAt: 0, dayGoal: null, weekGoal: null, settings: { v: 1 } };
                var norm4 = STORAGE.normalizeState(body4);
                return sha256Hex(canonicalStateV4(norm4, null, null, null, { v: 1 }, 0, counts4, 3)).then(function(hex4){
                  body4.integrity = 'sha256-' + hex4;
                  return verifyImport(body4).then(function(oldOk){
                    add('f2-backup-canon5',
                      (Array.isArray(chunked) ? chunked.join('') : chunked) === sync && good.ok === true && bad.ok === false &&
                      downRes.ok === false && oldOk.ok === true,
                      'chunked==sync: ' + ((Array.isArray(chunked) ? chunked.join('') : chunked) === sync) + ', canon5 verifies: ' + good.ok +
                      ', tampered lesson refused: ' + !bad.ok + ', downgrade to 4 refused: ' + !downRes.ok +
                      ', canon4 file still verifies: ' + oldOk.ok);
                  });
                });
              });
            });
          });
        });
      });
    });

    // F2: a schema-3 reader meets a v4 record. Simulated at the
    // normalisation/meta level — no second build runs here; the mechanism
    // (srcVer > SCHEMA -> newer, state null, read-only) is the same code path
    // the old build would take, exercised with a v5 record against this build.
    step(function(){
      var future = STORAGE.normalize({ v: SCHEMA + 1, subjects: oneSubj(), sessions: [], breaks: [],
        lessons: [{ id: 'L1', sid: 's1', title: 'درس', status: 'todo', ord: 1024, createdAt: 1, upd: 1, doneAt: null }],
        active: null });
      add('f2-schema-readonly', !!(future && future.newer === true && future.state === null),
        'simulated at normalisation/meta level (no second build): newer record -> newer:true, state null, nothing rewritten');
    });

    // F3: the ladder — done schedules +1, each completion steps
    // +3/+7/+14/+30 then graduates, a late completion shifts the rest,
    // pausing/resuming never lands overdue, and due days are local
    // midnights across the Cairo spring-forward (2026-04-24 has no 00:00;
    // addDays lands on the normalised start of that day).
    step(function(){
      var day0 = new Date(2026, 3, 23, 15, 0).getTime();   // done Thu; first review due on spring-forward day
      var l = { id: 'R1', sid: 's1', title: 'درس', status: 'doing', ord: 1024,
        createdAt: day0, upd: 1, doneAt: null, revStep: 0, revDue: null, revLast: null };
      setLessonStatus(l, 'done', day0);
      var dues = [l.revDue], ok = l.revStep === 0 && l.revDue === addDays(midnight(day0), 1);
      var at = day0;
      [3, 7, 14, 30].forEach(function(gap){
        at = addDays(midnight(at), gap) + 10 * HOUR;   // review on its due day, 10:00
        reviewAdvance(l, at, true);
        dues.push(l.revDue);
      });
      ok = ok && l.revStep === 4 && l.revDue === addDays(midnight(at), 30);
      reviewAdvance(l, addDays(midnight(at), 30) + 9 * HOUR, true);
      ok = ok && l.revStep === 5 && l.revDue === null;   // graduated
      var midnights = dues.every(function(d){ return d === null || midnight(d) === d; });
      // late completion shifts: due +1, done 5 days late -> next is +3 from then
      var late = { id: 'R2', sid: 's1', title: 'متأخر', status: 'todo', ord: 2048,
        createdAt: day0, upd: 1, doneAt: null, revStep: 0, revDue: null, revLast: null };
      setLessonStatus(late, 'done', day0);
      var lateAt = addDays(midnight(day0), 6) + 12 * HOUR;
      reviewAdvance(late, lateAt, true);
      ok = ok && late.revDue === addDays(midnight(lateAt), 3);
      // pause keeps fields; resume never lands overdue
      setLessonStatus(late, 'doing', lateAt);
      var keptDue = late.revDue;
      var resumeAt = addDays(midnight(lateAt), 10) + 8 * HOUR;
      setLessonStatus(late, 'done', resumeAt);
      ok = ok && keptDue === addDays(midnight(lateAt), 3) &&
        late.revDue === addDays(midnight(resumeAt), 1);
      add('f3-ladder-schedule', ok && midnights,
        '+1/+3/+7/+14/+30 then graduated (step ' + l.revStep + ', due ' + l.revDue +
        '); due days are local midnights across DST: ' + midnights +
        '; late review shifted ladder, pause/resume kept then floored at tomorrow');
    });

    // F3: queue membership and order — overdue first, flagged lessons in,
    // snoozed/paused/future/archived out, one row per lesson.
    step(function(){
      var now = new Date(2026, 11, 20, 12, 0).getTime(), today = midnight(now);
      function les(id, sid, status, ord, due){
        return { id: id, sid: sid, title: id, status: status, ord: ord, createdAt: 1, upd: 1,
          doneAt: status === 'done' ? 1 : null, revStep: 0, revDue: due, revLast: null };
      }
      var st = STORAGE.emptyState();
      st.subjects = oneSubj().concat([
        { id: 's2', name: 'فيزياء', color: '#7fb3e8', goal: null, weeklyGoal: null, archived: false, upd: 1 },
        { id: 's3', name: 'تاريخ', color: '#999999', goal: null, weeklyGoal: null, archived: true, upd: 1 }]);
      st.lessons = [
        les('dueToday', 's1', 'done', 1024, today),
        les('over3', 's2', 'done', 1024, addDays(today, -3)),
        les('over1', 's1', 'done', 2048, addDays(today, -1)),
        les('flagged', 's2', 'review', 2048, null),
        les('snoozed', 's1', 'done', 3072, addDays(today, 1)),
        les('paused', 's1', 'doing', 4096, addDays(today, -2)),
        les('future', 's2', 'done', 3072, addDays(today, 4)),
        les('arch', 's3', 'done', 1024, addDays(today, -5)),
        les('archFlag', 's3', 'review', 2048, null),
        les('noLadder', 's1', 'done', 5120, null)
      ];
      var q = reviewQueue(st, now);
      var ids = q.map(function(x){ return x.lesson.id; }).join(',');
      var ok = ids === 'over3,over1,dueToday,flagged' &&
        q[0].overdue === 3 && reviewDueLabel(q[0]) === 'من 3 أيام' &&
        reviewDueLabel(q[1]) === 'من امبارح' && reviewDueLabel(q[3]) === 'محتاج مراجعة';
      add('f3-queue-membership', ok,
        'queue [' + ids + '] — overdue first, flagged in, snoozed/paused/future/archived/no-ladder out');
    });

    // F3: a real review session advances, a junk one does not, «عملتها»
    // advances the same way, and undo restores the exact previous fields.
    step(function(){
      return scratch(function(){
        var now = Date.now(), today = midnight(now);
        var st = STORAGE.emptyState();
        st.subjects = oneSubj();
        st.lessons = [{ id: 'R1', sid: 's1', title: 'الاحتمالات', status: 'done', ord: 1024,
          createdAt: 1, upd: 1, doneAt: 1, revStep: 0, revDue: today, revLast: null }];
        store = st; mem = st; state = st;
        // junk: 5s review session closed at its real end advances nothing
        st.active = { type: 'study', sid: 's1', s: now - 5000, lid: 'R1', rev: 1, note: 'مراجعة', upd: 1 };
        closeActive(now);
        var junkOk = st.lessons[0].revStep === 0 && st.lessons[0].revDue === today && !pendingReview;
        // real: 20 minutes advances +3 and stamps revLast
        st.active = { type: 'study', sid: 's1', s: now - 20 * 60000, lid: 'R1', rev: 1, note: 'مراجعة', upd: 1 };
        closeActive(now);
        var realOk = st.lessons[0].revStep === 1 &&
          st.lessons[0].revDue === addDays(today, 3) && st.lessons[0].revLast === now &&
          !!pendingReview && pendingReview.prev.revStep === 0;
        var p = takePendingReview();
        // manual «عملتها» shares the advance; skip advances without revLast
        var before = revPrevOf(st.lessons[0]);
        reviewAdvance(st.lessons[0], now, true);
        var manualOk = st.lessons[0].revStep === 2 && st.lessons[0].revDue === addDays(today, 7);
        st.lessons[0].revLast = 12345;
        reviewAdvance(st.lessons[0], now, false);
        var skipOk = st.lessons[0].revStep === 3 && st.lessons[0].revLast === 12345;
        // undo restores exact fields
        st.lessons[0].revStep = before.revStep; st.lessons[0].revDue = before.revDue;
        st.lessons[0].revLast = before.revLast; st.lessons[0].status = before.status;
        st.lessons[0].doneAt = before.doneAt;
        var undoOk = st.lessons[0].revStep === 1 && st.lessons[0].revDue === addDays(today, 3);
        add('f3-review-session', junkOk && realOk && manualOk && skipOk && undoOk && !!p,
          'junk advances nothing: ' + junkOk + ', real session +3 with revLast: ' + realOk +
          ', manual +7: ' + manualOk + ', skip keeps revLast: ' + skipOk + ', undo exact: ' + undoOk);
      });
    });

    // F3: garbage review fields default safely, the lesson survives, a
    // paused ladder keeps its fields, and canon 5 covers the fields while
    // a Stage-A file without them still verifies.
    step(function(){
      var now = Date.now(), today = midnight(now);
      var st = STORAGE.normalizeState({ v: 4, subjects: oneSubj(), sessions: [], breaks: [], active: null,
        lessons: [
          { id: 'g1', sid: 's1', title: 'زبالة', status: 'done', ord: 1024, createdAt: 1, upd: 1, doneAt: 1,
            revStep: 99, revDue: 'بكرة', revLast: -5 },
          { id: 'g2', sid: 's1', title: 'كسور', status: 'doing', ord: 2048, createdAt: 1, upd: 1, doneAt: null,
            revStep: 2.5, revDue: today + 3600000, revLast: now + 86400000 },
          { id: 'g3', sid: 's1', title: 'موقوف', status: 'review', ord: 3072, createdAt: 1, upd: 1, doneAt: null,
            revStep: 2, revDue: addDays(today, -1), revLast: now - 86400000 }
        ] });
      var g1 = st.lessons[0], g2 = st.lessons[1], g3 = st.lessons[2];
      var normOk = st.lessons.length === 3 &&
        g1.revStep === 0 && g1.revDue === null && g1.revLast === null &&
        g2.revStep === 0 && g2.revDue === today && g2.revLast > now - 60000 && g2.revLast <= now + 60000 &&   // L08 snap; LE-4: future revLast caps to now
        g3.revStep === 2 && g3.revDue === addDays(today, -1) && g3.revLast === now - 86400000;
      // canon 5: rev fields inside the checksum; Stage-A shape still verifies
      var body = { app: 'mzakerati', v: 1, canon: 5, schema: SCHEMA,
        counts: { subjects: 1, sessions: 0, breaks: 0, lessons: 1, exams: 0 },
        subjects: oneSubj(), sessions: [], breaks: [], exams: [], active: null,
        lessons: [{ id: 'R1', sid: 's1', title: 'درس', status: 'done', ord: 1024, createdAt: 1, upd: 2, doneAt: 2,
          revStep: 2, revDue: addDays(today, 7), revDueDay: dayKey(addDays(today, 7)), revLast: now - 1000 }],   // LE-3: export shape
        clearedAt: 0, dayGoal: null, weekGoal: null, settings: { v: 1 } };
      var norm = STORAGE.normalizeState(body);
      return sha256Hex(canonicalStateV5(norm, null, null, null, { v: 1 }, 0, body.counts, SCHEMA)).then(function(hex){
        body.integrity = 'sha256-' + hex;
        return verifyImport(body).then(function(good){
          var tampered = JSON.parse(JSON.stringify(body));
          tampered.lessons[0].revDue = addDays(today, 8);
          return verifyImport(tampered).then(function(bad){
            var stageA = JSON.parse(JSON.stringify(body));
            delete stageA.lessons[0].revStep; delete stageA.lessons[0].revDue; delete stageA.lessons[0].revDueDay; delete stageA.lessons[0].revLast;
            var normA = STORAGE.normalizeState(stageA);
            return sha256Hex(canonicalStateV5(normA, null, null, null, { v: 1 }, 0, body.counts, SCHEMA)).then(function(hexA){
              stageA.integrity = 'sha256-' + hexA;
              return verifyImport(stageA).then(function(oldOk){
                add('f3-normalize-review-fields',
                  normOk && good.ok === true && bad.ok === false && oldOk.ok === true,
                  'garbage defaults, +1h revDue snaps to today (L08), lesson survives, paused fields kept: ' + normOk +
                  '; canon5 with rev fields verifies: ' + good.ok +
                  ', tampered revDue refused: ' + !bad.ok +
                  ', Stage-A file without rev fields verifies: ' + oldOk.ok);
              });
            });
          });
        });
      });
    });

    // F1: exam normalisation — cap, bad sid/OLD_SID, non-midnight and
    // out-of-range dates dropped (never clamped), title/target/planStart
    // validation, id collision repaired, report counts the drops, and a
    // v4 state gains exams: [] on the stamp-only migration to SCHEMA 5.
    step(function(){
      var now = Date.now(), today = midnight(now);
      function ex(id, sid, date, extra){
        var e = { id: id, sid: sid, date: date, title: '', targetMins: null,
          planStart: now - 1000, createdAt: now - 1000, upd: now - 1000 };
        if(extra) for(var k in extra) e[k] = extra[k];
        return e;
      }
      var many = [];
      for(var i = 0; i < 205; i++) many.push(ex('e' + i, 's1', addDays(today, 30)));
      var normed = STORAGE.normalize({ v: 4, subjects: oneSubj(), sessions: [], breaks: [],
        active: null, lessons: [], exams: many });
      var st = normed.state, rep = normed.report;
      var capOk = st.v === SCHEMA && st.exams.length === 200 && rep.dropped.exams === 5;
      var normed2 = STORAGE.normalize({ v: 5, subjects: oneSubj(), sessions: [], breaks: [],
        active: null, lessons: [], exams: [
          ex('ok1', 's1', addDays(today, 7), { title: '  نص السنة  ', targetMins: 600 }),
          ex('bad1', 'ghost', addDays(today, 7)),
          ex('bad2', OLD_SID, addDays(today, 7)),
          ex('bad3', 's1', addDays(today, 7) + 3600000),
          ex('bad4', 's1', new Date(1999, 11, 31).getTime()),
          ex('bad5', 's1', addDays(today, 6 * 366)),
          ex('ok1', 's1', addDays(today, 9), { title: 42, targetMins: 0, planStart: now + 99999 }),
          ex('ok2', 's1', addDays(today, 10), { targetMins: 100001 })
        ] });
      var st2 = normed2.state, rep2 = normed2.report;
      var ids = st2.exams.map(function(e){ return e.id; });
      // L08: bad3 (+1h, as after a timezone move) snaps to the same day
      // and survives; it is no longer dropped.
      var ok = capOk && st2.exams.length === 4 && rep2.dropped.exams === 4 &&
        st2.exams[0].title === 'نص السنة' && st2.exams[0].targetMins === 600 &&
        st2.exams[1].id === 'bad3' && st2.exams[1].date === addDays(today, 7) &&
        ids[0] !== ids[2] && st2.exams[2].title === '' && st2.exams[2].targetMins === null &&
        st2.exams[2].planStart > st2.exams[2].createdAt && st2.exams[2].planStart <= now + 60000 && st2.exams[3].targetMins === null;   // LE-4: future planStart caps to now
      var old = STORAGE.normalizeState({ v: 4, subjects: oneSubj(), sessions: [], breaks: [], active: null });
      ok = ok && old.v === SCHEMA && Array.isArray(old.exams) && !old.exams.length;
      add('f1-exam-normalize', ok,
        'cap 200 + dropped counted: ' + capOk + '; bad sid/OLD_SID/out-of-range dropped, +1h snapped same day: ' +
        (st2.exams.length === 4 && rep2.dropped.exams === 4) +
        '; title trimmed, bad target null, future planStart capped to now, id collision repaired; v4 gains exams []');
    });

    // F1: countdown is calendar arithmetic — today/tomorrow/N, past is
    // history, and the Cairo spring-forward (2026-04-24, no 00:00) and a
    // leap February do not shift the count.
    step(function(){
      var now = new Date(2026, 3, 23, 15, 0).getTime();   // Thu before spring-forward
      var dstExam = addDays(midnight(now), 3);
      // Each sub-case is named in the detail with its actual value, so a
      // failure on a real device says which leg broke instead of listing
      // every leg. The N label follows dayCount's Arabic plural rules:
      // 3-10 take «أيام» (the corpus pins «فاضل 3 أيام» / «فاضل 7 أيام»),
      // so the expectation here is «فاضل 3 أيام», not «فاضل 3 يوم».
      var legs = [
        ['today=0', examDaysLeft(midnight(now), now)],
        ['label0', examCountdownLabel(0)],
        ['tomorrow=1', examDaysLeft(addDays(midnight(now), 1), now)],
        ['label1', examCountdownLabel(1)],
        ['dst+3', examDaysLeft(dstExam, now)],
        ['label3', examCountdownLabel(3)],
        ['yesterday=-1', examDaysLeft(addDays(midnight(now), -1), now)]
      ];
      var leapNow = new Date(2028, 1, 28, 12, 0).getTime();
      legs.push(['leap=2', examDaysLeft(new Date(2028, 2, 1).getTime(), leapNow)]);
      var want = [0, 'النهاردة', 1, 'بكرة', 3, 'فاضل 3 أيام', -1, 2];
      var ok = true, legTxt = [];
      for(var li = 0; li < legs.length; li++){
        var legOk = legs[li][1] === want[li];
        if(!legOk) ok = false;
        legTxt.push(legs[li][0] + ':' + legs[li][1] + (legOk ? '' : ' (want ' + want[li] + ')'));
      }
      var st = STORAGE.emptyState();
      st.subjects = oneSubj();
      st.exams = [
        { id: 't1', sid: 's1', date: midnight(now), title: '', targetMins: null,
          planStart: now, createdAt: now, upd: now },
        { id: 't2', sid: 's1', date: addDays(midnight(now), -1), title: '', targetMins: null,
          planStart: now, createdAt: now, upd: now }
      ];
      ok = ok && upcomingExams(st, now, null).length === 1 &&
        upcomingExams(st, now, null)[0].exam.id === 't1' &&
        pastExams(st, now, null).length === 1;
      add('f1-countdown-math', ok,
        legTxt.join(', ') + '; exam today still upcoming, yesterday is history');
    });

    // F1: plan math — target remaining/per-day/status at start/middle/end,
    // exam day shows remaining only, weekly derivation labelled, lessons
    // derivation in lessons, and no basis means countdown only.
    step(function(){
      var now = new Date(2026, 11, 19, 12, 0).getTime(), today = midnight(now);
      function mkSt(sessions, weekly, lessons){
        var st = STORAGE.emptyState();
        st.subjects = [{ id: 's1', name: 'رياضيات', color: '#D2AE62', goal: null,
          weeklyGoal: weekly, archived: false, upd: 1 }];
        st.sessions = sessions || [];
        st.lessons = lessons || [];
        return st;
      }
      function ses(id, back, mins){
        var s0 = addDays(today, -back) + 10 * HOUR;
        return { id: id, sid: 's1', s: s0, e: s0 + mins * 60000, upd: 1 };
      }
      function ex(date, target, planStart){
        return { id: 'x', sid: 's1', date: date, title: '', targetMins: target,
          planStart: planStart, createdAt: planStart, upd: planStart };
      }
      // start: nothing studied, 7 days left, target 700 -> 100/day, on plan
      var p0 = examPlan(mkSt([]), ex(addDays(today, 7), 700, now), now);
      // middle behind: half the window gone, 100 of 700 studied
      var pB = examPlan(mkSt([ses('a', 1, 100)]),
        ex(addDays(today, 7), 700, addDays(today, -7)), now);
      // ahead: 600 of 700 studied by the middle
      var pA = examPlan(mkSt([ses('a', 2, 300), ses('b', 1, 300)]),
        ex(addDays(today, 7), 700, addDays(today, -7)), now);
      // on: 350 studied at the middle
      var pOn = examPlan(mkSt([ses('a', 1, 350)]),
        ex(addDays(today, 7), 700, addDays(today, -7)), now);
      // exam day: remaining only, no per-day
      var pDay = examPlan(mkSt([ses('a', 1, 100)]), ex(today, 700, addDays(today, -7)), now);
      // weekly derivation, lessons derivation, countdown only
      var pW = examPlan(mkSt([], 600), ex(addDays(today, 7), null, now), now);
      var les = [
        { id: 'l1', sid: 's1', title: 'أ', status: 'done', ord: 1024, createdAt: 1, upd: 1, doneAt: 1 },
        { id: 'l2', sid: 's1', title: 'ب', status: 'todo', ord: 2048, createdAt: 1, upd: 1, doneAt: null },
        { id: 'l3', sid: 's1', title: 'ج', status: 'todo', ord: 3072, createdAt: 1, upd: 1, doneAt: null }];
      var pL = examPlan(mkSt([], null, les), ex(addDays(today, 2), null, now), now);
      var pN = examPlan(mkSt([]), ex(addDays(today, 2), null, now), now);
      var ok = p0.remaining === 700 && p0.perDay === 100 && p0.status === 'on' &&
        pB.remaining === 600 && pB.perDay === 86 && pB.status === 'behind' &&
        pA.remaining === 100 && pA.status === 'ahead' &&
        pOn.remaining === 350 && pOn.status === 'on' &&
        pDay.daysLeft === 0 && pDay.remaining === 600 && pDay.perDay === null &&
        examPlanLine(pDay).indexOf('في اليوم') < 0 &&
        pW.kind === 'weekly' && pW.remaining === 600 && pW.perDay === 86 &&
        examPlanLine(pW).indexOf('هدفك الأسبوعي') > -1 &&
        pL.kind === 'lessons' && pL.remainingLessons === 2 && pL.perDayLessons === 1 &&
        !pN.kind && examPlanLine(pN) === '';
      add('f1-plan-math', ok,
        'target start/middle/end + ahead/on/behind ±10%, exam day remaining only, ' +
        'weekly labelled, lessons in lessons, no basis = countdown only');
    });

    // F1: canon 5 now carries exams — round-trip verifies, chunked equals
    // unchunked, a tampered date/title/target/count is refused, and a
    // Stage-B canon-5 file (exams: [], schema 4) still imports.
    step(function(){
      var now = Date.now(), today = midnight(now);
      var st = STORAGE.emptyState();
      st.subjects = oneSubj();
      st.exams = [{ id: 'X1', sid: 's1', date: addDays(today, 7), dateDay: dayKey(addDays(today, 7)), title: 'نص السنة',   // LE-3: export shape
        targetMins: 600, planStart: now - 1000, createdAt: now - 1000, upd: now - 1000 }];
      var counts = { subjects: 1, sessions: 0, breaks: 0, lessons: 0, exams: 1 };
      var body = { app: 'mzakerati', v: 1, canon: 5, schema: SCHEMA, counts: counts,
        subjects: st.subjects, sessions: [], breaks: [], lessons: [], exams: st.exams,
        active: null, clearedAt: 0, dayGoal: null, weekGoal: null, settings: { v: 1 } };
      var norm = STORAGE.normalizeState(body);
      return canonicalStateV5Chunked(norm, null, null, null, { v: 1 }, 0, counts, SCHEMA).then(function(chunked){
        var sync = canonicalStateV5(norm, null, null, null, { v: 1 }, 0, counts, SCHEMA);
        return sha256Hex(sync).then(function(hex){
          body.integrity = 'sha256-' + hex;
          return verifyImport(body).then(function(good){
            function tamper(mutate){
              var t = JSON.parse(JSON.stringify(body));
              mutate(t);
              return verifyImport(t).then(function(r){ return r.ok === false; });
            }
            return tamper(function(t){ t.exams[0].date = addDays(today, 8); }).then(function(tDate){
              return tamper(function(t){ t.exams[0].title = 'معدّل'; }).then(function(tTitle){
                return tamper(function(t){ t.exams[0].targetMins = 601; }).then(function(tTarget){
                  return tamper(function(t){ t.counts.exams = 2; }).then(function(tCount){
                    // Stage-B shape: schema 4, exams: [], counts.exams 0
                    var countsB = { subjects: 1, sessions: 0, breaks: 0, lessons: 0, exams: 0 };
                    var bodyB = { app: 'mzakerati', v: 1, canon: 5, schema: 4, counts: countsB,
                      subjects: st.subjects, sessions: [], breaks: [], lessons: [], exams: [],
                      active: null, clearedAt: 0, dayGoal: null, weekGoal: null, settings: { v: 1 } };
                    var normB = STORAGE.normalizeState(bodyB);
                    return sha256Hex(canonicalStateV5(normB, null, null, null, { v: 1 }, 0, countsB, 4)).then(function(hexB){
                      bodyB.integrity = 'sha256-' + hexB;
                      return verifyImport(bodyB).then(function(stageB){
                        add('f1-backup-canon5-exams',
                          (Array.isArray(chunked) ? chunked.join('') : chunked) === sync && good.ok === true && tDate && tTitle && tTarget &&
                            tCount && stageB.ok === true,
                          'chunked==sync: ' + ((Array.isArray(chunked) ? chunked.join('') : chunked) === sync) + ', canon5 with exams verifies: ' + good.ok +
                          ', tampered date/title/target/count refused: ' +
                          [tDate, tTitle, tTarget, tCount].join('/') +
                          ', Stage-B exams:[] schema-4 file imports: ' + stageB.ok);
                      });
                    });
                  });
                });
              });
            });
          });
        });
      });
    });


    // Arena L08: snapDay recovers the intended calendar day for zone
    // moves under 12h, both directions; identity at midnight; idempotent.
    step(function(){
      var today = midnight(Date.now());
      var cases = [2, -2, 7, -7, 11, -11].map(function(h){
        return STORAGE.snapDay(addDays(today, 5) + h * 3600000) === addDays(today, 5);
      });
      var ident = STORAGE.snapDay(today) === today;
      var idem = STORAGE.snapDay(STORAGE.snapDay(today + 5 * 3600000)) === today;
      add('arena-tz-snap', cases.every(Boolean) && ident && idem,
        'offsets ±2/±7/±11h snap to intended day: ' + cases.join('/') +
        ', midnight identity: ' + ident + ', idempotent: ' + idem);
    });


    // Arena S08/S09: calendarDays exact beyond 4000; triple overlap pairs.
    step(function(){
      var a = new Date(2010, 0, 1).getTime(), b = new Date(2026, 0, 1).getTime();
      var days = calendarDays(a, b);
      var st = STORAGE.emptyState(); st.subjects = oneSubj();
      var t0 = midnight(Date.now()) - 86400000;
      st.sessions = [
        { id: 'o1', sid: 's1', s: t0, e: t0 + 3 * 3600000, upd: 1 },
        { id: 'o2', sid: 's1', s: t0 + 3600000, e: t0 + 4 * 3600000, upd: 1 },
        { id: 'o3', sid: 's1', s: t0 + 2 * 3600000, e: t0 + 5 * 3600000, upd: 1 }];
      var ov = findOverlaps(st);
      add('arena-stats-days-overlaps', days === 5844 && ov.pairs.length === 3 && ov.ms === 3 * 3600000,
        'calendarDays 2010->2026 = ' + days + ' (expect 5844), triple pairs = ' + ov.pairs.length +
        ', doubly-covered ms = ' + ov.ms);
    });

    // Arena D07/D08: two closes both stay listed; acking one leaves other.
    step(function(){
      return scratch(function(){
        pendingClosedList = []; pendingClosed = null;
        pendingClosedAdd('study', { id: 'pc1', sid: 's1', s: 1, e: 2 });
        pendingClosedAdd('break', { id: 'pc2', sid: null, s: 3, e: 4 });
        var both = pendingClosedList.length === 2;
        pendingClosedDrop(['pc1']);
        var left = pendingClosedList.length === 1 && pendingClosedList[0].rec.id === 'pc2';
        add('arena-pending-closed-list', both && left,
          'two closes listed: ' + both + ', ack of first leaves second: ' + left);
      });
    });

    // Arena Q12: diagnostics LS snapshot/restore touches app keys only.
    step(function(){
      var foreign = 'arena-foreign-key';
      try{ localStorage.setItem(foreign, 'keep-me'); }catch(e){}
      var snap = diagLsSnapshot();
      diagLsRestore(snap);
      var kept = null;
      try{ kept = localStorage.getItem(foreign); localStorage.removeItem(foreign); }catch(e){}
      add('arena-diag-ls-allowlist', kept === 'keep-me' && !(foreign in snap),
        'foreign origin key preserved and not snapshotted: ' + (kept === 'keep-me'));
    });

    // Arena D06: a delta from a tab whose epoch is behind the stored
    // epoch is refused inside the transaction and writes nothing.
    step(function(){
      return scratch(function(){
        var st = STORAGE.emptyState();
        st.subjects = oneSubj();
        store = st; mem = st; hydrated = true;
        return writeAll(st).then(function(){ lastWritten = stampMapOf(st);
          return STORAGE.dbPut('meta', { v: 1, n: 99 }, 'epoch').then(function(){
            loadedEpoch = 1; replaceEpoch = 1;
            var st2 = JSON.parse(JSON.stringify(st));
            var y0 = addDays(midnight(Date.now()), -1); st2.sessions.push({ id: 'stale1', sid: 's1', s: y0 + 36000000, e: y0 + 39600000, upd: STORAGE.updNow() });
            return writeDelta(stampMapOf(st), st2).then(function(r){
              return loadAll().then(function(back){
                var absent = back && !back.sessions.some(function(x){ return x.id === 'stale1'; });
                add('arena-delta-epoch-gate', r && r.ok === false && r.code === 'epoch' && absent,
                  'stale delta refused code=' + (r && r.code) + ', record absent on disk: ' + absent);
              });
            });
          });
        });
      });
    });

    /* ---- Batch 1 (v24.8.27): data-integrity checks ---- */

    // DI-1: a pending closed record merges into the hydrated state and lands.
    step(function(){
      return scratch(function(){
        var t0 = addDays(midnight(Date.now()), -1);
        var disk = STORAGE.emptyState(); disk.subjects = oneSubj();
        disk.sessions = [{ id: 'r1', sid: 's1', s: t0 + 36000000, e: t0 + 39600000, upd: 1 }];
        store = disk; mem = disk; hydrated = true;
        return writeAll(disk).then(function(){
          lastWritten = stampMapOf(disk);
          pendingClosedList = [{ kind: 'study', rec: { id: 'r2', sid: 's1', s: t0 + 43200000, e: t0 + 46800000, upd: 2 } }];
          pendingClosed = pendingClosedList[0];
          var merged = JSON.parse(JSON.stringify(disk));
          var added = mergePendingClosed(merged);
          store = merged; mem = merged; state = merged;
          return persistNow(merged).then(function(){ return loadAll(); }).then(function(back){
            var ids = back.sessions.map(function(x){ return x.id; }).sort().join(',');
            add('b1-pending-closed-merge', added === 1 && ids === 'r1,r2',
              'pending record merged: +' + added + ', disk sessions: ' + ids);
          });
        });
      });
    });

    // DI-2: fallback payload reconciles on IDB boot and is consumed only
    // after the confirming write; a pre-replace payload is discarded.
    step(function(){
      return scratch(function(){
        var t0 = addDays(midnight(Date.now()), -1);
        var disk = STORAGE.emptyState(); disk.subjects = oneSubj();
        disk.sessions = [{ id: 'r1', sid: 's1', s: t0 + 36000000, e: t0 + 39600000, upd: 1 }];
        store = disk; mem = disk; hydrated = true;
        return writeAll(disk).then(function(){
          return STORAGE.dbGet('meta', 'epoch');
        }).then(function(ep){
          var fb = JSON.parse(JSON.stringify(disk));
          fb.sessions.push({ id: 'rF', sid: 's1', s: t0 + 43200000, e: t0 + 46800000, upd: 2 });
          fb._epoch = (ep && ep.n) || 0; fb._tomb = { v: 1, ids: {} };
          try{
            localStorage.setItem(MIGRATED_KEY, '1');
            localStorage.setItem(KEY, JSON.stringify(fb));
          }catch(e){}
          diagActive = false;
          return hydrateState().then(function(res){
            diagActive = true;
            var mergedIds = res && res.state ? res.state.sessions.map(function(x){ return x.id; }).sort().join(',') : 'none';
            var diskIds = res && res.diskState ? res.diskState.sessions.map(function(x){ return x.id; }).join(',') : 'none';
            lastWritten = stampMapOf(res.diskState);
            store = res.state; mem = res.state; state = res.state;
            return persistNow(res.state).then(function(r){
              noteWriteResult(r, res.state, ++writeSeq, []);
              var consumed = true;
              try{ consumed = localStorage.getItem(KEY) === null; }catch(e){}
              // stale pre-replace payload: epoch behind the stored epoch
              var stale = JSON.parse(JSON.stringify(disk));
              stale._epoch = 0; stale._tomb = { v: 1, ids: {} };
              try{ localStorage.setItem(KEY, JSON.stringify(stale)); }catch(e){}
              epochStored = 5;
              diagActive = false;
              var rec = reconcileFallback(disk);
              diagActive = true;
              var staleGone = true;
              try{ staleGone = localStorage.getItem(KEY) === null; }catch(e){}
              fallbackConsumeRaw = null;
              add('b1-fallback-reconcile', mergedIds === 'r1,rF' && diskIds === 'r1' && consumed && rec === null && staleGone,
                'merged: ' + mergedIds + ' (disk was ' + diskIds + '), payload consumed after write: ' + consumed +
                ', pre-replace payload discarded: ' + (rec === null && staleGone));
            });
          });
        });
      });
    });

    // DI-3: a stale tab's older stamp never overwrites the stored edit, and
    // a same-id insert from two tabs counts once in the rollup.
    step(function(){
      return scratch(function(){
        var t0 = addDays(midnight(Date.now()), -1), now = Date.now();
        var disk = STORAGE.emptyState();
        disk.subjects = [{ id: 's1', name: 'جديدة', color: '#d2ae62', goal: null, weeklyGoal: null, archived: false, upd: now }];
        store = disk; mem = disk; hydrated = true;
        return writeAll(disk).then(function(){
          var stale = JSON.parse(JSON.stringify(disk));
          stale.subjects[0].name = 'قديمة'; stale.subjects[0].upd = now - 10000;
          var staleMap = stampMapOf(stale); staleMap.subjects.s1 = now - 20000;
          return writeDelta(staleMap, stale).then(function(){ return loadAll(); }).then(function(back){
            var nameOk = back.subjects[0].name === 'جديدة';
            var withDup = JSON.parse(JSON.stringify(back));
            withDup.sessions = [{ id: 'dup1', sid: 's1', s: t0 + 36000000, e: t0 + 37800000, upd: now }];
            var emptyMap = stampMapOf(back);
            return writeDelta(emptyMap, withDup).then(function(){
              return writeDelta(emptyMap, withDup);
            }).then(function(){ return loadAll(); }).then(function(back2){
              var day = rollupState.days[dayKey(t0 + 36000000)] || {};
              add('b1-stale-write-and-same-id', nameOk && back2.sessions.length === 1 &&
                day.studyMs === 1800000 && day.startedSessions === 1,
                'stored name kept: ' + nameOk + ', disk sessions: ' + back2.sessions.length +
                ', rollup studyMs: ' + day.studyMs + ', started: ' + day.startedSessions);
            });
          });
        });
      });
    });

    // DI-5: flush refuses while a replace is in flight and parks the edit.
    step(function(){
      return scratch(function(){
        var st = STORAGE.emptyState(); st.subjects = oneSubj();
        store = st; mem = st; hydrated = true;
        pendingState = st;
        replaceInFlight = true; replaceTargetState = STORAGE.emptyState();
        return flushPersist().then(function(r){
          var parked = pendingState === st;
          replaceInFlight = false; replaceTargetState = null; pendingState = null;
          add('b1-flush-fence', r && r.ok === false && r.code === 'replace-in-flight' && parked,
            'flush during replace: ' + (r && r.code) + ', edit still parked: ' + parked);
        });
      });
    });

    // LE-1: injected lessons/lid in a canon-4 file are refused; the genuine
    // file verifies.
    step(function(){
      var st = STORAGE.emptyState(); st.subjects = oneSubj();
      st.sessions = [{ id: 'a1', sid: 's1', s: 1700000000000, e: 1700003600000, upd: 1 }];
      var body = { app: 'mzakerati', v: 1, canon: 4, schema: SCHEMA,
        counts: { subjects: 1, sessions: 1, breaks: 0 },
        subjects: st.subjects, sessions: st.sessions, breaks: [],
        active: null, clearedAt: 0, dayGoal: null, weekGoal: null, settings: { v: 1 } };
      return sha256Hex(canonicalStateV4(st, null, null, null, body.settings, 0, body.counts, SCHEMA)).then(function(hex){
        body.integrity = 'sha256-' + hex;
        return verifyImport(body).then(function(good){
          var inj = JSON.parse(JSON.stringify(body));
          inj.lessons = [{ id: 'L1', sid: 's1', title: 'محقون', status: 'todo', ord: 1024, createdAt: 1, upd: 1, doneAt: null }];
          return verifyImport(inj).then(function(bad1){
            var inj2 = JSON.parse(JSON.stringify(body));
            inj2.sessions[0].lid = 'L1';
            return verifyImport(inj2).then(function(bad2){
              add('b1-old-canon-injection', good.ok === true && bad1.ok === false && bad2.ok === false,
                'genuine canon-4: ' + good.ok + ', +lessons: ' + bad1.ok + ', +lid: ' + bad2.ok);
            });
          });
        });
      });
    });

    // DI-4: an undo in another tab (tombstone gone from the stored map)
    // clears the local tombstone; a local re-mark survives.
    step(function(){
      return scratch(function(){
        tombstones = Object.create(null); tombstones.u1 = 100;
        tombBase = Object.create(null); tombBase.u1 = 100;
        tombRemoved = Object.create(null);
        absorbTomb({ v: 1, ids: {} });
        var undone = tombstones.u1 === undefined;
        tombstones.u1 = 200;
        absorbTomb({ v: 1, ids: {} });
        var remarked = tombstones.u1 === 200;
        add('b1-undo-absorb', undone && remarked,
          'remote undo cleared local tombstone: ' + undone + ', local re-mark kept: ' + remarked);
      });
    });

    // DI-10: break all-time fields come from the rollup, not zeros.
    step(function(){
      return scratch(function(){
        var t0 = addDays(midnight(Date.now()), -1);
        var st = STORAGE.emptyState(); st.subjects = oneSubj();
        st.breaks = [{ id: 'b1', sid: 's1', s: t0 + 36000000, e: t0 + 37800000, upd: 1 }];
        store = st; mem = st; state = st; hydrated = true;
        rollupState = rollupRebuild(st);
        allTimeFromRollup();
        var br = allTimeAgg.breaks;
        var hourSum = br.byHour.reduce(function(a, b){ return a + b; }, 0);
        add('b1-break-rollup-fields', br.ms === 1800000 && br.bySubj.s1 === 1800000 &&
          br.subjCount.s1 === 1 && br.dayCount === 1 && hourSum === 1800000,
          'break ms ' + br.ms + ', bySubj ' + JSON.stringify(br.bySubj) + ', subjCount ' +
          JSON.stringify(br.subjCount) + ', dayCount ' + br.dayCount + ', byHour sum ' + hourSum);
      });
    });

    // DI-10: a longest shrink recomputes from stored records (another tab's
    // 90m survives this tab shrinking 120m -> 60m), and a delta does not
    // seal a rollup rebuild that never landed.
    step(function(){
      return scratch(function(){
        var t0 = addDays(midnight(Date.now()), -1), now = Date.now();
        var disk = STORAGE.emptyState(); disk.subjects = oneSubj();
        disk.sessions = [
          { id: 'a120', sid: 's1', s: t0 + 28800000, e: t0 + 36000000, upd: 1 },
          { id: 'c90', sid: 's1', s: t0 + 39600000, e: t0 + 45000000, upd: 1 }
        ];
        store = disk; mem = disk; hydrated = true;
        return writeAll(disk).then(function(){
          var local = STORAGE.emptyState(); local.subjects = oneSubj();
          local.sessions = [disk.sessions[0]];
          rollupState = rollupRebuild(local); allTimeRebuild(local);
          var next = JSON.parse(JSON.stringify(local));
          next.sessions[0].e = t0 + 32400000; next.sessions[0].upd = now;
          store = next; mem = next; state = next;
          rollupNeedsRebuild = true; rollupStoredV = ROLLUP_V - 1;
          return writeDelta(stampMapOf(local), next).then(function(){
            return STORAGE.dbGet('rollup', dayKey(t0 + 28800000)).then(function(row){
              return STORAGE.dbGet('meta', 'rollup').then(function(meta){
                add('b1-longest-shrink-and-stamp', row && row.longest === 5400000 && meta && meta.v === ROLLUP_V - 1,
                  'stored longest after shrink: ' + (row && row.longest) + ' (expect 5400000), rollup stamp: ' +
                  (meta && meta.v) + ' (expect ' + (ROLLUP_V - 1) + ')');
              });
            });
          });
        });
      });
    });

    // DI-11: prototype-named ids survive tombstone/pending/diag-restore maps.
    step(function(){
      return scratch(function(){
        tombstones = Object.create(null);
        tombstones['__proto__'] = 5; tombstones.toString = 6; tombstones.constructor = 7;
        var g = diagSnapshotGlobals();
        diagRestoreGlobals(g);
        var kept = tombstones['__proto__'] === 5 && tombstones.toString === 6 &&
          Object.getPrototypeOf(tombstones) === null;
        pendingClosedList = []; pendingClosed = null;
        pendingClosedAdd('study', { id: '__proto__', sid: 's1', s: 1, e: 2 });
        var listed = pendingClosedList.length === 1;
        pendingClosedDrop(['__proto__']);
        var dropped = pendingClosedList.length === 0;
        add('b1-proto-ids', kept && listed && dropped,
          'tombstone ids kept through diag restore: ' + kept + ', pending listed: ' + listed + ', dropped: ' + dropped);
      });
    });

    // DI-14: replace intent is bound to one state; an unrelated fallback
    // write does not bump the epoch.
    step(function(){
      return scratch(function(){
        var st = STORAGE.emptyState(); st.subjects = oneSubj();
        store = st; mem = st; hydrated = true;
        replaceEpoch = 3; loadedEpoch = 3; epochStored = 3;
        var dbState0 = STORAGE.state.dbState;
        STORAGE.state.dbState = 'blocked';   // force the fallback path
        replaceNextWrite = { state: STORAGE.emptyState() };
        persistFallback(st);
        var raw1 = null;
        try{ raw1 = JSON.parse(localStorage.getItem(KEY)); }catch(e){}
        replaceNextWrite = { state: st };
        persistFallback(st);
        STORAGE.state.dbState = dbState0;
        var raw2 = null;
        try{ raw2 = JSON.parse(localStorage.getItem(KEY)); }catch(e){}
        add('b1-bound-replace', raw1 && raw1._epoch === 3 && raw2 && raw2._epoch === 4,
          'unrelated write epoch: ' + (raw1 && raw1._epoch) + ' (expect 3), bound replace epoch: ' +
          (raw2 && raw2._epoch) + ' (expect 4)');
      });
    });

    // DI-15: two closes of the same timer instance mint the same record id.
    step(function(){
      return scratch(function(){
        var now = Date.now();
        var st = STORAGE.emptyState(); st.subjects = oneSubj();
        st.active = { type: 'study', sid: 's1', s: now - 1800000, upd: now - 1800000, iid: 'inst1' };
        store = st; mem = st; state = st; hydrated = true;
        var r1 = closeActive(now);
        st.active = { type: 'study', sid: 's1', s: now - 1800000, upd: now - 1800000, iid: 'inst1' };
        state = st;
        var r2 = closeActive(now + 60000);
        add('b1-same-iid-close', r1 && r2 && r1.id === 'cinst1' && r2.id === 'cinst1',
          'close ids: ' + (r1 && r1.id) + ' / ' + (r2 && r2.id));
      });
    });

    // LE-4 + LE-16: a clock-ahead canon-5 file verifies (raw stamps are
    // fingerprinted, applied capped); an edited stamp, an extra key, or a
    // break lid is refused.
    step(function(){
      return scratch(function(){
        var now = Date.now(), ahead = now + 3600000;
        var st = STORAGE.emptyState(); st.subjects = oneSubj();
        st.subjects[0].upd = ahead;
        st.sessions = [{ id: 'a1', sid: 's1', s: now - 7200000, e: now - 3600000, upd: ahead }];
        st.lessons = [{ id: 'L1', sid: 's1', title: 'درس', status: 'review', ord: 1024,
          createdAt: ahead, upd: ahead, doneAt: null, revStep: 1, revDue: ahead + 86400000, revLast: ahead }];
        st.exams = [{ id: 'E1', sid: 's1', date: addDays(midnight(now), 7), title: '',
          targetMins: null, planStart: ahead, createdAt: ahead, upd: ahead }];
        store = st; mem = st; state = st; hydrated = true;
        var body = exportBody();
        // exportBody normalises against THIS clock; a build whose clock is
        // an hour ahead writes the ahead stamps raw. Put them back.
        body.subjects[0].upd = ahead;
        body.sessions[0].upd = ahead;
        body.lessons[0].createdAt = ahead; body.lessons[0].upd = ahead; body.lessons[0].revLast = ahead;
        body.exams[0].planStart = ahead; body.exams[0].createdAt = ahead; body.exams[0].upd = ahead;
        body.exportedAt = new Date(ahead).toISOString();
        var fp = { subjects: body.subjects, sessions: body.sessions, breaks: body.breaks,
          lessons: body.lessons, exams: body.exams };
        return sha256Hex(canonicalStateV5(fp, body.dayGoal, body.weekGoal, body.active,
          body.settings, body.clearedAt, body.counts, body.schema)).then(function(hex){
          body.integrity = 'sha256-' + hex;
          return verifyImport(body).then(function(good){
            var edited = JSON.parse(JSON.stringify(body));
            edited.sessions[0].upd += 1;
            return verifyImport(edited).then(function(bad1){
              var extra = JSON.parse(JSON.stringify(body));
              extra.surprise = 1;
              return verifyImport(extra).then(function(bad2){
                var brk = JSON.parse(JSON.stringify(body));
                brk.breaks = [{ id: 'b1', sid: 's1', s: now - 3600000, e: now - 1800000, lid: 'L1', upd: 1 }];
                brk.counts.breaks = 1;
                return verifyImport(brk).then(function(bad3){
                  add('b1-clock-ahead-and-closed-shape',
                    good.ok === true && bad1.ok === false && bad2.ok === false && bad3.ok === false,
                    'clock-ahead file: ' + good.ok + ', edited stamp: ' + bad1.ok +
                    ', extra key: ' + bad2.ok + ', break lid: ' + bad3.ok);
                });
              });
            });
          });
        });
      });
    });

    // LE-5 + LE-8: explicit «مادة قديمة» stays canonical, lessons/exams never
    // attach to it, and the import head names every list.
    step(function(){
      var now = Date.now();
      var norm = STORAGE.normalizeState({ v: SCHEMA,
        subjects: [{ id: 'old-subject', name: 'اسم تاني', color: '#123456', goal: 60, weeklyGoal: null, archived: false, upd: 9 },
                   { id: 's1', name: 'رياضيات', color: '#d2ae62', goal: null, weeklyGoal: null, archived: false, upd: 1 }],
        sessions: [{ id: 'a1', sid: 'old-subject', s: now - 7200000, e: now - 3600000, upd: 1 }],
        breaks: [],
        lessons: [{ id: 'L1', sid: 'old-subject', title: 'درس', status: 'todo', ord: 1024, createdAt: 1, upd: 1, doneAt: null }],
        exams: [{ id: 'E1', sid: 'old-subject', date: addDays(midnight(now), 7), title: '', targetMins: null, planStart: 1, createdAt: 1, upd: 1 }],
        active: null, clearedAt: 0 });
      var old = norm.subjects.filter(function(x){ return x.id === OLD_SID; })[0];
      var head = importHead(norm, 0, norm);
      var headOk = head.indexOf('درس') > -1 && head.indexOf('امتحان') > -1 && head.indexOf('الحالي') > -1;
      add('b1-old-subject-and-import-head',
        !!old && old.name === 'مادة قديمة' && old.archived === true && old.upd === 0 &&
        norm.sessions.length === 1 && norm.lessons.length === 0 && norm.exams.length === 0 && headOk,
        'canonical old subject: ' + (old && old.name) + '/' + (old && old.archived) + ', sessions ' +
        norm.sessions.length + ', lessons ' + norm.lessons.length + ', exams ' + norm.exams.length +
        ', head: ' + head);
    });

    // DI-9: one bump is +1.
    step(function(){
      return scratch(function(){
        return drainQueues().then(function(){
        return STORAGE.dbGet(SET_STORE, SET_KEY);
        }).then(function(rec){
        if(rec && rec.v) settingsRec = rec;   // scratch DB: local copy resyncs first
        var before = dirtyCount();
        bumpDirty();
        return drainQueues().then(function(){
          var after1 = dirtyCount();
          bumpDirty();
          return drainQueues().then(function(){
            add('b1-dirty-bump', after1 === before + 1 && dirtyCount() === before + 2,
              'dirty ' + before + ' -> ' + after1 + ' -> ' + dirtyCount());
          });
        });
        });
      });
    });

    // DI-13 + DI-16: ghost snapshot meta is never listed; a read-only tab
    // writes no snapshot and deletes none.
    step(function(){
      return scratch(function(){
        var st = STORAGE.emptyState(); st.subjects = oneSubj();
        store = st; mem = st; state = st; hydrated = true;
        return writeAll(st).then(function(){ return snapshot('b1'); }).then(function(ok){
          return STORAGE.dbPut('snapshotMeta', { id: 999999, label: 'ghost', at: Date.now() + 100000,
            counts: { subjects: 0, sessions: 0, breaks: 0, lessons: 0, exams: 0 } }, 999999).then(function(){
            return listSnapshots().then(function(list){
              var ghost = list.some(function(x){ return x.id === 999999; });
              readOnlyNewer = true;
              return snapshot('b1-ro').then(function(roSnap){
                return deleteSnapshot(list.length ? list[0].id : 1).then(function(roDel){
                  readOnlyNewer = false;
                  add('b1-snapshot-ghost-and-readonly', ok && !ghost && roSnap === false && roDel === false,
                    'snapshot written: ' + ok + ', ghost listed: ' + ghost +
                    ', read-only snapshot: ' + roSnap + ', read-only delete: ' + roDel);
                });
              });
            });
          });
        });
      });
    });

    /* ---- Batch 2 (v24.8.28): statistics, calendar, timer, live UI ---- */

    // ST-1: future records do not inflate best/days; the threshold cache
    // bit reads clipped today, so crossing 5m live moves current even with
    // a future record tonight.
    step(function(){
      return scratch(function(){
        var t0 = midnight(Date.now());
        function rec(id, dayOff, h){ var d = addDays(t0, dayOff); return { id: id, sid: 's1', s: d + h * HOUR, e: d + (h + 1) * HOUR, upd: 1 }; }
        var st = STORAGE.emptyState(); st.subjects = oneSubj();
        st.sessions = [rec('a', -2, 10), rec('b', -1, 10), rec('c', 0, 10), rec('d', 1, 10)];
        var atYesterdayNoon = streaks(st, addDays(t0, -1) + 12 * HOUR);
        // live crossing: today has a future record tonight + 4m completed,
        // a running session crosses the 5m threshold between two reads.
        var st2 = STORAGE.emptyState(); st2.subjects = oneSubj();
        st2.sessions = [rec('y', -1, 10),
          { id: 't4', sid: 's1', s: t0 + 8 * HOUR, e: t0 + 8 * HOUR + 4 * 60000, upd: 1 },
          { id: 'fut', sid: 's1', s: t0 + 20 * HOUR, e: t0 + 21 * HOUR, upd: 1 }];
        var fakeNow = Math.max(Date.now(), t0 + 9 * HOUR);
        st2.active = { type: 'study', sid: 's1', s: fakeNow - 30000, upd: fakeNow - 30000, iid: 'b2streak' };
        store = st2; mem = st2; state = st2; hydrated = true;
        rollupState = rollupRebuild(st2); allTimeRebuild(st2); rev++; accCacheClear();
        var beforeCross = streaks(st2, fakeNow).current;
        var afterCross = streaks(st2, fakeNow + 90000).current;
        add('b2-streak-future-clip',
          atYesterdayNoon.current === 2 && atYesterdayNoon.best === 2 && atYesterdayNoon.days === 2 &&
          beforeCross === 1 && afterCross === 2,
          'at yesterday noon ' + JSON.stringify(atYesterdayNoon) + ' (expect 2/2/2), live crossing ' +
          beforeCross + ' -> ' + afterCross + ' (expect 1 -> 2)');
      });
    });

    // ST-6: future overlaps are not double-counted yet; a future-ending
    // record contributes only its elapsed overlap.
    step(function(){
      var t0 = midnight(Date.now()), now = t0 + 12 * HOUR;
      function rec(id, s, e){ return { id: id, sid: 's1', s: s, e: e, upd: 1 }; }
      var st = STORAGE.emptyState(); st.subjects = oneSubj();
      st.sessions = [
        rec('a', t0 + 8 * HOUR, t0 + 9 * HOUR),
        rec('b', t0 + 8 * HOUR + 1800000, t0 + 9 * HOUR + 1800000),
        rec('c', addDays(t0, 7) + 8 * HOUR, addDays(t0, 7) + 9 * HOUR),
        rec('d', addDays(t0, 7) + 8 * HOUR + 1800000, addDays(t0, 7) + 9 * HOUR + 1800000),
        rec('e', t0 + 11 * HOUR, t0 + 13 * HOUR),
        rec('f', t0 + 11 * HOUR + 1800000, t0 + 12 * HOUR + 1800000)
      ];
      var ov = findOverlaps(st, now);
      add('b2-overlap-future-clip', ov.ms === 3600000 && ov.recs === 4,
        'overlap ' + (ov.ms / 60000) + 'm / ' + ov.recs + ' recs (expect 60m / 4: today pair 30m + elapsed part 30m, next week excluded)');
    });

    // ST-3/ST-4/ST-5: sessions rows clip the future, count by start day,
    // and the live row obeys the filter while its minutes tick in the total.
    step(function(){
      return scratch(function(){
        var now = Date.now(), t0 = midnight(now);
        var st = STORAGE.emptyState();
        st.subjects = oneSubj().concat([{ id: 's2', name: 'فيزياء', color: '#7fb3e8', goal: null, weeklyGoal: null, archived: false, upd: 1 }]);
        st.sessions = [
          { id: 'cross', sid: 's1', s: addDays(t0, -1) + 23 * HOUR, e: t0 + HOUR, upd: 1 },
          { id: 'fut', sid: 's1', s: now - HOUR, e: now + HOUR, upd: 1 },
          { id: 'tom', sid: 's1', s: addDays(t0, 1) + 10 * HOUR, e: addDays(t0, 1) + 11 * HOUR, upd: 1 }
        ];
        st.active = { type: 'study', sid: 's2', s: now - 1800000, upd: now - 1800000, iid: 'b2live' };
        store = st; mem = st; state = st; hydrated = true;
        sesFilter = null; sesDay = null; sesOverlap = false;
        renderSessions();
        var rows = document.querySelectorAll('.sesRow[data-open]');
        var futRow = null, tomRow = false;
        for(var i = 0; i < rows.length; i++){
          if(rows[i].getAttribute('data-open') === 'fut') futRow = rows[i];
          if(rows[i].getAttribute('data-open') === 'tom') tomRow = true;
        }
        var futMs = futRow ? parseInt(futRow.getAttribute('data-ms'), 10) : -1;
        var liveShown = !!document.querySelector('.liveRow');
        var totTxt = document.getElementById('sesTot').textContent;
        // filter to s1: the s2 live row must hide
        sesFilter = 's1'; renderSessions();
        var liveHiddenByFilter = !document.querySelector('.liveRow');
        // yesterday view: cross counts there (start day), minutes slice 1h;
        // today view: cross minutes slice but does not count again.
        sesFilter = null; sesDay = dayKey(addDays(t0, -1)); renderSessions();
        var yTot = document.getElementById('sesTot').textContent;
        sesDay = dayKey(t0); renderSessions();
        var tTot = document.getElementById('sesTot').textContent;
        sesDay = null; sesFilter = null;
        add('b2-sessions-clip-count-live',
          futMs > 0 && futMs <= HOUR + 5000 && !tomRow && liveShown && liveHiddenByFilter,
          'future row data-ms ' + futMs + ' (expect ~1h, not 2h), tomorrow row shown: ' + tomRow +
          ', live shown unfiltered: ' + liveShown + ', hidden by s1 filter: ' + liveHiddenByFilter +
          ', total "' + totTxt + '", yesterday "' + yTot + '", today "' + tTot + '"');
      });
    });

    // ST-7: break -> resume restores lid/note/target; a counted review
    // segment does not restore rev (no double ladder advance), a junk one does.
    step(function(){
      return scratch(function(){
        var now = Date.now();
        var st = STORAGE.emptyState(); st.subjects = oneSubj();
        st.lessons = [{ id: 'L1', sid: 's1', title: 'الكسور', status: 'doing', ord: 1024, createdAt: 1, upd: 1, doneAt: null }];
        st.active = { type: 'study', sid: 's1', s: now - 1800000, lid: 'L1', note: 'حل مسائل', target: 45, upd: now - 1800000, iid: 'b2res' };
        store = st; mem = st; state = st; hydrated = true;
        toggleBreak();
        var brk = state.active;
        var stashed = !!(brk && brk.type === 'break' && brk.rlid === 'L1' && brk.rnote === 'حل مسائل' && brk.rtarget === 45);
        // the stash survives normalize (reload/import shape)
        var norm = STORAGE.normalizeState(JSON.parse(JSON.stringify(state)));
        var normKept = !!(norm && norm.active && norm.active.rlid === 'L1' && norm.active.rtarget === 45);
        toggleBreak();
        var resumed = state.active;
        var restored = !!(resumed && resumed.type === 'study' && resumed.lid === 'L1' &&
          resumed.note === 'حل مسائل' && resumed.target === 45);
        add('b2-resume-stash', stashed && normKept && restored,
          'stashed on break: ' + stashed + ', survives normalize: ' + normKept + ', restored on resume: ' + restored);
      });
    });

    // ST-7: the resume stash is inside canon 5 — a genuine file verifies,
    // editing/dropping the stash is tampering.
    step(function(){
      return scratch(function(){
        var now = Date.now();
        var st = STORAGE.emptyState(); st.subjects = oneSubj();
        st.lessons = [{ id: 'L1', sid: 's1', title: 'الكسور', status: 'doing', ord: 1024, createdAt: 1, upd: 1, doneAt: null }];
        st.active = { type: 'break', sid: 's1', s: now - 300000, upd: now - 300000, iid: 'b2canon',
          rlid: 'L1', rnote: 'حل مسائل', rtarget: 45 };
        store = st; mem = st; state = st; hydrated = true;
        var body = exportBody();
        var canonState = STORAGE.normalizeState(body) || st;
        return canonicalStateV5Chunked(canonState, body.dayGoal, body.weekGoal, body.active,
          body.settings, body.clearedAt, body.counts, SCHEMA)
        .then(function(canon){ return sha256Hex(canon); })
        .then(function(hex){
          body.integrity = 'sha256-' + hex;
          return verifyImport(JSON.parse(JSON.stringify(body))).then(function(good){
            var tampered = JSON.parse(JSON.stringify(body));
            tampered.active.rtarget = 99;
            return verifyImport(tampered).then(function(bad1){
              var dropped = JSON.parse(JSON.stringify(body));
              delete dropped.active.rlid;
              return verifyImport(dropped).then(function(bad2){
                add('b2-resume-canon',
                  good.ok === true && bad1.ok === false && bad2.ok === false &&
                  body.active.rlid === 'L1' && body.active.rtarget === 45,
                  'genuine: ' + good.ok + ', rtarget edited: ' + bad1.ok + ', rlid dropped: ' + bad2.ok);
              });
            });
          });
        });
      });
    });

    // ST-10: fixed-clock callers get live minutes as of their now, and
    // items carry lid (live and future-clipped).
    step(function(){
      var t0 = midnight(Date.now());
      var st = STORAGE.emptyState(); st.subjects = oneSubj();
      st.sessions = [{ id: 'x', sid: 's1', s: t0 + 8 * HOUR, e: t0 + 12 * HOUR, lid: 'L1', note: 'n', upd: 1 }];
      st.active = { type: 'study', sid: 's1', s: t0 + 9 * HOUR, lid: 'L2', note: 'live', upd: 1, iid: 'b2clk' };
      var ps = periodStats(st, t0, addDays(t0, 1), t0 + 10 * HOUR, true);
      var items = ps.study.items || [];
      var xItem = null, liveItem = null;
      items.forEach(function(it){ if(it.id === 'x') xItem = it; if(it.id === '__live') liveItem = it; });
      add('b2-fixed-clock-and-lid',
        !!xItem && xItem.lid === 'L1' && xItem.ms === 2 * HOUR &&
        !!liveItem && liveItem.lid === 'L2' && liveItem.ms === HOUR,
        'items ' + JSON.stringify(items.map(function(it){ return it.id + ':' + (it.lid || '-') + ':' + (it.ms / 60000) + 'm'; })));
    });

    // ST-15/UI-16: strict target/goal with field errors; saveEnd refuses a
    // future end and confirms a sub-15s record explicitly.
    step(function(){
      return scratch(function(){
        var now = Date.now();
        var st = STORAGE.emptyState(); st.subjects = oneSubj();
        st.active = { type: 'study', sid: 's1', s: now - 600000, target: 30, upd: now - 600000, iid: 'b2tgt' };
        store = st; mem = st; state = st; hydrated = true;
        openTargetSheet();
        var inp = document.getElementById('tgtCustom');
        var badVals = ['40.5', '-5', '٤٠', '1e3', '0', '601'];
        var allRefused = true;
        badVals.forEach(function(v){
          inp.value = v;
          document.getElementById('tgtSave').click();
          if(!state.active || state.active.target !== 30) allRefused = false;
          if(inp.getAttribute('aria-invalid') !== 'true') allRefused = false;
        });
        var errShown = !!(document.getElementById('tgtErr') && document.getElementById('tgtErr').textContent);
        closeSheet();
        // goal field error
        openGoalSheet();
        document.getElementById('goalMin').value = '40.5';
        document.getElementById('weekGoalMin').value = '';
        saveGoal();
        var goalErr = document.getElementById('goalMin').getAttribute('aria-invalid') === 'true' &&
          !!document.getElementById('goalErr').textContent;
        closeSheet();
        add('b2-target-goal-strict', allRefused && errShown && goalErr,
          'bad targets refused, existing 30 kept, aria-invalid set: ' + allRefused +
          ', target error shown: ' + errShown + ', goal field error: ' + goalErr);
      });
    });

    // ST-11: a clock slide stamps upd so another tab cannot revert it.
    step(function(){
      return scratch(function(){
        var now = Date.now();
        var st = STORAGE.emptyState(); st.subjects = oneSubj();
        st.active = { type: 'study', sid: 's1', s: now - 600000, upd: now - 600000, iid: 'b2guard' };
        store = st; mem = st; state = st; hydrated = true;
        var anchor0 = monoAnchor;
        monoAnchor = { wall: now - 3600000, perf: monoHas ? performance.now() : 0 };
        var drift = guardClock();
        monoAnchor = anchor0;
        add('b2-guardclock-stamps-upd',
          Math.abs(drift) >= 60000 && state.active.upd > now - 600000,
          'drift ' + drift + 'ms, active.upd stamped: ' + (state.active.upd > now - 600000));
      });
    });

    /* ---- Batch 3 (v24.8.29): offline assistant ---- */

    // AS-15: every number in these answers traces to a derivation, and a
    // value with several sources lists them all.
    step(function(){
      var now = new Date(2026, 11, 19, 23, 30).getTime();
      var cases = [
        { q: 'توزيع المواد', fx: 'F1' },
        { q: 'امتى اقرب امتحان؟', fx: 'F14' },
        { q: 'هدف رياضيات كام؟', fx: 'F1' }
      ];
      var untraced = [], multi = false;
      cases.forEach(function(c){
        rev++; accCacheClear();
        var st = botFx(c.fx, now);
        var r = botAnswer(c.q, st, now, {});
        var prov = BOT && BOT.provenance ? BOT.provenance(r, st, now) : [];
        prov.forEach(function(x){
          if(!x.src) untraced.push(c.q + ':' + x.value);
          if(x.sources && x.sources.length > 1) multi = true;
        });
      });
      add('b3-provenance-traced', untraced.length === 0 && multi,
        'untraced: ' + (untraced.join(', ') || 'none') + ', multi-source value listed: ' + multi);
    });

    // AS-8: the night belongs to the evening it started on.
    step(function(){
      var now = new Date(2026, 11, 19, 23, 30).getTime();
      rev++; accCacheClear();
      var st = botFx('F7', now);
      var y = botPlain(botAnswer('ذاكرت رياضيات بالليل امبارح؟', st, now, {}), false);
      rev++; accCacheClear();
      var t = botPlain(botAnswer('ذاكرت رياضيات بالليل النهارده؟', st, now, {}), false);
      add('b3-night-attribution', y.indexOf('2س') > -1 && t.indexOf('مفيش') > -1,
        'yesterday night: ' + y.slice(0, 60) + ' | today night: ' + t.slice(0, 60));
    });

    // AS-1: elliptical follow-ups advance; the previous intent is honoured.
    step(function(){
      var now = new Date(2026, 11, 19, 23, 30).getTime();
      function seq(qs, fx){
        rev++; accCacheClear();
        var st = botFx(fx || 'F1', now);
        var ctx = { period: null, subject: null, intent: null, turns: 0 }, last = null;
        qs.forEach(function(q){
          rev++; accCacheClear();
          last = botAnswer(q, st, now, ctx);
          ctx = { period: BOT.windowFor(last.slots, st, now),
                  subject: last.slots ? last.slots.subject : null,
                  intent: last.intent, turns: ctx.turns + 1 };
        });
        return last;
      }
      var wk = seq(['ذاكرت قد ايه الاسبوع ده؟', 'واللي فات؟']);
      var les = seq(['خلصت كام درس فيزياء؟', 'واللي فاضل؟'], 'F12');
      var ex = seq(['امتى اقرب امتحان؟', 'وفاضل قد ايه؟'], 'F14');
      add('b3-context-followups',
        wk.intent === 'total' && wk.slots.offset === -1 &&
        botPlain(wk, false).indexOf('7س 55د') > -1 &&
        les.intent === 'lessons-remaining' &&
        ex.intent === 'exam-next' && botPlain(ex, false).indexOf('فاضل 7 أيام') > -1,
        'week follow-up ' + wk.intent + ':' + wk.slots.offset + ', lessons ' + les.intent + ', exam ' + ex.intent);
    });

    /* ---- Batch 4 (v24.8.30): lessons, review, exams, backup/export ---- */

    // LE-2: manual review actions while the review timer runs are
    // refused, so stop advances exactly once; marking a running session
    // measures the review from the marking, not retroactively.
    step(function(){
      return scratch(function(){
        var now = Date.now(), today = midnight(now);
        var st = STORAGE.emptyState(); st.subjects = oneSubj();
        st.lessons = [{ id: 'L1', sid: 's1', title: 'الكسور', status: 'done', ord: 1024,
          createdAt: 1, upd: 1, doneAt: addDays(today, -1), revStep: 0, revDue: today, revDueDay: dayKey(today), revLast: null }];
        store = st; mem = st; state = st; hydrated = true;
        startReview('s1', 'L1');
        state.active.s = Date.now() - 60000;
        applyReviewAction('L1', 'done');
        applyReviewAction('L1', 'snooze');
        var midStep = state.lessons[0].revStep, midDue = state.lessons[0].revDue;
        stopAll();
        var once = state.lessons[0].revStep === 1 && midStep === 0 && midDue === today;
        // retroactive marking: 10-minute normal session, marked, stopped
        state.lessons[0].revStep = 0; setRevDue(state.lessons[0], today);
        state.lessons[0].status = 'done'; state.lessons[0].revLast = null;
        startSubject('s1', 'L1');
        state.active.s = Date.now() - 600000;
        startReview('s1', 'L1');
        stopAll();
        var retro = state.lessons[0].revStep === 0;
        add('b4-review-double-advance', once && retro,
          'manual done/snooze while running refused, stop advanced once: ' + once +
          ', marked-then-stopped did not advance: ' + retro);
      });
    });

    // LE-6: snooze never accelerates, graduated+flagged is one consistent
    // re-opened ladder, never-done flagged starts at +1.
    step(function(){
      var now = Date.now(), today = midnight(now);
      var fut = { id: 'a', sid: 's1', title: 'a', status: 'review', ord: 1, createdAt: 1, upd: 1,
        doneAt: 1, revStep: 2, revDue: addDays(today, 30), revLast: 1 };
      var msg1 = reviewSnooze(fut, now);
      var kept = fut.revDue === addDays(today, 30) && fut.status === 'done';
      var grad = { id: 'b', sid: 's1', title: 'b', status: 'review', ord: 2, createdAt: 1, upd: 1,
        doneAt: 1, revStep: 5, revDue: null, revLast: 1 };
      var st = STORAGE.emptyState(); st.subjects = oneSubj(); st.lessons = [grad];
      var gradLine = lessonReviewLine(grad, now);
      var gradQueue = reviewQueue(st, now).length;
      reviewSnooze(grad, now);
      var gradOk = gradLine === 'محتاج مراجعة' && gradQueue === 1 &&
        grad.revStep === 0 && grad.revDue === addDays(today, 1);
      var never = { id: 'c', sid: 's1', title: 'c', status: 'review', ord: 3, createdAt: 1, upd: 1,
        doneAt: null, revStep: 0, revDue: null, revLast: null };
      reviewAdvance(never, now, true);
      var neverOk = never.revStep === 0 && never.revDue === addDays(today, 1) && never.status === 'done';
      add('b4-review-semantics', kept && gradOk && neverOk,
        'future snooze kept (' + msg1 + '): ' + kept + ', graduated+flagged consistent: ' + gradOk +
        ', never-done starts +1: ' + neverOk);
    });

    // LE-3: the calendar day wins over the epoch in normalize, rides
    // inside canon 5, tampering with it is refused, and a pre-field
    // canon-5 file still verifies against its own hash.
    step(function(){
      return scratch(function(){
        var today = midnight(Date.now());
        var day = dayKey(addDays(today, 30));
        // epoch 14h before local midnight of `day`: nearest-midnight snap
        // alone would land on the previous day (the Cairo->Honolulu case)
        var shifted = parseDay(day) - 14 * HOUR;
        var norm = STORAGE.normalizeState({ v: SCHEMA, subjects: oneSubj(), sessions: [], breaks: [],
          lessons: [{ id: 'L1', sid: 's1', title: 'الكسور', status: 'done', ord: 1024, createdAt: 1, upd: 1,
            doneAt: 1, revStep: 1, revDue: shifted, revDueDay: day, revLast: 1 }],
          exams: [{ id: 'E1', sid: 's1', date: shifted, dateDay: day, title: '', targetMins: null,
            planStart: 1, createdAt: 1, upd: 1 }],
          active: null, clearedAt: 0 });
        var dayWins = norm && dayKey(norm.exams[0].date) === day && dayKey(norm.lessons[0].revDue) === day;
        var st = STORAGE.emptyState(); st.subjects = oneSubj();
        st.lessons = norm.lessons; st.exams = norm.exams;
        store = st; mem = st; state = st; hydrated = true;
        var body = exportBody();
        function sign(b, stripDay){
          var cs = STORAGE.normalizeState(JSON.parse(JSON.stringify(b)));
          if(stripDay){ delete cs.lessons[0].revDueDay; delete cs.exams[0].dateDay; }
          return canonicalStateV5Chunked(cs, b.dayGoal, b.weekGoal, b.active, b.settings,
            b.clearedAt, b.counts, SCHEMA).then(sha256Hex).then(function(hex){
            b.integrity = 'sha256-' + hex; return b;
          });
        }
        return sign(JSON.parse(JSON.stringify(body)), false).then(function(signed){
          return verifyImport(JSON.parse(JSON.stringify(signed))).then(function(good){
            var tampered = JSON.parse(JSON.stringify(signed));
            tampered.exams[0].dateDay = dayKey(addDays(parseDay(day), 1));
            return verifyImport(tampered).then(function(bad){
              var oldShape = JSON.parse(JSON.stringify(body));
              delete oldShape.lessons[0].revDueDay; delete oldShape.exams[0].dateDay;
              return sign(oldShape, true).then(function(oldSigned){
                return verifyImport(JSON.parse(JSON.stringify(oldSigned))).then(function(oldOk){
                  add('b4-calendar-day-canon',
                    dayWins && good.ok === true && bad.ok === false && oldOk.ok === true &&
                    body.exams[0].dateDay === day && body.lessons[0].revDueDay === day,
                    'day wins over shifted epoch: ' + dayWins + ', genuine verifies: ' + good.ok +
                    ', tampered day refused: ' + !bad.ok + ', pre-field file verifies: ' + oldOk.ok);
                });
              });
            });
          });
        });
      });
    });

    // LE-11: app and assistant exam plans agree on kind/status/line over
    // upcoming, today, past and planStart>=date fixtures.
    step(function(){
      var now = Date.now(), today = midnight(now);
      function mkSt(weekly, lessons){
        var st = STORAGE.emptyState();
        st.subjects = [{ id: 's1', name: 'رياضيات', color: '#d2ae62', goal: null,
          weeklyGoal: weekly || null, archived: false, upd: 1 }];
        st.lessons = lessons || [];
        st.sessions = [{ id: 'x', sid: 's1', s: addDays(today, -3) + 10 * HOUR,
          e: addDays(today, -3) + 12 * HOUR, upd: 1 }];
        return st;
      }
      var les = [{ id: 'l1', sid: 's1', title: 'a', status: 'todo', ord: 1024, createdAt: 1, upd: 1, doneAt: null }];
      function ex(date, target, planStart){
        return { id: 'e1', sid: 's1', date: date, title: '', targetMins: target,
          planStart: planStart, createdAt: 1, upd: 1 };
      }
      var cases = [
        [mkSt(), ex(addDays(today, 7), 700, addDays(today, -7))],
        [mkSt(), ex(today, 700, addDays(today, -7))],
        [mkSt(), ex(addDays(today, -7), 700, addDays(today, -14))],
        [mkSt(), ex(addDays(today, 7), 700, addDays(today, 7))],
        [mkSt(), ex(addDays(today, 7), 100, addDays(today, -7))],
        [mkSt(700), ex(addDays(today, 7), null, now)],
        [mkSt(700), ex(addDays(today, -7), null, now)],
        [mkSt(700), ex(today, null, now)],
        [mkSt(null, les), ex(addDays(today, 2), null, now)],
        [mkSt(null, les), ex(addDays(today, -2), null, now)],
        [mkSt(), ex(addDays(today, 2), null, now)]
      ];
      var bad = [];
      cases.forEach(function(c, i){
        rev++; accCacheClear();
        var app = examPlan(c[0], c[1], now);
        var bot = BOT && BOT.examPlan ? BOT.examPlan(c[0], c[1], now) : null;
        if(!bot){ bad.push(i + ':no-bot'); return; }
        if(app.kind !== bot.kind || app.status !== bot.status ||
           examPlanLine(app) !== bot.line ||
           app.remaining !== bot.remainingMins ||
           app.remainingLessons !== bot.remainingLessons)
          bad.push(i + ':' + app.kind + '/' + app.status + '/"' + examPlanLine(app) +
            '" vs ' + bot.kind + '/' + bot.status + '/"' + bot.line + '"');
      });
      add('b4-exam-plan-parity', bad.length === 0,
        cases.length + ' fixtures identical kind/status/line' + (bad.length ? ' · ' + bad.join(' | ') : ''));
    });

    // LE-7/LE-15: the shot key moves with the live minute; series/streak
    // labels name what they show; name truncation is grapheme-safe.
    step(function(){
      return scratch(function(){
        var now = Date.now(), today = midnight(now);
        var st = STORAGE.emptyState(); st.subjects = oneSubj();
        st.active = { type: 'study', sid: 's1', s: now - 3600000, upd: now, iid: 'b4shot' };
        store = st; mem = st; state = st; hydrated = true;
        var k1 = shotKey('story');
        st.active.s = now - 3660000;
        var k2 = shotKey('story');
        st.active = null;
        st.sessions = [{ id: 'old', sid: 's1', s: addDays(today, -90) + 10 * HOUR,
          e: addDays(today, -90) + 12 * HOUR, upd: 1 },
          { id: 'new', sid: 's1', s: today + 10 * HOUR, e: today + 11 * HOUR, upd: 1 }];
        var factsAll = infographicFacts(st, periodCompare(st, 'all', 0, now), streaks(st, now), 'all');
        var factsDay = infographicFacts(st, periodCompare(st, 'day', -1, now), streaks(st, now), 'day');
        st.subjects[0].name = new Array(17).join('أ') + '\uD83D\uDE00' + new Array(6).join('ب');
        var factsName = infographicFacts(st, periodCompare(st, 'all', 0, now), streaks(st, now), 'all');
        var truncOk = !factsName.top.length ||
          factsName.top[0].name.indexOf('\uFFFD') < 0 &&
          !/[\uD800-\uDBFF]$/.test(factsName.top[0].name.replace(/…$/, ''));
        add('b4-shot-live-and-labels',
          k1 !== k2 && factsAll.seriesLabel === 'آخر 30 يوم من الفترة' &&
          factsDay.seriesLabel === 'إجمالي اليوم' &&
          factsDay.streakLabel === 'سلسلة الأيام دلوقتي' && truncOk,
          'live bucket moves key: ' + (k1 !== k2) + ', all label "' + factsAll.seriesLabel +
          '", day label "' + factsDay.seriesLabel + '", streak "' + factsDay.streakLabel +
          '", grapheme-safe truncation: ' + truncOk);
      });
    });

    // LE-18: oversized arrays are refused/capped before unbounded loops.
    step(function(){
      var big = { app: 'mzakerati', v: 1, canon: 5, schema: SCHEMA,
        integrity: 'sha256-' + new Array(65).join('0'),
        subjects: oneSubj(), sessions: [], breaks: [], exams: [],
        lessons: [] };
      for(var i = 0; i < 20001; i++) big.lessons.push({ id: 'l' + i });
      return verifyImport(big).then(function(v){
        var many = { v: SCHEMA, subjects: oneSubj(), sessions: [], breaks: [], lessons: [], active: null, exams: [] };
        var today = midnight(Date.now());
        for(var j = 0; j < 100000; j++)
          many.exams.push({ id: 'e' + j, sid: 's1', date: addDays(today, 1), title: '',
            targetMins: null, planStart: 1, createdAt: 1, upd: 1 });
        var norm = STORAGE.normalize(many);
        var capped = norm && norm.state.exams.length === 200 && norm.report.dropped.capped >= 98000;
        add('b4-import-precaps', v.ok === false && v.why === 'toobig' && capped,
          '20,001-lesson file refused pre-normalize: ' + v.why +
          ', 100k-exam normalize kept 200 with capped report: ' + capped);
      });
    });

    // LE-9: undo restore carries a fresh upd and never claims a success
    // that did not happen (already present / lesson gone).
    step(function(){
      return scratch(function(){
        var st = STORAGE.emptyState(); st.subjects = oneSubj(); st.lessons = [];
        store = st; mem = st; state = st; hydrated = true;
        lastAction = { kind: 'restore-lesson', sid: 's1',
          rec: { id: 'L9', sid: 's1', title: 'الكسور', status: 'todo', ord: 1024,
            createdAt: 1, upd: 1, doneAt: null, revStep: 0, revDue: null, revDueDay: null, revLast: null } };
        document.getElementById('undo').click();
        var restored = lessonById(state, 'L9');
        var freshUpd = !!(restored && restored.upd > 1);
        lastAction = { kind: 'restore-lesson', sid: 's1',
          rec: { id: 'L9', sid: 's1', title: 'الكسور', status: 'todo', ord: 1024,
            createdAt: 1, upd: 1, doneAt: null, revStep: 0, revDue: null, revDueDay: null, revLast: null } };
        document.getElementById('undo').click();
        var honest = document.getElementById('toastText').textContent.indexOf('موجود أصلاً') > -1 &&
          state.lessons.filter(function(l){ return l.id === 'L9'; }).length === 1;
        lastAction = { kind: 'undo-review', lid: 'gone', prev: revPrevOf(restored) };
        document.getElementById('undo').click();
        var goneHonest = document.getElementById('toastText').textContent.indexOf('مش موجود') > -1;
        add('b4-undo-honesty', freshUpd && honest && goneHonest,
          'restored with fresh upd: ' + freshUpd + ', already-present named: ' + honest +
          ', undo-review on gone lesson named: ' + goneHonest);
      });
    });

    /* ---- Batch 5 (v24.8.31): UI, navigation, accessibility, PWA ---- */

    // UI-1/2/3: one entry per layer, painted screen asserted (not just
    // depth), confirm-over-form replaces, close-then-reopen reuses.
    step(function(){
      function wait(ms){ return new Promise(function(res){ setTimeout(res, ms); }); }
      screen = 'home'; refreshScreen();
      var d0 = histDepth;
      openSessions();
      var paintedSes = screen === 'sessions' && !!document.getElementById('sesBack');
      var dSes = histDepth;
      backToHome();
      var paintedHome = screen === 'home' && !!document.querySelector('.brand');
      var dHome = histDepth;
      return wait(250).then(function(){
        openGoalSheet();
        var dGoal = histDepth;
        var reopened = false;
        askConfirm({ title: 'تأكيد', body: 'اختبار', onNo: function(){ reopened = true; openGoalSheet(); } });
        var dConfirm = histDepth;
        document.getElementById('cfNo').click();
        var goalBack = document.getElementById('shGoal').classList.contains('on');
        var dReopen = histDepth;
        closeSheet();
        return wait(250).then(function(){
          add('b5-history-layers',
            paintedSes && paintedHome && dSes === d0 + 1 && dHome === d0 &&
            dConfirm === dGoal && reopened && goalBack && dReopen === dGoal &&
            histDepth === d0 && !document.querySelector('.sheet.on'),
            'sessions painted ' + paintedSes + ' depth ' + d0 + '->' + dSes +
            ', back arrow painted home ' + paintedHome + ' depth ' + dHome +
            ', confirm over form depth ' + dGoal + '->' + dConfirm +
            ', reopen depth ' + dReopen + ', settled depth ' + histDepth);
          screen = 'home'; refreshScreen();
        });
      });
    });

    // UI-4: scrim on the confirm is its «رجوع» answer.
    step(function(){
      var noFired = false;
      askConfirm({ title: 'تأكيد', body: 'اختبار', onNo: function(){ noFired = true; } });
      document.getElementById('scrim').click();
      var closed = !document.getElementById('shConfirm').classList.contains('on');
      return new Promise(function(res){ setTimeout(res, 200); }).then(function(){
        add('b5-confirm-scrim-is-no', noFired && closed,
          'scrim fired onNo: ' + noFired + ', confirm closed: ' + closed);
      });
    });

    // UI-5: applied-immediately sheets never dirty; note chips do.
    step(function(){
      openSheet(document.getElementById('shShot'));
      var segBtn = document.querySelector('#shotSizes [data-shot="square"]');
      if(segBtn) segBtn.click();
      var shotClean = sheetDirty === false;
      openSheet(document.getElementById('shSes'));
      var chip = document.querySelector('#sesChips [data-chip]');
      if(chip) chip.click();
      var chipDirty = sheetDirty === true;
      openSheet(document.getElementById('shBot'));
      var botIn = document.getElementById('botIn');
      botIn.value = 'سؤال لسه';
      botIn.dispatchEvent(new Event('input', { bubbles: true }));
      var botClean = sheetDirty === false;
      botIn.value = '';
      closeSheet();
      return new Promise(function(res){ setTimeout(res, 200); }).then(function(){
        add('b5-dirty-semantics', shotClean && chipDirty && botClean,
          'shot size clean: ' + shotClean + ', note chip dirty: ' + chipDirty +
          ', unsent bot text clean: ' + botClean);
      });
    });

    // UI-9: one edit control per subject row, metadata in its name.
    step(function(){
      return scratch(function(){
        var st = STORAGE.emptyState();
        st.subjects = oneSubj().concat([{ id: 's2', name: 'كيميا', color: '#5fd0a8', goal: null, weeklyGoal: null, archived: true, upd: 1 }]);
        store = st; mem = st; state = st; hydrated = true;
        screen = 'subjects'; renderSubjects();
        var mains = app.querySelectorAll('.subMain');
        var dupEdit = app.querySelectorAll('[data-sub-edit]').length;
        var metaNamed = mains.length === 2 &&
          mains[0].textContent.indexOf('رياضيات') > -1 &&
          !mains[0].getAttribute('aria-label');
        add('b5-subject-rows', mains.length === 2 && dupEdit === 0 && metaNamed,
          mains.length + ' subject controls, duplicate edit buttons: ' + dupEdit +
          ', metadata readable (no overriding label): ' + metaNamed);
        screen = 'home'; refreshScreen();
      });
    });

    // UI-10/11: roving tabindex on stats widgets, ring pressed initialised,
    // headings/landmarks present, confirm described by its body.
    step(function(){
      screen = 'stats'; renderStats();
      var bars = app.querySelectorAll('[data-bar]');
      var tabbableBars = 0;
      for(var i = 0; i < bars.length; i++) if(bars[i].getAttribute('tabindex') === '0') tabbableBars++;
      var ring = app.querySelectorAll('[data-ring-sid]');
      var ringPressed = true;
      for(var j = 0; j < ring.length; j++)
        if(ring[j].getAttribute('aria-pressed') === null) ringPressed = false;
      var h1 = app.querySelector('h1');
      var described = document.getElementById('shConfirm').getAttribute('aria-describedby') === 'cfBody';
      add('b5-aria-roving-headings',
        tabbableBars === (bars.length ? 1 : 0) && ringPressed && !!h1 && described,
        bars.length + ' bars, tabbable: ' + tabbableBars + ', ring rows pressed-initialised: ' +
        ringPressed + ', h1: ' + (h1 ? h1.textContent : 'none') + ', confirm describedby: ' + described);
      screen = 'home'; refreshScreen();
    });

    // UI-12 (PF-20): hit-test, not ::after arithmetic — the centre and the
    // edges of controls in the lessons/exams/reviews sheets resolve to the
    // control itself via elementFromPoint.
    step(function(){
      var ids = ['shLessons', 'shExams', 'shExamEdit', 'shReviews'];
      var checked = 0, bad = [];
      var chain = Promise.resolve();
      ids.forEach(function(id){ chain = chain.then(function(){
        var sh = document.getElementById(id);
        if(!sh) return null;
        openSheet(sh);
        // Cloud T-03: let the sheet animation finish before hit-testing.
        return new Promise(function(res){ setTimeout(res, 350); }).then(function(){
        var list = sh.querySelectorAll('button,input,textarea');
        for(var j = 0; j < list.length; j++){
          var el = list[j];
          if(!el.getClientRects().length || el.disabled) continue;
          var r = el.getBoundingClientRect();
          if(r.width < 43.5 || r.height < 43.5){
            // a pseudo hit area may still cover it: hit-test the 44 box
            var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
            var hit = diagHit(cx, Math.max(0, cy - 21));
            var hit2 = diagHit(cx, cy + 21);
            checked++;
            if(!(hit === el || el.contains(hit)) && !(hit2 === el || el.contains(hit2)))
              bad.push(id + ' ' + (el.id || el.className) + ' ' +
                Math.round(r.width) + 'x' + Math.round(r.height));
          }else checked++;
        }
        closeSheet(true);
        });
      }); });
      return chain.then(function(){
      if(histTop() && histTop().kind === 'sheet') popOwnHistory();
      return new Promise(function(res){ setTimeout(res, 200); }).then(function(){
        add('b5-hit-areas-sheets', checked > 0 && bad.length === 0,
          checked + ' controls in lessons/exams/exam-edit/reviews sheets, unhit: ' +
          (bad.length ? bad.slice(0, 4).join(' / ') : 'none'));
        screen = 'home'; refreshScreen();
      });
      });
    });

    // UI-7: undo toast is in the sheet trap order and expiry does not yank
    // focus from where the user tabbed.
    step(function(){
      openSheet(document.getElementById('shReviews'));
      lastAction = { kind: 'undo-review', lid: 'x', prev: null };
      showToast('اتعملت', true);
      var inTrap = sheetFocusablesWithToast(document.getElementById('shReviews')).indexOf(undoBtn) > -1;
      var undo = document.getElementById('undo');
      var closeBtn = document.querySelector('#shReviews [data-close]');
      if(closeBtn) closeBtn.focus();
      closeToast();
      var notYanked = document.activeElement === closeBtn;
      add('b5-toast-trap-focus', inTrap && notYanked,
        'undo in trap order while sheet open: ' + inTrap +
        ', expiry kept focus where user put it: ' + notYanked);
      closeSheet();
      return new Promise(function(res){ setTimeout(res, 200); });
    });

    /* ---- Batch 6 (v24.8.32): performance at cap, diagnostics honesty ---- */

    // PF-3: dense overlap is a sweep, exact figures, capped pair list.
    step(function(){
      var base = midnight(Date.now());
      var dense = { v: SCHEMA, subjects: [], sessions: [], breaks: [], lessons: [], exams: [], active: null };
      for(var i = 0; i < 20000; i++)
        dense.sessions.push({ id: 'd' + i, sid: 's1', s: base + 8 * HOUR, e: base + 9 * HOUR, upd: 1 });
      var t0 = performance.now();
      var ov = findOverlaps(dense, base + 12 * HOUR);
      var ms = Math.round(performance.now() - t0);
      add('b6-overlap-dense',
        ov.ms === HOUR && ov.recs === 20000 && ov.pairs.length === 500 &&
        ov.pairsCapped === true && ov.pairsTotal === 20000 * 19999 / 2,
        '20,000 mutual: double-counted ' + (ov.ms / 60000) + 'm, recs ' + ov.recs +
        ', pairs listed ' + ov.pairs.length + ' of ' + ov.pairsTotal + ', in ' + ms + 'ms');
    });

    // PF-1: futureMemo retained cost is bounded, not just its key count.
    step(function(){
      var bak = store, bakRev = rev;
      var base = midnight(Date.now());
      var fx = STORAGE.emptyState();
      fx.subjects = [{ id: 's1', name: 'رياضيات', color: '#D2AE62', goal: null, weeklyGoal: null, archived: false, upd: 1 }];
      for(var i = 19999; i >= 0; i--){
        var t = base - Math.floor(i / 8) * DAY + (8 + (i % 8)) * HOUR;
        fx.sessions.push({ id: 'f' + i, sid: 's1', s: t, e: t + 900000, upd: 1 });
      }
      fx.sessions.sort(function(a, b){ return a.s - b.s; });
      fx.sessions.push({ id: 'fut', sid: 's1', s: base + 30 * HOUR, e: base + 31 * HOUR, upd: 1 });
      store = fx; mem = fx; rev++; accCacheClear(); adoptForDiagnostics(fx);
      var now = base + 23 * HOUR;
      for(var k = 0; k < 20; k++)
        accBase('study', fx, 0, now + k * 1000 + 1, now + k * 1000, true);
      var retained = futureMemoRecords, entries = futureMemoOrder.length;
      store = bak; mem = bak; rev = bakRev + 1; accCacheClear(); adoptForDiagnostics(bak);
      add('b6-future-memo-cost', retained <= FUTURE_MEMO_CAP && entries <= 200,
        '20 distinct-now item windows over 20,000 records retained cost ' + retained +
        ' (cap ' + FUTURE_MEMO_CAP + ') in ' + entries + ' entries');
    });

    // PF-2: empty pending pays nothing; bucket hit and edited-start
    // fallback both ack.
    step(function(){
      var bakList = pendingClosedList, bakOne = pendingClosed;
      var base = midnight(Date.now());
      var fx = { sessions: [], breaks: [] };
      for(var i = 0; i < 5000; i++)
        fx.sessions.push({ id: 'p' + i, sid: 's1', s: base + i * 60000, e: base + i * 60000 + 30000 });
      pendingClosedList = []; pendingClosed = null;
      var empty = pendingClosedIdsIn(fx);
      pendingClosedList = [{ kind: 'study', rec: fx.sessions[4999] }];
      var hit = pendingClosedIdsIn(fx);
      pendingClosedList = [{ kind: 'study', rec: { id: 'p10', sid: 's1', s: base + 999 * HOUR, e: base + 1000 * HOUR } }];
      var edited = pendingClosedIdsIn(fx);
      pendingClosedList = bakList; pendingClosed = bakOne;
      add('b6-pending-closed-cheap',
        empty.length === 0 && hit.length === 1 && hit[0] === 'p4999' &&
        edited.length === 1 && edited[0] === 'p10',
        'empty pending acks [] without a history map; bucket hit ' + hit +
        '; edited-start fallback ' + edited);
    });

    // PF-4: a second question in the same minute/revision does not
    // rebuild (and, by the identity key, does not re-hash) the snapshot.
    step(function(){
      var bak = store, bakRev = rev;
      var fx = botFx('F1', Date.now());
      store = fx; mem = fx; state = fx; rev++; accCacheClear(); adoptForDiagnostics(fx);
      var now = midnight(Date.now()) + 12 * HOUR;
      var b0 = BOT && BOT.knowledgeBuilds ? BOT.knowledgeBuilds() : 0;
      botKnowledge(fx, now);
      var b1 = BOT && BOT.knowledgeBuilds ? BOT.knowledgeBuilds() : 0;
      botKnowledge(fx, now + 1000);
      var b2 = BOT && BOT.knowledgeBuilds ? BOT.knowledgeBuilds() : 0;
      store = bak; mem = bak; state = bak; rev = bakRev + 1; accCacheClear(); adoptForDiagnostics(bak);
      add('b6-knowledge-hit', b2 === b1 && b1 - b0 <= 1,
        'knowledge builds first ' + (b1 - b0) + ', second same-minute ' + (b2 - b1));
    });

    // PF-6: a filter click derives from the cached numeric pass.
    step(function(){
      var bak = store, bakRev = rev, bakScreen = screen, bakFilter = sesFilter;
      var base = midnight(Date.now());
      var fx = STORAGE.emptyState();
      fx.subjects = [
        { id: 's1', name: 'رياضيات', color: '#D2AE62', goal: null, weeklyGoal: null, archived: false, upd: 1 },
        { id: 's2', name: 'فيزياء', color: '#7FB3E8', goal: null, weeklyGoal: null, archived: false, upd: 1 }];
      for(var i = 4999; i >= 0; i--){
        var t = base - Math.floor(i / 8) * DAY + (8 + (i % 8)) * HOUR;
        fx.sessions.push({ id: 'w' + i, sid: i % 2 ? 's1' : 's2', s: t, e: t + 900000, upd: 1 });
      }
      fx.sessions.sort(function(a, b){ return a.s - b.s; });
      store = fx; mem = fx; state = fx; rev++; accCacheClear(); adoptForDiagnostics(fx);
      sesFilter = null; screen = 'sessions'; renderSessions();
      var pass1 = sesPassCache;
      sesFilter = 's1'; renderSessions();
      var reused = !!pass1 && sesPassCache === pass1;
      var tot = document.getElementById('sesTot');
      var totTxt = tot ? tot.textContent : '';
      sesFilter = bakFilter;
      store = bak; mem = bak; state = bak; rev = bakRev + 1; accCacheClear(); adoptForDiagnostics(bak);
      screen = bakScreen; refreshScreen();
      add('b6-sessions-pass-cache', reused && totTxt.length > 0,
        'filter click reused the numeric pass: ' + reused + ', filtered total «' + totTxt.slice(0, 40) + '»');
    });

    // PF-9: exam studied-minutes prefix equals the scan, edges included.
    step(function(){
      var bak = store, bakRev = rev;
      var base = midnight(Date.now());
      var fx = STORAGE.emptyState();
      fx.subjects = [{ id: 's1', name: 'رياضيات', color: '#D2AE62', goal: null, weeklyGoal: null, archived: false, upd: 1 }];
      fx.sessions = [
        { id: 'a', sid: 's1', s: base - 2 * HOUR, e: base + HOUR, upd: 1 },
        { id: 'b', sid: 's1', s: base + 2 * HOUR, e: base + 5 * HOUR, upd: 1 },
        { id: 'c', sid: 's2', s: base + 2 * HOUR, e: base + 6 * HOUR, upd: 1 },
        { id: 'd', sid: 's1', s: base + 20 * HOUR, e: base + 30 * HOUR, upd: 1 }];
      fx.active = { type: 'study', sid: 's1', s: base + 10 * HOUR };
      store = fx; mem = fx; state = fx; rev++; accCacheClear(); adoptForDiagnostics(fx);
      var now = base + 12 * HOUR, bad = [];
      [[0, now], [base, now], [base + 3 * HOUR, base + 4 * HOUR], [base + 11 * HOUR, now]].forEach(function(w){
        var viaPrefix = studiedMinsBetween(fx, 's1', w[0], w[1], now);
        var viaScan = Math.floor((accStudy(fx, w[0], w[1], now, false).bySubj.s1 || 0) / 60000);
        // accStudy on the live store may take rollup shortcuts; the scan
        // it must equal is accumulate() over the records + live interval.
        var scan = accumulate(fx.sessions, w[0], w[1], now, false);
        var liveMs = Math.max(0, Math.min(now, w[1]) - Math.max(fx.active.s, w[0]));
        viaScan = Math.floor(((scan.bySubj.s1 || 0) + liveMs) / 60000);
        if(viaPrefix !== viaScan) bad.push(w[0] + ':' + viaPrefix + '!=' + viaScan);
      });
      store = bak; mem = bak; state = bak; rev = bakRev + 1; accCacheClear(); adoptForDiagnostics(bak);
      add('b6-exam-prefix', bad.length === 0,
        'prefix studied-minutes equal the scan on 4 windows (crossing-in, live, future-clipped)' +
        (bad.length ? ': ' + bad.join(', ') : ''));
    });

    // PF-10: errSeen is FIFO-bounded.
    step(function(){
      var seen0 = errSeen, order0 = errSeenOrder;
      errSeen = Object.create(null); errSeenOrder = [];
      for(var i = 0; i < 300; i++) pushError('b6', 'unique-' + i, 'b6-errseen');
      var size = Object.keys(errSeen).length;
      errSeen = seen0; errSeenOrder = order0;
      add('b6-errseen-bound', size <= ERR_SEEN_KEEP,
        '300 unique errors retained ' + size + ' signatures (cap ' + ERR_SEEN_KEEP + ')');
    });

    // PF-8: chunked parts are byte-identical, legacy shapes included,
    // and the export checksum over the body equals the normalised form.
    step(function(){
      return scratch(function(){
        var now = Date.now(), base = midnight(now);
        var st = STORAGE.emptyState();
        st.subjects = [
          { id: 's1', name: 'رياضيات', color: '#D2AE62', goal: 60, weeklyGoal: 300, archived: false, upd: 11 },
          { id: 'old-subject', name: 'مادة قديمة', color: '#8B8778', goal: null, weeklyGoal: null, archived: true, upd: 12 }];
        st.sessions = [{ id: 'r1', sid: 's1', s: base + 8 * HOUR, e: base + 9 * HOUR, note: 'مراجعة', lid: 'L1', upd: 13 },
                       { id: 'r2', sid: 'old-subject', s: base + 10 * HOUR, e: base + 11 * HOUR, upd: 14 }];
        st.breaks = [{ id: 'b1', sid: 's1', s: base + 9 * HOUR, e: base + 9 * HOUR + 900000, upd: 15 }];
        st.lessons = [{ id: 'L1', sid: 's1', title: 'الكسور', status: 'done', ord: 1024,
          createdAt: base - DAY, upd: 16, doneAt: base - DAY, revStep: 1, revDue: addDays(base, 1),
          revDueDay: dayKey(addDays(base, 1)), revLast: null }];
        st.exams = [{ id: 'X1', sid: 's1', date: addDays(base, 7), dateDay: dayKey(addDays(base, 7)),
          title: 'نص السنة', targetMins: 600, planStart: base, createdAt: base, upd: 17 }];
        st.active = { type: 'study', sid: 's1', s: now - 600000, target: 45, lid: 'L1', upd: now - 600000 };
        store = st; mem = st; state = st; hydrated = true; rev++; accCacheClear();
        var body = exportBody();
        var norm = STORAGE.normalizeState(JSON.parse(JSON.stringify(body)));
        var direct = canonicalStateV5(body, body.dayGoal, body.weekGoal, body.active,
          body.settings, body.clearedAt, body.counts, SCHEMA);
        var viaNorm = canonicalStateV5(norm, body.dayGoal, body.weekGoal, body.active,
          body.settings, body.clearedAt, body.counts, SCHEMA);
        return canonicalLegacyChunked(norm, 60, 300, body.active, body.settings, 0, 3)
          .then(function(parts3){
            var legacyOk = parts3.join('') === canonicalStateV3(norm, 60, 300, body.active, body.settings, 0);
            return canonicalLegacyChunked(norm, 60, 300, null, null, 0, 111).then(function(parts111){
              legacyOk = legacyOk && parts111.join('') === canonicalStateV111(norm, 60);
              add('b6-export-canon-parts', direct === viaNorm && legacyOk,
                'body-direct canon == normalised canon: ' + (direct === viaNorm) +
                ', legacy chunked parts byte-identical: ' + legacyOk);
            });
          });
      });
    });

    // PF-7/PF-11: chunked snapshot clone is independent; diag globals
    // clone a shared store once.
    step(function(){
      var base = midnight(Date.now());
      var fx = STORAGE.emptyState();
      fx.subjects = [{ id: 's1', name: 'رياضيات', color: '#D2AE62', goal: null, weeklyGoal: null, archived: false, upd: 1 }];
      for(var i = 0; i < 12000; i++)
        fx.sessions.push({ id: 'c' + i, sid: 's1', s: base + i * 60000, e: base + i * 60000 + 30000, upd: 1 });
      return cloneStateChunked(fx).then(function(clone){
        fx.sessions[0].note = 'mutated-after';
        fx.sessions.push({ id: 'late', sid: 's1', s: base, e: base + 1000, upd: 1 });
        var independent = clone.sessions.length === 12000 && !clone.sessions[0].note;
        var bak = store, bakMem = mem, bakState = state;
        store = fx; mem = fx; state = fx;
        var g = diagSnapshotGlobals();
        var deduped = g.store === g.mem && g.mem === g.state && g.store !== fx;
        store = bak; mem = bakMem; state = bakState;
        add('b6-clone-chunked-dedupe', independent && deduped,
          'chunked clone of 12,000 records independent of later mutation: ' + independent +
          '; diag globals clone shared store once: ' + deduped);
      });
    });

    return chain;
  }

  // Cloud T-03: hit tests must see the real controls, not the diagnostics
  // lock overlay that covers the screen for the whole run. The overlay
  // keeps blocking the user; only the synchronous hit test looks past it.
  function diagHit(x, y){
    var ov = document.getElementById('diagLockOverlay');
    var prev = ov ? ov.style.pointerEvents : '';
    if(ov) ov.style.pointerEvents = 'none';
    var hit = document.elementFromPoint(x, y);
    if(ov) ov.style.pointerEvents = prev;
    return hit;
  }
  function runDiagnosticsInner(){
    var out = [], chain = Promise.resolve();
    var savedRev = rev;
    accCacheClear();
    // D-08: a full run must not write anything. localStorage.setItem is wrapped
    // for the duration and restored at the end; STORAGE.dbPut counts itself.
    var __w = 0, __origSet = null, __put0 = STORAGE.state.dbPutCalls;
    // Patch the prototype, not the object: assigning localStorage.setItem = fn
    // creates a stored key called "setItem" in Chrome (seen live after a run).
    try{
      __origSet = Storage.prototype.setItem;
      Storage.prototype.setItem = function(){ __w++; return __origSet.apply(this, arguments); };
    }catch(e){}
    function __writes(){ return __w + (STORAGE.state.dbPutCalls - __put0); }
    function __restoreWrites(){
      try{ if(__origSet) Storage.prototype.setItem = __origSet; }catch(e){}
    }
    function add(name, ok, detail){ out.push({ name: name, ok: !!ok, status: ok ? 'pass' : 'fail', detail: detail || '' }); return ok; }
    function addSkip(name, detail){ out.push({ name: name, ok: true, status: 'skip', detail: detail || '' }); return true; }

    // 1. legacy study.v1 -> normalised state -> IndexedDB, nothing dropped
    var today = midnight(Date.now());
    var legacy = {
      v: 1,
      subjects: [{ id: 'd1', name: 'رياضيات', color: '#D2AE62', goal: 60 }, { id: 'd2', name: 'فيزياء', color: '#7fb3e8' }],
      sessions: [
        { id: 'x1', sid: 'd1', s: today - 3 * HOUR, e: today - 2 * HOUR, note: 'مراجعة' },
        { id: 'x2', sid: 'd2', s: today - 90 * 60000, e: today - 30 * 60000 }
      ],
      breaks: [{ id: 'x3', sid: 'd1', s: today - 2 * HOUR, e: today - 90 * 60000 }],
      active: { type: 'study', sid: 'd2', s: Date.now() - 60000, target: 25, note: 'حل مسائل' }
    };
    var norm = STORAGE.normalizeState(legacy);
    add('migration-fidelity',
      norm.subjects.length === 2 && norm.sessions.length === 2 && norm.breaks.length === 1 &&
      norm.active && norm.active.sid === 'd2' && norm.active.target === 25 && norm.active.note === 'حل مسائل' &&
      norm.sessions[0].note === 'مراجعة',
      norm.subjects.length + ' subjects, ' + norm.sessions.length + ' sessions, ' + norm.breaks.length + ' breaks, active ' + (norm.active ? norm.active.type : 'none'));

    chain = chain.then(function(){
      // the run is in a scratch database, so the live state is written there first and read back
      return writeAll(store || STORAGE.emptyState()).then(function(){ return loadAll(); }).then(function(saved){
        if(!saved){ add('idb-roundtrip', false, 'read back nothing after writing the live state to scratch'); return; }
        var back = STORAGE.normalizeState(saved);
        var live = store || STORAGE.emptyState();
        // PF-17: the signature is the full canon-5 form — note, upd,
        // colour, goals, archived, every lesson/exam field and the
        // active target included. The old hand-picked fields could lose
        // any of those in the round trip and still read identical.
        function sig(st){
          var n = STORAGE.normalizeState(JSON.parse(JSON.stringify(st)));
          return canonicalStateV5(n, null, null, n.active, {}, n.clearedAt,
            { subjects: n.subjects.length, sessions: n.sessions.length, breaks: n.breaks.length,
              lessons: (n.lessons || []).length, exams: (n.exams || []).length }, SCHEMA);
        }
        var same = sig(back) === sig(live);
        add('idb-roundtrip', same,
          'content signature ' + (same ? 'identical' : 'DIFFERS') + ': ' + back.sessions.length + ' sessions, ' +
          back.subjects.length + ' subjects, ' + (back.lessons || []).length + ' lessons, ' + (back.exams || []).length + ' exams');
      });
    });

    // 2. the revision-keyed memo against brute force, midnight + hour crossing
    var fake = { v: 1, subjects: [{ id: 'd1', name: 'a', color: '#D2AE62', goal: null, archived: false }], sessions: [], breaks: [], active: null };
    // R3: the fixture used to start yesterday, so after midnight one of its
    // records ended in the future and the two paths disagreed by 1 ms. It starts
    // three days back now, and the window covers it, so the answer no longer
    // depends on the hour the suite runs at.
    var base = today - 3 * DAY;
    fake.sessions = [
      { id: 'm1', sid: 'd1', s: base + 23 * HOUR + 30 * 60000, e: base + 25 * HOUR + 15 * 60000 },
      { id: 'm2', sid: 'd1', s: base + 9 * HOUR + 10 * 60000, e: base + 10 * HOUR + 50 * 60000 }
    ];
    var tnow = Date.now();
    fake.active = { type: 'study', sid: 'd1', s: tnow - 12 * 60000 };
    var memo = accStudy(fake, base, base + 4 * DAY, tnow);
    var brute = accumulate(withLive(fake.sessions, fake.active, tnow), base, base + 4 * DAY);
    add('memo-vs-bruteforce',
      dEq(memo.byDay, brute.byDay) && dEq(memo.byHour, brute.byHour) && dEq(memo.bySubj, brute.bySubj) && memo.ms === brute.ms,
      'memo ' + memo.ms + 'ms vs brute ' + brute.ms + 'ms across ' + Object.keys(brute.byDay).length + ' days');
    var memoAll = accAll(fake, 'study', tnow);
    add('all-index-vs-bruteforce', memoAll.byDay[dayKey(base)] === brute.byDay[dayKey(base)], 'day bucket ' + (memoAll.byDay[dayKey(base)] || 0) + 'ms');

    // D-02/D-03: the rollup shortcut is only reachable from the live store, and
    // every check above hands in a fixture instead, which is how a break window
    // read 0د for a month without one check failing. This one drives the live
    // path: the store is the fixture, the rollup is rebuilt from it, and the
    // window is a whole-day range that is not the whole history.
    var lvStore = store, lvRollup = rollupState, lvFirst = rollupFirst, lvLast = rollupLast;
    try{
      var lvFix = { v: SCHEMA,
        subjects: [{ id: 'd1', name: 'a', color: '#D2AE62', goal: null, weeklyGoal: null, archived: false, upd: 1 }],
        sessions: [
          { id: 'lv1', sid: 'd1', s: base + 8 * HOUR, e: base + 9 * HOUR, upd: base + 9 * HOUR },
          { id: 'lv2', sid: 'd1', s: base + 23 * HOUR, e: base + 25 * HOUR, upd: base + 25 * HOUR },
          /* a day far outside the window, so the window is not the whole rollup
             and the day-bucket path is the one that answers */
          { id: 'lv0', sid: 'd1', s: base - 40 * DAY + 8 * HOUR, e: base - 40 * DAY + 9 * HOUR, upd: base - 40 * DAY + 9 * HOUR }
        ],
        breaks: [{ id: 'lv3', sid: null, s: base + 9 * HOUR, e: base + 9 * HOUR + 20 * 60000, upd: base + 9 * HOUR + 20 * 60000 }],
        active: null, clearedAt: 0 };
      store = lvFix;
      rollupState = rollupRebuild(lvFix);
      rollupFirst = '9999-12-31'; rollupLast = '0000-00-00';
      for(var lk in rollupState.days){ if(lk < rollupFirst) rollupFirst = lk; if(lk > rollupLast) rollupLast = lk; }
      rev++; accCacheClear();
      var lvFrom = base, lvTo = base + 3 * DAY, lvNow = base + 4 * DAY;
      var lvRollB = accBreak(lvFix, lvFrom, lvTo, lvNow), lvScanB = accumulate(lvFix.breaks, lvFrom, lvTo, lvNow);
      var lvRollS = accStudy(lvFix, lvFrom, lvTo, lvNow), lvScanS = accumulate(lvFix.sessions, lvFrom, lvTo, lvNow);
      add('rollup-window-live',
        lvRollB.ms === lvScanB.ms && lvRollB.ms === 20 * 60000 &&
        lvRollS.ms === lvScanS.ms && lvRollS.count === 2 && lvRollS.startedCount === 2,
        'break ' + Math.round(lvRollB.ms / 60000) + 'د via rollup vs ' + Math.round(lvScanB.ms / 60000) + 'د scanned · study ' +
        Math.round(lvRollS.ms / 60000) + 'د vs ' + Math.round(lvScanS.ms / 60000) + 'د · sessions ' + lvRollS.count + ', started ' + lvRollS.startedCount);
    }catch(e){ add('rollup-window-live', false, String((e && e.message) || e)); }
    store = lvStore; rollupState = lvRollup; rollupFirst = lvFirst; rollupLast = lvLast;
    rev++; accCacheClear();

    // 3. clash detection across study, breaks and the live timer
    var cs = {
      v: 1,
      subjects: [{ id: 'd1', name: 'رياضيات', color: '#D2AE62', goal: null, archived: false }],
      sessions: [{ id: 'c1', sid: 'd1', s: base + 10 * HOUR, e: base + 11 * HOUR }],
      breaks: [{ id: 'c2', sid: null, s: base + 12 * HOUR, e: base + 12 * HOUR + 15 * 60000 }],
      active: null
    };
    var overlap = findClash(cs, base + 10 * HOUR + 30 * 60000, base + 11 * HOUR + 30 * 60000, 'study', null);
    var adjacent = findClash(cs, base + 11 * HOUR, base + 12 * HOUR, 'study', null);
    var brkClash = findClash(cs, base + 12 * HOUR + 5 * 60000, base + 12 * HOUR + 20 * 60000, 'break', null);
    add('clash-detection', !!overlap && !adjacent && !!brkClash,
      'overlap ' + (overlap ? 'found' : 'MISSED') + ', adjacency ' + (adjacent ? 'flagged' : 'clean') + ', break ' + (brkClash ? 'found' : 'MISSED'));

    // 4. SHA-256 signing and tamper detection
    chain = chain.then(function(){
      var payload = { app: 'mzakerati', v: 1, subjects: norm.subjects, sessions: norm.sessions, breaks: norm.breaks, active: null, dayGoal: 90 };
      return sha256Hex(canonicalState(norm, 90)).then(function(hex){
        if(!hex){ add('backup-signature', false, 'crypto.subtle unavailable'); return; }
        payload.integrity = 'sha256-' + hex;
        return verifyImport(payload).then(function(good){
          var tampered = JSON.parse(JSON.stringify(payload));
          tampered.sessions[0].e += 60000;
          return verifyImport(tampered).then(function(bad){
            var unsigned = JSON.parse(JSON.stringify(payload));
            delete unsigned.integrity;
            return verifyImport(unsigned).then(function(old){
              add('backup-signature', good.ok && !bad.ok && old.ok && old.legacy,
                'signed ' + (good.ok ? 'accepted' : 'REJECTED') + ', tampered ' + (bad.ok ? 'ACCEPTED' : 'rejected') + ', unsigned v1 ' + (old.ok ? 'accepted' : 'REJECTED'));
            });
          });
        });
      });
    });

    // 5. CSV formula injection
    add('csv-injection',
      csvCell('=1+1') === "'=1+1" && csvCell('-2+3') === "'-2+3" && csvCell('@sum') === "'@sum" && csvCell('مراجعة') === 'مراجعة' && csvCell('a,b') === '"a,b"',
      'formula escaped, plain text untouched');

    // 6. the seconds count never reaches a bogus "60ث", and the minute starts
    // only when a whole minute has really passed (v15: floor, never round up).
    add('duration-rollover',
      fmtDur(59400) === '59ث' && fmtDur(59999) === '59ث' && fmtDur(60000) === '1د' && heroParts(59999).cur === 'ث' && heroParts(60000).cur === 'د',
      fmtDur(59400) + ' / ' + fmtDur(59999) + ' / ' + fmtDur(60000) + ', hero ' + heroParts(59999).num + heroParts(59999).cur);

    // 7. weekly goals: the field survives STORAGE.normalize, the signature covers it,
    // and a backup signed by v11.1 without the weekly fields still verifies.
    chain = chain.then(function(){
      var wgState = STORAGE.normalizeState({
        v: 1,
        subjects: [
          { id: 'w1', name: 'كيميا', color: '#D2AE62', goal: 60, weeklyGoal: 300 },
          { id: 'w2', name: 'أحياء', color: '#7FB3E8' }
        ],
        sessions: [{ id: 'w9', sid: 'w1', s: today - 2 * HOUR, e: today - HOUR, note: 'مراجعة' }],
        breaks: [], active: null
      });
      var keptW = wgState.subjects[0].weeklyGoal === 300 && wgState.subjects[1].weeklyGoal === null;
      var wPayload = { app: 'mzakerati', v: 1, subjects: wgState.subjects, sessions: wgState.sessions, breaks: [], active: null, dayGoal: 90, weekGoal: 1500 };
      return sha256Hex(canonicalState(wgState, 90, 1500)).then(function(hex){
        if(!hex){ add('week-goal-model', false, 'crypto.subtle unavailable'); return; }
        wPayload.integrity = 'sha256-' + hex;
        return verifyImport(wPayload).then(function(signed){
          return sha256Hex(canonicalStateV111(wgState, 90)).then(function(oldHex){
            var legacy = JSON.parse(JSON.stringify(wPayload));
            legacy.integrity = 'sha256-' + oldHex;
            return verifyImport(legacy).then(function(old){
              var edited = JSON.parse(JSON.stringify(wPayload));
              edited.weekGoal = 600;
              return verifyImport(edited).then(function(bad){
                add('week-goal-model',
                  keptW && signed.ok && !signed.legacy && old.ok && old.legacy && !bad.ok,
                  'weeklyGoal ' + (keptW ? 'kept' : 'DROPPED') + ', signed ' + (signed.ok ? 'accepted' : 'REJECTED') +
                  ', v11.1 signature ' + (old.ok ? 'accepted' : 'REJECTED') + ', edited weekGoal ' + (bad.ok ? 'ACCEPTED' : 'rejected'));
              });
            });
          });
        });
      });
    });

    // 8. historical periods: the offsets land on the right boundaries and the
    // labels say which period is on screen.
    var dOff = rangeOf('day', fake, tnow, -1);
    var wOff = rangeOf('week', fake, tnow, -1);
    var mOff = rangeOf('month', fake, tnow, -1);
    var mCur = rangeOf('month', fake, tnow, 0);
    add('period-offset',
      dOff.from === addDays(midnight(tnow), -1) && dOff.to === addDays(dOff.from, 1) && dOff.label === 'أمس' &&
      wOff.from === addDays(startOfWeek(tnow), -7) && wOff.to === addDays(wOff.from, 7) && wOff.pFrom === addDays(wOff.from, -7) &&
      wOff.label === 'الأسبوع اللي فات' &&
      mOff.to === mCur.from && mOff.pFrom < mOff.from && mOff.label === 'الشهر اللي فات',
      'day ' + dOff.label + ', week ' + wOff.label + ', month ' + mOff.label);

    // 9. activity buckets: the five chips, the typed note, the untagged session.
    var actCur = {
      study: accumulate([
        { id: 'a1', sid: 'd1', s: base + 8 * HOUR, e: base + 9 * HOUR, note: 'مراجعة' },
        { id: 'a2', sid: 'd1', s: base + 9 * HOUR, e: base + 9 * HOUR + 30 * 60000, note: 'حل مسائل' },
        { id: 'a3', sid: 'd1', s: base + 10 * HOUR, e: base + 10 * HOUR + 20 * 60000, note: 'قراءة سريعة' },
        { id: 'a4', sid: 'd1', s: base + 11 * HOUR, e: base + 11 * HOUR + 10 * 60000 }
      ], 0, Infinity, Date.now(), true)
    };
    var actOut = activityBreakdown(actCur), actMap = {};
    for(var ax = 0; ax < actOut.rows.length; ax++) actMap[actOut.rows[ax].name] = actOut.rows[ax].ms;
    add('activity-breakdown',
      actOut.hasNote && actMap['مراجعة'] === HOUR && actMap['حل مسائل'] === 30 * 60000 &&
      actMap['أنشطة أخرى'] === 20 * 60000 && actMap['بدون تصنيف'] === 10 * 60000 &&
      actOut.rows[0].name === 'مراجعة',
      actOut.rows.length + ' buckets, top ' + (actOut.rows[0] ? actOut.rows[0].name + ' ' + fmtDur(actOut.rows[0].ms) : '—'));

    // 10. hydration guard: a tap that lands before IndexedDB answers parks its
    // write instead of overwriting the stored history with the mirror-only
    // state. v15 asserts the decision itself, so the check no longer writes.
    add('hydration-guard',
      shouldDeferWrite(false) === true && shouldDeferWrite(true) === false &&
      persistTarget('open', true, false) === 'fallback' && persistTarget('open', true, true) === 'idb' &&
      persistTarget('late', true, true) === 'fallback',
      'unhydrated parks, hydrated writes, late-open falls back');

    /* ================= v15 checks ================= */
    // Every check below is read-only: no IndexedDB write, no localStorage write,
    // no network. The two that need a rendered screen swap the state in memory
    // and put it back, and `diagnostics-pure` proves the whole run wrote nothing.

    // --- dst-day-split: the hang that used to freeze the app on 2026-10-29 ---
    (function(){
      function buckets(y, m, d, hh, mm, ey, em, ed, ehh, emm){
        var st = new Date(y, m, d, hh, mm).getTime(), en = new Date(ey, em, ed, ehh, emm).getTime();
        var r = newAcc();
        var t0 = performance.now();
        addInterval(r, { id: 'dst', sid: 'd1', s: st, e: en }, 0, Infinity);
        return { byDay: r.byDay, ms: Math.round(performance.now() - t0), span: en - st };
      }
      function total(byDay){ var t = 0; for(var k in byDay) t += byDay[k]; return t; }
      // Only a zone that actually changes offset that night can be held to the
      // exact split; everywhere else the invariant is that the buckets add up.
      var hasAut = new Date(2026, 9, 29, 12).getTimezoneOffset() !== new Date(2026, 9, 30, 12).getTimezoneOffset();
      var hasSpr = new Date(2026, 3, 24, 12).getTimezoneOffset() !== new Date(2026, 3, 25, 12).getTimezoneOffset();
      var aut = buckets(2026, 9, 29, 20, 0, 2026, 9, 30, 1, 0);
      var spr = buckets(2026, 3, 24, 22, 0, 2026, 3, 25, 2, 0);
      var autOk = total(aut.byDay) === aut.span && aut.ms < 50 && (!hasAut || (aut.byDay['2026-10-29'] === 5 * HOUR && aut.byDay['2026-10-30'] === 1 * HOUR));
      var sprOk = total(spr.byDay) === spr.span && spr.ms < 50 && (!hasSpr || (spr.byDay['2026-04-24'] === 2 * HOUR && spr.byDay['2026-04-25'] === 2 * HOUR));
      add('dst-day-split', autOk && sprOk,
        'autumn ' + ((aut.byDay['2026-10-29'] || 0) / HOUR) + 'h+' + ((aut.byDay['2026-10-30'] || 0) / HOUR) + 'h in ' + aut.ms + 'ms (dst ' + (hasAut ? 'yes' : 'no') + '), spring ' +
        ((spr.byDay['2026-04-24'] || 0) / HOUR) + 'h+' + ((spr.byDay['2026-04-25'] || 0) / HOUR) + 'h in ' + spr.ms + 'ms');
    })();

    // --- STORAGE.normalize-report: what an import keeps and what it drops ---
    (function(){
      var now = Date.now();
      var fx = {
        v: 1,
        subjects: [{ id: 'n1', name: 'رياضيات', color: '#D2AE62' }],
        sessions: [
          { id: 'a', sid: 'gone', s: now - 4 * HOUR, e: now - 3 * HOUR },          // orphan subject
          { id: 'b', sid: 'n1', s: now - 2 * HOUR, e: now - 3 * HOUR },            // end before start
          { id: 'c', sid: 'n1', s: now - 40 * HOUR, e: now - 10 * HOUR },          // longer than a day
          { id: 'd', sid: 'n1', s: now - 6 * HOUR, e: now - 5 * HOUR },
          { id: 'd', sid: 'n1', s: now - 8 * HOUR, e: now - 7 * HOUR }             // duplicate id
        ],
        breaks: [], active: null
      };
      var out = STORAGE.normalize(fx), rp = out.report;
      var ok = out.state.sessions.length === 3 && rp.dropped.endBeforeStart === 1 && rp.dropped.tooLong === 1 &&
        rp.dropped.orphanSubject === 1 && rp.dropped.duplicate === 1 &&
        out.state.sessions.filter(function(x){ return x.sid === OLD_SID; }).length === 1;
      add('STORAGE.normalize-report', ok,
        'kept ' + out.state.sessions.length + ' sessions, endBeforeStart ' + rp.dropped.endBeforeStart + ', tooLong ' + rp.dropped.tooLong +
        ', orphan ' + rp.dropped.orphanSubject + ', duplicate ' + rp.dropped.duplicate);
    })();

    // --- STORAGE.normalize-dedupe: three records sharing one id come out distinct ---
    (function(){
      var now = Date.now();
      var out = STORAGE.normalize({
        v: 1, subjects: [{ id: 'z', name: 'كيميا', color: '#D2AE62' }], breaks: [], active: null,
        sessions: [
          { id: 'same', sid: 'z', s: now - 9 * HOUR, e: now - 8 * HOUR },
          { id: 'same', sid: 'z', s: now - 7 * HOUR, e: now - 6 * HOUR },
          { id: 'same', sid: 'z', s: now - 5 * HOUR, e: now - 4 * HOUR }
        ]
      });
      var ids = out.state.sessions.map(function(x){ return x.id; });
      var uniq = {};
      for(var i = 0; i < ids.length; i++) uniq[ids[i]] = 1;
      var order = out.state.sessions.map(function(x){ return x.s; });
      var sorted = order.slice().sort(function(a, b){ return a - b; });
      add('STORAGE.normalize-dedupe', ids.length === 3 && Object.keys(uniq).length === 3 && dEq(order, sorted),
        ids.length + ' records, ' + Object.keys(uniq).length + ' distinct ids, insertion order kept');
    })();

    // --- Cloud D-01/D-02: own data survives a backwards clock; foreign stays strict ---
    (function(){
      var now = Date.now();
      var fx = { v: SCHEMA, subjects: [{ id: 'n1', name: 'رياضيات', color: '#D2AE62', archived: false }],
        sessions: [{ id: 'f1', sid: 'n1', s: now + 3 * DAY, e: now + 3 * DAY + HOUR, upd: now }],
        breaks: [], active: { type: 'study', sid: 'n1', s: now + 5 * 60000, upd: now } };
      var strict = STORAGE.normalize(fx);
      var kept = STORAGE.normalize(fx, { keepFuture: true });
      var ok = strict.state.sessions.length === 0 && !strict.state.active &&
        kept.state.sessions.length === 1 && !!kept.state.active &&
        kept.state.active.s === now + 5 * 60000;
      add('cloud-clock-keep-future', ok,
        'strict: ' + strict.state.sessions.length + ' session(s), active ' + !!strict.state.active +
        '; keepFuture: ' + kept.state.sessions.length + ' session(s), active ' + !!kept.state.active);
    })();

    // --- Cloud D-03: mirror merge at boot is upd/tombstone/clear gated ---
    (function(){
      var now = Date.now();
      var disk = { v: SCHEMA, subjects: [{ id: 's1', name: 'قديم', color: '#D2AE62', archived: false, upd: now - 10000 }],
        sessions: [], breaks: [], lessons: [], exams: [], active: null, clearedAt: now - 5000 };
      var mirror = { v: SCHEMA, subjects: [{ id: 's1', name: 'جديد', color: '#D2AE62', archived: false, upd: now },
          { id: 's2', name: 'مضافة', color: '#7FB3E8', archived: false, upd: now }],
        sessions: [], breaks: [], lessons: [], exams: [],
        active: { type: 'study', sid: 's2', s: now - 60000, upd: now - 60000 }, clearedAt: 0 };
      var mg = mergeStates(mirror, disk);
      var names = mg.subjects.map(function(x){ return x.name; }).sort().join(',');
      // a timer cleared after it started must not come back from the mirror
      var disk2 = { v: SCHEMA, subjects: disk.subjects, sessions: [], breaks: [], lessons: [], exams: [],
        active: null, clearedAt: now };
      var mg2 = mergeStates(mirror, disk2);
      var ok = names === 'جديد,مضافة' && !!mg.active && !mg2.active;
      add('cloud-mirror-boot-merge', ok,
        'subjects after merge: ' + names + ', timer kept: ' + !!mg.active +
        ', cleared timer stays cleared: ' + !mg2.active);
    })();

    // --- merge-union: two states, disjoint ids, one colliding ---
    (function(){
      var now = Date.now();
      var A = { v: SCHEMA, subjects: [{ id: 's1', name: 'أ', color: '#D2AE62', archived: false }], breaks: [], active: null,
        sessions: [{ id: 'k', sid: 's1', s: now - 3 * HOUR, e: now - 2 * HOUR }] };
      var B = { v: SCHEMA, subjects: [{ id: 's1', name: 'أ', color: '#D2AE62', archived: true }, { id: 's2', name: 'ب', color: '#7FB3E8', archived: false }], breaks: [], active: null,
        sessions: [{ id: 'k', sid: 's1', s: now - 3 * HOUR, e: now - 1 * HOUR }, { id: 'm', sid: 's2', s: now - 6 * HOUR, e: now - 5 * HOUR }] };
      var mg = mergeStates(A, B);
      var sub = {};
      for(var i = 0; i < mg.subjects.length; i++) sub[mg.subjects[i].id] = mg.subjects[i];
      var kept = null;
      for(var j = 0; j < mg.sessions.length; j++) if(mg.sessions[j].id === 'k') kept = mg.sessions[j];
      // DI-3: equal stamps converge deterministically — the same winner
      // whichever side is local (lexicographically larger canonical JSON).
      var mg2 = mergeStates(B, A), sub2 = {};
      for(var i2 = 0; i2 < mg2.subjects.length; i2++) sub2[mg2.subjects[i2].id] = mg2.subjects[i2];
      add('merge-union',
        mg.sessions.length === 2 && mg.subjects.length === 2 && kept && kept.e === now - 1 * HOUR &&
        sub['s1'].archived === sub2['s1'].archived,
        mg.sessions.length + ' sessions, ' + mg.subjects.length + ' subjects, later end kept, equal-stamp subject converges both orders: ' + sub['s1'].archived + '/' + sub2['s1'].archived);
    })();

    // --- schema-migrate: a v1 file lands on the current shape intact ---
    (function(){
      var now = Date.now();
      var out = STORAGE.normalize({ v: 1, subjects: [{ id: 'm', name: 'أحياء', color: '#D2AE62' }], active: null,
        sessions: [{ id: 'm1', sid: 'm', s: now - 2 * HOUR, e: now - HOUR }], breaks: [] });
      add('schema-migrate', out.state.v === SCHEMA && out.state.sessions.length === 1 && out.state.subjects.length === 1,
        'v1 -> v' + out.state.v + ' with ' + out.state.sessions.length + ' session intact');
    })();

    // --- idb-late-open: no write is allowed before the store has been read ---
    (function(){
      var ok = persistTarget('late', true, true) === 'fallback' &&
        persistTarget('pending', true, true) === 'fallback' &&
        persistTarget('blocked', false, true) === 'fallback' &&
        persistTarget('open', true, false) === 'fallback' &&
        persistTarget('open', true, true) === 'idb';
      add('idb-late-open', ok, 'late/pending/blocked/unhydrated all fall back; only open+hydrated writes to IndexedDB');
    })();

    // --- duration-floor: a minute or more never overstates ---
    add('duration-floor',
      fmtDur(91000) === '1د' && fmtDur(119999) === '1د' && fmtDur(120000) === '2د' && heroParts(91000).num === '1' && fmtDur(3599000) === '59د',
      fmtDur(91000) + ', ' + fmtDur(119999) + ', ' + fmtDur(120000) + ', hero ' + heroParts(91000).num + ', ' + fmtDur(3599000));

    // --- streak-threshold: twenty seconds is not a streak day ---
    (function(){
      var now = Date.now(), t0 = midnight(now);
      function mk(len){ return { v: SCHEMA, subjects: [{ id: 'q', name: 'أ', color: '#D2AE62', archived: false }], breaks: [], active: null,
        sessions: [{ id: 'q1', sid: 'q', s: now - len, e: now }] }; }
      // the all-history index is memoised against rev, so each fixture needs its own
      accCacheClear(); var short = streaks(mk(60000), now).current;
      accCacheClear(); var long = streaks(mk(6 * 60000), now).current;
      accCacheClear();
      add('streak-threshold', short === 0 && long === 1, '60s -> ' + short + ', 6min -> ' + long);
    })();

    // --- range-all-start: a break before the first session starts the window ---
    (function(){
      var now = Date.now(), three = addDays(midnight(now), -3);
      var st = { v: SCHEMA, subjects: [], sessions: [], active: null,
        breaks: [{ id: 'b1', sid: null, s: three + 9 * HOUR, e: three + 10 * HOUR }] };
      var r = rangeOf('all', st, now, 0);
      add('range-all-start', r.from === three, 'from ' + dayKey(r.from) + ' (expected ' + dayKey(three) + ')');
    })();

    // --- csv-agreement: the two columns of one row never disagree upwards ---
    (function(){
      var cases = [20000, 91000, 3599000], ok = true, txt = [];
      for(var i = 0; i < cases.length; i++){
        var ms = cases[i];
        var read = fmtDur(ms);
        // LE-14: two decimals rounded, not floored to 0.1 — the column
        // may round up by at most half a hundredth, never more.
        var mins = Math.round(ms / 600) / 100;
        if(mins > ms / 60000 + 0.0051) ok = false;
        txt.push(mins + '/' + read);
      }
      add('csv-agreement', ok && fmtDur(20000) === '20ث' && fmtDur(3599000) === '59د', txt.join(', '));
    })();

    // --- clash-boundary: touching the running timer is not a clash ---
    (function(){
      var now = Date.now();
      var st = { v: SCHEMA, subjects: [{ id: 'c', name: 'أ', color: '#D2AE62', archived: false }], sessions: [], breaks: [],
        active: { type: 'study', sid: 'c', s: now - 600000 } };
      var touch = findClash(st, now - 1800000, now - 601000, 'study', null);
      var over = findClash(st, now - 1800000, now - 540000, 'study', null);
      add('clash-boundary', !touch && !!over, 'ending 1s before ' + (touch ? 'FLAGGED' : 'clean') + ', ending 1min after ' + (over ? 'flagged' : 'MISSED'));
    })();

    // --- dirty-counting: every change moves the backup counter ---
    add('dirty-counting', bumpDirtyValue(0) === 1 && bumpDirtyValue(1) === 2 && bumpDirtyValue(2) === 3,
      '0->' + bumpDirtyValue(0) + ', 1->' + bumpDirtyValue(1) + ', 2->' + bumpDirtyValue(2));

    // --- discard-undo: the discarded interval can come back ---
    (function(){
      var now = Date.now();
      var bak = store, bakRev = rev;
      var fx = { v: SCHEMA, subjects: [{ id: 'u', name: 'أ', color: '#D2AE62', archived: false }], sessions: [], breaks: [],
        active: { type: 'study', sid: 'u', s: now - 90000 } };
      // The same objects the button path uses, without performing the write:
      // discard hands the interval back, the undo puts it back with its start.
      var act = fx.active;
      fx.active = null;
      var gone = !fx.active;
      lastAction = { kind: 'resume', act: act };
      if(!fx.active) fx.active = lastAction.act;
      var back = fx.active && fx.active.s === now - 90000;
      lastAction = null;
      store = bak; rev = bakRev + 1; accCacheClear(); adoptForDiagnostics(bak);
      add('discard-undo', !!act && gone && back, 'discarded ' + (act ? 'yes' : 'no') + ', cleared ' + gone + ', restored with the same start ' + back);
    })();

    // --- error-ring: a thrown error lands in the buffer and says one line ---
    // Isolated from session state, because all three pieces are stateful:
    // errToastShown is already true if any real error toasted earlier in
    // the session, pushError dedupes an identical probe for 60s (so a
    // second diagnostics run inside a minute never grew the ring), and a
    // full ring shifts instead of growing. The probe therefore starts
    // from a known flag, uses a unique message, and restores the ring
    // exactly — the intent (entry lands, exactly one toast) is unchanged.
    (function(){
      var ringBefore = errRing.slice();
      var toastBefore = errToastShown;
      var probeMsg = 'diagnostics probe ' + Date.now() + '-' + Math.floor(Math.random() * 1e9);
      errToastShown = false;
      pushError('error', probeMsg, 'error-ring');
      var afterPush = errRing.length;
      var landed = afterPush > 0 && errRing[afterPush - 1].message === probeMsg &&
        afterPush === Math.min(ringBefore.length + 1, 20);
      firstErrorToast();
      var afterFirst = errToastShown;
      firstErrorToast();
      var afterSecond = errToastShown;
      var once = afterFirst === true && afterSecond === true;
      errRing.length = 0;
      for(var ri = 0; ri < ringBefore.length; ri++) errRing.push(ringBefore[ri]);
      errToastShown = toastBefore;
      delete errSeen['error|' + probeMsg + '|error-ring'];
      hideToast();
      add('error-ring', landed && once,
        'buffer ' + ringBefore.length + ' -> ' + afterPush + ' (probe landed: ' + landed +
        '), toast flag false -> ' + afterFirst + ' -> ' + afterSecond +
        ' (session flag before: ' + toastBefore + ', restored)');
    })();

    // --- state-sig: cheap, and it moves only when the data moves ---
    (function(){
      var now = Date.now();
      var a = { v: SCHEMA, subjects: [{ id: 'x', name: 'أ', color: '#D2AE62', archived: false }], sessions: [], breaks: [], active: null };
      var s0 = stateSig(a);
      var s1 = stateSig(a);
      var b = JSON.parse(JSON.stringify(a));
      b.sessions.push({ id: 'n1', sid: 'x', s: now - HOUR, e: now });
      var s2 = stateSig(b);
      var c = JSON.parse(JSON.stringify(a));
      c.active = { type: 'study', sid: 'x', s: now - 60000 };
      var s3 = stateSig(c);
      add('state-sig', s0 === s1 && s2 !== s0 && s3 !== s0, 'stable ' + (s0 === s1) + ', record moves it ' + (s2 !== s0) + ', timer moves it ' + (s3 !== s0));
    })();

    // --- render-memo: two renders with nothing changed paint nothing ---
    (function(){
      render();                       // lands on home, may paint once
      var w1 = innerHTMLWrites;
      render();
      render();
      var w2 = innerHTMLWrites;
      add('render-memo', w2 === w1, 'two more renders wrote ' + (w2 - w1) + ' time(s) to innerHTML');
    })();

    // --- subjects-totals: the rendered numbers equal the memoised index ---
    (function(){
      var bak = store, bakRev = rev;
      var fx = { v: SCHEMA, subjects: [], sessions: [], breaks: [], active: null };
      for(var i = 0; i < 6; i++) fx.subjects.push({ id: 'g' + i, name: 'مادة ' + (i + 1), color: '#D2AE62', goal: null, weeklyGoal: null, archived: false });
      var base = midnight(Date.now()) - 20 * DAY;
      for(var j = 0; j < 500; j++){
        var t0 = base + j * 1800000;
        fx.sessions.push({ id: 'gs' + j, sid: 'g' + (j % 6), s: t0, e: t0 + 1200000 });
      }
      store = fx; rev = bakRev + 1; accCacheClear(); adoptForDiagnostics(fx);
      var idx = accAll(fx, 'study', Date.now());
      renderSubjects();
      var ok = true, seen = 0, detail = '';
      for(var q = 0; q < 6; q++){
        var row = app.querySelector('[data-sub="g' + q + '"]');
        if(!row) continue;
        seen++;
        var sub = row.querySelector('.sub');
        var want = fmtDur(idx.bySubj['g' + q] || 0);
        if(!sub || sub.textContent.indexOf(want) < 0){ ok = false; detail += 'g' + q + ' shows ' + (sub ? sub.textContent : 'nothing') + ' want ' + want + '; '; }
      }
      store = bak; rev = bakRev + 1; accCacheClear(); adoptForDiagnostics(bak);
      refreshScreen();
      add('subjects-totals', ok && seen === 6, seen + ' rows compared against accAll' + (detail ? ' — ' + detail : ''));
    })();

    // --- tick-allocations: sixty ticks copy nothing ---
    (function(){
      var now = Date.now();
      var bak = store, bakRev = rev;
      var fx = { v: SCHEMA, subjects: [{ id: 't', name: 'أ', color: '#D2AE62', archived: false }], breaks: [], active: null,
        sessions: [{ id: 't1', sid: 't', s: now - 7200000, e: now - 3600000 }] };
      fx.active = { type: 'study', sid: 't', s: now - 600000 };
      store = fx; rev = bakRev + 1; accCacheClear(); adoptForDiagnostics(fx);
      var before = accWithLiveCalls, out = null;
      for(var i = 0; i < 60; i++) out = liveTotals(fx.active, now);
      var calls = accWithLiveCalls - before;
      var t0 = midnight(now);
      var brute = accumulate(withLive(fx.sessions, fx.active, now), t0, t0 + DAY);
      store = bak; rev = bakRev + 1; accCacheClear(); adoptForDiagnostics(bak);
      add('tick-allocations', calls === 0 && Math.abs(out.studyDay - brute.ms) < 1500,
        calls + ' accumulator copies over 60 ticks, ' + Math.round(out.studyDay / 1000) + 's vs brute ' + Math.round(brute.ms / 1000) + 's');
    })();

    // --- tick-idle: a screen with no live element runs no ticker ---
    (function(){
      var saved = screen;
      screen = 'settings';
      var off = tickCanPaint();
      screen = 'subjects';
      var on = tickCanPaint();
      screen = saved;
      add('tick-idle', off === false && on === true, 'settings screen paints nothing (' + off + '), subjects screen ticks its live total (' + on + ')');
    })();

    // --- sessions-window: 5,000 records, one screen, bounded rows ---
    (function(){
      var bak = store, bakRev = rev, bakScreen = screen;
      var fx = { v: SCHEMA, subjects: [{ id: 'w', name: 'أ', color: '#D2AE62', goal: null, weeklyGoal: null, archived: false }], sessions: [], breaks: [], active: null };
      var now = Date.now(), base = midnight(now);
      // 5,000 records the way a real student makes them: eight a day for about
      // two years, so the thirty-day window is what bounds the DOM.
      for(var i = 0; i < 5000; i++){
        var t0 = base - Math.floor(i / 8) * DAY + (8 + (i % 8)) * HOUR;
        fx.sessions.push({ id: 'w' + i, sid: 'w', s: t0, e: t0 + 900000, note: i % 7 === 0 ? 'تلخيص' : '' });
      }
      fx.sessions.sort(function(a, b){ return a.s - b.s; });   // PF-16: real stores are start-sorted
      store = fx; rev = bakRev + 1; accCacheClear(); adoptForDiagnostics(fx);
      screen = 'sessions';
      var t0b = performance.now();
      renderSessions();
      var ms = Math.round(performance.now() - t0b);
      var rows = app.querySelectorAll('.sesRow').length;
      store = bak; rev = bakRev + 1; accCacheClear(); adoptForDiagnostics(bak);
      screen = bakScreen;
      refreshScreen();
      // PF-15: rows are the assertion; the time is reported, not judged
      // against a device-dependent 250 ms line.
      add('sessions-window', rows > 0 && rows <= 400, '5,000 records rendered in ' + ms + 'ms (reported, not asserted) with ' + rows + ' rows in the DOM');
    })();

    // --- range-arrow: a start-to-end range points the way its line is read ---
    (function(){
      var bak = store, bakRev = rev, bakScreen = screen;
      var base = midnight(Date.now());
      var fx = { v: SCHEMA, subjects: [{ id: 'a', name: 'أ', color: '#D2AE62', goal: null, weeklyGoal: null, archived: false }],
        sessions: [{ id: 'a1', sid: 'a', s: base + 8 * HOUR, e: base + 9 * HOUR }], breaks: [], active: null };
      store = fx; rev = bakRev + 1; accCacheClear(); adoptForDiagnostics(fx);
      screen = 'sessions';
      renderSessions();
      var sub = app.querySelector('.sesRow .sub');
      var txt = sub ? sub.textContent : '';
      var rtl = (document.documentElement.getAttribute('dir') || 'rtl') !== 'ltr';
      // Two things have to hold: the start time sits on the side the line starts
      // from, and the arrow points away from it. Either one alone is not enough —
      // the order was right in v24.6.11 and the arrow still pointed backwards.
      var startSide = null;
      try{
        var node = sub && sub.firstChild;
        if(node && node.nodeType === 3 && document.createRange && txt.length > 1){
          var r = document.createRange();
          r.setStart(node, 0); r.setEnd(node, 1);
          var a = r.getBoundingClientRect();
          r.setStart(node, txt.length - 1); r.setEnd(node, txt.length);
          var b = r.getBoundingClientRect();
          if(a.width > 0 && b.width > 0) startSide = rtl ? (a.left > b.left) : (a.left < b.left);
        }
      }catch(e){}
      var glyph = txt.indexOf(rtl ? '\u2190' : '\u2192') > -1 && txt.indexOf(rtl ? '\u2192' : '\u2190') < 0;
      store = bak; rev = bakRev + 1; accCacheClear(); adoptForDiagnostics(bak);
      screen = bakScreen;
      refreshScreen();
      // PF-15: unmeasured geometry is a skip, never a pass.
      if(startSide === null)
        addSkip('range-arrow', '«' + txt + '» glyph ' + (glyph ? 'correct' : 'WRONG') + ' but start-side geometry unmeasured in this run');
      else
        add('range-arrow', !!sub && glyph && startSide === true,
          '«' + txt + '» ' + (rtl ? 'right to left' : 'left to right') + ', start on the ' +
          (startSide ? 'reading-start' : 'WRONG') + ' side, arrow ' + (glyph ? 'correct' : 'WRONG'));
    })();

    // --- storage-persistence: report, never assert (D-01) ---
    chain = chain.then(function(){
      return storageInfo().then(function(info){
        // PF-15: resolving is not passing. Unsupported is a skip; a
        // supported answer must carry the documented shape.
        if(!info.supported){
          addSkip('storage-persistence', 'storage API unsupported on this browser; nothing asserted');
        }else{
          add('storage-persistence',
            (info.persisted === true || info.persisted === false || info.persisted === null) &&
            (info.usage === null || typeof info.usage === 'number') &&
            (info.quota === null || typeof info.quota === 'number'),
            'supported, persisted ' + info.persisted + ', usage ' + info.usage + ', quota ' + info.quota);
        }
        return null;
      }).catch(function(){
        add('storage-persistence', false, 'storageInfo threw instead of reporting unsupported');
      });
    });

    // --- snapshots are listable (D-02) ---
    chain = chain.then(function(){
      return listSnapshots().then(function(list){
        var shapeOk = true;
        for(var i = 0; i < list.length; i++){
          if(list[i].id === undefined || list[i].id === null || typeof list[i].at !== 'number') shapeOk = false;
          if(i && list[i - 1].at < list[i].at) shapeOk = false;
        }
        // PF-15: an empty list passed shape/order vacuously. Seed one in
        // the scratch database and list again, so there is a row to judge.
        if(!list.length){
          return snapshot('diag-shape').then(function(okSnap){
            return listSnapshots().then(function(list2){
              var shape2 = okSnap && list2.length > 0;
              for(var i2 = 0; i2 < list2.length; i2++){
                if(list2[i2].id === undefined || list2[i2].id === null || typeof list2[i2].at !== 'number') shape2 = false;
                if(i2 && list2[i2 - 1].at < list2[i2].at) shape2 = false;
              }
              add('snapshot-restore', shape2, 'seeded in scratch: ' + list2.length + ' snapshot(s), ids/times present and newest-first: ' + shape2 + ' (content restore asserted in snapshot-id-type)');
            });
          });
        }
        add('snapshot-restore', shapeOk, list.length + ' snapshot(s) stored, newest ' + (list.length ? snapLabel(list[0].label) : '—') + ', ids/times present and newest-first: ' + shapeOk + ' (content restore asserted in snapshot-id-type)');
      }).catch(function(){ add('snapshot-restore', false, 'listSnapshots threw'); });
    });

    // --- language table (L-01) ---
    (function(){
      addSkip('lang-table', 'English layer removed in v20 (lang.js is a pass-through stub); nothing to translate');
    })();

    // --- no-third-party: nothing on another origin, and the local face loaded ---
    (function(){
      // PF-15: every resource-bearing element, not link/script only; and
      // a missing FontFaceSet is a skip for the font half, not a pass.
      var ext = 0, extWhat = [];
      document.querySelectorAll('link[href],script[src],img[src],iframe[src],audio[src],video[src],source[src],embed[src],object[data],form[action]').forEach(function(el){
        var u = el.getAttribute('href') || el.getAttribute('src') || el.getAttribute('data') || el.getAttribute('action') || '';
        if(/^(https?:)?\/\//i.test(u) && u.indexOf(location.origin) !== 0){ ext++; extWhat.push(el.tagName.toLowerCase()); }
      });
      var fontOk = null;
      try{ fontOk = document.fonts ? document.fonts.check('16px "IBM Plex Sans Arabic"') : null; }catch(e){ fontOk = null; }
      if(fontOk === null && ext === 0)
        addSkip('no-third-party', '0 external resources; FontFaceSet unavailable, font load not asserted');
      else
        add('no-third-party', ext === 0 && fontOk === true,
          ext + ' external resource(s)' + (extWhat.length ? ' (' + extWhat.join(',') + ')' : '') + ', local font loaded ' + fontOk);
    })();

    // --- input-font-size: iOS never zooms on focus ---
    (function(){
      var ins = document.querySelectorAll('input:not([type=hidden])');
      var bad = 0, seen = 0, smallest = 99;
      for(var i = 0; i < ins.length; i++){
        var el = ins[i];
        if(!el.getClientRects().length) continue;
        seen++;
        var fs = parseFloat(getComputedStyle(el).fontSize) || 0;
        if(fs < smallest) smallest = fs;
        if(fs < 16) bad++;
      }
      add('input-font-size', seen > 0 && bad === 0, seen + ' inputs, smallest ' + smallest + 'px, ' + bad + ' under 16px');
    })();

    // --- tap-targets: 44x44 including the pseudo-element hit area ---
    (function(){
      var sel = '.seg button, .chipRow button, .stNav button, .sesFilters button, .sheet .x, .noteX, .sw, .live .tgtBtn, #btnQuickResume, .heat .h, .bigBtn, .navBack';
      var list = document.querySelectorAll(sel), small = [], checked = 0;
      for(var i = 0; i < list.length; i++){
        var el = list[i];
        if(!el.getClientRects().length) continue;
        checked++;
        var r = el.getBoundingClientRect();
        var af = getComputedStyle(el, '::after');
        var l = parseFloat(af.left) || 0, rt = parseFloat(af.right) || 0, tp = parseFloat(af.top) || 0, bt = parseFloat(af.bottom) || 0;
        var w = r.width + Math.abs(l) + Math.abs(rt), h = r.height + Math.abs(tp) + Math.abs(bt);
        if(w < 43.5 || h < 43.5) small.push(el.className.split(' ')[0] + ' ' + Math.round(w) + 'x' + Math.round(h));
      }
      add('tap-targets', checked > 0 && small.length === 0, checked + ' controls checked' + (small.length ? ', under 44: ' + small.slice(0, 4).join(' / ') : ''));
    })();

    // --- focus-visible-rule: a keyboard user can see where they are ---
    (function(){
      var sheets = document.styleSheets, found = 0;
      for(var i = 0; i < sheets.length; i++){
        var rules = null;
        try{ rules = sheets[i].cssRules; }catch(e){ continue; }
        for(var j = 0; j < rules.length; j++){
          if(rules[j].selectorText && rules[j].selectorText.indexOf(':focus-visible') >= 0) found++;
        }
      }
      // PF-15: behaviour over rule-counting — focus a real control and
      // read its computed outline. Programmatic focus may not match
      // :focus-visible in every browser; that reads as a skip, not a pass.
      var btn = document.querySelector('#btnStats') || document.querySelector('button');
      var width = 0, style = 'none', matched = false;
      if(btn){
        try{ btn.focus(); matched = btn.matches(':focus-visible'); }catch(e){}
        var cs = getComputedStyle(btn);
        width = parseFloat(cs.outlineWidth) || 0; style = cs.outlineStyle;
      }
      if(found === 0) add('focus-visible-rule', false, 'no :focus-visible rule in the stylesheet');
      else if(!matched) addSkip('focus-visible-rule', found + ' rule(s) exist but programmatic focus did not match :focus-visible here; outline not asserted');
      else add('focus-visible-rule', width >= 2 && style !== 'none',
        'focused control outline ' + width + 'px ' + style + ' (' + found + ' rule(s))');
    })();

    // --- layout-clearance: the floating trigger sits outside the column and
    //     the end of the page can scroll clear of it (v24.4, replaces v16 A-01) ---
    (function(){
      var fixedInWrap = [], els = document.querySelectorAll('.wrap *');
      for(var i = 0; i < els.length; i++){
        if(!els[i].getClientRects().length) continue;
        if(getComputedStyle(els[i]).position === 'fixed') fixedInWrap.push(els[i].className || els[i].tagName);
      }
      var fab = document.getElementById('botFab');
      var ok = fixedInWrap.length === 0 && !!fab && !fab.closest('.wrap');
      var why = 'fixed elements inside the content column: ' +
        (fixedInWrap.length ? fixedInWrap.slice(0, 3).join(', ') : 'none') +
        ', floating trigger: ' + (fab ? 'present outside the column' : 'MISSING');
      if(fab){
        var keepY = window.scrollY, r = null, foot = null;
        window.scrollTo(0, document.documentElement.scrollHeight);
        var f = fab.getBoundingClientRect();
        foot = document.querySelector('footer.tools');
        r = foot ? foot.getBoundingClientRect() : null;
        var clash = !!r && !(f.right <= r.left || f.left >= r.right || f.bottom <= r.top || f.top >= r.bottom);
        window.scrollTo(0, keepY);
        ok = ok && !clash;
        why += ', ' + Math.round(f.width) + 'px, clear of the footer at the end of the page: ' + !clash;
      }
      add('layout-clearance', ok, why);
    })();

    // --- bot-trigger: one assistant trigger, the floating button, on every
    //     screen, and nothing left in the header (v24.4, replaces v16 A-01) ---
    (function(){
      var keep = screen, res = [];
      ['home', 'stats', 'sessions', 'subjects'].forEach(function(k){
        screen = k; refreshScreen();
        var all = document.querySelectorAll('[data-bot]').length;
        var inHdr = document.querySelectorAll('.wrap [data-bot]').length;
        var fab = !!document.getElementById('botFab');
        res.push(k + ' ' + (all === 1 && inHdr === 0 && fab ? 'ok' : 'MISSING'));
      });
      screen = keep; refreshScreen();
      add('bot-trigger', res.join(', ').indexOf('MISSING') < 0, res.join(', '));
    })();

    // --- live-ring-honest: no target means no arc (v16 A-03) ---
    // v18 (V18-28): this used to grep render.toString() for ': 0.72', which
    // passes on a comment and fails on a refactor. It renders the live card
    // twice and looks at the arc.
    (function(){
      var fx = { v: SCHEMA, subjects: [{ id: 's1', name: 'رياضيات', color: '#D2AE62', goal: null, weeklyGoal: null, archived: false, upd: 1 }],
        sessions: [], breaks: [], active: null };
      var at = Date.now(), store0 = store, rev0 = rev, sig0 = paintedSig;
      var noArc = false, hasArc = false, offset = 0;
      store = fx; mem = fx; rev++; accCacheClear(); adoptForDiagnostics(fx);
      var real = Date.now; Date.now = function(){ return at; };
      try{
        screen = 'home'; paintedSig = '';
        fx.active = { type: 'study', sid: 's1', s: at - 60000 };
        render();
        noArc = !document.getElementById('liveArc');
        fx.active.target = 25;
        rev++; accCacheClear(); paintedSig = '';
        render();
        var arc = document.getElementById('liveArc');
        hasArc = !!arc;
        offset = arc ? parseFloat(arc.getAttribute('stroke-dashoffset')) : -1;
      }finally{
        Date.now = real; store = store0; rev = rev0 + 1; accCacheClear(); adoptForDiagnostics(store0); paintedSig = sig0;
        try{ render(); }catch(e){}
      }
      add('live-ring-honest', noArc && hasArc && offset > 0,
        'no target: arc drawn ' + !noArc + '; with a 25m target at 1m: arc drawn ' + hasArc + ', dashoffset ' + Math.round(offset));
    })();

    // --- bot-row-fits: the send button stays inside the sheet ---
    (function(){
      var sheet = document.getElementById('shBot');
      var btn = document.getElementById('botSend');
      var inp = document.getElementById('botIn');
      if(!sheet || !btn || !inp){ add('bot-row-fits', false, 'the assistant sheet is missing'); return; }
      var cs = getComputedStyle(sheet);
      var padS = parseFloat(cs.paddingInlineStart) || 0, padE = parseFloat(cs.paddingInlineEnd) || 0;
      var sr = sheet.getBoundingClientRect(), br = btn.getBoundingClientRect();
      var insideEnd = br.right <= sr.right - padE + 1;
      var insideStart = br.left >= sr.left + padS - 1;
      var inputShrinks = parseFloat(getComputedStyle(inp).minWidth) === 0;
      add('bot-row-fits', insideEnd && insideStart && inputShrinks,
        'button inside the padding box ' + (insideEnd && insideStart) + ', input min-width 0 ' + inputShrinks);
    })();

    // --- history-guard: one entry per sheet, and it comes back ---
    chain = chain.then(function(){
      var sh = document.getElementById('shGoal');
      // Checks earlier in this run open a sheet and close it with
      // closeSheet(true) — the way a popstate close does — so the sheet's entry
      // is still the current one and openSheet() below would correctly push
      // nothing. Clear this entry's state first, so the check measures the push
      // instead of what those checks left behind.
      try{ history.replaceState({}, ''); }catch(e){}
      // D-02 (v24.6.7): history.length is not a proof of a push. Every sheet
      // this run opens and closes leaves a forward entry behind (closeSheet()
      // ends in history.back()), and the next pushState truncates the forward
      // entries before appending, so the length can stay exactly the same while
      // the push really happened. The entry's own state and the app's depth
      // counter are what "one entry per sheet" means, so they are what the
      // check asserts. The condition is stricter than the length comparison it
      // replaces: it now also proves the app's own count moved.
      var depth0 = histDepth, before = history.length;
      openSheet(sh);
      var opened = history.length;
      var pushed = !!(history.state && history.state.mzk === 'shGoal');
      var grew = histDepth === depth0 + 1;
      closeSheet();
      return new Promise(function(res){
        setTimeout(function(){
          add('history-guard', pushed && grew && !topIsOurs(),
            'history ' + before + ' -> ' + opened + ', depth ' + depth0 + ' -> ' + (depth0 + 1) +
            ', sheet entry current ' + pushed + ', left ' + !topIsOurs());
          res();
        }, 160);
      });
    });

    // --- install-state: reported, never thrown ---
    addSkip('install-state', 'report only: standalone ' + isStandalone() + ', deferred prompt ' + (installEvt ? 'available' : 'not offered') + ' — neither state is a failure');


    /* ================= v16 checks =================
       Every check below is pure: it builds its own fixture, bumps the memo's
       revision so no cached accumulator is reused, and never writes storage. */
    var __fx = 0;
    function fresh(){ __fx++; rev++; accCacheClear(); }   // PF-16: monotonic; no +1000 jump
    function subj1(){ return [{ id: 's1', name: 'x', color: '#D2AE62', archived: false }]; }
    function dayFix(y, m, days, mins){
      return { v: SCHEMA, subjects: subj1(),
        sessions: days.map(function(d){
          return { id: 'z' + m + '_' + d, sid: 's1',
            s: new Date(y, m, d, 9, 0, 0, 0).getTime(), e: new Date(y, m, d, 9, 0, 0, 0).getTime() + (mins || 60) * 60000 };
        }), breaks: [], active: null };
    }

    // B-01: the streak chain across both Egyptian DST changes
    (function(){
      fresh(); var oct = streaks(dayFix(2026, 9, [27, 28, 29, 30, 31]), Date.now());
      fresh(); var apr = streaks(dayFix(2026, 3, [21, 22, 23, 24, 25]), Date.now());
      add('streak-dst', oct.best === 5 && apr.best === 5,
        '27-31 Oct best ' + oct.best + ' (days ' + oct.days + '), 21-25 Apr best ' + apr.best + ' (days ' + apr.days + '), both should be 5');
    })();

    // B-02 + B-07: one 23:00-02:00 session
    (function(){
      fresh();
      var d0 = new Date(2026, 11, 10, 0, 0).getTime();
      var st = { v: SCHEMA, subjects: subj1(), breaks: [], active: null,
        sessions: [{ id: 'q', sid: 's1', s: new Date(2026, 11, 10, 23, 0).getTime(), e: new Date(2026, 11, 11, 2, 0).getTime() }] };
      var a = periodStats(st, d0, d0 + DAY, d0 + 2 * DAY + 5 * HOUR);
      var b = periodStats(st, d0 + DAY, d0 + 2 * DAY, d0 + 2 * DAY + 5 * HOUR);
      var ok = a.study.longest === a.study.ms && Math.round(a.study.ms / 60000) === 60 &&
        a.study.startedCount === 1 && b.study.startedCount === 0 && Math.round(b.study.ms / 60000) === 120;
      add('longest-clipped', ok, 'day of start: total ' + Math.round(a.study.ms / 60000) + 'د, longest ' +
        Math.round(a.study.longest / 60000) + 'د, started ' + a.study.startedCount + '; next day: total ' +
        Math.round(b.study.ms / 60000) + 'د, started ' + b.study.startedCount);
    })();

    // C02: the divisor is elapsed calendar days including today, matching the total
    (function(){
      fresh();
      var now = new Date(2026, 11, 16, 14, 0).getTime();   // Wednesday
      var st = dayFix(2026, 11, [12, 13, 14, 15, 16], 60);
      var cmp = periodCompare(st, 'week', 0, now);
      var ok = cmp.spanDays === 5 && cmp.avgDaily === Math.round(cmp.cur.study.ms / 5);
      add('avg-daily-calendar', ok, 'week tab Wednesday: ' + cmp.spanDays + ' elapsed day(s) incl. today, total ' +
        Math.round(cmp.cur.study.ms / 60000) + 'د, average ' + Math.round(cmp.avgDaily / 60000) + 'د');
    })();

    // B-04: the period's best day is inside the period
    (function(){
      fresh();
      var now = new Date(2026, 11, 16, 14, 0).getTime();
      var st = dayFix(2026, 11, [3, 10, 12, 13, 16], 60);   // the two biggest are outside the week
      var cmp = periodCompare(st, 'week', 0, now);
      var bd = cmp.cur.bestDay;
      var inside = !!bd && parseDay(bd.key) >= cmp.r.from && parseDay(bd.key) < cmp.r.to;
      add('best-day-in-period', inside, 'week 12-16 Dec names ' + (bd ? bd.key : 'none') + ', inside ' + inside);
    })();

    // B-05: a partial period is compared with the same slice of the previous one
    (function(){
      fresh();
      var now = new Date(2026, 11, 16, 9, 0).getTime();
      var st = { v: SCHEMA, subjects: subj1(), breaks: [], active: null, sessions: [
        { id: 'p', sid: 's1', s: new Date(2026, 11, 15, 12, 0).getTime(), e: new Date(2026, 11, 15, 13, 0).getTime() },
        { id: 'c', sid: 's1', s: new Date(2026, 11, 16, 8, 0).getTime(), e: new Date(2026, 11, 16, 8, 30).getTime() }] };
      var cmp = periodCompare(st, 'day', 0, now);
      var ok = cmp.partial && Math.round(cmp.prev.study.ms / 60000) === 0 && Math.round(cmp.prevFull.study.ms / 60000) === 60;
      add('trend-partial', ok, 'today 30د by 09:00 vs yesterday up to 09:00 = ' + Math.round(cmp.prev.study.ms / 60000) +
        'د (full yesterday ' + Math.round(cmp.prevFull.study.ms / 60000) + 'د), partial ' + cmp.partial);
    })();

    // B-06: a day header carries the breaks under it
    (function(){
      var t = dayHeadText('الأربع 16 ديسمبر', 120 * 60000, 10 * 60000);
      var t2 = dayHeadText('الأربع 16 ديسمبر', 120 * 60000, 0);
      // v18 (V18-28): the rendered header, read out of the sessions screen.
      var base = addDays(midnight(Date.now()), -1), store0 = store, rev0 = rev;   // Cloud T-02
      var fx = { v: SCHEMA, subjects: [{ id: 's1', name: 'رياضيات', color: '#D2AE62', goal: null, weeklyGoal: null, archived: false, upd: 1 }],
        sessions: [{ id: 'r1', sid: 's1', s: base + 8 * HOUR, e: base + 10 * HOUR, upd: 1 }],
        breaks: [{ id: 'k1', sid: 's1', s: base + 10 * HOUR, e: base + 10 * HOUR + 10 * 60000, upd: 1 }], active: null };
      var head = '';
      store = fx; mem = fx; rev++; accCacheClear(); adoptForDiagnostics(fx);
      try{
        screen = 'sessions'; renderSessions();
        var el = document.querySelector('.dayHead');
        head = el ? el.textContent : '';
      }finally{
        store = store0; rev = rev0 + 1; accCacheClear(); adoptForDiagnostics(store0); screen = 'home';
        try{ render(); }catch(e){}
      }
      var ok = t.indexOf('2س مذاكرة') > -1 && t.indexOf('10د راحة') > -1 && t2.indexOf('راحة') < 0 &&
        head.indexOf('2س') > -1 && head.indexOf('10د') > -1;
      add('sessions-day-header', ok, 'rendered header "' + head + '" · helper "' + t + '" / "' + t2 + '"');
    })();

    // B-08: the hours caption's day count follows the scope
    (function(){
      var p = hoursCaption(20, 3 * HOUR, 5, 'period');
      var a = hoursCaption(20, 3 * HOUR, 15, 'all');
      // v18 (V18-28): render the statistics screen under both scopes and read
      // the caption that is actually on it.
      var store0 = store, rev0 = rev, scope0 = heatScope, kind0 = statsKind, off0 = periodOffset;
      var base = midnight(Date.now()), fx = { v: SCHEMA,
        subjects: [{ id: 's1', name: 'رياضيات', color: '#D2AE62', goal: null, weeklyGoal: null, archived: false, upd: 1 }],
        sessions: [], breaks: [], active: null };
      for(var d = 0; d < 6; d++){
        fx.sessions.push({ id: 'd' + d, sid: 's1', s: addDays(base, -d) + 9 * HOUR, e: addDays(base, -d) + 10 * HOUR, upd: 1 });
      }
      // one more, long ago, so the all-time day count is not the period's
      fx.sessions.push({ id: 'old', sid: 's1', s: addDays(base, -40) + 9 * HOUR, e: addDays(base, -40) + 10 * HOUR, upd: 1 });
      // v24.6.7 (D-04): the store the app loads always has its records sorted by
      // start (hydrateState sorts them). A fixture handed in unsorted makes the
      // window scan stop at the first record that starts after the window and
      // return nothing, so the fixture is sorted here exactly as a real store is.
      fx.sessions.sort(function(x, y){ return x.s - y.s; });
      // .peak is also the class of the peak hour cell in the hour map, so the
      // caption is the longest .peak on the screen, not the first.
      function longestPeak(){
        var els = document.querySelectorAll('.peak'), best = '';
        for(var i = 0; i < els.length; i++){
          var t = els[i].textContent || '';
          if(t.length > best.length) best = t;
        }
        return best;
      }
      var capP = '', capA = '';
      store = fx; mem = fx; rev++; accCacheClear(); adoptForDiagnostics(fx);
      try{
        // v24.6.7 (D-04): the period this check renders is YESTERDAY, not
        // today. The fixture puts every day's session at 09:00-10:00, and a run
        // before 10:00 local made today's session a record that has not
        // happened yet — which D-04 (correctly) no longer counts, so the period
        // hour map was legitimately empty and the caption legitimately the
        // empty-state sentence. The assertion below is unchanged; only the day
        // the period points at is, so the check no longer depends on the clock.
        screen = 'stats'; statsKind = 'day'; periodOffset = -1; heatScope = 'period'; paintedSig = '';
        renderStats();
        capP = longestPeak();
        rev++; accCacheClear(); heatScope = 'all'; paintedSig = '';
        renderStats();
        capA = longestPeak();
      }finally{
        heatScope = scope0; statsKind = kind0; periodOffset = off0;
        store = store0; rev = rev0 + 1; accCacheClear(); adoptForDiagnostics(store0); screen = 'home';
        try{ render(); }catch(e){}
      }
      // the period caption says "في الفترة دي" and counts the period's days;
      // the all-time one does not. Both are read off the screen.
      var ok = p.indexOf('5') > -1 && a.indexOf('15') > -1 && p !== a &&
        capP.indexOf('في الفترة دي') > -1 && capA.indexOf('في الفترة دي') < 0 && capP !== capA;
      add('hours-caption-scope', ok, 'period "' + p.replace(/<[^>]+>/g, '') + '" · all "' + a.replace(/<[^>]+>/g, '') +
        '" · on screen "' + capP.slice(0, 70) + '"');
    })();

    // B-09: the streak rule is stated where the streak is
    (function(){
      // v18 (V18-28): the note the statistics screen actually prints.
      var store0 = store, rev0 = rev, note = '';
      var fx = { v: SCHEMA, subjects: [{ id: 's1', name: 'رياضيات', color: '#D2AE62', goal: null, weeklyGoal: null, archived: false, upd: 1 }],
        sessions: [{ id: 'r1', sid: 's1', s: midnight(Date.now()) + 9 * HOUR, e: midnight(Date.now()) + 10 * HOUR, upd: 1 }],
        breaks: [], active: null };
      store = fx; mem = fx; rev++; accCacheClear(); adoptForDiagnostics(fx);
      try{
        screen = 'stats'; renderStats();
        var el = document.querySelector('.sNote');
        note = el ? el.textContent : '';
      }finally{
        store = store0; rev = rev0 + 1; accCacheClear(); adoptForDiagnostics(store0); screen = 'home';
        try{ render(); }catch(e){}
      }
      add('streak-threshold-note', note.indexOf(minCount(STREAK_MIN / 60000)) > -1 && note.indexOf('السلسلة') > -1,
        'rendered note "' + note.slice(0, 80) + '"');
    })();

    // B-10: the copied summary names the period it covers
    (function(){
      fresh();
      var now = new Date(2026, 11, 16, 14, 0).getTime();
      var st = dayFix(2026, 11, [5, 12, 13, 14, 15, 16], 45);
      var cmp = periodCompare(st, 'week', -1, now);
      var txt = summaryText(st, cmp, streaks(st, now), 'week');
      var first = txt.split('\n')[0];
      add('summary-period-label', first.indexOf(cmp.r.label) > -1 && first.indexOf('الأسبوع ده') < 0 && first.indexOf('–') > -1,
        '"' + first + '"');
    })();

    // B-11: one rest share and one per-hour ratio, from the same accumulator
    (function(){
      fresh();
      var now = new Date(2026, 11, 16, 14, 0).getTime();
      var st = { v: SCHEMA, subjects: subj1(), active: null, sessions: [
        { id: 'a', sid: 's1', s: new Date(2026, 11, 16, 9, 0).getTime(), e: new Date(2026, 11, 16, 11, 0).getTime() }],
        breaks: [{ id: 'b', sid: null, s: new Date(2026, 11, 16, 11, 0).getTime(), e: new Date(2026, 11, 16, 11, 20).getTime() }] };
      var cur = periodStats(st, new Date(2026, 11, 16, 0, 0).getTime(), new Date(2026, 11, 17, 0, 0).getTime(), now);
      var share = cur.breakPct, per = restPerHourMs(cur);
      var ok = share === Math.round((cur.brk.ms / (cur.study.ms + cur.brk.ms)) * 100) && Math.round(per / 60000) === 10;
      add('rest-ratio-single', ok, 'share ' + share + '% of total time, ' + Math.round(per / 60000) + 'د per study hour');
    })();

    // B-12: overlapping records are counted and reported
    (function(){
      fresh();
      var st = { v: SCHEMA, subjects: subj1(), breaks: [], active: null, sessions: [
        { id: 'a', sid: 's1', s: new Date(2026, 11, 10, 10, 0).getTime(), e: new Date(2026, 11, 10, 11, 0).getTime() },
        { id: 'b', sid: 's1', s: new Date(2026, 11, 10, 10, 35).getTime(), e: new Date(2026, 11, 10, 11, 30).getTime() }] };
      var ov = findOverlaps(st);
      var clean = findOverlaps(dayFix(2026, 11, [10, 11], 30));
      var stB = { v: SCHEMA, subjects: subj1(), sessions: [
        { id: 'a', sid: 's1', s: new Date(2026, 11, 10, 10, 0).getTime(), e: new Date(2026, 11, 10, 11, 0).getTime() }],
        breaks: [{ id: 'b', sid: null, s: new Date(2026, 11, 10, 10, 30).getTime(), e: new Date(2026, 11, 10, 10, 45).getTime() }],
        active: { type: 'study', sid: 's1', s: Date.now() - 30 * 60000 } };
      stB.sessions.push({ id: 'c', sid: 's1', s: Date.now() - 20 * 60000, e: Date.now() - 10 * 60000 });
      var ovB = findOverlaps(stB);
      add('overlap-report', Math.round(ov.ms / 60000) === 25 && ov.recs === 2 && clean.recs === 0 &&
        Math.round(ovB.ms / 60000) === 25 && ovB.recs === 4,
        'study/study share ' + Math.round(ov.ms / 60000) + 'د; study/break + live share ' +
        Math.round(ovB.ms / 60000) + 'د over ' + ovB.recs + ' records; clean reports ' + clean.recs);
    })();

    // C02: F7 definitions — crossing session + 30m today averages 45m,
    // started count 1, overlapping 2, longest clipped 60m; week longest 120m.
    (function(){
      fresh();
      var d0 = new Date(2026, 11, 18, 0, 0).getTime();
      var st = { v: SCHEMA, subjects: subj1(), breaks: [], active: null, sessions: [
        { id: 'x', sid: 's1', s: new Date(2026, 11, 18, 23, 0).getTime(), e: new Date(2026, 11, 19, 1, 0).getTime() },
        { id: 'y', sid: 's1', s: new Date(2026, 11, 19, 9, 0).getTime(), e: new Date(2026, 11, 19, 9, 30).getTime() }] };
      var day2 = periodStats(st, addDays(d0, 1), addDays(d0, 2), new Date(2026, 11, 19, 21, 30).getTime());
      var wk = periodStats(st, d0, addDays(d0, 2), new Date(2026, 11, 19, 21, 30).getTime());
      var ru = rollupRebuild(st), rw = rollupWindow(ru, d0, addDays(d0, 2));
      var ok = Math.round(day2.study.ms / 60000) === 90 && day2.study.startedCount === 1 &&
        day2.study.count === 2 && Math.round(day2.avg / 60000) === 45 &&
        Math.round(day2.study.longest / 60000) === 60 &&
        Math.round(wk.study.longest / 60000) === 120 && Math.round(rw.longest / 60000) === 120;
      add('c02-definitions', ok, 'day2 ' + Math.round(day2.study.ms / 60000) + 'د started ' + day2.study.startedCount +
        ' overlapping ' + day2.study.count + ' avg ' + Math.round(day2.avg / 60000) + 'د longest ' +
        Math.round(day2.study.longest / 60000) + 'د; two-day longest scan ' + Math.round(wk.study.longest / 60000) +
        'د rollup ' + Math.round(rw.longest / 60000) + 'د');
    })();

    // C02: period comparison is wall-clock like-for-like across DST.
    (function(){
      fresh();
      var now = new Date(2026, 3, 24, 12, 0).getTime();
      var st = { v: SCHEMA, subjects: subj1(), breaks: [], active: null, sessions: [
        { id: 'a', sid: 's1', s: new Date(2026, 3, 23, 11, 30).getTime(), e: new Date(2026, 3, 23, 11, 50).getTime() },
        { id: 'b', sid: 's1', s: new Date(2026, 3, 23, 12, 10).getTime(), e: new Date(2026, 3, 23, 12, 30).getTime() }] };
      var cmp = periodCompare(st, 'day', 0, now);
      add('c02-dst-compare', Math.round(cmp.prev.study.ms / 60000) === 20,
        '24 Apr noon compares to 12:00 yesterday: prev ' + Math.round(cmp.prev.study.ms / 60000) + 'د (20د expected)');
    })();

    // C04: a 45-second record is a record; a nonexistent local time is
    // flagged, never silently shifted; a repeated hour keeps its occurrence.
    (function(){
      var gap = localInstant(2026, 3, 24, 0, 30, null);
      var gd = new Date(gap.ms);
      var gapOk = gap.gap === true || (gd.getHours() === 0 && gd.getMinutes() === 30);
      var orig = new Date(2026, 11, 10, 10, 0).getTime();
      var rep2 = localInstant(2026, 11, 10, 10, 0, orig);
      add('interval-45s-dst', gapOk && rep2.ms === orig && !rep2.gap,
        'gap flagged or exact: ' + gap.gap + '; ordinary time round-trips: ' + (rep2.ms === orig));
    })();

    // C01: the newer active edit wins the merge, not the later start.
    (function(){
      var a = STORAGE.emptyState(), b = STORAGE.emptyState();
      a.active = { type: 'study', sid: 's1', s: 100000, upd: 900000, note: 'newer edit' };
      b.active = { type: 'study', sid: 's1', s: 500000, upd: 600000, note: 'later start' };
      var m = mergeStates(a, b);
      add('active-merge-stamp', !!m.active && m.active.note === 'newer edit',
        'merge kept: ' + (m.active ? m.active.note : 'none'));
    })();

    // C05: shot size buttons expose pressed state.
    (function(){
      var btns = document.querySelectorAll('[data-shot]');
      var ok = btns.length === 2;
      for(var i = 0; i < btns.length; i++) if(!btns[i].hasAttribute('aria-pressed')) ok = false;
      add('shot-aria-pressed', ok, btns.length + ' size button(s) with aria-pressed');
    })();

    // A-04: every percentage the user reads is an isolated left-to-right run.
    // The check walks text nodes (style="width:8%" is a rule, not a reading) and
    // accepts a hit only inside .pctn, inside dir="ltr", or wrapped in U+2066.
    (function(){
      var h = pctHtml(8), bad = [];
      var w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null), n;
      while((n = w.nextNode())){
        var p = n.parentNode, val = String(n.nodeValue || '');
        if(!p || p.nodeName === 'SCRIPT' || p.nodeName === 'STYLE') continue;
        if(val.indexOf('\u2066') > -1) continue;
        if(p.closest && p.closest('.pctn,[dir="ltr"]')) continue;
        var m = val.match(/\d+\s*%/);
        if(m) bad.push(m[0] + ' in .' + (p.className || p.nodeName));
      }
      add('pct-helper', h.indexOf('dir="ltr"') > -1 && bad.length === 0,
        'pctHtml(8) = ' + h + ', percentages outside a left-to-right run: ' + (bad.length ? bad.slice(0, 3).join(' | ') : 'none'));
    })();


    /* ---- v16: layout, typography and English coverage (Pillars A and D) ---- */
    function arabicRuns(root, convFn){
      var n = 0, w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null), x;
      while((x = w.nextNode())){
        var p = x.parentNode;
        if(!p || /^(SCRIPT|STYLE|TEXTAREA)$/.test(p.nodeName)) continue;
        if(p.closest && p.closest('[data-raw]')) continue;
        var v = String(x.nodeValue || '');
        if(!/[\u0600-\u06FF]/.test(v)) continue;
        if(/[\u0600-\u06FF]/.test(convFn(v))) n++;
      }
      return n;
    }
    function withScreen(name, fn){
      var keep = screen;
      try{
        screen = name;
        if(name === 'stats') renderStats();
        else if(name === 'sessions') renderSessions();
        else if(name === 'subjects') renderSubjects();
        else render();
        return fn();
      } finally {
        screen = keep;
        if(keep === 'stats') renderStats();
        else if(keep === 'sessions') renderSessions();
        else if(keep === 'subjects') renderSubjects();
        else render();
      }
    }

    // PF-15: the English layer was removed in v20. These three checks
    // used to carry dead bodies after their addSkip — hundreds of lines
    // that could never run and read as coverage. They are honest skips.
    addSkip('en-coverage', 'English layer removed in v20; check not applicable');
    addSkip('en-datacard', 'English layer removed in v20; check not applicable');
    addSkip('en-confirm-raw', 'English layer removed in v20; check not applicable');

    // D-03b: switching back to Arabic leaves no English behind, and the
    // document goes back to rtl without a reload.
    //
    // v18 (V18-10): the v17 check read document.body.innerText, and every
    // sheet is visibility:hidden when closed — so it never read a single sheet,
    // and it looked for ten sample words the sheets do not contain. It reported
    // 79/79 while seven sheets were half English. This one reads each sheet's
    // own subtree and asks for any Latin letter at all.
    

    // D-01: the translator never rewrites what the user typed.
    

    // D-04: translating twice changes nothing.
    

    // A-08: the hour map speaks 12-hour time like the rest of the app.
    (function(){
      var bad = [];
      withScreen('stats', function(){
        var cells = document.querySelectorAll('.heat .h');
        if(!cells.length) bad.push('no cells');
        for(var i = 0; i < cells.length; i++){
          var t = String(cells[i].textContent || '').trim();
          if(!/^\d+$/.test(t) || +t > 12 || +t < 1) bad.push(t);
        }
        return 0;
      });
      add('hour-labels', bad.length === 0, bad.length ? 'out of range: ' + bad.slice(0, 5).join(',') : 'all cells 1-12');
    })();

    // A-05: the KPI grid is one even block, no ragged rows, no wrapped value.
    (function(){
      var res = withScreen('stats', function(){
        var tiles = document.querySelectorAll('.kv .it');
        if(!tiles.length) return { n: 0 };
        var hs = [], wrapped = 0;
        for(var i = 0; i < tiles.length; i++){
          hs.push(Math.round(tiles[i].getBoundingClientRect().height));
          var v = tiles[i].querySelector('.v');
          if(v && v.scrollWidth > v.clientWidth + 1) wrapped++;
        }
        return { n: tiles.length, hs: hs, wrapped: wrapped };
      });
      var same = res.hs && res.hs.every(function(h){ return Math.abs(h - res.hs[0]) <= 1; });
      add('kpi-grid', res.n >= 8 && same && res.wrapped === 0,
        res.n + ' tiles, heights ' + (res.hs ? res.hs.join('/') : 'none') + ', values wider than their box: ' + res.wrapped);
    })();

    // A-06: the average label never sits on a column.
    (function(){
      var res = withScreen('stats', function(){
        var lbl = document.querySelector('.avgLine span');
        var bars = document.querySelector('.bars');
        var cols = document.querySelectorAll('.bars .col');
        if(!lbl || !bars) return { hit: -1, cols: cols.length };
        var lr = lbl.getBoundingClientRect(), br = bars.getBoundingClientRect(), hits = 0;
        for(var i = 0; i < cols.length; i++){
          var cr = cols[i].getBoundingClientRect();
          // Only the part of a column the scroll box actually paints can sit
          // under the label: getBoundingClientRect reports the unclipped
          // layout box, so an overflowing column "intersected" the gutter
          // label on paper while being clipped away on screen.
          var left = Math.max(cr.left, br.left), right = Math.min(cr.right, br.right);
          var top = Math.max(cr.top, br.top), bottom = Math.min(cr.bottom, br.bottom);
          if(right - left > 1 && bottom - top > 1 &&
             lr.left < right - 1 && lr.right > left + 1 && lr.top < bottom - 1 && lr.bottom > top + 1) hits++;
        }
        return { hit: hits, cols: cols.length };
      });
      add('chart-label-gutter', res.hit === 0, 'the label intersects ' + res.hit + ' of ' + res.cols + ' columns');
    })();

    // A-07: no divider between the data card's title and its first row.
    (function(){
      var res = withScreen('subjects', function(){
        var first = document.querySelector('.dataCard .dRow');
        if(!first) return { ok: false, why: 'no data card' };
        var bt = parseFloat(getComputedStyle(first).borderTopWidth) || 0;
        var pt = parseFloat(getComputedStyle(first).paddingTop) || 0;
        return { ok: bt === 0 && pt === 0, why: 'border-top ' + bt + 'px, padding-top ' + pt + 'px' };
      });
      add('data-card-divider', res.ok, res.why);
    })();

    // A-09: a day from the week strip filters the sessions screen.
    (function(){
      var keepDay = sesDay;
      var res = withScreen('sessions', function(){
        var all = document.querySelectorAll('.sesRow[data-head]').length;
        var key = document.querySelector('.sesRow[data-head]');
        var k = key ? key.getAttribute('data-head') : null;
        if(!k) return { ok: true, why: 'no rows to filter' };
        sesDay = k;
        renderSessions();
        var rows = document.querySelectorAll('.sesRow[data-head]');
        var wrong = 0;
        for(var i = 0; i < rows.length; i++) if(rows[i].getAttribute('data-head') !== k) wrong++;
        var chip = document.querySelector('[data-dayoff]');
        sesDay = keepDay;
        renderSessions();
        return { ok: wrong === 0 && !!chip, why: rows.length + ' row(s) on ' + k + ', ' + wrong + ' from another day, chip ' + !!chip };
      });
      sesDay = keepDay;
      add('ses-day-filter', res.ok, res.why);
    })();

    // A-12: the running clock's centre does not move as it grows.
    (function(){
      var bak = store, bakRev = rev, bakScreen = screen;
      var centres = [];
      try{
        [59, 3599, 3600].forEach(function(elapsed){
          store = { v: SCHEMA, subjects: [{ id: 'c1', name: 'x', color: '#D2AE62', archived: false }], sessions: [], breaks: [],
            active: { type: 'study', sid: 'c1', s: Date.now() - elapsed * 1000 } };
          rev = bakRev + 1; accCacheClear();
          screen = 'home'; render();
          var el = document.getElementById('liveClock');
          var r = el ? el.getBoundingClientRect() : null;
          centres.push(r ? Math.round((r.left + r.right) / 2 * 10) / 10 : null);
        });
      } finally {
        store = bak; rev = bakRev + 1; accCacheClear(); adoptForDiagnostics(bak); screen = bakScreen; refreshScreen();
      }
      var spread = Math.max.apply(null, centres) - Math.min.apply(null, centres);
      add('clock-centre', centres.every(function(c){ return c !== null; }) && spread <= 1,
        'centres at 0:59 / 59:59 / 1:00:00 = ' + centres.join(' / ') + ', spread ' + spread.toFixed(1) + 'px');
    })();

    // A-13: the assistant sheet keeps its send button above a keyboard inset.
    (function(){
      var sheet = document.getElementById('shBot');
      var btn = document.getElementById('botSend');
      if(!sheet || !btn){ add('kb-safe-sheet', false, 'the assistant sheet is missing'); return; }
      var had = document.documentElement.style.getPropertyValue('--kb');
      var oldT = sheet.style.transition, oldV = sheet.style.visibility, oldY = sheet.style.transform;
      document.documentElement.style.setProperty('--kb', '300px');
      sheet.style.transition = 'none'; sheet.style.visibility = 'visible'; sheet.style.transform = 'none';
      var sr = sheet.getBoundingClientRect(), br = btn.getBoundingClientRect();
      var visible = window.innerHeight - 300;
      var ok = br.bottom <= visible + 1 && sr.bottom <= visible + 1;
      sheet.style.transition = oldT; sheet.style.visibility = oldV; sheet.style.transform = oldY;
      document.documentElement.style.setProperty('--kb', had || '0px');
      add('kb-safe-sheet', ok, 'with a 300px keyboard the sheet ends at ' + Math.round(sr.bottom) +
        ' and the send button at ' + Math.round(br.bottom) + ', visible area ends at ' + visible);
    })();


    /* ---- v16: the assistant corpus (C-11) and its fallbacks ---- */
    (function(){
      var t0 = performance.now();
      // S2.5: a fixed Saturday 23:30, so date/window cases do not depend on
      // the day the suite happens to run. Every case and every sequence turn
      // must declare intent, period and subject (null included) and the exact
      // chips; a missing field, an unknown fixture, or any xfail is a failure.
      var now = new Date(2026, 11, 19, 23, 30).getTime(), pass = 0, fails = [];
      var KNOWN_FX = { F1: 1, F2: 1, F3: 1, F4: 1, F5: 1, F6: 1, F7: 1, F8: 1, F9: 1, F10: 1, F11: 1, F12: 1, F13: 1, F14: 1, F15: 1 };   // F1: F14 carries exams
      function has(o, k){ return Object.prototype.hasOwnProperty.call(o, k); }
      function checkTurn(t, r, label){
        var bad = [];
        if(!has(t, 'intent') || !has(t, 'period') || !has(t, 'subject') || !has(t, 'chips'))
          return label + ' case is missing intent/period/subject/chips';
        if(r.intent !== t.intent) bad.push('intent ' + r.intent + ' != ' + t.intent);
        var per = r.slots ? r.slots.period + ((r.slots.offset || 0) ? ':' + r.slots.offset : '') : 'none';
        if(per !== t.period) bad.push('period ' + per + ' != ' + t.period);
        if(!r.slots || r.slots.subject !== t.subject) bad.push('subject ' + (r.slots && r.slots.subject) + ' != ' + t.subject);
        // A23: lid and q are part of a chip's identity — a lesson chip
        // pointing at the wrong lesson, or an ask chip asking another
        // question, must fail here, not on the device.
        var got = (r.chips || []).map(function(x){
          return { op: x.op, sid: x.sid === undefined ? null : x.sid,
            mins: x.mins === undefined ? null : x.mins,
            lid: x.lid === undefined ? null : x.lid, q: x.q === undefined ? null : x.q };
        });
        var want = (t.chips || []).map(function(x){
          return { op: x.op, sid: x.sid === undefined ? null : x.sid,
            mins: x.mins === undefined ? null : x.mins,
            lid: x.lid === undefined ? null : x.lid, q: x.q === undefined ? null : x.q };
        });
        if(JSON.stringify(got) !== JSON.stringify(want))
          bad.push('chips ' + JSON.stringify(got) + ' != ' + JSON.stringify(want));
        var plain = botPlain(r, false), k;
        for(k = 0; k < (t.contains || []).length; k++)
          if(plain.indexOf(t.contains[k]) < 0) bad.push('missing "' + t.contains[k] + '" in: ' + plain.slice(0, 90));
        for(k = 0; k < (t.notContains || []).length; k++)
          if(plain.indexOf(t.notContains[k]) > -1) bad.push('contains "' + t.notContains[k] + '"');
        return bad.length ? label + ' ' + bad.join('; ') : null;
      }
      function runOne(c){
        fresh();
        if(!KNOWN_FX[c.fx]) return 'unknown fixture ' + c.fx;
        if(c.xfail) return 'xfail is not accepted; fix the case or the code';
        var st = botFx(c.fx, now);
        var turns = c.turns || [c];
        var ctx = { period: null, subject: null, intent: null, turns: 0 }, bads = [];
        for(var i = 0; i < turns.length; i++){
          var r = botAnswer(turns[i].q, st, now, ctx);
          var bad = checkTurn(turns[i], r, 'turn ' + (i + 1));
          if(bad) bads.push(bad);
          // context exactly as ui.js builds it: from the reply's slots
          ctx = { period: (BOT && BOT.windowFor) ? BOT.windowFor(r.slots, st, now) : null,
                  subject: r.slots ? r.slots.subject : null, intent: r.intent, turns: ctx.turns + 1 };
        }
        return bads.length ? bads.join(' | ') : null;
      }
      for(var i = 0; i < BOT_CORPUS.length; i++){
        var bad = null;
        try{ bad = runOne(BOT_CORPUS[i]); }catch(e){ bad = 'threw ' + e.message; }
        var qn = BOT_CORPUS[i].q || (BOT_CORPUS[i].turns || []).map(function(x){ return x.q; }).join(' / ');
        if(bad) fails.push(qn + ' -> ' + bad);
        else pass++;
      }
      var ms = Math.round(performance.now() - t0);
      add('assistant-corpus', fails.length === 0 && pass === BOT_CORPUS.length,
        pass + ' of ' + BOT_CORPUS.length + ' cases in ' + ms + 'ms' +
        (fails.length ? ' · first: ' + fails.slice(0, 3).join(' | ') : ''));
    })();

    // C-09: the same questions answered in English carry no Arabic.
    

    // C-02: the goal the assistant reports is the goal the home screen shows.
    (function(){
      fresh();
      var now = Date.now(), st = botFx('F1', now);
      // PF-16: inject the goal through the fixture (137 is nobody's real
      // goal) instead of reading live settings — the result must be the
      // same on an empty store and a populated one. And a fixture goal
      // of zero must read as no goal whatever the device setting says.
      st.dayGoal = 137; st.weekGoal = 0; st.lastExport = 0;
      var r = botAnswer('هدف اليوم كام؟', st, now, {});
      var pl = botPlain(r, false);
      var st0 = botFx('F1', now); st0.dayGoal = 0; st0.weekGoal = 0; st0.lastExport = 0;
      fresh();
      var pl0 = botPlain(botAnswer('هدف اليوم كام؟', st0, now, {}), false);
      var ok = pl.indexOf('137') > -1 && pl.indexOf('مفيش هدف') < 0 && pl0.indexOf('مفيش هدف') > -1;
      add('assistant-goal-source', ok, 'injected goal 137, reply: ' + pl.slice(0, 70) + ' · injected 0: ' + pl0.slice(0, 40));
    })();

    // C-06: every answer that implies an action offers at least one chip.
    (function(){
      fresh();
      var now = Date.now(), st = botFx('F1', now);
      var qs = ['ابدا رياضيات', 'اقترح خطة', 'نسيت اذاكر خالص', 'هدف اليوم كام؟', 'ايه حالة نسختي الاحتياطية؟'];
      var missing = [];
      for(var i = 0; i < qs.length; i++){
        var r = botAnswer(qs[i], st, now, {});
        if(!r.chips || !r.chips.length) missing.push(qs[i]);
      }
      add('assistant-action-chips', missing.length === 0, missing.length ? 'no chips for: ' + missing.join(' | ') : qs.length + ' action answers carry chips');
    })();

    // C-10: a two-letter subject name never matches by accident, and a typo of
    // one letter in an intent word still resolves.
    (function(){
      fresh();
      var now = Date.now();
      var st = { v: SCHEMA, subjects: [{ id: 'z1', name: 'ع', color: '#D2AE62', archived: false },
        { id: 'z2', name: 'رياضة', color: '#7FB3E8', archived: false }], sessions: [], breaks: [], active: null };
      var a = botAnswer('ذاكرت كام النهارده', st, now, {});
      var b = botAnswer('اذاكرت كام النهارده', st, now, {});
      add('assistant-token-matching', a.intent === 'total' && b.intent === 'total' && !a.slots.subject && !b.slots.subject,
        'one-letter subject ignored: ' + !a.slots.subject + ', typo resolved: ' + (b.intent === 'total'));

    // v24: the assistant lives in its own file now. A missing module must be
    // a red check, not a quiet silence: the app boots either way, so nothing
    // else in this suite would notice.
    (function(){
      var factory = (typeof window.MZK_ASSIST_FACTORY === 'function');
      var hook = !!(window.MZK_BOT && typeof window.MZK_BOT.answer === 'function');
      add('assistant-module', factory && hook,
        factory ? ('factory loaded, MZK_BOT ' + (hook ? 'answers' : 'missing')) : 'assistant.js did not load');

    // v24.1: the window is measured from the hour buckets, or not claimed.
    (function(){
      var now = midnight(Date.now()) + 23 * HOUR + 30 * 60000;
      fresh();
      var st = botFx('F1', now), kn = botKnowledge(st, now);
      var expect = (kn.all.byHour[16] || 0) + (kn.all.byHour[17] || 0);
      var r = botAnswer('امتى اكتر وقت بذاكر فيه؟', st, now, {});
      var range = '', total = '', i;
      for(i = 0; i < r.lines.length; i++){
        if(r.lines[i].k.ar === 'أحسن ساعتين متصلتين') range = r.lines[i].v.ar;
        if(r.lines[i].k.ar === 'إجمالي الساعتين') total = r.lines[i].v.ar;
      }
      var f1 = r.lines.length === 3 && range === '4 م – 6 م' && total === fmtDur(expect) && expect > kn.peakMs;
      fresh();
      var st3 = botFx('F3', now);
      var r3 = botAnswer('امتى اكتر وقت بذاكر فيه؟', st3, now, {});
      var thin = r3.lines.length === 1 && !!r3.note && r3.note.ar.indexOf('نافذة') > -1;
      add('assistant-peak-window', f1 && thin,
        'F1 window ' + range + ' = ' + total + ' from buckets ' + fmtDur(expect) + ' (peak ' + fmtDur(kn.peakMs) + '), F3 lines ' + r3.lines.length + ', F3 note: ' + (r3.note ? r3.note.ar.slice(0, 44) : 'none'));
    })();

    // v24.1: a per-day goal is never divided by the deadline, and every number
    // the plan prints either comes from his data or says it is a default.
    (function(){
      var now = midnight(Date.now()) + 23 * HOUR + 30 * 60000;
      fresh();
      var st = botFx('F1', now);
      var r = botAnswer('امتحان كيميا بعد اسبوع اعمل ايه', st, now, {});
      var head = (r.head && r.head.value) ? r.head.value.ar : '';
      var unit = (head === '45د');
      fresh();
      var st2 = botFx('F2', now);
      var r2 = botAnswer('اقترح خطة', st2, now, {});
      var p2 = botPlain(r2, false);
      var en2 = botPlain(r2, true);
      var tagged = p2.indexOf('افتراضي') > -1 && p2.indexOf('متوسط جلساتك') < 0 && !(r2.head && r2.head.value) && en2.indexOf('default') > -1;
      var prov2 = BOT.provenance ? BOT.provenance(r2, st2, now) : [];
      var nulls = [], i;
      for(i = 0; i < prov2.length; i++){ if(!prov2[i].src) nulls.push(prov2[i].value); }
      add('assistant-plan-provenance', unit && tagged && nulls.length === 0,
        'target ' + (head || 'none') + ' (v23.5 said 6د), defaults named: ' + tagged + ', untraced numbers: ' + (nulls.length ? nulls.join(',') : 'none'));
    })();
    })();
    })();

    // --- v16.1: a session can neither start from a launch URL nor come back
    // after it was cleared. Both are pure: no storage, no fake state left over.
    (function(){
      var intent = goIntent('?go=start'), stats = goIntent('?go=stats'), none = goIntent('?x=1');
      // External app.js since v24.8.16: inline script text no longer holds
      // the code, so inspect the shipped function itself.
      var body = String(handleGo);
      add('launch-no-autostart',
        intent === 'start' && stats === 'stats' && !none && body.length > 0 &&
        body.indexOf('startSubject') < 0 && body.indexOf('toggleBreak') < 0,
        body.length ? 'a launch URL cannot start a timer' : 'handleGo body not found');
    })();
    (function(){
      var subj = [{ id: 'm1', name: 'x', color: '#D2AE62', archived: false }];
      var t0 = Date.now() - 3600000;
      var live = { type: 'study', sid: 'm1', s: t0 };
      var cleared = { v: SCHEMA, subjects: subj, sessions: [], breaks: [], active: null };
      var stored = { v: SCHEMA, subjects: subj, sessions: [], breaks: [], active: live };
      var afterClear = mergeStates(cleared, stored, Date.now());     // this page cleared it just now
      var noRecord = mergeStates(cleared, stored, 0);                // nothing on record: keep the stored copy
      var fresh = { type: 'study', sid: 'm1', s: Date.now() };
      var newer = mergeStates({ v: SCHEMA, subjects: subj, sessions: [], breaks: [], active: fresh }, stored, t0 + 1000);
      add('clear-sticks', !afterClear.active && !!noRecord.active && !!newer.active && newer.active.s === fresh.s,
        'cleared stays cleared: ' + !afterClear.active +
        ', a newer session survives: ' + (!!newer.active && newer.active.s === fresh.s));
    })();

    // --- v18: the checks this brief asks for. They run last, after the write
    // counter above has been read, because several of them deliberately write
    // to a scratch record to prove that a write survives.
    chain = chain.then(function(){ return runV18Checks(add, addSkip); });
    chain = chain.then(function(){ return runAuditChecks(add); });

    // --- diagnostics-pure: a full run writes nothing ---
    // (counted by the wrapper installed at the top of this function)
    // diagnostics-pure is decided by runDiagnostics() below: it compares the real stores before and after.

    return chain.then(function(){
      // never leave the fake test state's buckets in the memo
      rev = savedRev + 1;
      accCacheClear();
      __restoreWrites();   // DI-7: restored on the error path below too
      var pass = 0, fail = 0, skip = 0;
      for(var i = 0; i < out.length; i++){ if(out[i].status === 'skip') skip++; else if(out[i].ok) pass++; else fail++; }
      return { pass: pass, fail: fail, skip: skip, results: out };
    }, function(e){ __restoreWrites(); throw e; });
  }

  // v24.6.3: a full run writes fixtures through the same record stores the app
  // uses, which on a device with a real history replaced it (105 sessions became
  // 1, seen live). The run now happens in a scratch database, the page state is
  // read back from the real one afterwards, localStorage is put back key by key,
  // and the purity result is a measurement: the real stores' record counts and
  // the localStorage contents before and after the run must be identical.
  // S1.1: purity is proven by content, not counts. Every store (snapshots,
  // logs and settings-bearing meta included) is dumped and hashed before
  // and after; a same-count change to epoch/tomb/meta cannot hide.
  function realDump(){
    // Read the real database directly, at whatever version it actually is.
    // Going through STORAGE.idbOpen() made this return null on a real device:
    // that open asks for DB_VERSION, so an upgrade blocked by another tab (or
    // a store the older database does not have yet, like snapshotMeta before
    // v4) answered null, and purity reported "null -> null" instead of
    // measuring anything. Opening without a version never upgrades and never
    // blocks on one; the stores that exist are dumped, the expected ones
    // that do not are marked missing, and the version is part of the dump,
    // so an upgrade landing mid-run still changes the signature.
    return new Promise(function(res){
      var IDB = window.indexedDB;
      if(!IDB){ res({ __error: 'no indexedDB' }); return; }
      var settled = false, created = false;
      function done(v){ if(!settled){ settled = true; res(v); } }
      var req;
      try{ req = IDB.open(DB_NAME); }catch(e){ done({ __error: 'open threw: ' + (e && e.message) }); return; }
      var timer = setTimeout(function(){ done({ __error: 'open timed out (blocked?)' }); }, 2500);
      req.onupgradeneeded = function(e){
        // The database does not exist: abort rather than create one just to
        // prove diagnostics wrote nothing.
        created = true;
        try{ e.target.transaction.abort(); }catch(err){}
      };
      req.onblocked = function(){ clearTimeout(timer); done({ __error: 'open blocked by another connection' }); };
      req.onerror = function(){
        clearTimeout(timer);
        done(created ? { __absent: true } : { __error: 'open failed: ' + (req.error && req.error.message) });
      };
      req.onsuccess = function(){
        clearTimeout(timer);
        var d = req.result;
        if(settled){ try{ d.close(); }catch(e){} return; }
        var expected = ['state', 'snapshots', 'snapshotMeta', 'meta', 'subjects', 'sessions', 'breaks', 'rollup', 'logs'];
        var present = [];
        for(var i = 0; i < d.objectStoreNames.length; i++) present.push(d.objectStoreNames[i]);
        var out = { __version: d.version, __stores: present.slice().sort() };
        var pending = present.length, failed = null;
        expected.forEach(function(n){ if(present.indexOf(n) < 0) out[n] = { __missing: true }; });
        if(!pending){ try{ d.close(); }catch(e){} done(out); return; }
        present.forEach(function(n){
          try{
            var os = d.transaction(n, 'readonly').objectStore(n);
            // PF-11: snapshot STATES are whole histories; purity reads
            // their keys plus the snapshotMeta rows (hashed below), not
            // every snapshot body twice per run.
            var allReq = n === 'snapshots' ? null : os.getAll(), keyReq = os.getAllKeys();
            var vals = null, keys = null, counted = false;
            function maybe(){
              if(counted || vals === null || keys === null) return;
              counted = true;
              var rows = [];
              for(var j = 0; j < keys.length; j++) rows.push([String(keys[j]), vals[j]]);
              rows.sort(function(a, b){ return a[0] < b[0] ? -1 : 1; });
              out[n] = rows;
              if(--pending === 0){ try{ d.close(); }catch(e){} done(failed ? { __error: failed } : out); }
            }
            if(allReq) allReq.onsuccess = function(){ vals = allReq.result || []; maybe(); };
            else vals = [];
            keyReq.onsuccess = function(){ keys = keyReq.result || []; maybe(); };
            if(allReq) allReq.onerror = function(){
              failed = 'read failed: ' + n; vals = []; keys = []; maybe();
            };
            keyReq.onerror = function(){
              failed = 'read failed: ' + n; vals = []; keys = []; maybe();
            };
          }catch(e){
            failed = 'read threw: ' + n + ': ' + (e && e.message);
            if(--pending === 0){ try{ d.close(); }catch(err){} done({ __error: failed }); }
          }
        });
      };
    });
  }
  // PF-11: incremental per-row hash — no multi-megabyte JSON string of
  // the whole dump (679 ms one side at the cap, twice per run).
  function dumpSig(dump){
    if(!dump) return null;
    if(dump.__error) return 'error: ' + dump.__error;
    if(dump.__absent) return 'absent';
    var h = 5381, len = 0;
    function mix(text){
      len += text.length;
      for(var i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
    }
    mix('v' + dump.__version + '|' + (dump.__stores || []).join(','));
    var names = [];
    for(var k in dump) if(k !== '__version' && k !== '__stores') names.push(k);
    names.sort();
    for(var ni = 0; ni < names.length; ni++){
      var rows = dump[names[ni]];
      mix('|' + names[ni] + ':');
      if(rows && rows.__missing){ mix('missing'); continue; }
      if(!Array.isArray(rows)){ mix(JSON.stringify(rows)); continue; }
      for(var ri = 0; ri < rows.length; ri++){
        mix(rows[ri][0] + '=');
        mix(rows[ri][1] === undefined ? 'keys-only' : JSON.stringify(rows[ri][1]));
        mix(';');
      }
    }
    return len + ':' + h.toString(36);
  }
  function dumpInfo(dump){
    if(!dump) return 'no dump';
    if(dump.__error) return 'error: ' + dump.__error;
    if(dump.__absent) return 'absent';
    var missing = [];
    for(var k in dump) if(dump[k] && dump[k].__missing) missing.push(k);
    return 'db v' + dump.__version + (missing.length ? ', missing ' + missing.join('+') : ', all stores present');
  }
  function lsDump(){ return diagLsSnapshot(); }
  var diagRunning = null;
  function runDiagnostics(){
    if(diagRunning) return diagRunning;
    diagActive = true; diagPullWanted = false; diagSettingsWanted = false; diagLateWanted = false;
    var lsBefore = null, restoreDb = null, globals0 = null, sigBefore = null, storeSigBefore = null, dumpInfoBefore = '';
    // DI-7: the UI is locked for the run — a tap mid-run acted on fixture
    // state. Focus and scroll are put back afterwards.
    var diagOverlay = null, diagFocusId = null, diagScrollY = 0;
    try{
      diagFocusId = document.activeElement && document.activeElement.id;
      diagScrollY = window.scrollY || 0;
      diagOverlay = document.createElement('div');
      diagOverlay.id = 'diagLockOverlay';
      diagOverlay.setAttribute('style', 'position:fixed;inset:0;z-index:99999;background:rgba(20,18,14,.72);color:#fff;display:flex;align-items:center;justify-content:center;font-size:17px;text-align:center;padding:24px');
      diagOverlay.textContent = 'بيتم فحص التطبيق دلوقتي — استنى لحظة ومتدوسش حاجة';
      document.body.appendChild(diagOverlay);
    }catch(e){}
    function diagUnlock(){
      try{ if(diagOverlay && diagOverlay.parentNode) diagOverlay.parentNode.removeChild(diagOverlay); }catch(e){}
      diagOverlay = null;
      try{
        if(diagFocusId){ var fe = document.getElementById(diagFocusId); if(fe && fe.focus) fe.focus(); }
        if(window.scrollTo) window.scrollTo(0, diagScrollY);
      }catch(e){}
    }
    // S1.1: a real pending edit lands first. Diagnostics never cancel it,
    // and every queued write drains before the scratch swap and again
    // before the real database is restored.
    // Cloud R-01: never start against a half-read store. Wait (bounded)
    // for boot hydration; if the read failed, say so instead of running.
    diagRunning = new Promise(function(res){
      var tries = 0;
      (function poll(){
        if(hydrated || readFailed) return res(hydrated);
        if(++tries > 150) return res(false);
        setTimeout(poll, 100);
      })();
    }).then(function(ok){
      if(!ok) return { pass: 0, fail: 1, skip: 0, total: 1,
        results: [{ name: 'diagnostics-hydration', ok: false, skip: false,
          detail: 'boot hydration did not finish (readFailed=' + !!readFailed + '); diagnostics did not run against a half-read store' }] };
      return flushPersist().then(function(){ return drainQueues(); }).then(function(){
      lsBefore = lsDump();
      // DI-7: kill-safety marker carrying the pre-run keys (see boot).
      try{ if(lsBefore) localStorage.setItem('study.diagLock', JSON.stringify(lsBefore)); }catch(e){}
      globals0 = diagSnapshotGlobals();
      storeSigBefore = stateSig(store);
      return realDump();
    }).then(function(dump){
      sigBefore = dumpSig(dump);
      dumpInfoBefore = dumpInfo(dump);
      return STORAGE.swapDb('mzakerati_diag');
    }).then(function(restore){
      restoreDb = restore;
      if(!restoreDb) return { pass: 0, fail: 1, results: [{ name: 'diagnostics-need-scratch-db', ok: false, detail: 'could not open a scratch database, so nothing was run' }] };
      return runDiagnosticsInner();
    }).catch(function(e){
      return { pass: 0, fail: 1, results: [{ name: 'diagnostics-crashed', ok: false, detail: String((e && e.message) || e) }] };
    }).then(function(result){
      // Drain check-queued work while still on the scratch database, then
      // drop any pending fixture write the checks left armed.
      return drainQueues().then(function(){
        try{ if(pendingTimer){ clearTimeout(pendingTimer); pendingTimer = null; } }catch(e){}
        pendingState = null; deferredPersist = false;
        if(saveRetryTimer){ clearTimeout(saveRetryTimer); saveRetryTimer = null; }
        return restoreDb ? restoreDb() : Promise.resolve();
      }).then(function(){
        diagLsRestore(lsBefore);
        try{ localStorage.removeItem('study.diagLock'); }catch(e){}
        diagRestoreGlobals(globals0);
        try{ refreshScreen(); }catch(e){ pushError('tick', e && e.message, 'tickPaint'); }
        diagUnlock();
        return realDump();
      }).then(function(after){
        var sigAfter = dumpSig(after);
        // DI-7: a failed snapshot (null) can never read as "unchanged".
        var lsAfter = lsDump(), lsSame = !!lsBefore && JSON.stringify(lsAfter) === JSON.stringify(lsBefore);
        var protoOk = Object.getPrototypeOf(tombstones) === null &&
          (!lastWritten || Object.getPrototypeOf(lastWritten.sessions || {}) === null);
        var globalsSame = stateSig(store) === storeSigBefore && protoOk &&
          (!globals0 || (screen === globals0.screen &&
            JSON.stringify(errRing) === JSON.stringify(globals0.errRing || [])));
        result.results.push({ name: 'diagnostics-pure', status: (!!sigBefore && sigBefore.indexOf('error:') !== 0 && sigBefore === sigAfter && lsSame && globalsSame) ? 'pass' : 'fail', ok: !!sigBefore && sigBefore.indexOf('error:') !== 0 && sigBefore === sigAfter && lsSame && globalsSame,
          detail: 'real store content ' + sigBefore + ' -> ' + sigAfter + ' (' + dumpInfoBefore + ' -> ' + dumpInfo(after) + ') · browser storage ' + (lsSame ? 'unchanged' : 'CHANGED') + ' · live globals ' + (globalsSame ? 'restored' : 'CHANGED') + ' · id-map prototypes ' + (protoOk ? 'null' : 'PLAIN') + ' · sheet ' + ((globals0 && globals0.sheetWasOpen) ? 'was open' : 'closed') + '->' + (sheetOpen() ? 'open' : 'closed') + ' · histDepth ' + (globals0 ? globals0.histDepth : '?') + '->' + histDepth });
        var p = 0, fl = 0, sk = 0;
        for(var i = 0; i < result.results.length; i++){ var rr = result.results[i]; if(rr.status === 'skip') sk++; else if(rr.ok) p++; else fl++; }
        diagRunning = null;
        diagActive = false;
        if(diagSettingsWanted) settingsReload();
        if(diagLateWanted) lateReopen(); else storePull();
        return { pass: p, fail: fl, skip: sk, results: result.results };
      });
    }).catch(function(e){
      diagRunning = null;
      diagActive = false;
      diagUnlock();
      try{ localStorage.removeItem('study.diagLock'); }catch(e2){}
      if(globals0) diagRestoreGlobals(globals0);
      return { pass: 0, fail: 1, results: [{ name: 'diagnostics-crashed', ok: false, detail: String((e && e.message) || e) }] };
    });
    });
    return diagRunning;
  }


  /* ---------- v24: the assistant lives in ./assistant.js ----------------
     One factory call, one dependency object, nothing else crosses the seam.
     The block that used to sit here was 121,793 bytes of pure function of
     the state snapshot: it read no DOM, wrote no storage, called no network.
     The aliases below keep every existing call site in this file unchanged,
     and they fall back to inert stubs so a missing assistant.js can never
     stop the tracker from booting. */
  var BOT = null, botWired = false;
  try{
    if(typeof window !== "undefined" && window.MZK_ASSIST_FACTORY){
      BOT = window.MZK_ASSIST_FACTORY({
        HOUR: HOUR, MONTHS: MONTHS, STREAK_MIN: STREAK_MIN, accAll: accAll, accStudy: accStudy, activityBreakdown: activityBreakdown, addDays: addDays, brkCount: brkCount, calendarDays: calendarDays, chgCount: chgCount, closeSheet: closeSheet, dayCount: dayCount,
        dayGoal: dayGoal, dayKey: dayKey, dirtyCount: dirtyCount, doExport: doExport, esc: esc, findOverlaps: findOverlaps, fmtClock: fmtClock, fmtDayLong: fmtDayLong, fmtDayShort: fmtDayShort, fmtDur: fmtDur, fmtTime: fmtTime, haptic: haptic,
        getRev: function(){ return rev; },
        hourLabel: hourLabel, lastExport: lastExport, load: load, midnight: midnight, minCount: minCount, openGoalSheet: openGoalSheet, openSessions: openSessions, openSheet: openSheet, openStats: openStats, openSubjects: openSubjects, parseDay: parseDay, pctTxt: pctTxt,
        periodStats: periodStats, lessonCount: lessonCount, rangeOf: rangeOf, restPerHourMs: restPerHourMs, sesCount: sesCount, setTarget: setTarget, startOfWeek: startOfWeek, startSubject: startSubject, openLessons: openLessons, stopAll: stopAll, streaks: streaks, subjCount: subjCount, subjectName: subjectName, toggleBreak: toggleBreak, weekGoal: weekGoal
      });
    }
  }catch(e){
    // D03: a throwing factory used to drop the rest of the boot block,
    // window.APP included. The tracker boots without the assistant.
    pushError('boot', 'assistant factory failed: ' + (e && e.message), 'boot');
    BOT = null;
  }
  if(BOT && typeof BOT.answer !== 'function'){
    pushError('boot', 'assistant surface malformed', 'boot');
    BOT = null;
  }
  function botAnswerStub(){
    return { intent: "unknown", shape: "list", head: null, lines: [], steps: [], note: null, chips: [], slots: {} };
  }
  // U-19: the shell and the assistant are cached and refreshed independently,
  // so one load can pair an old page with a new assistant. Record it where it
  // survives a reload; the diagnostics check is the gate, not a toast.
  if(BOT && BOT.version !== APP_VERSION){
    pushError('version', 'assistant ' + BOT.version + ' != app ' + APP_VERSION, 'boot');
    // UI-17: a mixed-version page says so instead of only logging to a ring
    // nobody sees; the fix is the update bar / a reload.
    try{ showToast('فيه تحديث نصه وصل — حدّث الصفحة عشان تكمل'); }catch(e){}
  }
  // U-18: the assistant sheet's DOM wiring lives in ui.js now. It runs once,
  // here, with the assistant's surface and the app helpers it reaches for.
  if(BOT && window.MZK_UI_FACTORY){
    try{
    botWired = window.MZK_UI_FACTORY().wireBot(BOT, {
      // D-10: ui.js reports a broken sheet through the app's own error ring.
      pushError: pushError,
      load: load, haptic: haptic, startSubject: startSubject, subjectName: subjectName,
      setTarget: setTarget, stopAll: stopAll, toggleBreak: toggleBreak, closeSheet: closeSheet,
      openStats: openStats, openSessions: openSessions, openSubjects: openSubjects,
      openGoalSheet: openGoalSheet, openSheet: openSheet, doExport: doExport,
      openLessons: openLessons, startReview: startReview, openExams: openExams   // F2/F3/F1: the chips' doors
    }) === true;
    }catch(e){
      pushError('boot', 'assistant ui failed: ' + (e && e.message), 'boot');
      botWired = false;
    }
  }
  if(!botWired){
    // D03: a missing assistant.js/ui.js left a live-looking button that did
    // nothing. It is disabled, labelled, and the failure is recorded once;
    // tapping it (keyboard/AT may still reach it) explains instead of silence.
    pushError('boot', 'assistant unavailable', 'boot');
    try{ showToast('المساعد مش متاح دلوقتي — باقي التطبيق شغال'); }catch(e){}   // UI-24
    var fabOff = document.getElementById('botFab');
    if(fabOff){
      fabOff.setAttribute('aria-disabled', 'true');
      fabOff.setAttribute('aria-label', 'المساعد مش متاح دلوقتي');
      fabOff.style.opacity = '.45';
      fabOff.addEventListener('click', function(){ showToast('المساعد مش متاح دلوقتي — جرّب تحدّث الصفحة'); });
    }
  }
  var botAnswer = BOT ? BOT.answer : botAnswerStub;
  var botPlain = BOT ? BOT.plain : function(){ return ""; };
  var botHtml = BOT ? BOT.html : function(){ return ""; };
  var botKnowledge = BOT ? BOT.knowledge : function(){ return null; };
  var botFx = BOT ? BOT.fx : function(){ return { v: 2, subjects: [], sessions: [], breaks: [], active: null }; };
  var botPeriod = BOT ? BOT.period : function(){ return null; };
  var botMarkNames = BOT ? BOT.markNames : function(t){ return String(t === null || t === undefined ? "" : t); };
  var BOT_CORPUS = BOT ? BOT.corpus : [];
  var BOT_METHODS = BOT ? BOT.methods : [];



  // v16 (A-01): the header tools are re-created with every screen, so they are
  // wired once on the document instead of once per render.
  document.addEventListener('click', function(e){
    var t = e.target && e.target.closest ? e.target.closest('[data-bot]') : null;
    if(!t) return;
    try{ document.dispatchEvent(new Event('mzk-bot-open')); }catch(err){}
  });

  // Test hooks, reachable only with ?debug=1: the live page exposes nothing.
  if(/[?&]debug=1/.test(location.search)){
    window.APP = {
      // D-02 (v24.6.7): the app's own count of the history entries it pushed
      // and has not popped. The history-guard check reads it, because
      // history.length cannot tell a push from a truncation.
      histDepth: function(){ return histDepth; },
      load: load, save: save, normalize: STORAGE.normalizeState, normalizeFull: STORAGE.normalize, render: render, renderStats: renderStats,
      renderSessions: renderSessions, renderSubjects: renderSubjects, refreshScreen: refreshScreen,
      startSubject: startSubject, stopAll: stopAll, toggleBreak: toggleBreak,
      discardActive: discardActive, askDiscard: askDiscard, captureLiveNote: captureLiveNote,
      accumulate: accumulate, periodStats: periodStats, streaks: streaks, rangeOf: rangeOf,
      dayTotals: dayTotals, studyList: studyList, breakList: breakList,
      homeWindows: homeWindows, homeTotals: function(now){ return homeWindows(load(), now); },
      fmtDur: fmtDur, fmtClock: fmtClock, fmtTime: fmtTime, dayKey: dayKey, parseDay: parseDay,
      midnight: midnight, startOfWeek: startOfWeek, addDays: addDays,
      openIntervalSheet: openIntervalSheet, saveInterval: saveInterval, readInterval: readInterval,
      findClash: findClash, openSubjectSheet: openSubjectSheet, saveSubject: saveSubject,
      openEndSheet: openEndSheet, saveEnd: saveEnd,
      openTargetSheet: openTargetSheet, setTarget: setTarget, openGoalSheet: openGoalSheet, saveGoal: saveGoal,
      dayGoal: dayGoal, dirtyCount: dirtyCount, bumpDirty: bumpDirty,
      sesCount: sesCount, dayCount: dayCount, heroParts: heroParts, chime: chime,
      setStatsKind: function(k){ statsKind = k; periodOffset = 0; }, setChartSpan: function(v){ chartSpan = v; },
      // ---- v12 hooks ----
      weekGoal: weekGoal, saveWeekGoal: saveWeekGoal, activityBreakdown: activityBreakdown,
      sendTargetNotification: sendTargetNotification, buildTargetPicks: buildTargetPicks,
      setGoalTab: function(v){ goalTab = v === 'week' ? 'week' : 'day'; },
      getGoalTab: function(){ return goalTab; },
      setPeriodOffset: function(v){ periodOffset = parseInt(v, 10) || 0; },
      getPeriodOffset: function(){ return periodOffset; },
      canonicalStateV111: canonicalStateV111, weekGoalFromBackup: weekGoalFromBackup,
      doExportCsv: doExportCsv, setSesFilter: function(v){ sesFilter = v || null; },
      quickBreak: quickBreak, quickResumePill: quickResumePill, lastStudiedSid: lastStudiedSid,
      setHeatScope: function(v){ heatScope = v === 'period' ? 'period' : 'all'; },
      getHeatScope: function(){ return heatScope; },
      normAr: normAr, bezelTicks: bezelTicks, staggerIn: staggerIn,
      isMuted: isMuted, setMuted: setMuted, paintSesPreview: paintSesPreview,
      setScreen: function(v){ screen = v; }, getScreen: function(){ return screen; },
      getState: function(){ return load(); }, setState: function(v){ save(v); },
      subjectName: subjectName, uid: uid,
      // ---- v11 hooks ----
      runDiagnostics: runDiagnostics,
      getRev: function(){ return rev; },
      isHydrated: function(){ return hydrated; },
      normalizeCalls: function(){ return STORAGE.state.normalizeCalls; },
      // U-03: how many writes this page has made. A page that opened a newer
      // record must show 0 here, and that number is the check.
      dbPutCalls: function(){ return STORAGE.state.dbPutCalls; },
      // U-05: the save state, for the check that forces a quota error.
      saveHealth: function(){ return saveHealth; },
      // U-06: the palette and its names, so the check can prove they line up.
      colors: function(){ return COLORS.slice(); },
      colorNames: function(){ return COLOR_NAMES.slice(); },
      cleanColor: STORAGE.cleanColor,
      // U-08: how many records the last write touched, and how many stores the
      // database has now.
      lastWriteRecords: function(){ return lastWriteRecords; },
      // U-09: the aggregate cache, so a check can prove what it retains.
      lowerBoundByStart: lowerBoundByStart,
      // U-11: the rollup, its rebuild, and the day keys a record touches.
      rollup: function(){ return rollupState; },
      rollupRebuild: rollupRebuild,
      allTimeRebuild: allTimeRebuild,
      allTimeFromRollup: allTimeFromRollup,
      rollupFirst: function(){ return rollupFirst; },
      // U-12: the boot phases and what the cheap validator refused.
      bootTimes: function(){ return bootTimes; },
      bootRejects: function(){ return bootRejects; },
      isValidRecord: isValidRecord,
      allTime: function(){ return allTimeAgg; },
      rollupApply: rollupApply,
      dayKeysOf: dayKeysOf,
      saveRollup: writeAllRollup,
      __futureMemoStats: function(){
        return { entries: futureMemoOrder.length, records: futureMemoRecords, cap: FUTURE_MEMO_CAP };
      },
      __errSeenSize: function(){ return Object.keys(errSeen).length; },
      examPlan: examPlan, studiedMinsBetween: studiedMinsBetween,
      pendingClosedIdsIn: pendingClosedIdsIn,
      __accCacheStats: function(){
        var entries = 0, records = 0, withItems = 0;
        for(var k in accCache){ entries++; if(accCache[k].items) withItems++; records += accCache[k].items ? accCache[k].items.length : 0; }
        return { entries: entries, records: records, withItems: withItems, capped: accCacheRecords };
      },
      dbVersion: function(){ return DB_VERSION; },
      // U-20: the error log that survives a reload.
      errorLog: function(){ return STORAGE.dbAll('logs'); },
      // U-21: the settings record, for the round-trip check.
      settings: function(){ return settingsLoad(); },
      settingsSet: function(p){ return settingsSet(p); },
      exportBody: exportBody,
      // U-22: what the ticker did, so a check can count it.
      tickState: function(){ return { running: !!tickTimer, paints: tickPaintCalls }; },
      pushError: pushError,
      openSessions: openSessions,
      safeRow: function(build, rec){ return safeRow(build, rec, null); },
      saveFailures: function(){ return saveFailures; },
      isReadOnlyNewer: function(){ return readOnlyNewer; },
      hydrate: hydrateState,
      flush: flushPersist,
      snapshot: snapshot,
      storage: { get: STORAGE.dbGet, put: STORAGE.dbPut, all: STORAGE.dbAll },
      // ---- v18: the hooks the README documents. Thirteen of them were listed
      // there and were undefined on the live build, which is exactly why the
      // merge defects survived 79 checks: nobody could call the merge. A
      // documented hook that does not exist is worse than an undocumented one,
      // because it makes an audit believe it has looked. ----
      mergeStates: mergeStates, mergeRecords: mergeRecords, updNow: STORAGE.updNow,
      listSnapshots: listSnapshots, restoreSnapshot: restoreSnapshot, deleteSnapshot: deleteSnapshot,
      storageInfo: storageInfo, persistTarget: persistTarget, shouldDeferWrite: shouldDeferWrite,
      liveTotals: liveTotals, accBase: accBase, screenSig: screenSig, tickCanPaint: tickCanPaint,
      askConfirm: askConfirm, errors: function(){ return errRing.slice(); },
      accStudy: accStudy, accBreak: accBreak, accAll: accAll, addInterval: addInterval,
      // ---- v16 hooks ----
      pctHtml: pctHtml, minCount: minCount, subjCount: subjCount, brkCount: brkCount,
      recCount: recCount, chgCount: chgCount, importHead: importHead,
      calendarDays: calendarDays, periodCompare: periodCompare, findOverlaps: findOverlaps,
      restPerHourMs: restPerHourMs, dayHeadText: dayHeadText, hoursCaption: hoursCaption,
      summaryText: summaryText, periodStatsRaw: periodStats,
      // ---- v21 hooks ----
      infographicFacts: infographicFacts, buildShot: buildShot,
      shotSize: function(){ return shotSize; }, shotCanvasEl: function(){ return shotCanvas; },
      setSesDay: function(v){ sesDay = v || null; }, setSesOverlap: function(v){ sesOverlap = !!v; },
      getSesDay: function(){ return sesDay; }, getSesOverlap: function(){ return sesOverlap; },
      bumpRev: function(){ rev++; accCacheClear(); },
      botAnswer: function(q, st, now, ctx){ return botAnswer(q, st || load(), now || Date.now(), ctx || {}); },
      botProvenance: function(r, st, now){ return BOT && BOT.provenance ? BOT.provenance(r, st || load(), now || Date.now()) : []; },
      botPlain: botPlain, botHtml: botHtml, botCorpus: BOT_CORPUS, botFx: botFx, botPeriod: botPeriod,
      botKnowledge: botKnowledge, methods: BOT_METHODS,
      // U-15: the intent table's coverage, so a check can prove every keyword
      // can reach its own intent.
      botCoverage: function(){ return BOT && BOT.coverage ? BOT.coverage() : []; },
      // U-16: the corpus reads a fixture state, not the live store, and the
      // window cache is keyed on the store's revision. Bumping it makes the
      // next read compute from the state it was handed.
      resetWindows: function(){ rev++; accCacheClear(); },
      // U-14: the declared engine ownership, so a check can prove the map
      // covers every intent and that nothing is answered by both engines.
      botOwner: BOT ? BOT.owner : {},
      appVersion: APP_VERSION,
      botVersion: BOT ? BOT.version : null,
      // U-17: how many times the knowledge snapshot was actually built, so a
      // check can prove one question builds it at most once.
      knowledgeBuilds: function(){ return BOT && BOT.knowledgeBuilds ? BOT.knowledgeBuilds() : 0; },
      botRouteKey: BOT ? BOT.routeKey : function(){ return null; },
      canonicalState: canonicalState, canonicalStateV5: canonicalStateV5,
      canonicalStateV5Chunked: canonicalStateV5Chunked, canonicalLegacyChunked: canonicalLegacyChunked,
      canonicalStateV3: canonicalStateV3, canonicalStateV111: canonicalStateV111,
      cloneStateChunked: cloneStateChunked,
      sha256Hex: sha256Hex, verifyImport: verifyImport,
      csvCell: csvCell, clockDrift: clockDrift, guardClock: guardClock,
      sheetFocusables: function(){ var o = document.querySelector('.sheet.on'); return o ? focusablesIn(o) : []; },
      migrate: function(){ return hydrateState(); }
    };
  }
})();
