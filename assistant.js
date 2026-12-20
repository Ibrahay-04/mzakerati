/* مذاكرتي — the assistant, split out of index.html in v24.

   Why this file exists: the assistant is the largest block in index.html
(121,793 bytes at v23.5) and the only part that is a pure function of the
state snapshot. It reads nothing from the DOM, writes nothing to storage and
calls nothing on the network. Everything it needs from the app arrives through
the `deps` object below, and everything the app needs back is on the object
this factory returns.

   The seam: window.MZK_ASSIST_FACTORY(deps) -> { answer, knowledge, html,
plain, corpus, fx, methods, period, markNames }. index.html calls it once,
right where the block used to sit, and keeps the result in a local. If this
file is missing the app still boots and still tracks; only the assistant is
gone, and the `assistant-module` diagnostics check says so.

   ES5 only: var, function, no arrow functions, no let/const, no template
literals, no Array.prototype.includes, no Object.assign. Same rule as the app. */
window.MZK_ASSIST_FACTORY = function(deps){
  'use strict';
  /* ==========================================================================
     v16 · The assistant — offline, deterministic, and built on this device's
     own numbers. Three stages: normalise, extract, score. Nothing here calls
     the network, and every answer is assembled from structured parts so the
     Arabic and the English sentence share one data path.
     ========================================================================== */

  // The method library: what the assistant knows about studying itself, with
  // the data point each entry ties its advice to.
  var BOT_METHODS = [
    { id: 'pomodoro', names: ['بومودورو', 'pomodoro'],
      steps: [['اقعد 25 دقيقة مذاكرة مركزة', 'Sit for 25 minutes of focused study'],
              ['خد 5 دقايق راحة بعيد عن الموبايل', 'Take 5 minutes away from the phone'],
              ['كل 4 دورات خد راحة 20 دقيقة', 'After 4 rounds take a 20-minute break']],
      why: ['الدورات القصيرة بتقلل التسويف وبتخليك تعرف تبدأ', 'Short rounds cut procrastination and make starting easy'],
      tie: 'session' },
    { id: 'spaced', names: ['التكرار المتباعد', 'تكرار متباعد', 'spaced', 'مراجعة متباعدة', 'تكرار'],
      steps: [['راجع بعد يوم', 'Review after 1 day'], ['بعد 3 أيام', 'then 3 days'],
              ['بعد أسبوع', 'then a week'], ['بعد أسبوعين', 'then two weeks'], ['بعد شهر', 'then a month']],
      why: ['النسيان بيحصل أسرع في أول 24 ساعة، والمراجعة على فترات بتثبّت', 'Forgetting is fastest in the first 24 hours; spaced reviews fix it'],
      tie: 'week' },
    { id: 'recall', names: ['استدعاء', 'active recall', 'اختبر نفسك'],
      steps: [['اقفل الكتاب واكتب اللي فاكره', 'Close the book and write what you remember'],
              ['قارن بالكتاب وعلّم اللي نسيته', 'Compare with the book and mark the gaps'],
              ['راجع الفجوات بس', 'Review only the gaps']],
      why: ['الاستدعاء بيقوّي الذاكرة أكتر من إعادة القراءة', 'Retrieval strengthens memory more than re-reading'],
      tie: 'session' },
    { id: 'feynman', names: ['فاينمان', 'feynman', 'اشرح'],
      steps: [['اشرح الموضوع بصوت عالي كأنك بتشرح لطفل', 'Explain it out loud as if to a child'],
              ['لما تتلخبط، ارجع للجزء ده بس', 'Where you stumble, go back to that part only'],
              ['بسّط وكرر', 'Simplify and repeat']],
      why: ['الشرح بيكشف الفهم الوهمي', 'Explaining exposes fake understanding'],
      tie: 'subject' },
    { id: 'interleave', names: ['تبديل', 'interleaving', 'خلط'],
      steps: [['بدّل بين مادتين في نفس الجلسة', 'Alternate between two subjects in one session'],
              ['كل 20-30 دقيقة غيّر', 'Switch every 20-30 minutes']],
      why: ['التبديل بيمنع الاعتماد على سياق واحد', 'Interleaving stops reliance on one context'],
      tie: 'least' },
    { id: 'leitner', names: ['لايتنر', 'leitner', 'صناديق'],
      steps: [['حط كل كارت في صندوق 1', 'Put every card in box 1'],
              ['اللي تعرفه ينقل لصندوق أعلى', 'Known cards move up a box'],
              ['اللي تنساه يرجع لأول صندوق', 'Missed cards go back to box 1'],
              ['راجع كل صندوق على فترات أطول', 'Review higher boxes less often']],
      why: ['بيركّز وقتك على اللي لسه مش ثابت', 'It focuses your time on what is not solid yet'],
      tie: 'session' },
    { id: 'sleep', names: ['نوم', 'sleep', 'ارتاح'],
      steps: [['نام 7-8 ساعات', 'Sleep 7-8 hours'],
              ['راجع أصعب حاجة قبل النوم بنص ساعة', 'Review the hardest thing half an hour before bed'],
              ['متسحرش ليلة الامتحان', 'Do not pull an all-nighter']],
      why: ['الذاكرة بتثبت أثناء النوم', 'Memory consolidates during sleep'],
      tie: 'peak' },
    { id: 'triage', names: ['امتحان', 'exam', 'ترياج'],
      steps: [['رتّب المواضيع بالأهم والأصعب', 'Rank topics by weight and difficulty'],
              ['ابدأ باللي عليه درجات أكتر', 'Start with what carries the most marks'],
              ['سيب آخر يوم للمراجعة السريعة بس', 'Keep the last day for quick review only']],
      why: ['وقت الامتحان محدود، والتوزيع أهم من الكمال', 'Exam time is finite; allocation beats perfection'],
      tie: 'deadline' },
    { id: 'focused', names: ['تركيز', 'focus', 'موبايل', 'ركز', 'اركز'],
      steps: [['سيب الموبايل في أوضة تانية', 'Leave the phone in another room'],
              ['اكتب أول خطوة صغيرة', 'Write the first small step'],
              ['اشتغل 15 دقيقة وخلاص', 'Work 15 minutes, that is all']],
      why: ['البداية هي الصعبة، مش الاستمرار', 'Starting is the hard part, not continuing'],
      tie: 'peak' },
    { id: 'notes', names: ['تلخيص', 'notes', 'ملخص'],
      steps: [['لخّص بأسلوبك مش بالنقل', 'Summarise in your own words'],
              ['حط سؤال لكل جزء', 'Write one question per part'],
              ['راجع الأسئلة قبل المذاكرة الجديدة', 'Review the questions before the next session']],
      why: ['التلخيص بالنقل مش بيثبت حاجة', 'Copying does not fix anything in memory'],
      tie: 'subject' }
  ];

  function botNorm(t){
    return String(t === null || t === undefined ? '' : t).toLowerCase()
      .replace(/[\u064B-\u0652\u0640]/g, '')
      .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
      .replace(/\u0649/g, '\u064a')
      .replace(/\u0629/g, '\u0647')
      .replace(/\u0624/g, '\u0648')
      .replace(/\u0626/g, '\u064a')
      .replace(/[\u0660-\u0669]/g, function(c){ return String(c.charCodeAt(0) - 1632); })
      // R2.2: Persian digits (U+06F0-U+06F9) are what a Persian keyboard writes,
      // and «اخر ۷ ايام» was read as no number at all.
      .replace(/[\u06F0-\u06F9]/g, function(c){ return String(c.charCodeAt(0) - 1776); })
      .replace(/[؟?!.,،:;'"()\[\]{}]/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }
  function botTokens(q){ return botNorm(q).split(' ').filter(function(x){ return x.length > 0; }); }
  function botLev(a, b){
    a = String(a); b = String(b);
    if(a === b) return 0;
    var n = a.length, m = b.length;
    if(Math.abs(n - m) > 2) return 3;
    var prev = [], cur = [], i, j;
    for(j = 0; j <= m; j++) prev[j] = j;
    for(i = 1; i <= n; i++){
      cur[0] = i;
      for(j = 1; j <= m; j++){
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1));
      }
      for(j = 0; j <= m; j++) prev[j] = cur[j];
    }
    return prev[m];
  }
  // A keyword is matched exactly: the token itself, or the token with its
  // Arabic prefix removed ("ال" whole, then one letter of و ف ب ك ل), which is
  // how the language attaches "and", "with", "the". There is no edit tolerance
  // in either direction any more: "راح" is one letter away from "راحه" and that
  // one letter put a rest card on a study sentence. Exact matching is the whole
  // fix, so a stop list is not needed and must not be added back: a guard that
  // skips a token also kills the keyword that is that same token ("يوم" is a
  // real keyword in best-day), which is the D-08 failure mode again.
  var BOT_PREFIX = 'اهيتنبوفلس';
  // "ال" is two letters, so it is stripped before the one-letter prefixes: the
  // comment above names "the" as one of the prefixes this removes, and the
  // one-letter strip alone turned "الرياضيات" into "لرياضيات" and lost the
  // subject. The article is removed whole or not at all.
  function botStripPrefix(w){
    if(w.length > 4 && w.slice(0, 2) === 'ال') return w.slice(2);
    if(w.length > 3 && BOT_PREFIX.indexOf(w.charAt(0)) > -1) return w.slice(1);
    return w;
  }
  function botWordHit(tokens, word){
    var w = botNorm(word);
    if(!w) return false;
    var ws = botStripPrefix(w);
    for(var i = 0; i < tokens.length; i++){
      var t = tokens[i], ts = botStripPrefix(t);
      if(t === w || ts === w || t === ws || ts === ws) return true;
    }
    return false;
  }
  // v16 (C-01): a keyword is either one token (matched with a boundary and one
  // edit of tolerance) or a phrase (matched against the normalised question).
  // The old code tested every keyword as a single token, so no multi-word key
  // could ever match.
  function botAnyHit(q, tokens, words){
    for(var i = 0; i < words.length; i++){
      var w = botNorm(words[i]);
      if(!w) continue;
      if(w.indexOf(' ') > -1){ if((' ' + q + ' ').indexOf(' ' + w + ' ') > -1) return true; }
      else if(botWordHit(tokens, w)) return true;
    }
    return false;
  }
  function botHasPhrase(t, list){
    for(var i = 0; i < list.length; i++) if(t.indexOf(list[i]) > -1) return true;
    return false;
  }
  // B06: the English name of a common subject, so «start math» reaches رياضيات
  // instead of falling through to whichever subject is first. A name with no
  // entry here is asked about, never guessed.
  var B_EN_SUBJ = {
    'رياضيات': ['math', 'maths', 'mathematics'], 'فيزياء': ['physics'], 'كيميا': ['chemistry'], 'كيمياء': ['chemistry'],
    'احياء': ['biology'], 'أحياء': ['biology'], 'انجليزي': ['english'], 'انجليزى': ['english'], 'عربي': ['arabic'],
    'تاريخ': ['history'], 'برمجه': ['programming', 'coding'], 'برمجة': ['programming', 'coding'], 'علوم': ['science']
  };

  // A subject name only matches on a token boundary, never as a substring, and
  // never when it is shorter than three characters ("ع" matched everything).
  function botFindSubject(st, tokens, raw){
    var best = null, ties = [], weakName = false, bestWeak = false;
    var q = ' ' + botNorm(raw) + ' ';
    var list = (st && st.subjects ? st.subjects : []);
    for(var i = 0; i < list.length; i++){
      var nm = botNorm(list[i].name);
      if(!nm) continue;
      var hit = false;
      if(nm.length === 2 && q.indexOf(' ' + nm + ' ') > -1){ hit = true; weakName = true; }
      if(nm.length >= 3){
        if(q.indexOf(' ' + nm + ' ') > -1) hit = true;
        else{
          var parts = nm.split(' '), all = parts.length > 0;
          for(var p = 0; p < parts.length; p++){
            if(parts[p].length >= 3 && !botWordHit(tokens, parts[p])){ all = false; break; }
          }
          if(all) hit = true;
        }
      }
      if(!hit){
        var ens = B_EN_SUBJ[nm] || B_EN_SUBJ[list[i].name] || null;
        if(ens){
          for(var ei = 0; ei < ens.length; ei++){
            if(botWordHit(tokens, ens[ei])){ hit = true; break; }
          }
        }
      }
      if(hit){
        if(!best || nm.length > botNorm(best.name).length){ best = list[i]; ties = [list[i]]; bestWeak = weakName; }
        else if(nm.length === botNorm(best.name).length){ ties.push(list[i]); }
      }
      weakName = false;
    }
    // B06: a name too short to match safely (AI, IT) is still a name the user
    // said. It is reported, never matched, so the start path can ask instead of
    // starting whatever subject happens to be first.
    var shortHit = [];
    for(var j = 0; j < list.length; j++){
      var sn = botNorm(list[j].name);
      if(!sn || sn.length < 2 || sn.length >= 3) continue;
      if((' ' + botNorm(raw) + ' ').indexOf(' ' + sn + ' ') > -1) shortHit.push(list[j]);
    }
    // R2.3: a two-letter name is a real name for a question («ذاكرت AI قد ايه؟»)
    // and still never enough to start a timer with.
    return { sub: best, ties: ties, shortHit: shortHit, weak: bestWeak };
  }

  // ---- period extraction -------------------------------------------------
  function botPeriod(q, st, now){
    var t = botNorm(q);
    var t0 = deps.midnight(now);
    var out = null;
    var hasLast = botHasPhrase(t, ['اللي فات', 'اللي فاتت', 'الماضي', 'السابق', 'قبل']) || /\b(last|previous)\b/.test(t);
    // B05: longest phrase first, and «امس» needs a word boundary: it sits inside
    // «امسح» (delete), so «امسح آخر جلسة» was read as "yesterday".
    var yesterdayHit = botHasPhrase(t, ['امبارح']) || /(^|\s)امس(\s|$)/.test(t) || /\byesterday\b/.test(t);
    if(botHasPhrase(t, ['اول امبارح', 'أول امبارح', 'قبل امبارح'])) out = { kind: 'day', offset: -2 };
    else if(botHasPhrase(t, ['النهارده', 'اليوم', 'دلوقتي', 'الليله']) || /\btoday\b/.test(t)) out = { kind: 'day', offset: 0 };
    else if(yesterdayHit) out = { kind: 'day', offset: -1 };
    else if(botHasPhrase(t, ['الاسبوعين', 'اسبوعين'])){
      // B05: the last two weeks, not the last one.
      var f3 = deps.addDays(t0, -13);
      return { kind: 'lastN', n: 14, from: f3, to: deps.addDays(t0, 1), pFrom: deps.addDays(f3, -14), pTo: f3,
        label: 'آخر ' + deps.dayCount(14), labelEn: 'the last 14 days', rel: true };
    }
    else if(/(الشهر|شهر|month)/.test(t)) out = { kind: 'month', offset: hasLast ? -1 : 0 };
    else if(/(الاسبوع|اسبوع|week)/.test(t)) out = { kind: 'week', offset: hasLast ? -1 : 0 };
    else if(/(كل الوقت|من الاول|اجمالي عام|all time|ever)/.test(t)) out = { kind: 'all', offset: 0 };
    // "آخر 7 أيام" / "آخر أسبوعين"
    var mN = /اخر\s+(\d{1,3})\s*(يوم|ايام|day|days)/.exec(t);
    if(mN){
      var nRaw = parseInt(mN[1], 10);
      // B05: "the last 0 days" is not a window. It used to be read as seven.
      if(!(nRaw > 0)) return null;
      var n = Math.min(365, nRaw);
      var from = deps.addDays(t0, -(n - 1));
      return { kind: 'lastN', n: n, from: from, to: deps.addDays(t0, 1), pFrom: deps.addDays(from, -n), pTo: from,
        label: 'آخر ' + n + ' يوم', labelEn: 'the last ' + n + ' days', rel: true };
    }
    if(/اخر\s+(اسبوعين|اسبوع|شهرين|شهر)/.test(t)){
      var mm = /اخر\s+(اسبوعين|اسبوع|شهرين|شهر)/.exec(t)[1];
      var days = mm === 'اسبوع' ? 7 : (mm === 'اسبوعين' ? 14 : (mm === 'شهر' ? 30 : 60));
      var f2 = deps.addDays(t0, -(days - 1));
      return { kind: 'lastN', n: days, from: f2, to: deps.addDays(t0, 1), pFrom: deps.addDays(f2, -days), pTo: f2,
        label: 'آخر ' + deps.dayCount(days), labelEn: 'the last ' + days + ' days', rel: true };
    }
    // an explicit range: "من 1/12 لـ 10/12"
    // R2.2: «1/2 ساعه و3/4 ساعه» is two durations, not February to April.
    var rng = /(\d{1,2})[\/\-](\d{1,2}).*?(\d{1,2})[\/\-](\d{1,2})/.exec(t);
    if(rng && /(ساعه|ساعة|دقيقه|دقيقة|hour|min)/.test(t) && !/(من|لـ|الي|إلى|to)/.test(t)) rng = null;
    if(rng){
      var y = new Date(now).getFullYear();
      var a = new Date(y, (+rng[2]) - 1, +rng[1]).getTime();
      var b = new Date(y, (+rng[4]) - 1, +rng[3]).getTime();
      // R2.2: «من 28/12 لـ3/1» crosses the new year; it does not run backwards.
      if(b < a){
        if((+rng[2]) === (+rng[4])){ var sw = a; a = b; b = sw; }
        else b = new Date(y + 1, (+rng[4]) - 1, +rng[3]).getTime();
      }
      return { kind: 'range', from: a, to: deps.addDays(b, 1), pFrom: null, pTo: null,
        label: deps.fmtDayShort(a) + ' – ' + deps.fmtDayShort(b), labelEn: enDate(a) + ' – ' + enDate(b) };
    }
    if(!out) out = { kind: null, offset: 0 };
    if(out.kind === 'all'){
      var ra = deps.rangeOf('all', st, now, 0);
      return { kind: 'all', from: ra.from, to: ra.to, pFrom: null, pTo: null, label: 'كل الوقت', labelEn: 'all time' };
    }
    if(!out.kind) return null;
    var r = deps.rangeOf(out.kind, st, now, out.offset);
    return { kind: out.kind, offset: out.offset, from: r.from, to: r.to, pFrom: r.pFrom, pTo: r.pTo,
      label: r.label, labelEn: botPeriodEn(out.kind, out.offset, r, now) };
  }
  function botPeriodEn(kind, offset, r, now){
    if(kind === 'day') return offset === 0 ? 'today' : (offset === -1 ? 'yesterday' : deps.fmtDayShort(r.from));
    if(kind === 'week') return offset === 0 ? 'this week' : (offset === -1 ? 'last week' : 'the week of ' + deps.fmtDayShort(r.from));
    if(kind === 'month') return offset === 0 ? 'this month' : (offset === -1 ? 'last month' : deps.MONTHS[new Date(r.from).getMonth()] + ' ' + new Date(r.from).getFullYear());
    return 'all time';
  }

  // ---- the knowledge snapshot: built once per question -------------------
  // U-17: one build per question, and one pass over the sessions per build.
  // The subject loop used to walk every session twice per subject (once for
  // the last record, once for the lengths), so its cost was subjects x records
  // and every question paid it twice: bNewAnswer built the snapshot and then
  // botAnswer built it again for provenance. The cache is keyed on the store's
  // revision and the minute, which is what makes it safe: a write bumps rev.
  var knCache = { key: '', kn: null }, knBuilds = 0;
  function botKnowledge(st, now){
    // B11: the goals are part of the answer and are not in the store's revision,
    // so changing the day goal used to leave the old one in the cache for up to
    // a minute. They are in the key now.
    var key = (deps.getRev ? deps.getRev() : '?') + '|' + Math.floor(now / 60000) + '|' +
      (st && st.sessions ? st.sessions.length : 0) + '|' + (st && st.subjects ? st.subjects.length : 0) + '|' +
      (deps.dayGoal ? deps.dayGoal() : 0) + '|' + (deps.weekGoal ? deps.weekGoal() : 0);
    if(knCache.key === key && knCache.kn) return knCache.kn;
    knBuilds++;
    var t0 = deps.midnight(now), ws = deps.startOfWeek(now);
    var today = deps.periodStats(st, t0, deps.addDays(t0, 1), now);
    var week = deps.periodStats(st, ws, deps.addDays(ws, 7), now);
    var monthR = deps.rangeOf('month', st, now, 0);
    var month = deps.periodStats(st, monthR.from, monthR.to, now);
    var all = deps.accAll(st, 'study', now);
    var stk = deps.streaks(st, now);
    var bestKey = null, bestMs = 0;
    for(var k in all.byDay){ if(all.byDay[k] > bestMs){ bestMs = all.byDay[k]; bestKey = k; } }
    var peak = -1;
    for(var h = 0; h < 24; h++){ if(peak < 0 || all.byHour[h] > all.byHour[peak]) peak = h; }
    // v24.6.8: an hour with no minutes is not a peak. The loop above always
    // ends on an hour, so the "no data yet" guards that read kn.peak were dead
    // and a store with no sessions answered «12 ص · 0د».
    if(peak >= 0 && !(all.byHour[peak] > 0)) peak = -1;
    var subs = [], list = st.subjects.filter(function(x){ return !x.archived; });
    // D-06: activityBreakdown() groups the notes of the week's records, so it
    // needs the per-record list (cur.study.items), which periodStats only builds
    // when it is asked for. `week` above stays the aggregate every other field
    // reads; this one is the same window with items, for that one consumer.
    var weekItems = deps.periodStats(st, ws, deps.addDays(ws, 7), now, true);
    // One pass over the sessions for every subject's last record and lengths,
    // and the week's per-subject totals asked for once instead of per subject.
    var weekBySubj = deps.accStudy(st, ws, deps.addDays(ws, 7), now).bySubj;
    var bySid = {}, i, j;
    for(i = 0; i < st.sessions.length; i++){
      var sr = st.sessions[i], b = bySid[sr.sid];
      if(!b) b = bySid[sr.sid] = { last: null, lens: [] };
      // the store is ascending, so the last record seen is the latest one
      if(b.last === null || sr.e > b.last) b.last = sr.e;
      if(sr.e > sr.s) b.lens.push(sr.e - sr.s);
    }
    for(i = 0; i < list.length; i++){
      var s = list[i], got = bySid[s.id] || { last: null, lens: [] };
      var lens = got.lens.sort(function(a, b2){ return a - b2; });
      subs.push({ id: s.id, name: s.name, goal: s.goal || null, weeklyGoal: s.weeklyGoal || null,
        weekMs: weekBySubj[s.id] || 0, allMs: all.bySubj[s.id] || 0, last: got.last,
        medianMs: lens.length ? lens[Math.floor((lens.length - 1) / 2)] : 0 });
    }
    subs.sort(function(a, b){ return b.allMs - a.allMs; });
    var breaksAll = deps.accAll(st, 'break', now);
    var out = {
      now: now, st: st, today: today, week: week, month: month, all: all, brkAll: breaksAll,
      streak: stk, bestDay: bestKey ? { key: bestKey, ms: bestMs } : null,
      peak: peak, peakMs: peak >= 0 ? all.byHour[peak] : 0,
      // activityBreakdown and restPerHourMs both read a period shape ({study, brk}),
      // so the all-time fallback is wrapped in one instead of passing the raw
      // accumulator through.
      // D-06: the week with items when it holds study, otherwise the all-time
      // aggregate asked for items in this one call.
      acts: deps.activityBreakdown(weekItems.study.ms ? weekItems : { study: deps.accAll(st, 'study', now, true), brk: breaksAll }),
      dayGoal: deps.dayGoal(), weekGoal: deps.weekGoal(), subs: subs,
      lastExport: deps.lastExport(), overlaps: deps.findOverlaps(st),
      sessions: st.sessions.length, breaks: st.breaks.length, subjects: st.subjects.length,
      restPerHour: deps.restPerHourMs(week.study.ms ? week : { study: all, brk: breaksAll })
    };
    knCache = { key: key, kn: out };
    return out;
  }

  // ---- reply parts and small bilingual formatters -------------------------
  function S(ar, en){ return { ar: ar, en: en }; }
  // A reply part that is the user's own text (a subject name he chose): it is
  // never translated and the coverage check skips it.
  function SR(name){ return { ar: name, en: name, raw: true }; }
  var EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function hourLabelEn(h){ var ap = h < 12 ? 'AM' : 'PM'; var hh = h % 12; return (hh === 0 ? 12 : hh) + ' ' + ap; }
  function enDate(ms){ var d = new Date(ms); return d.getDate() + ' ' + EN_MONTHS[d.getMonth()]; }
  function enDur(ms){
    if(ms > 0 && ms < 60000) return Math.max(1, Math.round(ms / 1000)) + 's';
    var m = Math.floor(ms / 60000);
    if(m <= 0) return '0m';
    var h = Math.floor(m / 60), mm = m % 60;
    if(h && mm) return h + 'h ' + mm + 'm';
    return h ? h + 'h' : mm + 'm';
  }
  function dur2(ms, en){ return en ? enDur(ms) : deps.fmtDur(ms); }
  function ses2(n, en){ return en ? (n + (n === 1 ? ' session' : ' sessions')) : deps.sesCount(n); }
  function day2(n, en){ return en ? (n + (n === 1 ? ' day' : ' days')) : deps.dayCount(n); }
  function min2(n, en){ return en ? (n + (n === 1 ? ' minute' : ' minutes')) : deps.minCount(n); }
  // v16 (D-01): the user's own words inside a label are wrapped in data-raw so
  // the translator and the coverage check both skip them. One helper, used by
  // the chip renderer and by the diagnostics.
  function botMarkNames(text, names){
    // R2.7: each name was substituted into the HTML the previous name had just
    // written, so a subject called «span» or «data-raw» matched inside that tag
    // and corrupted the markup. One pass with placeholders, then the tags, and
    // the longest name first so «رياضيات متقدمة» wins over «رياضيات».
    var s = String(text), list = (names || []).slice(), i;
    list.sort(function(a, b){ return String(b).length - String(a).length; });
    // a placeholder the escaper leaves alone: control characters are stripped
    var marks = [], PH = '%%mz';
    for(i = 0; i < list.length; i++){
      var nm = String(list[i] || '');
      if(!nm || s.indexOf(nm) < 0) continue;
      var ph = PH + marks.length + '%%';
      marks.push(nm);
      s = s.split(nm).join(ph);
    }
    var h = deps.esc(s);
    for(i = 0; i < marks.length; i++){
      h = h.split(PH + i + '%%').join('<span data-raw>' + deps.esc(marks[i]) + '</span>');
    }
    return h;
  }
  function botReply(intent, shape){
    return { intent: intent, shape: shape || 'stat', head: null, lines: [], steps: [], note: null, chips: [], slots: {} };
  }
  function botPlain(r, en){
    var out = [];
    function put(x){ if(!x) return; var v = (typeof x === 'string') ? x : (en ? x.en : x.ar); if(v) out.push(v); }
    if(r.head){ put(r.head.label); put(r.head.value); put(r.head.unit); }
    for(var i = 0; i < r.lines.length; i++){ put(r.lines[i].k); put(r.lines[i].v); }
    for(var j = 0; j < r.steps.length; j++) put(r.steps[j]);
    put(r.note);
    return out.join(' · ');
  }

  // ---- intent table: weighted keyword groups, most specific first ---------
  var BOT_INTENTS = [
    { id: 'best-streak', kw: [[6, ['اطول سلسله', 'اطول سلسلة', 'best streak', 'longest streak']], [3, ['سلسله', 'سلسلة', 'streak']]] },
    { id: 'current-streak', kw: [[4, ['سلسله', 'سلسلة', 'streak']], [2, ['كام', 'how']]] },
    // v24.5: a bare "يوم" used to sit in the second group at weight 2. It was
    // unreachable while a stop-word guard skipped the token, and reviving it
    // routes "يوم" to a second best-day path whose figure disagrees with this
    // one (1س 30د / 14 Dec against 2س / 17 Dec on the same fixture). The
    // intent is reachable through the first group, so the bare word is out
    // until that disagreement is settled; see the v24.5 review notes.
    { id: 'best-day', kw: [[5, ['افضل يوم', 'احسن يوم', 'اعلي يوم', 'best day']]] },
    { id: 'peak-hours', kw: [[5, ['امتي', 'وقت بذاكر', 'اكتر وقت', 'best time', 'peak']], [3, ['ساعه', 'ساعات', 'hour']]] },
    { id: 'top-subject', kw: [[5, ['اكتر ماده', 'اكتر مادة', 'اكتر ماده ذاكرتها', 'top subject', 'most studied']]] },
    { id: 'least-subject', kw: [[5, ['اقل ماده', 'اقل مادة', 'least subject', 'least studied', 'مهمله', 'مهملة']]] },
    { id: 'last-studied', kw: [[7, ['اخر مره', 'اخر مرة', 'امتي اخر', 'اخر مرة ذاكرت', 'last studied', 'when did i']]] },
    { id: 'rest-ratio', kw: [[5, ['نسبه الراحه', 'كام راحه', 'راحه لكل ساعه', 'عدد الاستراحات', 'rest ratio', 'break ratio']]] },
    { id: 'goal', kw: [[6, ['هدف اليوم', 'هدف النهارده', 'day goal', 'daily goal']], [3, ['هدف', 'goal']]] },
    { id: 'week-goal', kw: [[6, ['هدف الاسبوع', 'هدف اسبوعي', 'week goal', 'weekly goal']]] },
    { id: 'backup-status', kw: [[6, ['نسخه احتياطيه', 'نسخة احتياطية', 'باك اب', 'backup', 'اخر نسخه']], [3, ['نسختي', 'احتياطي', 'احتياطيه', 'نسخه']]] },
    { id: 'records', kw: [[5, ['عدد السجلات', 'كام سجل', 'records', 'how many records']]] },
    { id: 'tags', kw: [[5, ['الانشطه', 'الأنشطة', 'وسوم', 'tags', 'activities']]] },
    { id: 'compare', kw: [[6, ['مقارنه', 'مقارنة', 'compare', 'قارن']], [2, ['افضل من', 'احسن من', 'better than']]] },
    { id: 'plan', kw: [[6, ['خطه', 'خطة', 'plan', 'اقترح', 'اعمل ايه', 'اعمل إيه', 'انظم', 'نظملي']], [3, ['امتحان', 'exam', 'بعد اسبوع', 'بعد يوم']]] },
    { id: 'stop', kw: [[6, ['وقف', 'اقفل الجلسه', 'انهي', 'stop', 'end session']]] },
    { id: 'break', kw: [[5, ['استراحه', 'استراحة', 'break']], [3, ['عايز استراحه', 'خد استراحه', 'عايز راحه', 'خد راحه', 'دقايق راحه', 'وقت راحه', 'عايز ارتاح', 'محتاج ارتاح', 'take a break', 'take a rest']]] },
    { id: 'start', kw: [[5, ['ابدا', 'ابدأ', 'شغل', 'start']], [2, ['ابدا جلسه', 'ابدأ جلسه', 'جلسه جديده', 'start a session', 'start session']]] },
    { id: 'method', kw: [[4, ['ازاي', 'إزاي', 'how do i', 'how to', 'اشرحلي', 'اشرح لي']], [4, ['طريقه', 'طريقة', 'method', 'فاينمان', 'بومودورو', 'لايتنر', 'تكرار متباعد', 'التكرار المتباعد', 'تكرار', 'spaced', 'leitner', 'feynman']], [3, ['احفظ', 'مذاكره صح', 'study better', 'انسي', 'forget', 'تركيز', 'focus', 'مراجعه', 'review']]] },
    { id: 'motivate', kw: [[5, ['مش قادر', 'مش عارف اذاكر', 'زهقت', 'كسل', 'تعبان', 'motivate', 'حمسني', 'حمّسني', 'نسيت اذاكر', 'مليش نفس', 'تعبت', 'شجعني', 'شجعنى']]] },
    { id: 'total', kw: [[4, ['ذاكرت', 'درست', 'studied', 'study time']], [2, ['قد ايه', 'كام', 'how much', 'total']]] }
  ];

  // The question each intent would have answered, so a tie asks instead of
  // picking: the chips are whole questions the user can tap.
  var BOT_TIE_Q = {
    'best-streak': S('ايه اطول سلسلة ايام عندي؟', 'What is my longest streak?'),
    'current-streak': S('السلسلة الحالية كام؟', 'What is my current streak?'),
    'best-day': S('افضل يوم عندي', 'My best day'),
    'peak-hours': S('امتى اكتر وقت بذاكر فيه؟', 'When do I study most?'),
    'top-subject': S('اكتر مادة ذاكرتها', 'Most studied subject'),
    'least-subject': S('اقل مادة', 'Least studied subject'),
    'last-studied': S('امتى اخر مرة ذاكرت؟', 'When did I last study?'),
    'rest-ratio': S('نسبة الراحة عندي كام؟', 'What is my rest ratio?'),
    'goal': S('هدف اليوم كام؟', "What is today's goal?"),
    'week-goal': S('هدف الاسبوع كام؟', 'What is my week goal?'),
    'backup-status': S('ايه حالة نسختي الاحتياطية؟', 'Backup status?'),
    'records': S('عدد السجلات', 'How many records?'),
    'tags': S('الانشطة بتاعتي', 'My activities'),
    'compare': S('قارن الاسبوع ده باللي فات', 'Compare this week with last'),
    'plan': S('اقترح خطة', 'Suggest a plan'),
    'stop': S('وقف الجلسة', 'Stop the session'),
    'break': S('عايز استراحة', 'I want a break'),
    'start': S('ابدا رياضيات', 'Start math'),
    'method': S('ازاي احفظ اسرع؟', 'How do I remember faster?'),
    'motivate': S('مش قادر اذاكر', "I can't study"),
    'total': S('ذاكرت قد ايه النهارده؟', 'How much did I study today?')
  };
  // U-15: every keyword entry in BOT_INTENTS, and whether it can reach its own
  // intent. A keyword that can never match looks exactly like one that can:
  // both sit in the table and pass review, and nothing says so until a user
  // types the sentence. This is the thing that says so.
  function coverage(){
    var out = [];
    for(var i = 0; i < BOT_INTENTS.length; i++){
      var it = BOT_INTENTS[i];
      for(var g = 0; g < it.kw.length; g++){
        var weight = it.kw[g][0], words = it.kw[g][1];
        for(var w = 0; w < words.length; w++){
          var keyword = words[w];
          var q = botNorm(keyword);
          var tokens = botTokens(q);
          // Reachable means the same matcher the scorer uses can find this
          // keyword in a question that is the keyword itself.
          var reachable = botAnyHit(q, tokens, [keyword]);
          var scored = botScore(q, tokens, null);
          out.push({
            intent: it.id, group: g, weight: weight, keyword: keyword,
            reachable: !!reachable,
            topIntent: scored ? scored.id : null,
            topScore: scored ? scored.score : 0
          });
        }
      }
    }
    return out;
  }
  function botScore(q, tokens, sub){
    var best = null, tie = null;
    for(var i = 0; i < BOT_INTENTS.length; i++){
      var it = BOT_INTENTS[i], score = 0, groups = 0;
      for(var g = 0; g < it.kw.length; g++){
        if(botAnyHit(q, tokens, it.kw[g][1])){ score += it.kw[g][0]; groups++; }
      }
      if(score <= 0) continue;
      if(!best || score > best.score){ best = { id: it.id, score: score, groups: groups }; tie = null; }
      else if(score === best.score){
        if(!tie) tie = [{ id: best.id, score: best.score }];
        tie.push({ id: it.id, score: score });
      }
    }
    if(best && tie && tie.length > 1) best.tie = tie;
    // a bare subject name plus a period is a question about that subject
    if(sub && (!best || best.score < 4) && sub.sub) best = { id: 'subject-total', score: 4, groups: 1 };
    return best;
  }

  function botMedianSession(kn){
    var lens = [];
    for(var i = 0; i < kn.st.sessions.length; i++){
      var s = kn.st.sessions[i];
      if(s.e > s.s) lens.push(s.e - s.s);
    }
    lens.sort(function(a, b){ return a - b; });
    return lens.length ? lens[Math.floor((lens.length - 1) / 2)] : 0;
  }
  // v24.1: a window is measured, never implied. The two-hour window is the pair
  // of consecutive hour buckets holding the most minutes. Ties go to the window
  // that starts at the peak hour, then to the earlier start (the loop ascends,
  // so the first of two equal scores is already the earlier one).
  //
  // The answer has three honest states, and this function names all three:
  //   ok:true            the pair is wider than the peak hour alone
  //   why:'thin'         not enough history to pick a window (sessions < 3 or
  //                      fewer than 3 hours that hold any minutes)
  //   why:'flat'         the neighbours are empty, so the peak is all there is
  function botWindow(kn){
    if(!kn || kn.peak < 0 || kn.peakMs <= 0) return { ok: false, why: 'none' };
    var hours = 0, i;
    for(i = 0; i < 24; i++){ if(kn.all.byHour[i] > 0) hours++; }
    if(kn.sessions < 3 || hours < 3) return { ok: false, why: 'thin' };
    var best = -1, bestMs = 0;
    for(i = 0; i < 24; i++){
      var ms = (kn.all.byHour[i] || 0) + (kn.all.byHour[(i + 1) % 24] || 0);
      if(ms <= 0) continue;
      if(best < 0 || ms > bestMs){ best = i; bestMs = ms; }
      else if(ms === bestMs && i === kn.peak && best !== kn.peak){ best = i; }
    }
    if(best < 0) return { ok: false, why: 'thin' };
    if(bestMs <= kn.peakMs) return { ok: false, why: 'flat', start: kn.peak, ms: bestMs };
    return { ok: true, start: best, end: (best + 2) % 24, ms: bestMs };
  }
  function botWindowLabel(win, en){
    if(!win || !win.ok) return '';
    var a = en ? hourLabelEn(win.start) : deps.hourLabel(win.start);
    var b = en ? hourLabelEn(win.end) : deps.hourLabel(win.end);
    return a + ' – ' + b;
  }
  // The two callers that only need a phrase: the plan step and the method note.
  // With a window it names the window; without one it names the peak hour and
  // claims nothing more.
  function botPeakLabel(kn, en){
    if(!kn || kn.peak < 0) return en ? 'no data yet' : 'لسه مفيش بيانات';
    var win = botWindow(kn);
    if(win.ok) return botWindowLabel(win, en);
    return en ? hourLabelEn(kn.peak) : deps.hourLabel(kn.peak);
  }
  // ---- the numbers the plan is allowed to derive ---------------------------
  function botSessionCount(kn, sub){
    if(!sub) return kn.sessions;
    var n = 0;
    for(var i = 0; i < kn.st.sessions.length; i++){ if(kn.st.sessions[i].sid === sub.id) n++; }
    return n;
  }
  function botMedianDay(kn){
    var v = [], k;
    for(k in kn.all.byDay){ if(kn.all.byDay[k] > 0) v.push(kn.all.byDay[k]); }
    if(v.length < 5) return 0;
    v.sort(function(a, b){ return a - b; });
    return v[Math.floor((v.length - 1) / 2)];
  }
  function botMedianBreak(kn){
    var v = [], i, b;
    for(i = 0; i < kn.st.breaks.length; i++){
      b = kn.st.breaks[i];
      if(b.e > b.s) v.push(b.e - b.s);
    }
    if(v.length < 3) return 0;
    v.sort(function(x, y){ return x - y; });
    return v[Math.floor((v.length - 1) / 2)];
  }
  // The subject furthest behind: lowest share of its weekly goal when goals
  // exist, otherwise the least time this week. Only when there is something to
  // compare, and never when the question already named a subject.
  function botBehind(kn, sub){
    if(sub || kn.subs.length < 2) return null;
    var i, withGoal = false, pool = [];
    for(i = 0; i < kn.subs.length; i++){ if(kn.subs[i].weeklyGoal) withGoal = true; }
    for(i = 0; i < kn.subs.length; i++){ if(!withGoal || kn.subs[i].weeklyGoal) pool.push(kn.subs[i]); }
    if(!pool.length) return null;
    pool.sort(function(a, b){
      if(withGoal){
        var ra = a.weekMs / (a.weeklyGoal * 60000), rb = b.weekMs / (b.weeklyGoal * 60000);
        if(ra !== rb) return ra - rb;
      }
      return a.weekMs - b.weekMs;
    });
    return pool[0];
  }

  // ---- the plan: every number it uses is named in the reply ---------------
  function botPlan(kn, sub, deadlineDays, en){
    var r = botReply('plan', 'steps');

    // ---- the daily target. A per-day source is never divided by the deadline:
    // the day goal, the subject's daily goal and his median day are already
    // daily. The only quantity that may be spread over the days left is a
    // weekly total, and when it is, the reply prints the spread it used.
    var perDay = 0, targetWhyAr = 'مفيش هدف متحدد', targetWhyEn = 'no goal set', spreadAr = '', spreadEn = '';
    var weekLeft = (sub && sub.weeklyGoal) ? Math.max(0, sub.weeklyGoal * 60000 - sub.weekMs) : 0;
    var subDayLeft = (sub && sub.goal) ? Math.max(0, sub.goal * 60000 - (kn.today.study.bySubj[sub.id] || 0)) : 0;
    var medDay = botMedianDay(kn);
    if(weekLeft > 0){
      // B09: the week starts on Saturday here, so `7 - getDay()` counted the
      // wrong days every day of the week — nine hours a day on Saturday, four
      // and a half on Friday, for the same 600-minute goal.
      var wsPlan = deps.startOfWeek(kn.now);
      // R2.5: a weekly goal is spent inside this week. Spreading it over a
      // 60-day exam deadline turned 4س 20د into «4 د في اليوم» and told him to
      // study four minutes a day for two months.
      var weekDaysLeft = Math.max(1, 7 - Math.round((deps.midnight(kn.now) - wsPlan) / 86400000));
      var daysLeft = deadlineDays > 0 ? Math.min(deadlineDays, weekDaysLeft) : weekDaysLeft;
      if(daysLeft < 1) daysLeft = 1;
      perDay = Math.ceil(weekLeft / daysLeft);
      targetWhyAr = 'باقي هدف ' + sub.name + ' الأسبوعي';
      targetWhyEn = 'the rest of ' + sub.name + "'s weekly goal";
      spreadAr = ' (' + dur2(weekLeft, false) + ' على ' + day2(daysLeft, false) + ')';
      spreadEn = ' (' + dur2(weekLeft, true) + ' over ' + day2(daysLeft, true) + ')';
    }else if(subDayLeft > 0){
      perDay = subDayLeft;
      targetWhyAr = 'باقي هدف ' + sub.name + ' النهاردة';
      targetWhyEn = 'what is left of ' + sub.name + "'s goal today";
    }else if(kn.dayGoal){
      perDay = Math.max(0, kn.dayGoal * 60000 - kn.today.study.ms);
      targetWhyAr = 'باقي هدف النهاردة';
      targetWhyEn = "what is left of today's goal";
    }else if(medDay > 0){
      perDay = medDay;
      targetWhyAr = 'من وسيط أيامك';
      targetWhyEn = 'from your average day';
    }

    // ---- the session length: his median, or a default that says it is one.
    // A clamp is printed next to his real median, never instead of it.
    var rawLen = (sub && sub.medianMs) ? sub.medianMs : botMedianSession(kn);
    var len, lenTagAr, lenTagEn;
    if(rawLen > 0){
      var rounded = Math.round(rawLen / 300000) * 300000;
      len = Math.max(20 * 60000, Math.min(90 * 60000, rounded));
      if(len !== rounded){
        lenTagAr = '(مقترح — وسيط جلستك ' + dur2(rawLen, false) + ')';
        lenTagEn = '(suggested — your median is ' + dur2(rawLen, true) + ')';
      }else{
        lenTagAr = '(من بياناتك: ' + ses2(botSessionCount(kn, sub), false) + ')';
        lenTagEn = '(from your data: ' + ses2(botSessionCount(kn, sub), true) + ')';
      }
    }else{
      len = 25 * 60000;
      lenTagAr = '(افتراضي)';
      lenTagEn = '(default)';
    }

    // ---- the rest: his median break, then this week's ratio, then a default
    var restMsPerHour = kn.restPerHour, rest, restTagAr, restTagEn;
    var medBreak = botMedianBreak(kn);
    if(medBreak > 0){
      rest = Math.max(1, Math.round(medBreak / 60000));
      restTagAr = '(من بياناتك)';
      restTagEn = '(from your data)';
    }else if(restMsPerHour > 0){
      rest = Math.max(1, Math.round(restMsPerHour / 60000));
      restTagAr = '(من بياناتك)';
      restTagEn = '(from your data)';
    }else{
      rest = 5;
      restTagAr = '(افتراضي)';
      restTagEn = '(default)';
    }
    var restMs = Math.round((perDay / deps.HOUR) * (restMsPerHour || rest * 60000));
    var count = perDay > 0 ? Math.max(1, Math.ceil(perDay / len)) : 0;
    var avgDay = kn.all.ms && kn.streak.days ? kn.all.ms / kn.streak.days : 0;

    // ---- when to study: the measured window, or the peak hour alone
    var win = botWindow(kn), whenAr, whenEn;
    if(win.ok){
      whenAr = 'أحسن نافذة عندك ' + botWindowLabel(win, false);
      whenEn = 'your best window is ' + botWindowLabel(win, true);
    }else if(kn.peak >= 0){
      whenAr = 'أعلى ساعة عندك ' + deps.hourLabel(kn.peak);
      whenEn = 'your peak hour is ' + hourLabelEn(kn.peak);
    }else{
      whenAr = 'لسه مفيش بيانات';
      whenEn = 'no data yet';
    }

    r.head = { label: S('الهدف', 'Target'), value: perDay > 0 ? S(dur2(perDay, false), dur2(perDay, true)) : null, unit: S('لكل يوم', 'per day') };
    r.steps.push(S((deadlineDays > 0 ? 'فاضل ' + day2(deadlineDays, false) : 'من غير موعد') +
      ' · ' + (count > 0 ? ses2(count, false) + ' × ' + dur2(len, false) : dur2(len, false)) +
      ' النهاردة، راحة ' + dur2(restMs, false) + ' ' + restTagAr,
      (deadlineDays > 0 ? deadlineDays + ' days left' : 'no deadline') +
      ' · ' + (count > 0 ? ses2(count, true) + ' of ' + dur2(len, true) : dur2(len, true)) +
      ', with ' + dur2(restMs, true) + ' of rest ' + restTagEn));
    if(win.ok || kn.peak >= 0) r.steps.push(S(whenAr + ' — حطّ الجزء الصعب هناك', whenEn + ' — put the hard part there'));
    r.steps.push(S('راحة ' + rest + ' د كل ' + Math.round(len / 60000) + ' د مذاكرة ' + restTagAr,
      rest + ' minutes of rest per ' + Math.round(len / 60000) + ' minutes of study ' + restTagEn));
    r.lines.push({ k: S('طول الجلسة', 'Session length'), v: S(dur2(len, false) + ' ' + lenTagAr, dur2(len, true) + ' ' + lenTagEn) });
    if(perDay > 0){
      r.lines.push({ k: S('الهدف', 'Target'),
        v: S(dur2(perDay, false) + ' — ' + targetWhyAr + spreadAr, dur2(perDay, true) + ' — ' + targetWhyEn + spreadEn) });
    }
    var behind = botBehind(kn, sub);
    if(behind){
      r.lines.push({ k: S('أقل مادة تقدمًا', 'Furthest behind'),
        v: S(behind.name + ' — ' + dur2(behind.weekMs, false) + (behind.weeklyGoal ? ' من ' + dur2(behind.weeklyGoal * 60000, false) : ' الأسبوع ده'),
          behind.name + ' — ' + dur2(behind.weekMs, true) + (behind.weeklyGoal ? ' of ' + dur2(behind.weeklyGoal * 60000, true) : ' this week')) });
    }
    if(deadlineDays > 0 && avgDay > 0){
      var reachAr = perDay <= avgDay ? 'قريب' : 'أعلى من متوسطك';
      var reachEn = perDay <= avgDay ? 'within reach' : 'above your average';
      r.lines.push({ k: S('متوسطك اليومي', 'Your daily average'),
        v: S(dur2(avgDay, false) + ' — ' + reachAr, dur2(avgDay, true) + ' — ' + reachEn) });
    }

    // ---- one sentence naming every default this answer used, or none
    var defsAr = [], defsEn = [];
    if(lenTagAr.indexOf('افتراضي') > -1){ defsAr.push('طول الجلسة ' + dur2(len, false)); defsEn.push(dur2(len, true) + ' sessions'); }
    if(restTagAr.indexOf('افتراضي') > -1){ defsAr.push('راحة ' + rest + ' د'); defsEn.push(rest + ' minutes of rest'); }
    if(perDay <= 0){
      r.note = S('مفيش هدف متحدد ولسه مفيش بيانات كفاية أحسب منها هدف. حدد هدفك وأنا أحسب اليوم.',
        'No goal is set and there is not enough history to derive one. Set a goal and I will work out the day.');
      r.chips.push({ t: S('حدد هدفك', 'Set your goal'), op: 'goal' });
    }else if(defsAr.length){
      r.note = S('الافتراضيات: ' + defsAr.join('، ') + ' — مش من بياناتك.',
        'Defaults in this plan: ' + defsEn.join(', ') + '. They are not from your data.');
    }
    r.chips.push({ t: S('ابدأ ' + Math.round(len / 60000) + ' د', 'Start ' + Math.round(len / 60000) + 'm'), op: 'target', mins: Math.round(len / 60000), sid: sub ? sub.id : null });
    r.chips.push({ t: S('افتح الإحصائيات', 'Open stats'), op: 'stats' });
    return r;
  }


  // ---- one question in, one structured answer out ------------------------
  /* ---------- v24 · the reasoning layer -----------------------------------
     A question is parsed into a metric, a window, an entity list and an
     aggregation before any answer is written, and every figure in the reply
     is traced back to the field that produced it. Offline, deterministic,
     built only on the numbers this device already holds. Nothing here calls
     the network, loads a model or keeps state of its own. */

  var B_MONTHS = ['يناير','فبراير','مارس','ابريل','مايو','يونيو','يوليو','اغسطس','سبتمبر','اكتوبر','نوفمبر','ديسمبر'];
  var B_WEEKDAYS = ['الاحد','الاتنين','الثلاثاء','الاربع','الخميس','الجمعه','السبت'];
  var B_HOURS = [
    { k: ['بعد الفجر', 'بالفجر', 'الفجر'], from: 3, to: 6, ar: 'بعد الفجر', en: 'after dawn' },
    { k: ['الصبح', 'قبل الضهر', 'صباح'], from: 4, to: 12, ar: 'الصبح', en: 'the morning' },
    { k: ['بعد الضهر', 'الضهر'], from: 12, to: 17, ar: 'بعد الضهر', en: 'the afternoon' },
    { k: ['بعد المغرب', 'بالليل', 'الليل', 'المسا'], from: 17, to: 28, ar: 'بالليل', en: 'the evening' }
  ];
  var B_UNTRACKED = [
    { k: ['امتحان', 'امتحانات', 'exam'], what: 'مواعيد الامتحانات', en: 'exam dates', chip: 'ذاكرت قد ايه الاسبوع ده؟' },
    { k: ['صفحه', 'صفحات', 'page'], what: 'عدد الصفحات', en: 'page counts', chip: 'ذاكرت قد ايه النهارده؟' },
    { k: ['درجاتي', 'درجات', 'درجه', 'درجة', 'grade', 'grades'], what: 'الدرجات', en: 'grades', chip: 'ذاكرت قد ايه الشهر ده؟' },
    { k: ['فاهم', 'فهمت', 'الاستيعاب', 'دروس', 'درس'], what: 'الفهم أو الدروس', en: 'how much you understood', chip: 'ذاكرت قد ايه الاسبوع ده؟' },
    { k: ['اخويا', 'اخويا', 'صحابي', 'حد تاني', 'brother'], what: 'مذاكرة حد تاني', en: 'anyone else', chip: 'ذاكرت قد ايه النهارده؟' },
    { k: ['حضور', 'غياب', 'attendance'], what: 'الحضور والغياب', en: 'attendance', chip: 'ذاكرت قد ايه الشهر ده؟' },
    { k: ['نوم', 'بنام', 'نمت', 'نمنا', 'sleep'], what: 'النوم', en: 'sleep', chip: 'امتي اكتر وقت بذاكر فيه؟' },
    { k: ['كتاب', 'كتب', 'book'], what: 'الكتب', en: 'books', chip: 'عدد السجلات' },
    { k: ['منهج', 'ترم', 'curriculum', 'syllabus'], what: 'المنهج والترم', en: 'the syllabus or the term', chip: 'هدف الاسبوع كام؟' },
    { k: ['زمايلي', 'زملاي', 'زملائي', 'اصحابي', 'peers', 'classmates'], what: 'مذاكرة حد تاني', en: 'anyone else', chip: 'متوسط مذاكرتي في اليوم كام؟' }
  ];

  // every phrase below is normalised before it is looked for, so hamza,
  // taa marbuta and alef maqsura variants all match the same entry
  function bIn(t, list){
    for(var i = 0; i < list.length; i++){
      var w = botNorm(list[i]);
      if(w && t.indexOf(w) > -1) return true;
    }
    return false;
  }

  // a single named day: "يوم 20 اكتوبر" or "20 اكتوبر" or "20/10"
  // R2.2: month and weekday names were found with indexOf, so «ممارسه» matched
  // «مارس» and «الاحداث» matched «الاحد». A name is a word of its own.
  function bHasWord(t, w){
    var at = t.indexOf(w);
    while(at > -1){
      var before = at === 0 ? ' ' : t.charAt(at - 1);
      var after = (at + w.length >= t.length) ? ' ' : t.charAt(at + w.length);
      if(before === ' ' && after === ' ') return true;
      at = t.indexOf(w, at + 1);
    }
    return false;
  }
  function bDateWin(t, now){
    var y = new Date(now).getFullYear(), i, mo = -1, d = -1, at, a, before, after, mb, ma;
    for(i = 0; i < B_MONTHS.length; i++){
      if(!bHasWord(t, B_MONTHS[i])) continue;
      at = t.indexOf(B_MONTHS[i]);
      mo = i;
      before = t.slice(Math.max(0, at - 4), at);
      after = t.slice(at + B_MONTHS[i].length, at + B_MONTHS[i].length + 4);
      // R2.2: «اكتوبر 2026» was read as the 20th, because the day was taken from
      // the first two digits of the year. A day is one or two digits that are
      // not part of a longer number.
      mb = /(\d{1,2})\s*$/.exec(before);
      ma = /^\s*(\d{1,2})(?!\d)/.exec(after);
      if(mb && /\d{3,}/.test(before.slice(-4))) mb = null;
      if(mb) d = parseInt(mb[1], 10);
      else if(ma) d = parseInt(ma[1], 10);
      break;
    }
    if(mo < 0){
      // R2.2: a fraction with a time word after it is a duration, not a date.
      var frac = /(ساعه|ساعة|دقيقه|دقيقة|hour|min)/.test(t) && !/(من|لـ|الي|إلى|to)/.test(t);
      var md = frac ? null : /(?:^|\s)(\d{1,2})\s*\/\s*(\d{1,2})(?:\s|$)/.exec(t);
      if(md){ d = parseInt(md[1], 10); mo = parseInt(md[2], 10) - 1; }
    }
    // R2.2: «اكتوبر 2026» is a month, and «20 اكتوبر 2025» keeps its year.
    // Both used to lose what they said: the month became a date, and the year was
    // replaced by this one.
    var ym = /(?:^|\s)(20\d{2})(?:\s|$)/.exec(t);
    if(ym) y = parseInt(ym[1], 10);
    if(mo >= 0 && (d < 0 || d > 31)){
      var mFrom = new Date(y, mo, 1).getTime(), mTo = new Date(y, mo + 1, 1).getTime();
      if(!isFinite(mFrom) || new Date(mFrom).getMonth() !== mo) return null;
      var mLabel = B_MONTHS[mo] + ' ' + y;
      return { kind: 'month', from: mFrom, to: mTo,
        pFrom: new Date(y, mo - 1, 1).getTime(), pTo: mFrom,
        label: mLabel, labelEn: mLabel, basis: mLabel, offset: 0 };
    }
    if(mo < 0 || d < 1 || d > 31) return null;
    a = new Date(y, mo, d).getTime();
    if(!isFinite(a) || new Date(a).getMonth() !== mo) return null;
    return { kind: 'date', from: a, to: deps.addDays(a, 1), pFrom: deps.addDays(a, -1), pTo: a,
      label: deps.fmtDayShort(a), labelEn: enDate(a), basis: deps.fmtDayShort(a), offset: 0 };
  }

  // the most recent named weekday strictly before today
  function bWeekdayWin(t, now){
    for(var i = 0; i < B_WEEKDAYS.length; i++){
      if(!bHasWord(t, B_WEEKDAYS[i])) continue;
      // R2.2: naming today's weekday («يوم السبت» said on a Saturday) means
      // today, not the Saturday before it.
      var cur = deps.midnight(now), k = 0;
      if(new Date(cur).getDay() === i) k = -1;                 // today
      else do { cur = deps.addDays(cur, -1); k++; } while(new Date(cur).getDay() !== i && k < 8);
      if(new Date(cur).getDay() !== i) return null;
      return { kind: 'date', from: cur, to: deps.addDays(cur, 1), pFrom: deps.addDays(cur, -1), pTo: cur,
        label: deps.fmtDayLong(cur), labelEn: enDate(cur), basis: deps.fmtDayLong(cur), offset: 0 };
    }
    return null;
  }

  // every window named in the question, in the order the words appear, so a
  // two-window question can be answered as a comparison instead of as one side
  function bWindows(t, st, now){
    var hits = [], i, at;
    function add(phrase, kind, offset){
      var w = botNorm(phrase), at = t.indexOf(w);
      if(at > -1) hits.push({ at: at, kind: kind, offset: offset });
    }
    add('الشهر اللي فات', 'month', -1);
    add('الشهر ده', 'month', 0);
    add('الشهر', 'month', 0);
    add('الاسبوع اللي فات', 'week', -1);
    add('الاسبوع ده', 'week', 0);
    add('الاسبوع', 'week', 0);
    add('النهارده', 'day', 0);
    // R2.2: the same word without its first alef is how it is usually written.
    add('انهارده', 'day', 0);
    add('امبارح', 'day', -1);
    add('كل الوقت', 'all', 0);
    add('اجمالي', 'all', 0);
    add('اخر 7 ايام', 'lastN', 7);
    add('اخر اسبوعين', 'lastN', 14);
    hits.sort(function(a, b){ return a.at - b.at; });
    var out = [], seen = {};
    for(i = 0; i < hits.length; i++){
      var key = hits[i].kind + ':' + hits[i].offset;
      if(seen[key]) continue;
      seen[key] = 1;
      if(hits[i].kind === 'lastN'){
        var from = deps.addDays(deps.midnight(now), -(hits[i].offset - 1));
        out.push({ kind: 'lastN', from: from, to: deps.addDays(deps.midnight(now), 1), pFrom: deps.addDays(from, -hits[i].offset), pTo: from,
          label: 'آخر ' + deps.dayCount(hits[i].offset), labelEn: 'the last ' + hits[i].offset + ' days', basis: 'آخر ' + deps.dayCount(hits[i].offset), offset: 0 });
      }else if(hits[i].kind === 'all'){
        var ra = deps.rangeOf('all', st, now, 0);
        out.push({ kind: 'all', from: ra.from, to: ra.to, pFrom: null, pTo: null, label: 'كل الوقت', labelEn: 'all time', basis: 'كل الوقت', offset: 0 });
      }else{
        var r = deps.rangeOf(hits[i].kind, st, now, hits[i].offset);
        out.push({ kind: hits[i].kind, from: r.from, to: r.to, pFrom: r.pFrom, pTo: r.pTo,
          label: r.label, labelEn: botPeriodEn(hits[i].kind, hits[i].offset, r, now), basis: r.label, offset: hits[i].offset });
      }
    }
    return out;
  }

  // every live subject named in the question, left to right
  function bSubs(st, t){
    var out = [], list = (st && st.subjects) || [];
    for(var i = 0; i < list.length; i++){
      var nm = botNorm(list[i].name);
      if(nm.length < 3) continue;
      var at = t.indexOf(nm);
      if(at > -1) out.push({ sub: list[i], at: at });
    }
    out.sort(function(a, b){ return a.at - b.at; });
    return out;
  }

  // v24.6.10: a window that runs past midnight is summed by wrapping the hour
  // back onto the clock, so 17..28 reads the hours after 0 ص instead of
  // stopping at 23. The label of every window is built from these same two
  // numbers, so a total and the range beside it cannot disagree.
  function bHourMsIn(map, from, to){
    var ms = 0;
    for(var h = from; h < to; h++) ms += map[h % 24] || 0;
    return ms;
  }
  function bHourMs(kn, from, to){ return bHourMsIn(kn.all.byHour, from, to); }
  // B02: the hour buckets are per window, not per subject, so a subject named
  // with a daypart is summed from its own records over the same bounds.
  function bHourMsSubj(st, sid, from, to, now, hFrom, hTo){
    var ps = deps.periodStats(st, from, to, now, true), ms = 0, its = (ps.study.items || []);
    for(var i = 0; i < its.length; i++){
      var it = its[i];
      if(sid && it.sid !== sid) continue;
      var d0 = deps.midnight(it.s), d1 = deps.midnight(it.e);
      for(var d = d0; d <= d1; d = deps.addDays(d, 1)){
        var ws = Math.max(it.s, d + hFrom * deps.HOUR), we = Math.min(it.e, d + hTo * deps.HOUR);
        if(we > ws) ms += we - ws;
      }
    }
    return ms;
  }

  function bHead(id, la, le, va, ve, ua, ue){
    var r = botReply(id, 'stat');
    r.head = { label: S(la, le), value: S(va, ve), unit: (ua || ue) ? S(ua, ue) : null };
    return r;
  }
  function bRow(r, ka, ke, va, ve){ r.lines.push({ k: S(ka, ke), v: S(va, ve) }); return r; }
  function bNote(r, a, e){ r.note = S(a, e); return r; }
  function bAll(st, now){ var ra = deps.rangeOf('all', st, now, 0); return { kind: 'all', from: ra.from, to: ra.to, pFrom: null, pTo: null, label: 'كل الوقت', labelEn: 'all time', basis: 'كل الوقت', offset: 0 }; }
  function bRefuse(u){
    var r = botReply('honest', 'list');
    r.head = { label: S('مش عندي بيانات عن ' + u.what, 'I have no data on ' + u.en), value: null, unit: null };
    bNote(r, 'بسجل وقت المذاكرة والجلسات والاستراحات والمواد والأهداف. مفيش حاجة مسجلة عن ' + u.what + '، ومش هخترع رقم.',
      'This app tracks time, sessions, breaks, subjects and goals. No record of ' + u.en + ', so I will not invent a figure.');
    r.chips.push({ t: S('اللي عندي', 'What I have'), op: 'ask', q: u.chip });
    r.slots = { period: 'all', subject: null };
    return r;
  }
  function bDayKeysBetween(st, from, to, now){
    var ps = deps.periodStats(st, from, to, now), out = [];
    for(var k in ps.study.byDay){ if(ps.study.byDay[k] > 0) out.push({ key: k, ms: ps.study.byDay[k] }); }
    out.sort(function(a, b){ return a.key < b.key ? -1 : (a.key > b.key ? 1 : 0); });
    return out;
  }
  function bDaysInWindow(w, now){
    var end = Math.min(w.to, now + 1);
    if(end <= w.from) return 1;
    return Math.max(1, deps.calendarDays(deps.midnight(w.from), deps.midnight(end)) + (deps.midnight(end) === end ? 0 : 1));
  }

  // one question in, one reasoned answer out, or null when the legacy path
  // already answers it correctly
  function bNewAnswer(raw, st, now, ctx, knIn){
    var t = botNorm(raw + ' ' + botEn2Ar(raw));
    if(!t) return null;
    var toks = botTokens(t);
    var kn = knIn || botKnowledge(st, now);
    var subs = bSubs(st, t);
    var sub = subs.length ? subs[0].sub : null;
    var per = botPeriod(raw, st, now) || bDateWin(t, now) || bWeekdayWin(t, now);
    var short = toks.length <= 3 || /^و/.test(botNorm(raw));
    var inheritedSub = false;
    // B03: same rule in the reasoning layer: no subject carried into a plan or a
    // start, and only into a short follow-up.
    var actionQn = bIn(t, ['خطه', 'خطة', 'plan', 'اقترح', 'ابدا', 'ابدأ', 'start', 'نظملي', 'انظم']);
    if(!sub && ctx && ctx.subject && short && !actionQn){
      var cs = st.subjects.filter(function(x){ return x.id === ctx.subject; })[0];
      if(cs){ sub = cs; inheritedSub = true; }
    }
    var ellip = false;
    if(!per && ctx && ctx.period && short){
      if(bIn(t, ['اللي فات', 'الماضي', 'اللي فاتت']) && ctx.period.kind){
        var pv = deps.rangeOf(ctx.period.kind, st, now, (ctx.period.offset || 0) - 1);
        per = { kind: ctx.period.kind, offset: (ctx.period.offset || 0) - 1, from: pv.from, to: pv.to,
          pFrom: pv.pFrom, pTo: pv.pTo, label: pv.label, labelEn: pv.label, basis: pv.label };
      }else{
        per = ctx.period;
      }
      ellip = true;
    }
    var W = per || bAll(st, now);
    if(!W.basis) W.basis = W.label;
    var ps = deps.periodStats(st, W.from, W.to, now);
    var r;

    // ---- 0. what the sentence is, before what it mentions ----------------
    // B02: an action is an action, whatever else the sentence says. The daypart
    // branch used to answer «ابدا رياضيات الصبح» with the morning total and no
    // start chip at all.
    if(bIn(t, ['ابدا', 'ابدأ', 'start', 'وقف', 'اقفل', 'خد استراحه', 'اعمل استراحه', 'ابدا استراحه', 'ابدأ استراحة'])) return null;
    // B02: a greeting is not a question about the morning.
    if(bIn(t, ['صباح الخير', 'صباح الفل', 'مساء الخير', 'مساء الفل', 'السلام عليكم', 'اهلا بيك'])) return null;
    // B05: a day that has not happened has no figure, and saying so is the
    // answer. It used to be read as today or as the current week.
    // R2.1: a future *plan* is not a future *figure*. «اقترح خطه لبكره» and
    // «امتحان الرياضيات بكره، اعمل ايه؟» are answered with a plan; only a
    // question asking what happened tomorrow is refused.
    var planVerb = bIn(t, ['اعمل', 'خطه', 'خطة', 'اقترح', 'انظم', 'نظملي', 'ازاي اذاكر', 'plan', 'ساعدني', 'عايز خطة', 'عايز خطه', 'اعمل ايه', 'اعمل إيه']);
    if(!planVerb && bIn(t, ['بكره', 'بكرة', 'غدا', 'غداً', 'الجاي', 'اللي جاي', 'القادم'])){
      var rf = botReply('honest', 'list');
      rf.head = { label: S('مفيش بيانات عن بكره', 'No data for the future'), value: null, unit: null };
      bNote(rf, 'بسجل اللي حصل، مش اللي هيحصل. اسألني عن النهارده أو عن امبارح.',
        'I record what happened, not what will happen. Ask me about today or yesterday.');
      rf.chips.push({ t: S('ذاكرت قد ايه النهارده؟', 'How much did I study today?'), op: 'ask', q: 'ذاكرت قد ايه النهارده؟' });
      rf.slots = { period: 'future', subject: null };
      return rf;
    }

    // R2.2: «اخر 0 يوم» is not a window. It is asked about, with a way out,
    // instead of falling through to «مش فاهم السؤال».
    if(/اخر\s+0\s*(يوم|ايام|day|days)/.test(t)){
      var zr = botReply('clarify', 'list');
      zr.head = { label: S('آخر 0 يوم', 'The last 0 days'), value: null, unit: null };
      bNote(zr, '«آخر 0 يوم» مش فترة أقدر أحسبها. تقصد آخر يوم واحد، ولا آخر 7 أيام؟',
        'The last 0 days is not a period I can measure. Did you mean the last day, or the last 7 days?');
      zr.chips.push({ t: S('آخر 7 أيام', 'The last 7 days'), op: 'ask', q: 'اخر 7 ايام' });
      zr.chips.push({ t: S('النهارده', 'Today'), op: 'ask', q: 'ذاكرت قد ايه النهارده؟' });
      zr.slots = { period: 'clarify', subject: null };
      return zr;
    }

    // ---- 1. what this app does not track -------------------------------
    if(!planVerb){
      // R2.1: this refusal fired on a single word. «ذاكرت درس الرياضيات قد ايه
      // النهارده؟» asks for a study figure and was refused for saying «درس»;
      // «ازاي انام كويس قبل الامتحان؟» asks how and was refused as an exam-date
      // question. The refusal now needs the sentence to actually ask about the
      // untracked thing.
      var figureAsk = bIn(t, ['قد ايه', 'قد إيه', 'اد ايه', 'كام']);
      var studyTalk = bIn(t, ['ذاكرت', 'ذاكرتي', 'مذاكره', 'مذاكرتي', 'وقت', 'جلسه', 'جلسات']);
      var howAsk = bIn(t, ['ازاي', 'كيف', 'اعمل ايه', 'اعمل إيه']);
      var dateAsk = bIn(t, ['امتى', 'امتي', 'وقت', 'موعد', 'معاد', 'when']);
      if(!(figureAsk && studyTalk) && !(howAsk && !dateAsk)){
        for(var ui = 0; ui < B_UNTRACKED.length; ui++){
          var uu = B_UNTRACKED[ui];
          if(!bIn(t, uu.k)) continue;
          // a date question needs a date word: «الامتحان» alone is not one
          if(uu.what === 'مواعيد الامتحانات' && !dateAsk) continue;
          return bRefuse(uu);
        }
      }
    }
    // B02: «امتى آخر مرة» asks for a time, not for a total in a window. The
    // guard sits after the refusal list, so «امتحان الرياضيات امتى؟» is still
    // refused instead of being answered with a study figure.
    // R2.1: firing here as well as the refusal above sent «كسرت السلسله امتى؟»
    // to the legacy engine, which answered the peak hour, and «امتى افضل يوم؟»
    // to a clarification question. A sentence that names a tracked thing keeps
    // its own branch.
    if(bIn(t, ['اخر مره', 'آخر مره', 'اخر مرة', 'آخر مرة', 'امتى', 'امتي', 'when did']) &&
       !bIn(t, ['سلسله', 'سلسلة', 'streak', 'افضل يوم', 'احسن يوم', 'اعلي يوم', 'كسرت', 'اتكسرت'])) return null;

    // ---- 2. counts ------------------------------------------------------
    if(!bIn(t, ['عدد السجلات', 'كام سجل']) && bIn(t, ['كام استراحه', 'كام استراحة', 'عدد الاستراحات'])){
      // B10: a break that starts before the window and runs into it is one
      // break in this window, which is what its time already counted. Counting
      // only starts made «0 استراحة، وقت الراحة 30د» possible.
      var bc = 0, bi;
      for(bi = 0; bi < st.breaks.length; bi++){ if(st.breaks[bi].e > W.from && st.breaks[bi].s < W.to) bc++; }
      r = bHead('count', 'الاستراحات', 'Breaks', deps.brkCount(bc), bc + (bc === 1 ? ' break' : ' breaks'), W.label, W.labelEn);
      bRow(r, 'وقت الراحة', 'Rest time', deps.fmtDur(deps.periodStats(st, W.from, W.to, now).brk.ms), enDur(deps.periodStats(st, W.from, W.to, now).brk.ms));
      bNote(r, deps.brkCount(bc) + ' مسجلة في ' + W.basis + '.', bc + ' recorded in ' + W.labelEn + '.');
      r.slots = { period: W.kind, subject: null };
      return r;
    }
    if(bIn(t, ['كام ماده', 'كام مادة', 'عدد المواد', 'كام مادة عندي'])){
      var live = st.subjects.filter(function(x){ return !x.archived; }).length;
      var arch = st.subjects.length - live;
      r = bHead('count', 'المواد', 'Subjects', deps.subjCount(live), live + (live === 1 ? ' subject' : ' subjects'), null, null);
      if(arch) bRow(r, 'مؤرشفة', 'Archived', deps.subjCount(arch), arch + (arch === 1 ? ' archived' : ' archived'));
      bNote(r, deps.subjCount(live) + ' شغالة' + (arch ? ' و' + deps.subjCount(arch) + ' مؤرشفة' : '') + '.', live + ' live' + (arch ? ', ' + arch + ' archived' : '') + '.');
      r.slots = { period: 'all', subject: null };
      return r;
    }
    if(sub && bIn(t, ['كام مره', 'كام مرة', 'كام مره ذاكرت', 'how many times'])){
      // R3/C02: one definition for a count. A session belongs to the day it
      // started, so «كام مره ذاكرت رياضيات النهارده؟» and «كام جلسه النهارده؟»
      // count the same way — a 23:00-01:00 session is yesterday's, and the time
      // row still shows the minutes that fell in today.
      var cnt = 0, si3;
      for(si3 = 0; si3 < st.sessions.length; si3++){
        var sc = st.sessions[si3];
        if(sc.sid === sub.id && sc.s >= W.from && sc.s < W.to) cnt++;
      }
      var sms = ps.study.bySubj[sub.id] || 0;
      r = bHead('count', 'مرات مذاكرة ' + sub.name, 'Sessions of ' + sub.name, deps.sesCount(cnt), ses2(cnt, true), W.label, W.labelEn);
      bRow(r, 'إجمالي الوقت', 'Total time', deps.fmtDur(sms), enDur(sms));
      bNote(r, deps.sesCount(cnt) + ' بدأت في ' + W.basis + '، والوقت محسوب بالدقايق اللي جوه الفترة.', cnt + ' session(s) started in ' + W.labelEn + '; the time is the minutes inside the window.');
      r.slots = { period: W.kind, subject: sub.id };
      return r;
    }
    if(!sub && bIn(t, ['عدد الجلسات', 'كام جلسه', 'كام جلسة', 'كم جلسة', 'كام مره ذاكرت', 'كام مرة ذاكرت', 'عدد مرات المذاكرة'])){
      r = bHead('count', 'الجلسات', 'Sessions', deps.sesCount(ps.study.startedCount), ses2(ps.study.startedCount, true), W.label, W.labelEn);
      bRow(r, 'إجمالي الوقت', 'Total time', deps.fmtDur(ps.study.ms), enDur(ps.study.ms));
      bNote(r, deps.sesCount(ps.study.startedCount) + ' بدأت في ' + W.basis + '.', ps.study.startedCount + ' session(s) started in ' + W.labelEn + '.');
      r.slots = { period: W.kind, subject: null };
      return r;
    }

    if(!sub && bIn(t, ['كام يوم', 'عدد الايام', 'ايام بذاكر', 'كم يوم'])){
      var wd3 = ps.days, tot3 = bDaysInWindow(W, now);
      r = bHead('count', 'أيام فيها مذاكرة', 'Days with study', deps.dayCount(wd3), day2(wd3, true), W.label, W.labelEn);
      bRow(r, 'أيام الفترة', 'Days in the window', deps.dayCount(tot3), day2(tot3, true));
      bNote(r, deps.dayCount(wd3) + ' فيها مذاكرة من ' + deps.dayCount(tot3) + ' في ' + W.basis + '.',
        wd3 + ' study days out of ' + tot3 + ' in ' + W.labelEn + '.');
      r.slots = { period: W.kind, subject: null };
      return r;
    }
    // B02: "all time" is a window, not an intent. It used to answer every
    // question that merely mentioned it — «اقل ماده كل الوقت», «افضل يوم كل
    // الوقت», «توزيع المواد كل الوقت» — with the same grand total. The branch
    // now only answers a question whose whole subject is the total.
    var B_OTHER_METRIC = ['اقل', 'اكتر', 'افضل', 'احسن', 'اطول', 'اقصر', 'توزيع', 'فاضيه', 'فاضية', 'منتظم',
      'نسبه', 'نسبة', 'مقارن', 'متوسط', 'وسيط', 'جلسه', 'جلسة', 'ساعه', 'ساعة', 'يوم', 'ماده', 'مادة',
      'مواد', 'استراحه', 'استراحة', 'سلسله', 'سلسلة', 'هدف', 'معدل', 'فرق', 'احصائ', 'إحصائ', 'ترتيب', 'مره', 'مرة'];
    if(!sub && subs.length < 2 && !bIn(t, ['ولا']) && (!per || per.kind === 'all') && !bIn(t, B_OTHER_METRIC) &&
       bIn(t, ['اجمالي', 'كل الوقت', 'الوقت كله', 'من الاول'])){
      var aw = bAll(st, now), aps = deps.periodStats(st, aw.from, aw.to, now);
      r = bHead('total', 'كل الوقت', 'All time', deps.fmtDur(aps.study.ms), enDur(aps.study.ms), null, null);
      bRow(r, 'الجلسات', 'Sessions', deps.sesCount(aps.study.startedCount), ses2(aps.study.startedCount, true));
      bRow(r, 'أيام فيها مذاكرة', 'Study days', deps.dayCount(aps.days), day2(aps.days, true));
      bNote(r, deps.fmtDur(aps.study.ms) + ' في ' + deps.dayCount(aps.days) + ' من أول سجل عندك.',
        enDur(aps.study.ms) + ' over ' + aps.days + ' study days since your first record.');
      r.slots = { period: 'all', subject: null };
      return r;
    }

    // ---- 3. goals, with an owner ---------------------------------------
    if(sub && bIn(t, ['هدف'])){
      var wk = bIn(t, ['اسبوعي', 'weekly', 'الاسبوع']);
      var goalMin = wk ? sub.weeklyGoal : sub.goal;
      var gw = wk ? deps.rangeOf('week', st, now, 0) : deps.rangeOf('day', st, now, 0);
      var gps = deps.periodStats(st, gw.from, gw.to, now);
      var done = gps.study.bySubj[sub.id] || 0;
      if(!goalMin){
        r = bHead('goal-subject', 'هدف ' + sub.name, sub.name + "'s goal", 'مفيش هدف', 'no goal', null, null);
        bNote(r, 'مفيش هدف ' + (wk ? 'أسبوعي' : 'يومي') + ' متحدد لـ ' + sub.name + '. تحسبه من شاشة المواد.',
          'No ' + (wk ? 'weekly' : 'daily') + ' goal is set for ' + sub.name + '.');
        r.chips.push({ t: S('افتح المواد', 'Open subjects'), op: 'subjects' });
      }else{
        var left = Math.max(0, goalMin * 60000 - done);
        var pc = goalMin ? Math.min(100, Math.round((done / (goalMin * 60000)) * 100)) : 0;
        r = bHead('goal-subject', 'هدف ' + sub.name + (wk ? ' الأسبوعي' : ' اليومي'), sub.name + (wk ? ' weekly goal' : ' daily goal'),
          deps.minCount(goalMin), min2(goalMin, true), deps.pctTxt(pc), deps.pctTxt(pc));
        bRow(r, 'ذاكرت', 'Done', deps.fmtDur(done), enDur(done));
        bRow(r, left > 0 ? 'الباقي' : 'زيادة عن الهدف', left > 0 ? 'Left' : 'Over the goal',
          deps.fmtDur(left > 0 ? left : done - goalMin * 60000), enDur(left > 0 ? left : done - goalMin * 60000));
        bNote(r, 'الهدف ' + deps.minCount(goalMin) + ' من شاشة المواد، وذاكرت ' + deps.fmtDur(done) + ' في ' + gw.label + '.',
          'The goal is ' + min2(goalMin, true) + ' from the subjects screen; you did ' + enDur(done) + ' ' + gw.labelEn + '.');
      }
      r.slots = { period: wk ? 'week' : 'day', subject: sub.id, goal: goalMin || null };
      return r;
    }

    // ---- 4. the streak, and the day it broke ---------------------------
    if(bIn(t, ['كسرت السلسله', 'كسرت السلسلة', 'اتكسرت', 'السلسله اتكسرت', 'اخر يوم مذاكرته'])){
      var probe = deps.addDays(deps.midnight(now), -kn.streak.current), broken = null, guard = 0, first = deps.parseDay(Object.keys(kn.all.byDay).sort()[0]);
      while(probe >= deps.midnight(first) && guard++ < 400){
        if((kn.all.byDay[deps.dayKey(probe)] || 0) < deps.STREAK_MIN){ broken = probe; break; }
        probe = deps.addDays(probe, -1);
      }
      r = botReply('streak-break', 'stat');
      if(!broken){
        r.head = { label: S('السلسلة', 'Streak'), value: S('لسه مفيش', 'not yet'), unit: null };
      }else{
        r.head = { label: S('آخر يوم كسر السلسلة', 'The day the streak broke'), value: S(deps.fmtDayShort(broken), enDate(broken)),
          unit: S('من ' + deps.dayCount(deps.calendarDays(deps.midnight(broken), deps.midnight(now))), deps.dayCount(deps.calendarDays(deps.midnight(broken), deps.midnight(now))) + ' ago') };
        bRow(r, 'السلسلة الحالية', 'Current streak', deps.dayCount(kn.streak.current), day2(kn.streak.current, true));
        bNote(r, 'اليوم بيتحسب في السلسلة لو فيه ' + deps.minCount(deps.STREAK_MIN / 60000) + ' مذاكرة على الأقل.',
          'A day counts toward the streak with at least ' + min2(deps.STREAK_MIN / 60000, true) + ' of study.');
      }
      r.slots = { period: 'all', subject: null };
      return r;
    }

    // ---- 5. trend ------------------------------------------------------
    if(bIn(t, ['بتحسن', 'بتتحسن', 'اتحسن', 'زادت', 'قلت', 'تطور', 'احسن من الاول', 'مستواي', 'ترند', 'trend'])){
      var isN = per && per.kind === 'lastN';
      var t7 = isN ? per.from : deps.addDays(deps.midnight(now), -6);
      var tE = isN ? per.to : deps.addDays(deps.midnight(now), 1);
      var p7 = isN ? per.pFrom : deps.addDays(t7, -7);
      var pE = isN ? per.pTo : t7;
      var cur7 = deps.periodStats(st, t7, tE, now).study.ms;
      var prev7 = deps.periodStats(st, p7, pE, now).study.ms;
      var dd = cur7 - prev7;
      var labA = isN ? W.label : 'آخر 7 أيام', labE = isN ? W.labelEn : 'last 7 days';
      r = bHead('trend', dd >= 0 ? 'مذاكرتك بتزيد' : 'مذاكرتك بتقل', dd >= 0 ? 'Your study is up' : 'Your study is down',
        (dd >= 0 ? '+' : '−') + deps.fmtDur(Math.abs(dd)), (dd >= 0 ? '+' : '−') + enDur(Math.abs(dd)), labA, labE);
      bRow(r, labA, labE, deps.fmtDur(cur7), enDur(cur7));
      bRow(r, 'الفترة اللي قبلها', 'The period before', deps.fmtDur(prev7), enDur(prev7));
      bNote(r, 'مقارنة ' + labA + ' بالفترة اللي قبلها، من إجمالي وقت المذاكرة.',
        labE + ' against the period before.');
      r.slots = { period: 'lastN', subject: null };
      return r;
    }

    // ---- 6. averages ---------------------------------------------------
    if(bIn(t, ['متوسط جلسه', 'متوسط جلسة']) && sub){
      var all1 = deps.periodStats(st, W.from, W.to, now);
      var cnt1 = all1.study.subjCount[sub.id] || 0, ms1 = all1.study.bySubj[sub.id] || 0;
      var mean1 = cnt1 > 0 ? Math.round(ms1 / cnt1) : 0;
      var med1 = 0, lens = [], si;
      for(si = 0; si < st.sessions.length; si++){
        if(st.sessions[si].sid === sub.id && st.sessions[si].e > st.sessions[si].s) lens.push(st.sessions[si].e - st.sessions[si].s);
      }
      lens.sort(function(a, b){ return a - b; });
      if(lens.length) med1 = lens[Math.floor((lens.length - 1) / 2)];
      r = bHead('avg', 'متوسط جلسة ' + sub.name, 'Average ' + sub.name + ' session', deps.fmtDur(mean1), enDur(mean1), W.label, W.labelEn);
      bRow(r, 'وسيط الجلسة', 'Median session', deps.fmtDur(med1), enDur(med1));
      bRow(r, 'عدد الجلسات', 'Sessions', deps.sesCount(cnt1), ses2(cnt1, true));
      bNote(r, deps.fmtDur(ms1) + ' على ' + deps.sesCount(cnt1) + ' في ' + W.basis + '.', enDur(ms1) + ' over ' + cnt1 + ' session(s) in ' + W.labelEn + '.');
      r.slots = { period: W.kind, subject: sub.id };
      return r;
    }
    // R2.6: «متوسط جلسه كام؟» is a count question about session length.
    if(!sub && bIn(t, ['متوسط جلسه', 'متوسط الجلسه', 'متوسط الجلسة', 'طول الجلسه', 'طول الجلسة', 'average session'])){
      var asl = deps.periodStats(st, W.from, W.to, now), asN = asl.study.startedCount, asMs = asl.study.ms;
      var asAvg = asN > 0 ? Math.round(asMs / asN) : 0;
      r = bHead('avg', 'متوسط الجلسة', 'Average session', deps.fmtDur(asAvg), enDur(asAvg), W.label, W.labelEn);
      bRow(r, 'عدد الجلسات', 'Sessions', deps.sesCount(asN), ses2(asN, true));
      bNote(r, deps.fmtDur(asMs) + ' على ' + deps.sesCount(asN) + ' في ' + W.basis + '.', enDur(asMs) + ' over ' + asN + ' session(s) in ' + W.labelEn + '.');
      r.slots = { period: W.kind, subject: null };
      return r;
    }
    if(bIn(t, ['متوسط']) && bIn(t, ['في اليوم', 'يومي', 'لكل يوم', 'per day'])){
      var isAll = !bIn(t, ['النهارده', 'امبارح', 'الاسبوع', 'الشهر', 'اخر', 'الفترة']);
      var av = isAll ? bAll(st, now) : W, aps = deps.periodStats(st, av.from, av.to, now);
      var div = isAll ? aps.days : bDaysInWindow(av, now);
      var avg = div > 0 ? Math.round(aps.study.ms / div) : 0;
      r = bHead('avg', 'متوسط المذاكرة في اليوم', 'Average per day', deps.fmtDur(avg), enDur(avg), av.label, av.labelEn);
      bRow(r, 'إجمالي', 'Total', deps.fmtDur(aps.study.ms), enDur(aps.study.ms));
      bRow(r, isAll ? 'أيام فيها مذاكرة' : 'أيام الفترة', isAll ? 'Study days' : 'Days in the period', deps.dayCount(div), day2(div, true));
      bNote(r, deps.fmtDur(aps.study.ms) + ' على ' + deps.dayCount(div) + (isAll ? ' فيها مذاكرة' : ' من الفترة') + '.',
        enDur(aps.study.ms) + ' over ' + div + (isAll ? ' study days' : ' days in the period') + '.');
      r.slots = { period: av.kind, subject: null };
      return r;
    }

    // ---- 7. longest session -------------------------------------------
    if(bIn(t, ['اطول جلسه', 'اطول جلسة'])){
      var acc = deps.accStudy(st, W.from, W.to, now);
      var best = 0, bestId = null, ii;
      for(ii = 0; ii < st.sessions.length; ii++){
        var s0 = st.sessions[ii];
        if(s0.s < W.from || s0.s >= W.to || s0.e <= s0.s) continue;
        // R2.6: «اطول جلسه في رياضيات» is about رياضيات.
        if(sub && s0.sid !== sub.id) continue;
        if(s0.e - s0.s > best){ best = s0.e - s0.s; bestId = s0; }
      }
      r = bHead('longest', (sub ? sub.name + ' · ' : '') + 'أطول جلسة', (sub ? sub.name + ' · ' : '') + 'Longest session',
        deps.fmtDur(best), enDur(best), W.label, W.labelEn);
      if(bestId){
        bRow(r, 'المادة', 'Subject', deps.subjectName(st, bestId.sid), deps.subjectName(st, bestId.sid));
        bRow(r, 'اليوم', 'Day', deps.fmtDayShort(bestId.s), enDate(bestId.s));
      }
      bNote(r, 'أطول جلسة بدأت في ' + W.basis + '، من طول كل سجل.', 'The longest record that started in ' + W.labelEn + '.');
      r.slots = { period: W.kind, subject: sub ? sub.id : null };
      return r;
    }

    // ---- 8. when the day usually starts -------------------------------
    if(bIn(t, ['بتبدا', 'بتبدأ', 'ابدا مذاكرتي', 'اول ما ابدا', 'الساعه كام عاده', 'بتبدأ الساعة'])){
      // R2.7: this walked every session once per day — quadratic, 52 seconds at
      // 73,020 sessions. One pass keeps the earliest start of each day.
      var firsts = {}, kk, jj;
      for(jj = 0; jj < st.sessions.length; jj++){
        var ss = st.sessions[jj];
        if(!(ss.e > ss.s)) continue;
        var dkk = deps.dayKey(ss.s), hh = new Date(ss.s).getHours();
        if(firsts[dkk] === undefined || hh < firsts[dkk]) firsts[dkk] = hh;
      }
      var hv = [];
      for(kk in firsts) hv.push(firsts[kk]);
      hv.sort(function(a, b){ return a - b; });
      var med = hv.length ? hv[Math.floor((hv.length - 1) / 2)] : -1;
      var earliest = hv.length ? hv[0] : -1;
      r = bHead('start-hour', 'بتبدأ مذاكرتك عادة', 'You usually start', med >= 0 ? deps.hourLabel(med) : 'لسه مفيش', med >= 0 ? hourLabelEn(med) : 'not yet', null, null);
      if(earliest >= 0) bRow(r, 'أبدر بداية', 'Earliest start', deps.hourLabel(earliest), hourLabelEn(earliest));
      bNote(r, 'وسيط أول ساعة مذاكرة في ' + deps.dayCount(hv.length) + '.', 'The median first study hour across ' + hv.length + ' days.');
      r.slots = { period: 'all', subject: null };
      return r;
    }

    // ---- 9. which weekday -------------------------------------------------
    if(bIn(t, ['اكتر يوم في الاسبوع', 'افضل يوم في الاسبوع', 'يوم الاسبوع', 'اي يوم بذاكر', 'انهي يوم'])){
      // B04: «افضل يوم الاسبوع اللي فات» is asked about last week, and the answer
      // was the busiest weekday over all time.
      var wdByDay = (W && W.kind && W.kind !== 'all') ? deps.periodStats(st, W.from, W.to, now).study.byDay : kn.all.byDay;
      var wdsum = [0, 0, 0, 0, 0, 0, 0], wk2;
      for(wk2 in wdByDay){ wdsum[new Date(deps.parseDay(wk2)).getDay()] += wdByDay[wk2]; }
      var bw = 0, bi2;
      for(bi2 = 1; bi2 < 7; bi2++){ if(wdsum[bi2] > wdsum[bw]) bw = bi2; }
      var namesAr = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];
      var namesEn = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      r = bHead('weekday', 'أكتر يوم بتذاكر فيه', 'Your busiest weekday', namesAr[bw], namesEn[bw], deps.fmtDur(wdsum[bw]), enDur(wdsum[bw]));
      for(bi2 = 0; bi2 < 7; bi2++){
        if(wdsum[bi2] > 0) bRow(r, namesAr[bi2], namesEn[bi2], deps.fmtDur(wdsum[bi2]), enDur(wdsum[bi2]));
      }
      var wdWin = (W && W.kind && W.kind !== 'all') ? W : null;
      bNote(r, wdWin ? 'مجموع كل يوم في الأسبوع على ' + wdWin.basis + '.' : 'مجموع كل يوم في الأسبوع على كل الوقت.',
        wdWin ? 'Each weekday over ' + wdWin.labelEn + '.' : 'Each weekday over all time.');
      r.slots = { period: wdWin ? wdWin.kind : 'all', subject: null };
      return r;
    }

    // ---- 10. distribution ------------------------------------------------
    if(bIn(t, ['توزيع', 'نسبه كل ماده', 'نسبة كل مادة', 'ترتيب المواد', 'كل ماده قد ايه'])){
      var rows = [], live2 = st.subjects.filter(function(x){ return !x.archived; }), ri;
      for(ri = 0; ri < live2.length; ri++){
        rows.push({ name: live2[ri].name, ms: ps.study.bySubj[live2[ri].id] || 0 });
      }
      rows.sort(function(a, b){ return b.ms - a.ms || (a.name < b.name ? -1 : 1); });
      r = bHead('rank', 'توزيع المواد', 'Subjects', W.label, W.labelEn, deps.fmtDur(ps.study.ms), enDur(ps.study.ms));
      for(ri = 0; ri < Math.min(6, rows.length); ri++){
        bRow(r, rows[ri].name, rows[ri].name, deps.fmtDur(rows[ri].ms), enDur(rows[ri].ms));
      }
      bNote(r, 'كل مادة في ' + W.basis + '.', 'Each subject in ' + W.labelEn + '.');
      r.slots = { period: W.kind, subject: null };
      return r;
    }

    // ---- 11. empty days --------------------------------------------------
    if(bIn(t, ['ايام فاضيه', 'مش بذاكر فيها', 'مش بذاكر خالص', 'ايام من غير مذاكره']) || (bIn(t, ['ايام']) && bIn(t, ['مش بذاكر']))){
      var have = {}, gk;
      for(gk in ps.study.byDay){ if(ps.study.byDay[gk] > 0) have[gk] = 1; }
      var missing = 0, dd2 = deps.midnight(W.from), endD = Math.min(W.to, now + 1), guard2 = 0;
      while(dd2 < endD && guard2++ < 400){
        if(!have[deps.dayKey(dd2)]) missing++;
        dd2 = deps.addDays(dd2, 1);
      }
      r = bHead('gaps', 'أيام من غير مذاكرة', 'Days without study', missing ? deps.dayCount(missing) : 'مفيش', missing ? day2(missing, true) : 'none', W.label, W.labelEn);
      bNote(r, missing ? 'من ' + deps.dayCount(bDaysInWindow(W, now)) + ' في ' + W.basis + '.' : 'كل يوم عدى في ' + W.basis + ' فيه مذاكرة.',
        missing ? 'out of ' + bDaysInWindow(W, now) + ' days in ' + W.labelEn + '.' : 'Every elapsed day in ' + W.labelEn + ' has study.');
      r.slots = { period: W.kind, subject: null };
      return r;
    }

    // ---- 12. regularity --------------------------------------------------
    if(bIn(t, ['منتظم', 'بانتظام', 'منظم في مذاكرتي'])){
      var firstKey = Object.keys(kn.all.byDay).sort()[0];
      var span = deps.calendarDays(deps.midnight(deps.parseDay(firstKey)), deps.midnight(now)) + 1;
      var studied = kn.streak.days;
      var pctReg = span > 0 ? Math.round((studied / span) * 100) : 0;
      r = bHead('regular', 'انتظامك', 'Your regularity', deps.pctTxt(pctReg), deps.pctTxt(pctReg), deps.dayCount(studied) + ' من ' + deps.dayCount(span), studied + ' of ' + span + ' days');
      bRow(r, 'أيام فيها مذاكرة', 'Days with study', deps.dayCount(studied), day2(studied, true));
      bRow(r, 'السلسلة الحالية', 'Current streak', deps.dayCount(kn.streak.current), day2(kn.streak.current, true));
      bNote(r, deps.dayCount(studied) + ' فيها مذاكرة من ' + deps.dayCount(span) + ' من أول سجل عندك.',
        studied + ' study days out of ' + span + ' since your first record.');
      r.slots = { period: 'all', subject: null };
      return r;
    }

    // ---- 13. two subjects, one window ----------------------------------
    var twoWins = bWindows(t, st, now);
    if(twoWins.length === 1 && bIn(t, ['اللي فات', 'الماضي', 'اللي فاتت'])){
      var pw = deps.rangeOf(twoWins[0].kind, st, now, -1);
      twoWins.push({ kind: twoWins[0].kind, from: pw.from, to: pw.to, pFrom: pw.pFrom, pTo: pw.pTo,
        label: pw.label, labelEn: botPeriodEn(twoWins[0].kind, -1, pw, now), basis: pw.label, offset: -1 });
    }
    // B07: «قارن بين رياضيات وفيزياء» names two subjects and no window, and the
    // verb was not in this list, so it fell to the legacy engine and compared
    // today with yesterday across all subjects.
    // R2.2: two windows joined by a comparison word are compared here, before
    // any single-window branch answers half of the question («انهارده ولا امبارح
    // اكتر؟» was answered as yesterday alone).
    if(twoWins.length >= 2 && bIn(t, ['ولا', 'قارن', 'مقارنه', 'مقارنة', 'اكتر', 'احسن', 'افضل', 'compare'])){
      var w1 = twoWins[0], w2 = twoWins[1];
      var p1 = deps.periodStats(st, w1.from, w1.to, now), p2 = deps.periodStats(st, w2.from, w2.to, now);
      var m1 = sub ? (p1.study.bySubj[sub.id] || 0) : p1.study.ms;
      var m2 = sub ? (p2.study.bySubj[sub.id] || 0) : p2.study.ms;
      var dl = m1 - m2;
      var tieWin = (dl === 0);
      r = bHead('compare', (sub ? sub.name + ' · ' : '') + w1.label, (sub ? sub.name + ' · ' : '') + w1.labelEn,
        deps.fmtDur(m1), enDur(m1),
        tieWin ? 'زي بعض' : ((dl > 0 ? '+' : '−') + deps.fmtDur(Math.abs(dl))),
        tieWin ? 'level' : ((dl > 0 ? '+' : '−') + enDur(Math.abs(dl))));
      bRow(r, w2.label, w2.labelEn, deps.fmtDur(m2), enDur(m2));
      bNote(r, tieWin ? 'الفترتين زي بعض بالظبط' + (sub ? ' في ' + sub.name : '') + '.'
        : ((dl > 0 ? 'أكتر بـ ' : 'أقل بـ ') + deps.fmtDur(Math.abs(dl)) + ' من ' + w2.basis + (sub ? ' في ' + sub.name : '') + '.'),
        tieWin ? 'The two windows are level' + (sub ? ' for ' + sub.name : '') + '.'
        : ((dl > 0 ? 'Up ' : 'Down ') + enDur(Math.abs(dl)) + ' on ' + w2.labelEn + (sub ? ' for ' + sub.name : '') + '.'));
      r.slots = { period: w1.kind, subject: sub ? sub.id : null };
      return r;
    }

    // B04: the top subject inside the window the sentence names.
    // the window the sentence names: the resolved period, or the first window the
    // date parser found («الشهر اللي فات» arrives as a window, not as a period)
    var Wnamed = (W && W.kind && W.kind !== 'all') ? W : (twoWins.length ? twoWins[0] : null);
    if(!sub && Wnamed && bIn(t, ['اكتر ماده', 'اكتر مادة', 'اعلي ماده', 'اقل ماده', 'top subject', 'most studied']) &&
       bIn(t, ['ذاكرت', 'مذاكره', 'وقت', 'مذاكرتي'])){
      var W = Wnamed;
      var wps = deps.periodStats(st, W.from, W.to, now), wb = wps.study.bySubj;
      var topId = null, topMs = 0, sid3;
      for(sid3 in wb){ if(wb[sid3] > topMs){ topMs = wb[sid3]; topId = sid3; } }
      if(topId){
        var topSub = null, sj3;
        for(sj3 = 0; sj3 < st.subjects.length; sj3++) if(st.subjects[sj3].id === topId) topSub = st.subjects[sj3];
        if(topSub){
          r = bHead('top-subject', 'أكتر مادة · ' + W.label, 'Most studied · ' + W.labelEn, topSub.name, topSub.name,
            deps.fmtDur(topMs), enDur(topMs));
          bNote(r, 'أكتر مادة في ' + W.basis + ' من إجمالي وقت كل مادة.', 'The most studied subject over ' + W.labelEn + '.');
          r.slots = { period: W.kind, subject: topId };
          return r;
        }
      }
      // an empty window is an answer about that window, not an all-time figure
      r = bHead('top-subject', 'أكتر مادة · ' + W.label, 'Most studied · ' + W.labelEn, null, null, null, null);
      r.head.value = S('مفيش مذاكرة', 'nothing logged');
      bNote(r, 'مفيش مذاكرة مسجلة في ' + W.basis + '.', 'No study logged over ' + W.labelEn + '.');
      r.chips.push({ t: S('اكتر مادة في كل الوقت', 'Most studied ever'), op: 'ask', q: 'ايه اكتر ماده ذاكرتها' });
      r.slots = { period: W.kind, subject: null };
      return r;
    }

    if(subs.length > 1 && (bIn(t, ['ولا', 'احسن من', 'مقارنه', 'مقارنة', 'اكتر من', 'vs', 'قارن', 'بين']) || twoWins.length >= 2)){
      var cw = twoWins.length ? twoWins[0] : W;
      var cps = deps.periodStats(st, cw.from, cw.to, now);
      var ea = subs[0].sub, eb = subs[1].sub;
      var am = cps.study.bySubj[ea.id] || 0, bm = cps.study.bySubj[eb.id] || 0;
      // B07: a tie is a state, not a winner. 60 minutes each used to name the
      // first subject as the one studied more.
      var tieSubs = (am === bm);
      var bigger = am > bm ? ea : (bm > am ? eb : null), biggerMs = tieSubs ? am : (am > bm ? am : bm);
      // R2.1: bHead wraps its value in S() itself. Handing it an S() here wrapped
      // it twice and the screen rendered «[object Object]».
      r = bHead('compare', cw.label, cw.labelEn,
        tieSubs ? 'متعادلين' : bigger.name, tieSubs ? 'level' : bigger.name,
        deps.fmtDur(biggerMs), enDur(biggerMs));
      bRow(r, ea.name, ea.name, deps.fmtDur(am), enDur(am));
      bRow(r, eb.name, eb.name, deps.fmtDur(bm), enDur(bm));
      bNote(r, (tieSubs ? 'المادتين متساويتين في ' : 'المادتين على نفس الفترة ') + cw.basis + '، من إجمالي وقت كل مادة.' +
        (twoWins.length > 1 ? ' المقارنة على «' + cw.basis + '» بس.' : ''),
        (tieSubs ? 'Level over ' : 'Both subjects over ') + cw.labelEn + '.' +
        (twoWins.length > 1 ? ' Compared on ' + cw.label + ' only.' : ''));
      r.slots = { period: cw.kind, subject: tieSubs ? null : bigger.id };
      return r;
    }

    // ---- 14. two windows, one comparison -------------------------------
    // B04: a comparison needs a comparison shape. A bare «اكتر» turned «ايه اكتر
    // ماده ذاكرتها الشهر اللي فات؟» into a month-against-month comparison.
    if(twoWins.length >= 2 && bIn(t, ['قارن', 'مقارنه', 'مقارنة', 'ولا', 'باللي فات', 'احسن من', 'افضل من', 'compare'])){
      var w1 = twoWins[0], w2 = twoWins[1];
      var p1 = deps.periodStats(st, w1.from, w1.to, now), p2 = deps.periodStats(st, w2.from, w2.to, now);
      // B07: a subject named with two windows is compared inside that subject.
      // It used to compare all subjects and ignore the name.
      var m1 = sub ? (p1.study.bySubj[sub.id] || 0) : p1.study.ms;
      var m2 = sub ? (p2.study.bySubj[sub.id] || 0) : p2.study.ms;
      var dl = m1 - m2;
      var tieWin = (dl === 0);
      r = bHead('compare', (sub ? sub.name + ' · ' : '') + w1.label, (sub ? sub.name + ' · ' : '') + w1.labelEn,
        deps.fmtDur(m1), enDur(m1),
        tieWin ? 'زي بعض' : ((dl > 0 ? '+' : '−') + deps.fmtDur(Math.abs(dl))),
        tieWin ? 'level' : ((dl > 0 ? '+' : '−') + enDur(Math.abs(dl))));
      bRow(r, w2.label, w2.labelEn, deps.fmtDur(m2), enDur(m2));
      bNote(r, tieWin ? 'الفترتين زي بعض بالظبط' + (sub ? ' في ' + sub.name : '') + '.'
        : ((dl > 0 ? 'أكتر بـ ' : 'أقل بـ ') + deps.fmtDur(Math.abs(dl)) + ' من ' + w2.basis + (sub ? ' في ' + sub.name : '') + '.'),
        tieWin ? 'The two windows are level' + (sub ? ' for ' + sub.name : '') + '.'
        : ((dl > 0 ? 'Up ' : 'Down ') + enDur(Math.abs(dl)) + ' on ' + w2.labelEn + (sub ? ' for ' + sub.name : '') + '.'));
      r.slots = { period: w1.kind, subject: sub ? sub.id : null };
      return r;
    }

    // ---- 15. best and worst day inside a window ------------------------
    if(bIn(t, ['اكتر يوم', 'افضل يوم', 'اطول يوم', 'اعلي يوم', 'احسن يوم'])){
      var bd = bDayKeysBetween(st, W.from, W.to, now);
      r = botReply('best-day', 'stat');
      if(!bd.length){
        r.head = { label: S('أفضل يوم', 'Best day'), value: S('لسه مفيش', 'not yet'), unit: null };
        bNote(r, 'مفيش مذاكرة مسجلة في ' + W.basis + '.', 'Nothing logged in ' + W.labelEn + '.');
      }else{
        var top = bd[0], ti;
        for(ti = 1; ti < bd.length; ti++){ if(bd[ti].ms > top.ms) top = bd[ti]; }
        r.head = { label: S('أفضل يوم', 'Best day'), value: S(deps.fmtDur(top.ms), enDur(top.ms)), unit: S(deps.fmtDayShort(deps.parseDay(top.key)), enDate(deps.parseDay(top.key))) };
        bNote(r, 'أعلى يوم في ' + W.basis + ' من ' + deps.dayCount(bd.length) + ' فيها مذاكرة.',
          'The highest day in ' + W.labelEn + '.');
      }
      r.slots = { period: W.kind, subject: null };
      return r;
    }
    if(bIn(t, ['اقل يوم', 'اضعف يوم', 'اسوا يوم', 'أسوأ يوم', 'وحش يوم', 'worst day'])){
      var sd = bDayKeysBetween(st, W.from, W.to, now);
      r = botReply('worst-day', 'stat');
      if(!sd.length){
        r.head = { label: S('أقل يوم', 'Smallest day'), value: S('لسه مفيش', 'not yet'), unit: null };
      }else{
        var low = sd[0], si2;
        for(si2 = 1; si2 < sd.length; si2++){ if(sd[si2].ms < low.ms) low = sd[si2]; }
        r.head = { label: S('أقل يوم', 'Smallest day'), value: S(deps.fmtDur(low.ms), enDur(low.ms)), unit: S(deps.fmtDayShort(deps.parseDay(low.key)), enDate(deps.parseDay(low.key))) };
        bNote(r, 'أقل يوم فيه مذاكرة في ' + W.basis + '.', 'The smallest day in ' + W.labelEn + '.');
      }
      r.slots = { period: W.kind, subject: null };
      return r;
    }

    // ---- 16. projection to the week goal -------------------------------
    if(bIn(t, ['هيتحقق', 'هوصل', 'لو كملت', 'بالمعدل', 'هخلص الهدف'])){
      // R2.5: every goal source counts. With no general weekly goal, the
      // subjects' own weekly goals are the target.
      var wgv = deps.weekGoal(), wr = deps.rangeOf('week', st, now, 0);
      if(!wgv){
        var subjSum = 0, sgi;
        for(sgi = 0; sgi < kn.subs.length; sgi++) if(!kn.subs[sgi].archived && kn.subs[sgi].weeklyGoal) subjSum += kn.subs[sgi].weeklyGoal;
        if(subjSum > 0) wgv = subjSum;
      }
      var wps2 = deps.periodStats(st, wr.from, wr.to, now);
      var leftMs = wgv * 60000 - wps2.study.ms;
      // R2.5: the days left are counted the same way the plan counts them —
      // including today — so the two answers cannot disagree about the window.
      var remain = Math.max(1, 7 - Math.round((deps.midnight(now) - deps.startOfWeek(now)) / 86400000));
      r = botReply('projection', 'stat');
      if(!wgv){
        r.head = { label: S('هدف الأسبوع', 'Week goal'), value: S('مفيش هدف', 'no goal'), unit: null };
        bNote(r, 'حدد هدف أسبوعي الأول وأنا أحسبلك إمتى تخلصه.', 'Set a weekly goal first.');
      }else if(leftMs <= 0){
        r.head = { label: S('هدف الأسبوع', 'Week goal'), value: S('خلصته', 'already done'), unit: null };
      }else{
        var perDay2 = Math.round(leftMs / remain / 60000);
        r.head = { label: S('محتاج في اليوم', 'You need per day'), value: S(deps.fmtDur(perDay2 * 60000), enDur(perDay2 * 60000)), unit: S('على ' + deps.dayCount(remain), 'over ' + remain + ' day(s)') };
        bRow(r, 'الباقي من الهدف', 'Left of the goal', deps.fmtDur(leftMs), enDur(leftMs));
        bRow(r, 'ذاكرت الأسبوع ده', 'This week', deps.fmtDur(wps2.study.ms), enDur(wps2.study.ms));
        // R2.5: a projection answers yes or no at the rate he actually keeps.
        var avgDay2 = botMedianDay(kn);
        var verdictAr, verdictEn;
        if(avgDay2 > 0 && perDay2 * 60000 <= avgDay2){ verdictAr = 'أيوه، بمعدلك الحالي توصل'; verdictEn = 'Yes, at your current rate'; }
        else if(avgDay2 > 0){ verdictAr = 'لأ، محتاج تزود ' + deps.fmtDur(perDay2 * 60000 - avgDay2) + ' في اليوم'; verdictEn = 'Not at your current rate: ' + enDur(perDay2 * 60000 - avgDay2) + ' more per day'; }
        else { verdictAr = 'لسه مفيش معدل يوم أحسب عليه'; verdictEn = 'No daily rate to project from yet'; }
        r.head.unit = S(verdictAr, verdictEn);
        bNote(r, 'باقي ' + deps.fmtDur(leftMs) + ' على ' + deps.dayCount(remain) + ' فاضلين في الأسبوع، ومعدلك اليومي ' + deps.fmtDur(avgDay2) + '.',
          enDur(leftMs) + ' left over ' + remain + ' remaining day(s) this week, at a daily rate of ' + enDur(avgDay2) + '.');
      }
      r.slots = { period: 'week', subject: null };
      return r;
    }

    // ---- 17. morning, afternoon, night ----------------------------------
    // v24.6.9: the night window runs past midnight. It used to stop at 23, so
    // a session at 1-3 ص landed in neither window: both lines printed «0د» and
    // the answer still named a side, and it named one on an empty store too.
    // v24.6.10: three windows, not two. 12 م-5 م sat outside both sides, which
    // is where the biggest block of this user's study is, so the answer could
    // not name it and an afternoon-only store was told «مفيش بيانات». The
    // table below is the only place the bounds are written: the sums, the
    // labels and the winner all read it, and the three windows tile the day
    // with no gap and no overlap (4-12, 12-17, 17-28).
    if(bIn(t, ['الصبح ولا', 'بالليل ولا', 'الصبح ولا بالليل', 'صباح ولا ليل'])){
      var dpW = [
        { from: 4, to: 12, ar: 'الصبح', en: 'the morning', rowEn: 'Morning' },
        { from: 12, to: 17, ar: 'بعد الضهر', en: 'the afternoon', rowEn: 'Afternoon' },
        { from: 17, to: 28, ar: 'بالليل', en: 'the evening', rowEn: 'Evening' }   // 5 م .. 4 ص
      ];
      var dpMs = [], dpTop = 0, di;
      for(di = 0; di < dpW.length; di++) dpMs[di] = bHourMs(kn, dpW[di].from, dpW[di].to);
      for(di = 1; di < dpW.length; di++) if(dpMs[di] > dpMs[dpTop]) dpTop = di;
      var dpTies = 0;
      for(di = 0; di < dpW.length; di++) if(dpMs[di] === dpMs[dpTop]) dpTies++;
      var dpRowK = function(w){ return w.ar + ' (' + deps.hourLabel(w.from % 24) + ' لـ ' + deps.hourLabel(w.to % 24) + ')'; };
      var dpRowKe = function(w){ return w.rowEn + ' (' + hourLabelEn(w.from % 24) + ' to ' + hourLabelEn(w.to % 24) + ')'; };
      var dpRows = function(rep){
        for(var dj = 0; dj < dpW.length; dj++) bRow(rep, dpRowK(dpW[dj]), dpRowKe(dpW[dj]), deps.fmtDur(dpMs[dj]), enDur(dpMs[dj]));
        bRow(rep, 'كل المذاكرة', 'All study', deps.fmtDur(kn.all.ms), enDur(kn.all.ms));
      };
      if(!(dpMs[dpTop] > 0)){
        r = bHead('daypart', 'الصبح ولا العصر ولا بالليل', 'Morning, afternoon or evening', 'مفيش بيانات', 'no data', null, null);
        dpRows(r);
        bNote(r, 'مفيش ولا دقيقة مسجلة في النوافذ التلاتة، فمفيش ناحية أختارها.', 'Not one minute is logged in the three windows, so there is no side to pick.');
        r.slots = { period: 'all', subject: null };
        return r;
      }
      if(dpTies > 1){
        r = bHead('daypart', 'النوافذ زي بعض', 'The windows are level', 'زي بعض', 'level', null, null);
      }else{
        r = bHead('daypart', 'بتذاكر أكتر ' + dpW[dpTop].ar, 'You study more in ' + dpW[dpTop].en,
          dpW[dpTop].ar, dpW[dpTop].en, deps.fmtDur(dpMs[dpTop]), enDur(dpMs[dpTop]));
      }
      dpRows(r);
      bNote(r, (dpTies > 1 ? 'أعلى ناحية عندك مش لوحدها، فمفيش واحدة أختارها. ' : '') +
        'النوافذ التلاتة بتغطي اليوم كله، والمجموع هو كل مذاكرتك.',
        (dpTies > 1 ? 'The top window is not alone, so there is no single one to pick. ' : '') +
        'The three windows cover the whole day, and their total is all your study.');
      r.slots = { period: 'all', subject: null };
      return r;
    }

    // ---- 18. one daypart, on its own, inside the window the question named --
    for(var hi = 0; hi < B_HOURS.length; hi++){
      if(!bIn(t, B_HOURS[hi].k)) continue;
      // v24.6.10: the same bounds the comparison uses, so «بالليل» on its own
      // counts the hours after midnight too instead of stopping at 11 م.
      var hms = sub ? bHourMsSubj(st, sub.id, W.from, W.to, now, B_HOURS[hi].from, B_HOURS[hi].to)
                    : bHourMsIn(ps.study.byHour, B_HOURS[hi].from, B_HOURS[hi].to), dAll = (W.kind === 'all');
      r = bHead('daypart', 'مذاكرة ' + (sub ? sub.name + ' ' : '') + B_HOURS[hi].ar + (dAll ? '' : ' · ' + W.label),
        'Study ' + (sub ? 'of ' + sub.name + ' ' : '') + B_HOURS[hi].en + (dAll ? '' : ' · ' + W.labelEn),
        hms > 0 ? deps.fmtDur(hms) : 'مفيش', hms > 0 ? enDur(hms) : 'none',
        dAll ? 'كل الوقت' : null, dAll ? 'all time' : null);
      if(hms > 0){
        bRow(r, 'الساعات', 'Hours', deps.hourLabel(B_HOURS[hi].from % 24) + ' – ' + deps.hourLabel(B_HOURS[hi].to % 24), hourLabelEn(B_HOURS[hi].from % 24) + ' – ' + hourLabelEn(B_HOURS[hi].to % 24));
        bNote(r, deps.fmtDur(hms) + (dAll ? ' في النافذة دي على كل الوقت.' : ' في النافذة دي في ' + W.basis + '.'),
          enDur(hms) + (dAll ? ' in that window over all time.' : ' in that window in ' + W.labelEn + '.'));
      }else{
        bNote(r, dAll ? 'مفيش ولا دقيقة مسجلة في النافذة دي على كل الوقت.' : 'مفيش ولا دقيقة مسجلة في النافذة دي في ' + W.basis + '.',
          dAll ? 'Not one minute is logged in that window.' : 'Not one minute is logged in that window in ' + W.labelEn + '.');
      }
      r.slots = { period: W.kind, subject: sub ? sub.id : null };
      return r;
    }

    // ---- 19. a single named day, or a month named by name ----------------
    if(W.kind === 'date' || W.kind === 'month'){
      var dps = deps.periodStats(st, W.from, W.to, now);
      r = bHead('total', W.label, W.labelEn, deps.fmtDur(dps.study.ms), enDur(dps.study.ms), null, null);
      if(dps.study.ms > 0){
        bRow(r, 'الجلسات', 'Sessions', deps.sesCount(dps.study.startedCount), ses2(dps.study.startedCount, true));
        bNote(r, deps.fmtDur(dps.study.ms) + ' في ' + W.basis + '.', enDur(dps.study.ms) + ' on ' + W.labelEn + '.');
      }else{
        var keys3 = Object.keys(kn.all.byDay).sort();
        var firstRec = keys3.length ? deps.parseDay(keys3[0]) : now;
        bNote(r, 'مفيش مذاكرة مسجلة في ' + W.basis + '.' + (W.from < firstRec ? ' ومفيش بيانات قبل ' + deps.fmtDayShort(firstRec) + '.' : ''),
          'Nothing logged on ' + W.labelEn + '.' + (W.from < firstRec ? ' Your first record is ' + enDate(firstRec) + '.' : ''));
      }
      r.slots = { period: W.kind === 'month' ? 'month' : 'date', subject: null };
      return r;
    }

    // ---- 20. a duration about an inherited subject ---------------------
    if(inheritedSub && bIn(t, ['كام ساعه', 'كام ساعة', 'قد ايه', 'قد إيه', 'وقت', 'كام دقيقه'])){
      var ims = ps.study.bySubj[sub.id] || 0;
      r = bHead('subject-total', W.label, W.labelEn, deps.fmtDur(ims), enDur(ims), sub.name, sub.name);
      if(ims > 0){
        bRow(r, 'الجلسات', 'Sessions', deps.sesCount(ps.study.subjCount[sub.id] || 0), ses2(ps.study.subjCount[sub.id] || 0, true));
        bNote(r, deps.fmtDur(ims) + ' لـ ' + sub.name + ' في ' + W.basis + '.', enDur(ims) + ' for ' + sub.name + ' in ' + W.labelEn + '.');
      }else{
        bNote(r, 'مفيش مذاكرة مسجلة لـ ' + sub.name + ' في ' + W.basis + '.', 'Nothing logged for ' + sub.name + ' in ' + W.labelEn + '.');
      }
      r.slots = { period: W.kind, subject: sub.id };
      return r;
    }


    // ---- 21. the subject with nothing, counted honestly ----------------
    if(bIn(t, ['اقل ماده', 'اقل مادة', 'مهمله', 'مهملة', 'مش بذاكرها'])){
      var live3 = st.subjects.filter(function(x){ return !x.archived; }), low2 = null, li;
      for(li = 0; li < live3.length; li++){
        var m2 = ps.study.bySubj[live3[li].id] || 0;
        if(!low2 || m2 < low2.ms) low2 = { sub: live3[li], ms: m2 };
      }
      r = botReply('least-subject', 'list');
      if(!low2){
        r.head = { label: S('مفيش مواد متسجلة', 'No subjects logged'), value: null, unit: null };
        r.chips.push({ t: S('ضيف مادة', 'Add a subject'), op: 'subjects' });
      }else{
        var zeros = 0, zi;
        for(zi = 0; zi < live3.length; zi++){ if((ps.study.bySubj[live3[zi].id] || 0) === 0) zeros++; }
        r.head = { label: S('أقل مادة', 'Least studied'), value: SR(low2.sub.name), unit: S(W.label, W.labelEn) };
        bRow(r, 'إجمالي', 'Total', deps.fmtDur(low2.ms), enDur(low2.ms));
        bRow(r, 'الأسبوع ده', 'This week', deps.fmtDur(deps.periodStats(st, deps.rangeOf('week', st, now, 0).from, deps.rangeOf('week', st, now, 0).to, now).study.bySubj[low2.sub.id] || 0), enDur(deps.periodStats(st, deps.rangeOf('week', st, now, 0).from, deps.rangeOf('week', st, now, 0).to, now).study.bySubj[low2.sub.id] || 0));
        if(low2.ms === 0) bNote(r, 'عندك ' + deps.subjCount(zeros) + ' من غير جلسة في ' + W.basis + '.', zeros + ' subject(s) with no session at all in ' + W.labelEn + '.');
        else bNote(r, 'أقل مادة في ' + W.basis + ' من إجمالي وقت كل مادة.', 'The smallest subject total in ' + W.labelEn + '.');
      }
      r.slots = { period: W.kind, subject: low2 ? low2.sub.id : null };
      return r;
    }

    // ---- 22. an elliptical follow-up about the previous window ----------
    if(ellip && !sub && !bIn(t, ['هدف', 'سلسله', 'سلسلة'])){
      var eps = deps.periodStats(st, W.from, W.to, now);
      r = bHead('total', W.label, W.labelEn, deps.fmtDur(eps.study.ms), enDur(eps.study.ms), null, null);
      bRow(r, 'الجلسات', 'Sessions', deps.sesCount(eps.study.startedCount), ses2(eps.study.startedCount, true));
      bNote(r, deps.fmtDur(eps.study.ms) + ' في ' + W.basis + '.', enDur(eps.study.ms) + ' in ' + W.labelEn + '.');
      r.slots = { period: W.kind, subject: null };
      return r;
    }

    return null;
  }

  /* ---------- v24 · provenance -------------------------------------------
     Every figure a reply prints is traced to the field it came from. The
     ledger is built from the state in the same turn, so a number that no
     field produces shows up as an empty source instead of passing as data. */
  function bProvAdd(map, v, src){
    var s = String(v === null || v === undefined ? '' : v), re = /\d+/g, m;
    while((m = re.exec(s))){ if(!(m[0] in map)) map[m[0]] = src; }
  }
  function bProvMap(st, now, kn){
    var map = {}, i, k, w, ps;
    function win(kind, off, tag){
      w = deps.rangeOf(kind, st, now, off);
      ps = deps.periodStats(st, w.from, w.to, now);
      bProvAdd(map, deps.fmtDur(ps.study.ms), 'periodStats(' + tag + ').study.ms');
      bProvAdd(map, enDur(ps.study.ms), 'periodStats(' + tag + ').study.ms');
      bProvAdd(map, deps.fmtDur(ps.brk.ms), 'periodStats(' + tag + ').brk.ms');
      bProvAdd(map, ps.study.startedCount, 'periodStats(' + tag + ').study.startedCount');
      bProvAdd(map, deps.sesCount(ps.study.startedCount), 'periodStats(' + tag + ').study.startedCount');
      bProvAdd(map, ps.days, 'periodStats(' + tag + ').days');
      bProvAdd(map, deps.dayCount(ps.days), 'periodStats(' + tag + ').days');
      bProvAdd(map, deps.fmtDur(ps.avg), 'periodStats(' + tag + ').avg');
      bProvAdd(map, ps.breakPct, 'periodStats(' + tag + ').breakPct');
      bProvAdd(map, deps.pctTxt(ps.breakPct), 'periodStats(' + tag + ').breakPct');
      for(k in ps.study.bySubj){
        bProvAdd(map, deps.fmtDur(ps.study.bySubj[k]), 'bySubj(' + k + ')');
        bProvAdd(map, enDur(ps.study.bySubj[k]), 'bySubj(' + k + ')');
      }
      for(k in ps.study.subjCount){
        bProvAdd(map, ps.study.subjCount[k], 'subjCount(' + k + ')');
        bProvAdd(map, deps.sesCount(ps.study.subjCount[k] || 0), 'subjCount(' + k + ')');
      }
    }
    win('day', 0, 'day');
    win('day', -1, 'yesterday');
    win('week', 0, 'week');
    win('week', -1, 'lastWeek');
    win('month', 0, 'month');
    win('month', -1, 'lastMonth');
    win('all', 0, 'all');
    // every day the history holds, with its date in both languages
    for(k in kn.all.byDay){
      bProvAdd(map, deps.fmtDur(kn.all.byDay[k]), 'byDay(' + k + ')');
      bProvAdd(map, enDur(kn.all.byDay[k]), 'byDay(' + k + ')');
      bProvAdd(map, deps.fmtDayShort(deps.parseDay(k)), 'byDay.key');
      bProvAdd(map, enDate(deps.parseDay(k)), 'byDay.key');
      bProvAdd(map, deps.fmtDayLong(deps.parseDay(k)), 'byDay.key');
    }
    // the hours map, both labels for every hour
    for(i = 0; i < 24; i++){
      bProvAdd(map, deps.fmtDur(kn.all.byHour[i] || 0), 'byHour(' + i + ')');
      bProvAdd(map, deps.hourLabel(i), 'byHour.hour');
    }
    // streaks, goals, subjects, records
    bProvAdd(map, kn.streak.current, 'streaks().current');
    bProvAdd(map, deps.dayCount(kn.streak.current), 'streaks().current');
    bProvAdd(map, day2(kn.streak.current, true), 'streaks().current');
    bProvAdd(map, kn.streak.best, 'streaks().best');
    bProvAdd(map, deps.dayCount(kn.streak.best), 'streaks().best');
    bProvAdd(map, day2(kn.streak.best, true), 'streaks().best');
    bProvAdd(map, kn.streak.days, 'streaks().days');
    bProvAdd(map, deps.dayCount(kn.streak.days), 'streaks().days');
    bProvAdd(map, day2(kn.streak.days, true), 'streaks().days');
    bProvAdd(map, kn.dayGoal, 'dayGoal()');
    bProvAdd(map, deps.minCount(kn.dayGoal), 'dayGoal()');
    bProvAdd(map, min2(kn.dayGoal, true), 'dayGoal()');
    bProvAdd(map, kn.weekGoal, 'weekGoal()');
    bProvAdd(map, deps.minCount(kn.weekGoal), 'weekGoal()');
    bProvAdd(map, min2(kn.weekGoal, true), 'weekGoal()');
    bProvAdd(map, st.subjects.length, 'subjects.length');
    bProvAdd(map, st.sessions.length, 'sessions.length');
    bProvAdd(map, deps.sesCount(st.sessions.length), 'sessions.length');
    bProvAdd(map, st.breaks.length, 'breaks.length');
    bProvAdd(map, deps.brkCount(st.breaks.length), 'breaks.length');
    bProvAdd(map, kn.overlaps.recs, 'findOverlaps().recs');
    bProvAdd(map, deps.subjCount(kn.subs.length), 'subjects(live).length');
    for(i = 0; i < kn.subs.length; i++){
      bProvAdd(map, deps.fmtDur(kn.subs[i].allMs), 'subs.allMs');
      bProvAdd(map, enDur(kn.subs[i].allMs), 'subs.allMs');
      bProvAdd(map, deps.fmtDur(kn.subs[i].weekMs), 'subs.weekMs');
      bProvAdd(map, enDur(kn.subs[i].weekMs), 'subs.weekMs');
      bProvAdd(map, deps.fmtDur(kn.subs[i].medianMs), 'subs.medianMs');
      bProvAdd(map, kn.subs[i].goal || 0, 'subjects.goal');
      bProvAdd(map, kn.subs[i].weeklyGoal || 0, 'subjects.weeklyGoal');
      bProvAdd(map, deps.minCount(kn.subs[i].goal || 0), 'subjects.goal');
      bProvAdd(map, deps.minCount(kn.subs[i].weeklyGoal || 0), 'subjects.weeklyGoal');
      bProvAdd(map, min2(kn.subs[i].goal || 0, true), 'subjects.goal');
      bProvAdd(map, min2(kn.subs[i].weeklyGoal || 0, true), 'subjects.weeklyGoal');
      if(kn.subs[i].last){
        bProvAdd(map, deps.fmtDayShort(kn.subs[i].last), 'subs.last');
        bProvAdd(map, enDate(kn.subs[i].last), 'subs.last');
      }
    }
    // the best day, the peak hour, the longest and the median session
    if(kn.bestDay){
      bProvAdd(map, deps.fmtDur(kn.bestDay.ms), 'byDay.max');
      bProvAdd(map, enDur(kn.bestDay.ms), 'byDay.max');
      bProvAdd(map, deps.fmtDayShort(deps.parseDay(kn.bestDay.key)), 'byDay.max.key');
      bProvAdd(map, enDate(deps.parseDay(kn.bestDay.key)), 'byDay.max.key');
    }
    bProvAdd(map, kn.peakMs, 'byHour.max');
    // v24.1: the window total is summed from two buckets, so it is registered
    // against the pair that produced it rather than against a single bucket.
    // v24.1: the plan prints medians and defaults of its own, so they are
    // registered here too; a default says it is a default.
    var pMedDay = botMedianDay(kn), pMedBreak = botMedianBreak(kn);
    if(pMedDay > 0){ bProvAdd(map, deps.fmtDur(pMedDay), 'medianDay()'); bProvAdd(map, enDur(pMedDay), 'medianDay()'); }
    if(pMedBreak > 0){ bProvAdd(map, deps.fmtDur(pMedBreak), 'medianBreak()'); bProvAdd(map, enDur(pMedBreak), 'medianBreak()'); }
    bProvAdd(map, 25, 'default: session length');
    bProvAdd(map, 5, 'default: rest');
    var pwin = botWindow(kn);
    if(pwin.ok){
      bProvAdd(map, pwin.ms, 'byHour.window(' + pwin.start + ')');
      bProvAdd(map, deps.fmtDur(pwin.ms), 'byHour.window(' + pwin.start + ')');
      bProvAdd(map, enDur(pwin.ms), 'byHour.window(' + pwin.start + ')');
    }
    bProvAdd(map, deps.fmtDur(kn.peakMs), 'byHour.max');
    bProvAdd(map, enDur(kn.peakMs), 'byHour.max');
    bProvAdd(map, deps.fmtDur(botMedianSession(kn)), 'medianSession()');
    bProvAdd(map, enDur(botMedianSession(kn)), 'medianSession()');
    bProvAdd(map, deps.fmtDur(kn.restPerHour), 'restPerHourMs()');
    var kA = Object.keys(kn.all.byDay).sort(), spanA = kA.length ? deps.calendarDays(deps.midnight(deps.parseDay(kA[0])), deps.midnight(now)) + 1 : 1, i2;
    var dAvg = Math.round(kn.all.ms / Math.max(1, kn.streak.days));
    bProvAdd(map, deps.fmtDur(dAvg), 'all.ms/streaks().days');
    bProvAdd(map, enDur(dAvg), 'all.ms/streaks().days');
    bProvAdd(map, spanA, 'calendarDays(first, now)');
    bProvAdd(map, deps.dayCount(spanA), 'calendarDays(first, now)');
    bProvAdd(map, day2(spanA, true), 'calendarDays(first, now)');
    bProvAdd(map, deps.pctTxt(Math.round((kn.streak.days / spanA) * 100)), 'streaks().days/span');
    if(kn.dayGoal) bProvAdd(map, deps.pctTxt(Math.min(100, Math.round(kn.today.study.ms / (kn.dayGoal * 60000) * 100))), 'dayGoal()/today');
    if(kn.weekGoal) bProvAdd(map, deps.pctTxt(Math.min(100, Math.round(kn.week.study.ms / (kn.weekGoal * 60000) * 100))), 'weekGoal()/week');
    for(i2 = 0; i2 < kn.subs.length; i2++){
      if(kn.subs[i2].goal) bProvAdd(map, deps.pctTxt(Math.min(100, Math.round((kn.today.study.bySubj[kn.subs[i2].id] || 0) / (kn.subs[i2].goal * 60000) * 100))), 'subjects.goal/today');
      if(kn.subs[i2].weeklyGoal) bProvAdd(map, deps.pctTxt(Math.min(100, Math.round((kn.week.study.bySubj[kn.subs[i2].id] || 0) / (kn.subs[i2].weeklyGoal * 60000) * 100))), 'subjects.weeklyGoal/week');
      if(kn.subs[i2].last) bProvAdd(map, deps.fmtTime(kn.subs[i2].last), 'subs.last');
    }
    for(i2 = 0; i2 < st.sessions.length; i2++) bProvAdd(map, deps.fmtTime(st.sessions[i2].s), 'sessions[i].s');
    // every session length, so a longest or an average traces to a record
    for(i = 0; i < st.sessions.length; i++){
      var L = st.sessions[i].e - st.sessions[i].s;
      if(L > 0){ bProvAdd(map, deps.fmtDur(L), 'sessions[' + i + ']'); bProvAdd(map, enDur(L), 'sessions[' + i + ']'); }
    }
    for(i = 0; i < st.breaks.length; i++){
      var B = st.breaks[i].e - st.breaks[i].s;
      if(B > 0){ bProvAdd(map, deps.fmtDur(B), 'breaks[' + i + ']'); bProvAdd(map, enDur(B), 'breaks[' + i + ']'); }
    }
    // weekday sums, day counts and percentages that answers derive from them
    var wd = [0, 0, 0, 0, 0, 0, 0];
    for(k in kn.all.byDay){ wd[new Date(deps.parseDay(k)).getDay()] += kn.all.byDay[k]; }
    for(i = 0; i < 7; i++){
      bProvAdd(map, deps.fmtDur(wd[i]), 'byDay(weekday ' + i + ')');
      bProvAdd(map, enDur(wd[i]), 'byDay(weekday ' + i + ')');
    }
    return map;
  }
  function bProvList(r, st, now, kn){
    var map = bProvMap(st, now, kn), out = [], seen = {}, txt, re, m;
    try{ txt = botPlain(r, false); }catch(e){ txt = ''; }
    re = /\d+/g;
    while((m = re.exec(txt))){
      if(seen[m[0]]) continue;
      seen[m[0]] = 1;
      out.push({ value: m[0], src: map[m[0]] || null });
    }
    return out;
  }

  // B06: the words that are part of asking to start something, not the name of
  // what to start. Anything else in the sentence is a name the app did not
  // recognise, and the start path asks instead of picking a subject.
  var B_START_STOP = ['ابدا', 'ابدأ', 'start', 'دلوقتي', 'دلوقت', 'حالا', 'جلسه', 'جلسة', 'مذاكره', 'مذاكرة',
    'هدف', 'دقيقه', 'دقيقة', 'دقايق', 'ساعه', 'ساعة', 'من', 'على', 'في', 'و', 'يا', 'بس', 'كمان', 'تاني',
    'جديده', 'جديدة', 'عايز', 'عاوز', 'ممكن', 'لو', 'سمحت', 'please', 'now', 'session', 'study', 'مؤقت'];

  function botAnswerLegacy(raw, st, now, ctx, knIn){
    ctx = ctx || {};
    var q = botNorm(raw + ' ' + botEn2Ar(raw));
    var tokens = botTokens(q);
    var subHit = botFindSubject(st, tokens, raw);
    var per = botPeriod(raw, st, now);
    var perNamed = !!per;   // B08: did the question name a window, or is this the default?
    var kn = knIn || botKnowledge(st, now);
    var scored = botScore(q, tokens, subHit);

    // C-05: an elliptical follow-up inherits the last period and subject.
    var inherited = false;
    if(!per && ctx.period && (tokens.length <= 3 || botWordHit(tokens, 'و') || /^و/.test(botNorm(raw)))){
      per = ctx.period; inherited = true;
    }
    if(!per) per = { kind: 'day', offset: 0, from: deps.midnight(now), to: deps.addDays(deps.midnight(now), 1),
      pFrom: deps.addDays(deps.midnight(now), -1), pTo: deps.midnight(now), label: 'النهاردة', labelEn: 'today' };
    // R2.3: kn.subs leaves archived subjects out, so a question about «كيميا»
    // after archiving was answered as if no subject had been named. The store is
    // the fallback, and the reply says the subject is archived where it matters.
    var sub = subHit.sub ? (kn.subs.filter(function(x){ return x.id === subHit.sub.id; })[0] ||
      st.subjects.filter(function(x){ return x.id === subHit.sub.id; })[0]) : null;
    // B03: a subject carries over only into a short follow-up, and never into a
    // plan or a start. «ذاكرت رياضيات امبارح؟» then «ذاكرت قد ايه النهارده؟» used
    // to answer about mathematics, and «اقترح خطة» planned mathematics.
    var shortFollow = tokens.length <= 3 || /^و/.test(botNorm(raw));
    var actionQ = bIn(q, ['خطه', 'خطة', 'plan', 'اقترح', 'ابدا', 'ابدأ', 'start', 'نظملي', 'انظم']);
    if(!sub && ctx.subject && shortFollow && !actionQ && (!subHit.sub || inherited)) sub = kn.subs.filter(function(x){ return x.id === ctx.subject; })[0] || null;
    var subSt = sub ? st.subjects.filter(function(x){ return x.id === sub.id; })[0] : null;
    if(subHit.ties.length > 1){
      var amb = botReply('ambiguous', 'list');
      amb.head = { label: S('تقصد أنهي مادة؟', 'Which subject do you mean?'), value: null, unit: null };
      for(var t = 0; t < subHit.ties.length; t++){
        var tn = subHit.ties[t];
        amb.chips.push({ t: S(tn.name, tn.name), op: 'ask', q: (raw + ' ' + tn.name) });
      }
      amb.slots = { period: per.kind, subject: null };
      return amb;
    }

    // B02: «صباح الخير» is a greeting, not a request for the morning total.
    if(bIn(q, ['صباح الخير', 'صباح الفل', 'مساء الخير', 'مساء الفل', 'السلام عليكم', 'اهلا بيك'])){
      var gr = botReply('greeting', 'stat');
      gr.head = { label: S('أهلاً بيك', 'Hello'), value: S(dur2(kn.today.study.ms, false), dur2(kn.today.study.ms, true)), unit: S('النهارده', 'today') };
      gr.chips.push({ t: S('ذاكرت قد إيه النهاردة؟', 'How much did I study today?'), op: 'ask', q: 'ذاكرت قد ايه النهارده؟' });
      gr.chips.push({ t: S('اقترح خطة', 'Suggest a plan'), op: 'ask', q: 'اقترح خطة' });
      gr.slots = { period: 'day', subject: null };
      return gr;
    }

    var cur = deps.periodStats(st, per.from, per.to, now);
    var prev = per.pFrom === null ? null : deps.periodStats(st, per.pFrom, per.pTo, now);
    var en = false;
    var id = scored ? scored.id : null;
    // R2.5: «ابدا استراحه» says both a start word and a break word, and the two
    // tied into a clarification question. It is a break.
    var forced = bIn(q, ['ابدا استراحه', 'ابدأ استراحة', 'هات استراحه', 'عايز استراحه']);
    if(forced) id = 'break';
    if(!forced && scored && scored.tie && scored.tie.length > 1){
      var cl = botReply('clarify', 'list'), cq, qq;
      cl.head = { label: S('تقصد إيه؟', 'Which did you mean?'), value: null, unit: null };
      for(cq = 0; cq < scored.tie.length && cq < 3; cq++){
        qq = BOT_TIE_Q[scored.tie[cq].id];
        if(qq) cl.chips.push({ t: S(qq.ar, qq.en), op: 'ask', q: qq.ar });
      }
      cl.slots = { period: per.kind, subject: sub ? sub.id : null };
      if(cl.chips.length > 1) return cl;
    }

    // a subject named with a period and nothing else is a subject total, and a
    // bare period ("الأسبوع اللي فات") is a question about that period
    if(!id && sub) id = 'subject-total';
    if(!id && per && per.kind && (botPeriod(raw, st, now) || inherited)) id = 'total';
    if(!id){
      var unk = botReply('unknown', 'list');
      unk.head = { label: S('مش فاهم السؤال ده', "I didn't get that"), value: null, unit: null };
      unk.note = S('جرّب تسأل عن وقتك أو عن خطة.', 'Try asking about your time or for a plan.');
      unk.chips.push({ t: S('ذاكرت قد إيه النهاردة؟', 'How much did I study today?'), op: 'ask', q: 'ذاكرت قد ايه النهارده؟' });
      unk.chips.push({ t: S('اقترح خطة', 'Suggest a plan'), op: 'ask', q: 'اقترح خطة' });
      unk.slots = { period: per.kind, subject: sub ? sub.id : null };
      return unk;
    }

    var r;

    if(id === 'goal'){
      r = botReply('goal', 'stat');
      if(!kn.dayGoal){
        r.head = { label: S('هدف اليوم', "Today's goal"), value: S('مفيش هدف', 'no goal'), unit: null };
        r.note = S('تقدر تحدده من كارت الأهداف، وأنا أحسبلك الباقي بعدها.', 'Set one from the goals card and I will track what is left.');
        r.chips.push({ t: S('حدّد هدف', 'Set a goal'), op: 'goal' });
      }else{
        var goalMs = kn.dayGoal * 60000, doneMs = kn.today.study.ms;
        var left = Math.max(0, goalMs - doneMs);
        var pc = Math.min(100, Math.round((doneMs / goalMs) * 100));
        r.head = { label: S('هدف اليوم', "Today's goal"), value: S(String(kn.dayGoal) + ' د', kn.dayGoal + 'm'),
          unit: S(deps.pctTxt(pc), deps.pctTxt(pc)) };
        r.lines.push({ k: S('ذاكرت', 'Studied'), v: S(dur2(doneMs, false), dur2(doneMs, true)) });
        r.lines.push({ k: S(left > 0 ? 'الباقي' : 'خلصت الهدف وزيادة', left > 0 ? 'Left' : 'Goal passed'),
          v: S(left > 0 ? dur2(left, false) : dur2(doneMs - goalMs, false), left > 0 ? dur2(left, true) : dur2(doneMs - goalMs, true)) });
        r.chips.push({ t: S('افتح الإحصائيات', 'Open stats'), op: 'stats' });
        if(left > 0) r.chips.push({ t: S('ابدأ ' + Math.max(10, Math.round(left / 60000)), 'Start ' + Math.max(10, Math.round(left / 60000)) + 'm'), op: 'target', mins: Math.max(10, Math.round(left / 60000)) });
      }
      r.slots = { period: 'day', subject: null, goal: kn.dayGoal };
      return r;
    }

    if(id === 'week-goal'){
      r = botReply('week-goal', 'stat');
      var wg = kn.weekGoal;
      // B08: the app keeps one goal, not a history of goals. A question about a
      // past week was answered with today's number as if it were that week's.
      if(per.kind === 'week' && per.offset < 0){
        r.head = { label: S('هدف ' + per.label, 'The goal of ' + per.labelEn), value: S('مفيش سجل', 'not recorded'), unit: null };
        r.note = S('بحفظ الهدف الحالي بس، مش هدف كل أسبوع. الهدف الحالي ' + (wg ? min2(wg, false) : 'مش متحدد') + '.',
          'I keep the current goal only, not a goal per week. The current one is ' + (wg ? min2(wg, true) : 'not set') + '.');
        r.slots = { period: 'week', subject: null };
        return r;
      }
      if(!wg){
        r.head = { label: S('هدف الأسبوع', 'Week goal'), value: S('مفيش هدف', 'no goal'), unit: null };
        r.chips.push({ t: S('حدّد هدف أسبوعي', 'Set a week goal'), op: 'goal' });
      }else{
        var wgMs = wg * 60000, wd = kn.week.study.ms, wl = Math.max(0, wgMs - wd);
        var wpc = Math.min(100, Math.round((wd / wgMs) * 100));
        r.head = { label: S('هدف الأسبوع', 'Week goal'), value: S(String(wg) + ' د', wg + 'm'), unit: S(deps.pctTxt(wpc), deps.pctTxt(wpc)) };
        r.lines.push({ k: S('مذاكرة الأسبوع', 'This week'), v: S(dur2(wd, false), dur2(wd, true)) });
        r.lines.push({ k: S('الباقي', 'Left'), v: S(dur2(wl, false), dur2(wl, true)) });
      }
      r.slots = { period: 'week', subject: null };
      return r;
    }

    if(id === 'best-streak' || id === 'current-streak'){
      r = botReply(id, 'stat');
      var n = id === 'best-streak' ? kn.streak.best : kn.streak.current;
      r.head = { label: S(id === 'best-streak' ? 'أطول سلسلة' : 'السلسلة الحالية', id === 'best-streak' ? 'Longest streak' : 'Current streak'),
        value: S(day2(n, false), day2(n, true)), unit: null };
      r.lines.push({ k: S('أطول سلسلة', 'Longest'), v: S(day2(kn.streak.best, false), day2(kn.streak.best, true)) });
      r.lines.push({ k: S('السلسلة الحالية', 'Current'), v: S(day2(kn.streak.current, false), day2(kn.streak.current, true)) });
      r.note = S('اليوم بيتحسب لو فيه ' + min2(deps.STREAK_MIN / 60000, false) + ' مذاكرة على الأقل.',
        'A day counts with at least ' + min2(deps.STREAK_MIN / 60000, true) + ' of study.');
      r.slots = { period: 'all', subject: null };
      return r;
    }

    if(id === 'best-day'){
      r = botReply('best-day', 'stat');
      if(!kn.bestDay){
        r.head = { label: S('أفضل يوم', 'Best day'), value: S('لسه مفيش', 'not yet'), unit: null };
      }else{
        r.head = { label: S('أفضل يوم', 'Best day'), value: S(deps.fmtDur(kn.bestDay.ms), enDur(kn.bestDay.ms)),
          unit: S(deps.fmtDayShort(deps.parseDay(kn.bestDay.key)), enDate(deps.parseDay(kn.bestDay.key))) };
      }
      r.slots = { period: 'all', subject: null };
      return r;
    }

    if(id === 'peak-hours'){
      r = botReply('peak-hours', 'stat');
      // B08: the peak was always all-time, so «امتى اكتر وقت الاسبوع ده؟»
      // answered from the whole history with no sign of it. A named period is
      // measured from its own hours, and the reply says which window it read.
      var pkHour = kn.peak, pkMs = kn.peakMs, pkScoped = !!(perNamed && per.kind && per.kind !== 'all');
      if(pkScoped){
        var hb = (cur.study.byHour || []), bestH = -1, bestMs = -1;
        for(var hh2 = 0; hh2 < 24; hh2++){ if((hb[hh2] || 0) > bestMs){ bestMs = hb[hh2] || 0; bestH = hh2; } }
        if(bestMs > 0){ pkHour = bestH; pkMs = bestMs; }
      }
      if(pkHour < 0){
        r.head = { label: S('أكتر ساعة', 'Peak hour'), value: S('لسه مفيش', 'not yet'), unit: null };
        r.note = S('سجّل شوية جلسات وأنا أقولك أحسن وقت.', 'Log a few sessions and I will tell you.');
      }else{
        var pw = pkScoped ? { ok: false, why: 'scoped' } : botWindow(kn);
        r.head = { label: S('أكتر ساعة بتذاكر فيها' + (pkScoped ? ' · ' + per.label : ''), 'Your peak hour' + (pkScoped ? ' · ' + per.labelEn : '')),
          value: S(deps.hourLabel(pkHour), hourLabelEn(pkHour)), unit: null };
        r.lines.push({ k: S('إجمالي الساعة دي', 'Total in that hour'), v: S(dur2(pkMs, false), dur2(pkMs, true)) });
        if(pw.ok){
          r.lines.push({ k: S('أحسن ساعتين متصلتين', 'Best two-hour window'), v: S(botWindowLabel(pw, false), botWindowLabel(pw, true)) });
          r.lines.push({ k: S('إجمالي الساعتين', 'Total in that window'), v: S(dur2(pw.ms, false), dur2(pw.ms, true)) });
          // the window need not contain the peak hour; when it does not, say both
          var hasPeak = (pw.start === pkHour) || (((pw.start + 1) % 24) === pkHour);
          if(!hasPeak){
            r.note = S('أعلى ساعة لوحدها ' + deps.hourLabel(pkHour) + '، وأحسن نافذة ' + botWindowLabel(pw, false) + '.',
              'Your peak hour on its own is ' + hourLabelEn(pkHour) + ', and the best window is ' + botWindowLabel(pw, true) + '.');
          }
        }else if(pw.why === 'scoped'){
          r.note = S('الساعات محسوبة على ' + (per.basis || per.label) + ' بس.', 'The hours are counted over ' + per.labelEn + ' only.');
        }else if(pw.why === 'flat'){
          r.note = S('الساعات اللي حواليها فاضية، فمفيش نافذة أوسع.', 'The hours around it are empty, so there is no wider window.');
        }else{
          r.note = S('لسه البيانات قليلة تحدد أحسن نافذة. سجّل شوية جلسات كمان وأنا أحسبها.',
            'Not enough data yet to pick a window. Log a few more sessions and I will work it out.');
        }
      }
      r.slots = { period: 'all', subject: null };
      return r;
    }

    if(id === 'top-subject' || id === 'least-subject'){
      r = botReply(id, 'list');
      // B04: the question names a window, and this branch answered over all time.
      // «ايه اكتر ماده ذاكرتها الشهر اللي فات؟» is about last month.
      var tws = bWindows(botNorm(raw), st, now);
      var tw = null, ti;
      for(ti = 0; ti < tws.length; ti++) if(tws[ti].kind !== 'all'){ tw = tws[ti]; break; }
      if(tw){
        var twp = deps.periodStats(st, tw.from, tw.to, now), twb = twp.study.bySubj;
        var twTop = null, twMs = 0, ts3;
        for(ts3 in twb){ if(twb[ts3] > 0 && (twTop === null || (id === 'top-subject' ? twb[ts3] > twMs : twb[ts3] < twMs))){ twTop = ts3; twMs = twb[ts3]; } }
        var twSub = null, ts4;
        for(ts4 = 0; ts4 < st.subjects.length; ts4++) if(st.subjects[ts4].id === twTop) twSub = st.subjects[ts4];
        var lab = id === 'top-subject' ? 'أكتر مادة' : 'أقل مادة';
        var labEn = id === 'top-subject' ? 'Most studied' : 'Least studied';
        if(twSub){
          r.head = { label: S(lab + ' · ' + tw.label, labEn + ' · ' + tw.labelEn), value: SR(twSub.name), unit: S(deps.fmtDur(twMs), enDur(twMs)) };
          r.lines.push({ k: S('إجمالي', 'Total'), v: S(deps.fmtDur(twMs), enDur(twMs)) });
          bNote(r, lab + ' في ' + tw.basis + ' من إجمالي وقت كل مادة.', labEn + ' over ' + tw.labelEn + '.');
          r.slots = { period: tw.kind, subject: twTop };
          return r;
        }
        r.head = { label: S(lab + ' · ' + tw.label, labEn + ' · ' + tw.labelEn), value: S('مفيش مذاكرة', 'nothing logged'), unit: null };
        bNote(r, 'مفيش مذاكرة مسجلة في ' + tw.basis + '.', 'No study logged over ' + tw.labelEn + '.');
        r.chips.push({ t: S(lab + ' في كل الوقت', labEn + ' ever'), op: 'ask', q: id === 'top-subject' ? 'ايه اكتر ماده ذاكرتها' : 'اقل ماده' });
        r.slots = { period: tw.kind, subject: null };
        return r;
      }
      var withData = kn.subs.filter(function(x){ return x.allMs > 0; });
      var pickSub = null;
      if(withData.length){
        pickSub = id === 'top-subject' ? withData[0] : withData[withData.length - 1];
      }
      if(!pickSub){
        r.head = { label: S('مفيش مواد متسجلة', 'No subjects logged'), value: null, unit: null };
        r.chips.push({ t: S('ضيف مادة', 'Add a subject'), op: 'subjects' });
      }else{
        r.head = { label: S(id === 'top-subject' ? 'أكتر مادة' : 'أقل مادة', id === 'top-subject' ? 'Most studied' : 'Least studied'),
          value: SR(pickSub.name), unit: null };
        r.lines.push({ k: S('إجمالي', 'Total'), v: S(dur2(pickSub.allMs, false), dur2(pickSub.allMs, true)) });
        r.lines.push({ k: S('الأسبوع ده', 'This week'), v: S(dur2(pickSub.weekMs, false), dur2(pickSub.weekMs, true)) });
        if(pickSub.last) r.lines.push({ k: S('آخر مرة', 'Last time'), v: S(deps.fmtDayShort(pickSub.last) + ' · ' + deps.fmtTime(pickSub.last), enDate(pickSub.last)) });
      }
      r.slots = { period: 'all', subject: pickSub ? pickSub.id : null };
      return r;
    }

    if(id === 'last-studied'){
      r = botReply('last-studied', 'stat');
      // B02: a question about the night asks for the last time in that window,
      // and the running session counts as the last time too.
      var nightQ = bIn(q, ['بالليل', 'الليل', 'المسا', 'بعد المغرب']);
      var morningQ = bIn(q, ['الصبح', 'صباح', 'قبل الضهر']);
      var lastAt = 0, lastSid = null;
      if(nightQ || morningQ){
        for(var si2 = 0; si2 < st.sessions.length; si2++){
          var ss2 = st.sessions[si2];
          if(ss2.s >= now) continue;
          if(sub && ss2.sid !== sub.id) continue;
          var hh2 = new Date(ss2.s).getHours();
          var inWin = nightQ ? (hh2 >= 17 || hh2 < 4) : (hh2 >= 4 && hh2 < 12);
          if(inWin && ss2.s > lastAt){ lastAt = ss2.s; lastSid = ss2.sid; }
        }
        if(st.active && st.active.type === 'study' && st.active.s < now && (!sub || st.active.sid === sub.id)){
          var hh3 = new Date(st.active.s).getHours();
          var inWin3 = nightQ ? (hh3 >= 17 || hh3 < 4) : (hh3 >= 4 && hh3 < 12);
          if(inWin3 && st.active.s > lastAt){ lastAt = st.active.s; lastSid = st.active.sid; }
        }
      }
      var target = null;
      if(lastAt){
        target = { id: lastSid, name: (kn.subs.filter(function(x){ return x.id === lastSid; })[0] || { name: 'مادة قديمة' }).name, last: lastAt };
      }else if(!nightQ && !morningQ){
        target = sub || kn.subs.filter(function(x){ return x.last; }).sort(function(a, b){ return b.last - a.last; })[0];
      }
      if(!target || !target.last){
        r.head = { label: S('آخر مرة', 'Last time'), value: S('لسه مفيش', 'not yet'), unit: null };
        if(nightQ || morningQ) bNote(r, 'مفيش جلسة مسجلة في النافذة دي.', 'No session is logged in that window.');
      }else{
        r.head = { label: S('آخر مرة ذاكرت', 'Last studied'), value: SR(target.name), unit: S(deps.fmtDayShort(target.last), enDate(target.last)) };
        var dd = deps.calendarDays(deps.midnight(target.last), deps.midnight(now));
        // B02: "0 days" is not an answer to "how long ago" on the same day.
        r.lines.push({ k: S('من', 'Since then'), v: dd === 0 ? S('النهاردة', 'today') : S(day2(dd, false), day2(dd, true)) });
      }
      r.slots = { period: 'all', subject: target ? target.id : null };
      return r;
    }

    if(id === 'rest-ratio'){
      r = botReply('rest-ratio', 'stat');
      var scope = per.kind === 'all' ? kn.all : cur.study;
      var brk = per.kind === 'all' ? kn.brkAll : cur.brk;
      var tot = scope.ms + brk.ms;
      var share = tot > 0 ? Math.round((brk.ms / tot) * 100) : 0;
      var perH = scope.ms > 0 ? Math.round(brk.ms / (scope.ms / deps.HOUR)) : 0;
      // v18 (V18-14): every other percentage in the app goes through pct() or
      // pctTxt(); these two hand-built the string and left the sign to the bidi
      // algorithm. The reply is rendered as escaped text, so pctTxt() — the
      // U+2066/2069 isolation — is the one that applies here.
      // B08: the share always had a period and never said which one, so a
      // question with no period read «0%» over today and looked like a claim
      // about the whole history.
      r.head = { label: S('راحة من إجمالي الوقت · ' + per.label, 'Rest of total time · ' + per.labelEn), value: S(deps.pctTxt(share), deps.pctTxt(share)), unit: null };
      r.lines.push({ k: S('راحة لكل ساعة مذاكرة', 'Rest per study hour'), v: S(dur2(perH, false), dur2(perH, true)) });
      r.lines.push({ k: S('وقت الراحة', 'Rest time'), v: S(dur2(brk.ms, false), dur2(brk.ms, true)) });
      r.slots = { period: per.kind, subject: sub ? sub.id : null };
      return r;
    }

    if(id === 'backup-status'){
      r = botReply('backup-status', 'list');
      var le = kn.lastExport;
      r.head = { label: S('آخر نسخة احتياطية', 'Last backup'),
        value: S(le ? deps.fmtDayShort(le) : 'لسه', le ? enDate(le) : 'not yet'), unit: le ? S(deps.fmtTime(le), '') : null };
      r.lines.push({ k: S('تغييرات من آخر نسخة', 'Changes since then'), v: S(deps.chgCount(deps.dirtyCount()), deps.dirtyCount() + ' changes') });
      r.lines.push({ k: S('سجلات متداخلة', 'Overlapping records'), v: S(deps.sesCount(kn.overlaps.recs) + (kn.overlaps.recs ? ' · ' + deps.fmtDur(kn.overlaps.ms) : ''), kn.overlaps.recs + ' · ' + enDur(kn.overlaps.ms)) });
      r.chips.push({ t: S('اعمل نسخة', 'Back up now'), op: 'export' });
      r.slots = { period: 'all', subject: null };
      return r;
    }

    if(id === 'records'){
      r = botReply('records', 'list');
      r.head = { label: S('السجلات', 'Records'), value: S(deps.sesCount(kn.sessions), ses2(kn.sessions, true)), unit: null };
      r.lines.push({ k: S('استراحات', 'Breaks'), v: S(deps.brkCount(kn.breaks), kn.breaks + ' breaks') });
      r.lines.push({ k: S('مواد', 'Subjects'), v: S(deps.subjCount(kn.subjects), kn.subjects + ' subjects') });
      r.lines.push({ k: S('متداخلة', 'Overlapping'), v: S(kn.overlaps.recs ? deps.sesCount(kn.overlaps.recs) : 'مفيش', kn.overlaps.recs ? String(kn.overlaps.recs) : 'none') });
      r.slots = { period: 'all', subject: null };
      return r;
    }

    if(id === 'tags'){
      r = botReply('tags', 'list');
      var rows = kn.acts.rows || [];
      if(!rows.length){
        r.head = { label: S('الأنشطة', 'Activities'), value: S('مفيش وسوم', 'no tags yet'), unit: null };
      }else{
        var actEn = { 'بدون تصنيف': 'Untagged', 'أنشطة أخرى': 'Other activities', 'مراجعة': 'Review', 'حل مسائل': 'Problem solving', 'محاضرة': 'Lecture', 'تلخيص': 'Summary', 'تطبيق عملي': 'Hands-on practice' };
        r.head = { label: S('أكتر نشاط', 'Top activity'), value: S(rows[0].name, actEn[rows[0].name] || rows[0].name), unit: S(deps.pctTxt(rows[0].pct), deps.pctTxt(rows[0].pct)) };
        for(var ai = 0; ai < Math.min(4, rows.length); ai++){
          r.lines.push({ k: S(rows[ai].name, actEn[rows[ai].name] || rows[ai].name),
            v: S(deps.fmtDur(rows[ai].ms) + ' · ' + deps.pctTxt(rows[ai].pct), enDur(rows[ai].ms) + ' · ' + deps.pctTxt(rows[ai].pct)) });
        }
      }
      r.slots = { period: 'week', subject: null };
      return r;
    }

    if(id === 'compare'){
      r = botReply('compare', 'list');
      var d = cur.study.ms - (prev ? prev.study.ms : 0);
      r.head = { label: S(per.label, per.labelEn), value: S(dur2(cur.study.ms, false), dur2(cur.study.ms, true)),
        unit: prev ? S((d >= 0 ? '+' : '−') + dur2(Math.abs(d), false), (d >= 0 ? '+' : '−') + dur2(Math.abs(d), true)) : null };
      if(prev) r.lines.push({ k: S('الفترة اللي فاتت', 'Previous period'), v: S(dur2(prev.study.ms, false), dur2(prev.study.ms, true)) });
      r.slots = { period: per.kind, subject: sub ? sub.id : null };
      return r;
    }

    if(id === 'plan'){
      var dl = null, mDays = /بعد\s+(\d{1,3})\s*(يوم|ايام|day|days)/.exec(botNorm(raw));
      if(mDays) dl = parseInt(mDays[1], 10);
      // R2.5: «بعد اسبوعين» is 14 days and «بعد شهرين» is 60, and «بعد 3 اسابيع»
      // is 21. Every one of them used to fall through to "no deadline".
      else if(/بعد\s+(اسبوعين|أسبوعين)/.test(botNorm(raw))) dl = 14;
      else if(/بعد\s+(شهرين)/.test(botNorm(raw))) dl = 60;
      else if(/بعد\s+(\d{1,2})\s*(اسابيع|أسابيع|weeks)/.test(botNorm(raw))) dl = 7 * parseInt(/بعد\s+(\d{1,2})\s*(اسابيع|أسابيع|weeks)/.exec(botNorm(raw))[1], 10);
      else if(/بعد\s+(\d{1,2})\s*(شهور|اشهر|أشهر|months)/.test(botNorm(raw))) dl = 30 * parseInt(/بعد\s+(\d{1,2})\s*(شهور|اشهر|أشهر|months)/.exec(botNorm(raw))[1], 10);
      else if(/بعد\s+(اسبوع|week)/.test(botNorm(raw))) dl = 7;
      else if(/بعد\s+(شهر|month)/.test(botNorm(raw))) dl = 30;
      // R2.1: «اقترح خطه لبكره» and «امتحان الرياضيات بكره، اعمل ايه؟» are plans
      // with a one-day deadline, and they used to be refused as a future figure.
      else if(bIn(botNorm(raw), ['بكره', 'بكرة', 'غدا', 'غداً', 'tomorrow'])) dl = 1;
      r = botPlan(kn, sub, dl, en);
      r.slots = { period: per.kind, subject: sub ? sub.id : null, deadline: dl };
      return r;
    }

    if(id === 'start'){
      r = botReply('start', 'list');
      // B06: a start is the one action that changes the record by itself, so it
      // is the one action that must never guess. A negated sentence starts
      // nothing, a name too short to match is asked about, and an archived
      // subject is offered back instead of started.
      if(bIn(q, ['مش عايز', 'مش عاوز', 'مش هبدا', 'لا تبدا', 'لا تبدأ', 'ماتبدا', 'بلاش', 'مش دلوقتي', 'not start', 'dont start', 'do not start'])){
        r.head = { label: S('مش هبدأ حاجة', 'Nothing started'), value: null, unit: null };
        r.note = S('تمام، مفيش حاجة اشتغلت. قولي لو غيرت رأيك.', 'Fine, nothing was started.');
        r.chips.push({ t: S('أنا جاهز', "I'm ready"), op: 'ask', q: 'ابدا' });
        r.slots = { period: per.kind, subject: null };
        return r;
      }
      var shortNames = (subHit.shortHit || []).filter(function(x){ return !sub || x.id !== sub.id; });
      var leftover = [];
      if(!sub){
        for(var ti = 0; ti < tokens.length; ti++){
          var tk = tokens[ti];
          if(tk.length < 2 || /^[0-9]+$/.test(tk)) continue;
          if(B_START_STOP.indexOf(tk) > -1) continue;
          leftover.push(tk);
        }
      }
      if(shortNames.length || leftover.length){
        var askS = botReply('ambiguous', 'list');
        askS.head = { label: S('تقصد أنهي مادة؟', 'Which subject do you mean?'), value: null, unit: null };
        var cand = shortNames.length ? shortNames : kn.subs.filter(function(x){ return !x.archived; });
        for(var ci2 = 0; ci2 < cand.length && ci2 < 5; ci2++){
          askS.chips.push({ t: S(cand[ci2].name, cand[ci2].name), op: 'start', sid: cand[ci2].id });
        }
        bNote(askS, 'مش هبدأ مادة من غير ما أتأكد إنها هي. اختار من اللي تحت.',
          'I will not start a subject I am not sure about. Pick one below.');
        askS.slots = { period: per.kind, subject: null };
        return askS;
      }
      // R2.3: «ابدا» on its own started the most-studied subject. A start is the
      // one action that must never guess, so it asks.
      if(!sub || subHit.weak){
        var askB = botReply('ambiguous', 'list');
        askB.head = { label: S('تبدأ أنهي مادة؟', 'Which subject?'), value: null, unit: null };
        var cb = kn.subs.filter(function(x){ return !x.archived && (!sub || x.id !== sub.id); });
        // the name the user did say comes first, so the answer is about it
        if(sub && !sub.archived) cb = [sub].concat(cb);
        for(var bi3 = 0; bi3 < cb.length && bi3 < 5; bi3++){
          askB.chips.push({ t: S(cb[bi3].name, cb[bi3].name), op: 'start', sid: cb[bi3].id });
        }
        bNote(askB, 'قولي المادة الأول وأنا أبدأ.', 'Name the subject and I will start it.');
        askB.slots = { period: per.kind, subject: null };
        return askB;
      }
      if(sub && sub.archived){
        r.head = { label: S(sub.name + ' مؤرشفة', sub.name + ' is archived'), value: null, unit: null };
        r.note = S('المادة دي مؤرشفة، فمش هبدأها من غير ما ترجعها الأول.', 'That subject is archived, so I will not start it without bringing it back first.');
        r.chips.push({ t: S('افتح المواد', 'Open subjects'), op: 'subjects' });
        r.slots = { period: per.kind, subject: sub.id };
        return r;
      }
      var sTarget = sub || (kn.subs.length ? kn.subs[0] : null);
      if(!sTarget){
        r.head = { label: S('ضيف مادة الأول', 'Add a subject first'), value: null, unit: null };
        r.chips.push({ t: S('ضيف مادة', 'Add a subject'), op: 'subjects' });
      }else{
        r.head = { label: S('هبدأ', 'Starting'), value: SR(sTarget.name), unit: null };
        r.note = S('قولي لو عايز هدف، أو دوس ابدأ.', 'Pick a target or just start.');
        r.chips.push({ t: S('ابدأ ' + sTarget.name, 'Start ' + sTarget.name), op: 'start', sid: sTarget.id });
        r.chips.push({ t: S('هدف 25 د', '25m target'), op: 'target', mins: 25, sid: sTarget.id });
      }
      r.slots = { period: per.kind, subject: sTarget ? sTarget.id : null };
      return r;
    }

    if(id === 'stop'){
      r = botReply('stop', 'list');
      if(st.active){
        r.head = { label: S('جلسة شغالة', 'Session running'), value: S(deps.fmtClock(now - st.active.s), deps.fmtClock(now - st.active.s)), unit: null };
        r.chips.push({ t: S('إيقاف وحفظ', 'Stop & save'), op: 'stop' });
      }else{
        r.head = { label: S('مفيش جلسة شغالة', 'Nothing is running'), value: null, unit: null };
        r.chips.push({ t: S('ابدأ جلسة', 'Start a session'), op: 'start', sid: kn.subs.length ? kn.subs[0].id : null });
      }
      r.slots = { period: 'day', subject: null };
      return r;
    }

    if(id === 'break'){
      r = botReply('break', 'list');
      // R2.5: «استراحه 20 دقيقه» is a 20-minute break, and the chip used to
      // carry 5 whatever was said.
      var bm = /(\d{1,3})\s*(دقيقه|دقيقة|دقايق|دقائق|min|minute)/.exec(botNorm(raw));
      var bmins = bm ? parseInt(bm[1], 10) : 5;
      if(!(bmins > 0 && bmins <= 120)) bmins = 5;
      r.head = { label: S('استراحة', 'Break'), value: S(bmins + ' د', bmins + 'm'), unit: null };
      r.note = S('الراحة جزء من المذاكرة، مش ضدها.', 'Rest is part of studying, not against it.');
      r.chips.push({ t: S('ابدأ استراحة ' + bmins + ' د', 'Start a ' + bmins + '-minute break'), op: 'break', mins: bmins });
      r.slots = { period: 'day', subject: null };
      return r;
    }

    if(id === 'method'){
      var want = null;
      for(var mi = 0; mi < BOT_METHODS.length; mi++){
        var M = BOT_METHODS[mi];
        // a method's own name can be a phrase ("التكرار المتباعد"), so it goes
        // through the same phrase-aware matcher as the intent keywords
        if(botAnyHit(q, tokens, M.names)){ want = M; break; }
        if(want) break;
      }
      if(!want){
        // no method named: choose by this device's data
        var least = kn.subs.filter(function(x){ return !x.archived; }).slice().sort(function(a, b){ return a.weekMs - b.weekMs; })[0];
        var lowRest = kn.restPerHour < 5 * 60000;
        var mid = { pomodoro: 'pomodoro', recall: 'recall', spaced: 'spaced', interleave: 'interleave', feynman: 'feynman', leitner: 'leitner' };
        var pickId = lowRest ? mid.pomodoro : (least && least.weekMs === 0 ? mid.interleave : mid.recall);
        want = BOT_METHODS.filter(function(m){ return m.id === pickId; })[0] || BOT_METHODS[0];
      }
      r = botReply('method', 'steps');
      r.head = { label: S(want.names[0], want.id), value: null, unit: null };
      for(var stp = 0; stp < want.steps.length; stp++) r.steps.push(S(want.steps[stp][0], want.steps[stp][1]));
      var tie;
      if(want.tie === 'session'){
        var med = botMedianSession(kn);
        tie = S('وسيط جلستك ' + dur2(med, false) + '، فخليها ' + Math.round(med / 60000) + ' + راحة ' + Math.max(5, Math.round((kn.restPerHour || 5 * 60000) / 60000)) + ' د.',
          'Your median session is ' + dur2(med, true) + ', so keep it at ' + Math.round(med / 60000) + ' plus ' + Math.max(5, Math.round((kn.restPerHour || 5 * 60000) / 60000)) + ' minutes of rest.');
      }else if(want.tie === 'peak' && kn.peak >= 0){
        tie = S('أعلى تركيز عندك ' + botPeakLabel(kn, false) + '، حطّ الجزء الصعب هناك.', 'Your focus peaks ' + botPeakLabel(kn, true) + '; put the hard part there.');
      }else if(want.tie === 'least'){
        var lz = kn.subs.filter(function(x){ return !x.archived; }).slice().sort(function(a, b){ return a.weekMs - b.weekMs; })[0];
        tie = S('أقل مادة عندك الأسبوع ده ' + (lz ? lz.name + ' (' + deps.fmtDur(lz.weekMs) + ')' : 'لسه مفيش') + '، ابدأ بيها.',
          'Your least-studied subject this week is ' + (lz ? lz.name + ' (' + enDur(lz.weekMs) + ')' : 'none yet') + '; start there.');
      }else if(want.tie === 'week'){
        tie = S('ذاكرت ' + dur2(kn.week.study.ms, false) + ' الأسبوع ده في ' + ses2(kn.week.study.startedCount, false) + '.',
          'You have studied ' + dur2(kn.week.study.ms, true) + ' this week in ' + ses2(kn.week.study.startedCount, true) + '.');
      }else{
        tie = S('ذاكرت ' + dur2(kn.all.ms, false) + ' في ' + day2(kn.streak.days, false) + ' لحد دلوقتي.',
          'You have studied ' + dur2(kn.all.ms, true) + ' over ' + day2(kn.streak.days, true) + ' so far.');
      }
      r.note = tie;
      r.chips.push({ t: S('ابدأ جلسة', 'Start a session'), op: 'start', sid: kn.subs.length ? kn.subs[0].id : null });
      r.slots = { period: per.kind, subject: null, method: want.id };
      return r;
    }

    if(id === 'motivate'){
      r = botReply('motivate', 'steps');
      r.head = { label: S('يلا نبدأ صغير', 'Start small'), value: null, unit: null };
      r.steps.push(S('افتكر ليه بتحاول، مش بس إنك متأخر', "Remember why you're doing this, not just how behind you are"));
      r.steps.push(S('10 دقايق بس، وبعدها قرر تكمل ولا لأ', 'Ten minutes only, then decide whether to continue'));
      r.note = S('مش لازم تذاكر كتير، لازم تبدأ.', "You don't need to study a lot, you need to start.");
      r.chips.push({ t: S('ابدأ 10 د', 'Start 10m'), op: 'target', mins: 10, sid: kn.subs.length ? kn.subs[0].id : null });
      r.slots = { period: 'day', subject: null };
      return r;
    }

    // total / subject-total
    r = botReply(sub ? 'subject-total' : 'total', 'stat');
    var ms = sub ? (cur.study.bySubj[sub.id] || 0) : cur.study.ms;
    // R3/C02: a session belongs to the day it started, in every count. The
    // subject figure was the clipped count, so «الجلسات» here and «كام مره»
    // gave two different answers for the same window.
    var cnt = sub ? 0 : cur.study.startedCount;
    if(sub){
      for(var csi = 0; csi < st.sessions.length; csi++){
        var cs = st.sessions[csi];
        if(cs.sid === sub.id && cs.s >= per.from && cs.s < per.to) cnt++;
      }
    }
    var headLabel = S(sub ? per.label : per.label, sub ? per.labelEn : per.labelEn);
    r.head = { label: headLabel, value: S(dur2(ms, false), dur2(ms, true)), unit: sub ? SR(sub.name) : null };
    if(ms > 0){
      r.lines.push({ k: S('الجلسات', 'Sessions'), v: S(ses2(cnt, false), ses2(cnt, true)) });
      var avgSes = cnt > 0 ? Math.round(ms / cnt) : 0;
      if(avgSes) r.lines.push({ k: S('متوسط الجلسة', 'Average session'), v: S(dur2(avgSes, false), dur2(avgSes, true)) });
      // R3/C02: minutes from a session that started before the window are still
      // in the total, and the answer says where they came from.
      if(cnt === 0) r.note = S('الجلسة دي بدأت قبل ' + per.label + '، والوقت محسوب بالدقايق اللي جوه الفترة.',
        'That session started before ' + per.labelEn + '; the time is the minutes inside the window.');
      if(!sub && cur.brk.ms > 0) r.lines.push({ k: S('راحة', 'Rest'), v: S(dur2(cur.brk.ms, false), dur2(cur.brk.ms, true)) });
      if(prev && per.pFrom !== null){
        var dv = ms - (sub ? (prev.study.bySubj[sub.id] || 0) : prev.study.ms);
        r.lines.push({ k: S('مقارنة بالفترة اللي فاتت', 'vs previous period'),
          v: S((dv >= 0 ? '+' : '−') + dur2(Math.abs(dv), false), (dv >= 0 ? '+' : '−') + dur2(Math.abs(dv), true)) });
      }
      r.chips.push({ t: S('افتح الإحصائيات', 'Open stats'), op: 'stats' });
      r.chips.push({ t: S('الجلسات', 'Sessions'), op: 'sessions' });
    }else{
      // C-12: understood, but no data for this window — say where the data is
      var nearest = null, keys = Object.keys(kn.all.byDay).sort();
      for(var ki = keys.length - 1; ki >= 0; ki--){ if(deps.parseDay(keys[ki]) < per.from){ nearest = keys[ki]; break; } }
      r.note = S('مفيش مذاكرة مسجلة ' + (sub ? 'لـ ' + sub.name + ' ' : '') + 'في ' + per.label + '.' +
        (nearest ? ' أقرب يوم فيه مذاكرة: ' + deps.fmtDayShort(deps.parseDay(nearest)) + '.' : ''),
        'Nothing logged ' + (sub ? 'for ' + sub.name + ' ' : '') + 'in ' + per.labelEn + '.' +
        (nearest ? ' The nearest day with study is ' + enDate(deps.parseDay(nearest)) + '.' : ''));
      r.chips.push({ t: S('كل الوقت', 'All time'), op: 'ask', q: (sub ? sub.name + ' ' : '') + 'كل الوقت' });
    }
    r.slots = { period: per.kind + (per.offset ? ':' + per.offset : ''), subject: sub ? sub.id : null, inherited: inherited };
    r._names = kn.subs.map(function(x){ return x.name; });
    return r;
  }

  // ---- the one entry point: the reasoning layer first, the legacy path only
  // for what it already answers correctly, then the provenance ledger -------
  // ---- routing: which engine owns which answer ---------------------------
  // U-14: the two engines used to be chained with `bNewAnswer(...) || legacy(...)`,
  // which hid the split in an expression: nothing said who answered, nothing
  // said what was still on the old path, and a change to one engine silently
  // moved questions between them. The ownership is declared here instead, the
  // router looks it up, and the reply carries the engine that produced it.
  //
  // The key is the intent. One intent is split, so its key carries the reading:
  // `total` is the whole-history figure when the period is 'all', and the new
  // engine owns only that reading. `total:all` and `total` are therefore two
  // keys, never one intent owned twice.
  var BOT_OWNER = {
    'goal': 'legacy', 'peak-hours': 'legacy', 'best-streak': 'legacy',
    'total': 'legacy', 'total:all': 'new', 'total:date': 'new',
    'plan': 'legacy', 'motivate': 'legacy', 'subject-total': 'legacy',
    'current-streak': 'legacy', 'best-day': 'new', 'top-subject': 'legacy',
    'least-subject': 'new', 'last-studied': 'legacy', 'rest-ratio': 'legacy',
    'week-goal': 'legacy', 'backup-status': 'legacy', 'records': 'legacy',
    'tags': 'legacy', 'compare': 'new', 'start': 'legacy', 'stop': 'legacy',
    'break': 'legacy', 'method': 'legacy', 'unknown': 'legacy',
    // B01: the honest refusal is the new engine's, and routing it to the legacy
    // path is what turned «امتحان الرياضيات امتى؟» into a peak-hours figure.
    'honest': 'new',
    // v24.6.8: the new engine answers these, and the map did not say so, so its
    // reply was discarded and the legacy engine answered «مش فاهم السؤال ده».
    'longest': 'new', 'worst-day': 'new', 'avg': 'new', 'trend': 'new', 'daypart': 'new',
    'start-hour': 'new', 'weekday': 'new', 'regular': 'new', 'rank': 'new', 'gaps': 'new',
    'count': 'new', 'goal-subject': 'new', 'projection': 'new', 'streak-break': 'new'
  };
  // The key a reply is routed by: the intent, plus the period when the intent
  // itself is split between the engines.
  function botRouteKey(intent, slots){
    if(!intent) return null;
    if(intent === 'total' && slots && slots.period === 'all') return 'total:all';
    // B01: a named day or a named date is its own reading. The legacy total
    // ignored the date and answered today, so «ذاكرت قد ايه 11 ديسمبر؟» came
    // back as today's figure and «يوم الجمعه؟» as nothing at all.
    if(intent === 'total' && slots && slots.period === 'date') return 'total:date';
    return intent;
  }
  function botOwnerOf(key){ return (key && BOT_OWNER[key]) || 'legacy'; }
  function botAnswer(raw, st, now, ctx){
    // U-17: one snapshot per question, shared by the router, both engines and
    // provenance. It used to be built by whichever engine answered and then
    // again for provenance.
    var kn = botKnowledge(st, now);
    var cand = bNewAnswer(raw, st, now, ctx || {}, kn);
    var key = cand ? botRouteKey(cand.intent, cand.slots) : null;
    var owner = botOwnerOf(key);
    var r;
    if(owner === 'new' && cand){
      r = cand;
    }else{
      // A question the new engine does not claim, or one whose key the map does
      // not give it: the legacy engine answers it, and says so.
      owner = 'legacy';
      r = botAnswerLegacy(raw, st, now, ctx, kn);
    }
    r.engine = owner;
    try{ r.prov = bProvList(r, st, now, kn); }catch(e){ r.prov = []; }
    return r;
  }

  // ---- rendering: three shapes, one data path ----------------------------
  function botHtml(r, en){
    var H = [];
    function t(x){
      if(!x) return '';
      var v = en ? x.en : x.ar;
      if(x.raw) return '<span data-raw>' + deps.esc(v) + '</span>';
      var out = deps.esc(v), names = r._names || [];
      for(var i = 0; i < names.length; i++){
        var n = deps.esc(names[i]);
        if(n && out.indexOf(n) > -1) out = out.split(n).join('<span data-raw>' + n + '</span>');
      }
      return out;
    }
    if(r.shape === 'stat' && r.head){
      H.push('<div class="bStat"><div class="bK">' + t(r.head.label) + '</div>' +
        (r.head.value ? '<div class="bV">' + t(r.head.value) + '</div>' : '') +
        (r.head.unit ? '<div class="bU">' + t(r.head.unit) + '</div>' : '') + '</div>');
    }else if(r.head){
      H.push('<div class="bK">' + t(r.head.label) + '</div>');
    }
    if(r.lines.length){
      H.push('<div class="bList">' + r.lines.map(function(l){
        return '<div class="bRow"><span>' + t(l.k) + '</span><b>' + t(l.v) + '</b></div>';
      }).join('') + '</div>');
    }
    if(r.steps.length){
      H.push('<ol class="bSteps">' + r.steps.map(function(s){ return '<li>' + t(s) + '</li>'; }).join('') + '</ol>');
    }
    if(r.note) H.push('<div class="bNote">' + t(r.note) + '</div>');
    return H.join('');
  }

  // English words the parser understands, mapped onto the Arabic lexicon.
  var BOT_EN2AR = [[/\btoday\b/g, ' النهارده '], [/\byesterday\b/g, ' امبارح '], [/\bthis week\b/g, ' الاسبوع '],
    [/\blast week\b/g, ' الاسبوع اللي فات '], [/\bthis month\b/g, ' الشهر '], [/\blast month\b/g, ' الشهر اللي فات '],
    [/\ball time\b/g, ' كل الوقت '], [/\bstudied|study time|how much\b/g, ' ذاكرت قد ايه '],
    [/\bstart\b/g, ' ابدا '], [/\bstop\b/g, ' وقف '], [/\bplan|suggest\b/g, ' خطة اقترح '],
    [/\bstreak\b/g, ' سلسلة '], [/\bgoal\b/g, ' هدف '], [/\bbreak\b/g, ' استراحة '], [/\brest\b/g, ' راحة '],
    [/\bbackup\b/g, ' نسخة احتياطية '], [/\bremember|memor/gi, ' احفظ '], [/\bmotivat\w*\b/g, ' حمسني ']];
  function botEn2Ar(t){
    var s = String(t).toLowerCase(), o = '';
    var hit = false;
    for(var i = 0; i < BOT_EN2AR.length; i++){
      if(BOT_EN2AR[i][0].test(s)){ o += ' ' + BOT_EN2AR[i][1]; hit = true; }
      BOT_EN2AR[i][0].lastIndex = 0;
    }
    return hit ? o : '';
  }

  // ---- the corpus: 97 cases (60 questions + one 3-turn sequence) with the
  // intent and the facts they must hit -------------------------------------
  function botFx(kind, now){
    var t0 = deps.midnight(now);
    var d = function(back, h, mins){ return { s: deps.addDays(t0, -back) + h * deps.HOUR, e: deps.addDays(t0, -back) + h * deps.HOUR + mins * 60000 }; };
    var S1 = { id: 'q1', name: 'رياضيات', color: '#D2AE62', goal: 90, weeklyGoal: 600, archived: false };
    var S2 = { id: 'q2', name: 'فيزياء', color: '#7FB3E8', goal: 60, weeklyGoal: 300, archived: false };
    var S3 = { id: 'q3', name: 'كيميا', color: '#8FD6A8', goal: 45, weeklyGoal: null, archived: false };
    var S4 = { id: 'q4', name: 'أحياء', color: '#D59FB3', goal: null, weeklyGoal: null, archived: false };
    var rec = function(id, sid, o, note, act){ var x = d(o[0], o[1], o[2]); return { id: id, sid: sid, s: x.s, e: x.e, note: note, act: act || null }; };
    if(kind === 'F2') return { v: 2, subjects: [], sessions: [], breaks: [], active: null };
    if(kind === 'F3') return { v: 2, subjects: [S1], sessions: [rec('f1', 'q1', [0, 9, 25])], breaks: [], active: null };
    // oldest first, the way the app stores them
    if(kind === 'F4') return { v: 2, subjects: [S1, S2], sessions: [rec('g2', 'q2', [41, 11, 30]), rec('g1', 'q1', [40, 10, 40])], breaks: [], active: null };
    var out = { v: 2, subjects: [S1, S2, S3, S4], active: null,
      sessions: [rec('a1', 'q1', [0, 16, 60], 'مراجعة'), rec('a2', 'q2', [0, 18, 40]), rec('a3', 'q1', [0, 20, 20]),
                 rec('a4', 'q1', [1, 17, 65], 'مراجعة'), rec('a5', 'q2', [2, 19, 45]), rec('a6', 'q3', [2, 21, 25]),
                 rec('a7', 'q1', [3, 16, 55]), rec('a8', 'q4', [3, 20, 35]), rec('a9', 'q2', [4, 17, 60]),
                 rec('b1', 'q1', [5, 18, 40]), rec('b2', 'q3', [5, 20, 30]), rec('b3', 'q4', [6, 16, 50]),
                 rec('b4', 'q1', [7, 19, 70]), rec('b5', 'q2', [8, 17, 35]), rec('b6', 'q3', [9, 21, 45]),
                 rec('b7', 'q1', [10, 16, 60]), rec('b8', 'q4', [10, 19, 25])],
      breaks: [{ id: 'k1', sid: null, s: deps.addDays(t0, 0) + 17 * deps.HOUR, e: deps.addDays(t0, 0) + 17 * deps.HOUR + 10 * 60000 }] };
    // U-16: every read path binary-searches by start, so the store is kept
    // ascending (normalize() sorts on the way in). This fixture was newest
    // first, which put that search past the records and made the "today" cases
    // read 0د.
    out.sessions.sort(function(a, b){ return a.s - b.s; });
    out.breaks.sort(function(a, b){ return a.s - b.s; });
    return out;
  }
  var BOT_CORPUS = [
    // the eight measured questions, which used to be answered wrong
    { q: 'هدف اليوم كام؟', fx: 'F1', intent: 'goal' , period: 'day' },
    { q: 'امتى اكتر وقت بذاكر فيه؟', fx: 'F1', intent: 'peak-hours', contains: ['ساعة', '4 م', '3س 45د', '6س 20د'], notContains: ['أحسن نافذة'] , period: 'all' },
    { q: 'ايه اطول سلسلة ايام عندي؟', fx: 'F1', intent: 'best-streak', contains: ['أطول سلسلة'], notContains: ['جلسة'] , period: 'all' },
    { q: 'الشهر اللي فات ذاكرت قد ايه؟', fx: 'F1', intent: 'total', contains: ['الشهر اللي فات'], notContains: ['الشهر ده'] , period: 'month:-1' },
    { q: 'امبارح ذاكرت قد ايه؟', fx: 'F1', intent: 'total', contains: ['أمس'] , period: 'day:-1', notContains: ['النهاردة'] },
    { q: 'امتحان الرياضيات بعد اسبوع، اعمل ايه؟', fx: 'F1', intent: 'plan', contains: ['رياضيات', 'لكل يوم', 'هدف رياضيات الأسبوعي'] , period: 'week', subject: 'q1' },
    { q: 'نسيت اذاكر خالص', fx: 'F1', intent: 'motivate', contains: ['10 دقايق'] , period: 'day' },
    { q: 'اقترح خطة', fx: 'F1', intent: 'plan', contains: ['راحة', 'من وسيط أيامك'] , period: 'day' },
    // periods
    { q: 'ذاكرت قد ايه النهارده؟', fx: 'F1', intent: 'total', contains: ['2س'] , period: 'day', notContains: ['25د'] },
    { q: 'ذاكرت قد ايه الاسبوع ده؟', fx: 'F1', intent: 'total', contains: ['الأسبوع'], period: 'week', notContains: ['4س 45د'] },
    { q: 'الأسبوع اللي فات', fx: 'F1', intent: 'total', contains: ['الأسبوع اللي فات'] , period: 'week:-1', notContains: ['الأسبوع ده'] },
    { q: 'الشهر ده', fx: 'F1', intent: 'total', contains: ['الشهر'] , period: 'month', notContains: ['4س 45د'] },
    { q: 'كل الوقت', fx: 'F1', intent: 'total', contains: ['كل الوقت'] , period: 'all', notContains: ['8س 45د'] },
    { q: 'اخر 7 ايام', fx: 'F1', intent: 'total', contains: ['آخر 7'] , period: 'lastN', notContains: ['12س 40د'] },
    { q: 'من 1/12 لـ 5/12', fx: 'F1', intent: 'total', contains: ['–'] , period: 'range' },
    { q: 'ذاكرت رياضيات امبارح؟', fx: 'F1', intent: 'subject-total', contains: ['رياضيات', 'أمس'] , period: 'day:-1', subject: 'q1' },
    { q: 'فيزياء الاسبوع ده', fx: 'F1', intent: 'subject-total', contains: ['فيزياء'] , period: 'week', subject: 'q2' },
    { q: 'كيميا', fx: 'F1', intent: 'subject-total', contains: ['كيميا'] , period: 'day', subject: 'q3' },
    // streaks and days
    { q: 'السلسلة كام؟', fx: 'F1', intent: 'current-streak', contains: ['السلسلة'] , period: 'all' },
    { q: 'افضل يوم عندي', fx: 'F1', intent: 'best-day', contains: ['أفضل يوم'] , period: 'all' },
    { q: 'اكتر مادة ذاكرتها', fx: 'F1', intent: 'top-subject', contains: ['رياضيات'] , period: 'all', subject: 'q1' },
    { q: 'اقل مادة', fx: 'F1', intent: 'least-subject', contains: ['كيميا'] , period: 'all', subject: 'q3' },
    { q: 'امتى اخر مرة ذاكرت كيميا؟', fx: 'F1', intent: 'last-studied', contains: ['كيميا'] , period: 'all', subject: 'q3' },
    { q: 'نسبة الراحة عندي كام؟', fx: 'F1', intent: 'rest-ratio', contains: ['راحة لكل ساعة'] , period: 'day' },
    { q: 'هدف الاسبوع كام؟', fx: 'F1', intent: 'week-goal', contains: ['هدف الأسبوع'] , period: 'week' },
    // data
    { q: 'ايه حالة نسختي الاحتياطية؟', fx: 'F1', intent: 'backup-status', contains: ['نسخة'] , period: 'all' },
    { q: 'عدد السجلات', fx: 'F1', intent: 'records', contains: ['السجلات'] , period: 'all' },
    // D-06: the knowledge snapshot now collects the week's items for
    // activityBreakdown(), so this answer lists the fixture's notes instead of
    // reporting that there are none.
    { q: 'الانشطة بتاعتي', fx: 'F1', intent: 'tags', contains: ['نشاط'], period: 'week' },
    { q: 'قارن الاسبوع ده باللي فات', fx: 'F1', intent: 'compare', contains: ['الأسبوع'] , period: 'week' },
    // actions
    { q: 'ابدا رياضيات', fx: 'F1', intent: 'start', contains: ['رياضيات'], chips: 1 , period: 'day', subject: 'q1' },
    { q: 'وقف الجلسة', fx: 'F1', intent: 'stop', contains: ['جلسة'] , period: 'day' },
    { q: 'عايز استراحة', fx: 'F1', intent: 'break', contains: ['استراحة'] , period: 'day' },
    // methods
    { q: 'ازاي احفظ اسرع؟', fx: 'F1', intent: 'method', contains: ['دقيقة'] , period: 'day' },
    { q: 'اشرحلي طريقة فاينمان', fx: 'F1', intent: 'method', contains: ['اشرح'] , period: 'day' },
    { q: 'ايه التكرار المتباعد؟', fx: 'F1', intent: 'method', contains: ['راجع'] , period: 'day' },
    { q: 'ازاي اركز اكتر؟', fx: 'F1', intent: 'method', contains: ['الموبايل'] , period: 'day' },
    { q: 'طريقة بومودورو', fx: 'F1', intent: 'method', contains: ['25'] , period: 'day' },
    { q: 'ازاي اذاكر للامتحان؟', fx: 'F1', intent: 'method', contains: ['دقيقة'] , period: 'day' },
    // typos and boundaries
    { q: 'اذاكرت كام النهارده', fx: 'F1', intent: 'total', contains: ['2س'] , period: 'day', notContains: ['25د'] },
    { q: 'ذاكرت قد اية انهاردة', fx: 'F1', intent: 'total', contains: ['النهاردة'] , period: 'day', notContains: ['25د'] },
    { q: 'ذكارتي', fx: 'F1', intent: 'unknown' , period: 'day' },
    { q: 'كلام غير مفهوم تماماً', fx: 'F1', intent: 'unknown', chips: 2, notContains: ['مساعد مذاكرتي'] , period: 'day' },
    // empty state
    { q: 'ذاكرت قد ايه النهارده؟', fx: 'F2', intent: 'total', contains: ['مفيش مذاكرة'] , period: 'day', notContains: ['2س'] },
    { q: 'هدف اليوم كام؟', fx: 'F2', intent: 'goal' , period: 'day' },
    { q: 'اقترح خطة', fx: 'F2', intent: 'plan', contains: ['راحة', 'افتراضي'], notContains: ['وسيط جلستك'] , period: 'day' },
    { q: 'السلسلة كام؟', fx: 'F2', intent: 'current-streak', contains: ['السلسلة'] , period: 'all' },
    // one short session today
    { q: 'ذاكرت قد ايه النهارده؟', fx: 'F3', intent: 'total', contains: ['25د'] , period: 'day', notContains: ['2س'] },
    { q: 'اكتر مادة', fx: 'F3', intent: 'top-subject', contains: ['رياضيات'] , period: 'all', subject: 'q1' },
    { q: 'اقترح خطة', fx: 'F3', intent: 'plan', contains: ['جلسة', 'من بياناتك', 'مفيش هدف'] , period: 'day' },
    // stale data: everything is 40 days old
    { q: 'ذاكرت قد ايه النهارده؟', fx: 'F4', intent: 'total', contains: ['مفيش مذاكرة'] , period: 'day' },
    { q: 'ذاكرت قد ايه كل الوقت', fx: 'F4', intent: 'total', contains: ['1س'] , period: 'all', notContains: ['12س'] },
    { q: 'السلسلة كام؟', fx: 'F4', intent: 'current-streak', contains: ['السلسلة'] , period: 'all' },
    { q: 'اقترح خطة', fx: 'F4', intent: 'plan', contains: ['راحة', 'مفيش هدف'] , period: 'day' },
    // plurals
    { q: 'ذاكرت قد ايه كل الوقت', fx: 'F1', intent: 'total', notContains: ['2 جلسة'] , period: 'all' },
    { q: 'عدد السجلات', fx: 'F3', intent: 'records', contains: ['جلسة'] , period: 'all' },
    { q: 'كل الوقت', fx: 'F3', intent: 'total', notContains: ['جلسة واحدة'] , period: 'all' },
    // English mode
    { q: 'how much did I study today?', fx: 'F1', intent: 'total', contains: ['النهاردة'] , period: 'day' },
    { q: 'suggest a plan', fx: 'F1', intent: 'plan', contains: ['راحة', 'من وسيط أيامك'] , period: 'day' },
    { q: 'my streak', fx: 'F1', intent: 'current-streak', contains: ['السلسلة'] , period: 'all' },
    { q: 'start math', fx: 'F1', intent: 'start', contains: ['رياضيات'] , period: 'day', subject: 'q1' },
    // sequences: context carries across turns
    { seq: ['ذاكرت رياضيات امبارح؟', 'وكم الاسبوع ده؟', 'وامبارح؟'], fx: 'F1', intents: ['subject-total', 'subject-total', 'subject-total'],
      contains: ['رياضيات'], subjectKept: 'q1' },

    /* ---- v24.8 · one case per B01–B09 example this round fixed ---- */
    // B01: what the app does not track is refused, not answered with a figure.
    { q: 'امتحان الرياضيات امتى؟', fx: 'F1', intent: 'honest', contains: ['مواعيد الامتحانات'], notContains: ['ساعة'] },
    { q: 'كام ساعه نمت امبارح؟', fx: 'F1', intent: 'honest', contains: ['النوم'] },
    { q: 'قريت كام صفحه النهارده؟', fx: 'F1', intent: 'honest', contains: ['عدد الصفحات'] },
    { q: 'درجاتي في الرياضيات؟', fx: 'F1', intent: 'honest' },
    // B01: a named day and a named date are their own window.
    { q: 'ذاكرت قد ايه 11 ديسمبر؟', fx: 'F1', intent: 'total', period: 'date', contains: ['ديسمبر'], notContains: ['النهاردة'] },
    { q: 'يوم الجمعه؟', fx: 'F1', intent: 'total', period: 'date', contains: ['الجمعة'] },
    // B02: "all time" is a window, not the answer to every question.
    { q: 'اقل ماده كل الوقت', fx: 'F1', intent: 'least-subject', contains: ['أقل مادة'] },
    { q: 'افضل يوم كل الوقت', fx: 'F1', intent: 'best-day', contains: ['أفضل يوم'] },
    { q: 'اطول جلسه كل الوقت', fx: 'F1', intent: 'longest', contains: ['أطول جلسة'] },
    { q: 'توزيع المواد كل الوقت', fx: 'F1', intent: 'rank', contains: ['رياضيات'] },
    { q: 'ايام فاضيه كل الوقت', fx: 'F1', intent: 'gaps' },
    { q: 'انا منتظم كل الوقت؟', fx: 'F1', intent: 'regular' },
    // B02: an action keeps its action, a greeting is a greeting, tonight is today.
    { q: 'ابدا رياضيات الصبح', fx: 'F1', intent: 'start', contains: ['رياضيات'], chips: 1, subject: 'q1' },
    { q: 'صباح الخير', fx: 'F1', intent: 'greeting', contains: ['أهلاً'], notContains: ['مذاكرة الصبح'] },
    { q: 'الليله ذاكرت قد ايه؟', fx: 'F1', intent: 'daypart', period: 'day', contains: ['بالليل', 'النهاردة'] },
    { q: 'ذاكرت رياضيات الصبح النهارده؟', fx: 'F1', intent: 'daypart', period: 'day', subject: 'q1', contains: ['رياضيات'] },
    { q: 'امتى اخر مره ذاكرت بالليل؟', fx: 'F1', intent: 'last-studied', notContains: ['0 يوم'] },
    { q: 'اجمالي الاسبوع ده', fx: 'F1', intent: 'total', period: 'week', contains: ['الأسبوع'], notContains: ['كل الوقت'] },
    // B05: periods, longest phrase first, and no future.
    { q: 'اول امبارح', fx: 'F1', intent: 'total', period: 'day:-2' },
    { q: 'الاسبوع الجاي', fx: 'F1', intent: 'honest', contains: ['مفيش بيانات'] },
    { q: 'بكره', fx: 'F1', intent: 'honest', contains: ['مفيش بيانات'] },
    { q: 'الاسبوعين اللي فاتوا', fx: 'F1', intent: 'total', period: 'lastN' },
    { q: 'امسح اخر جلسه', fx: 'F1', intent: 'unknown', notContains: ['أمس'] },
    // B03: a subject named in one question does not answer the next general one.
    { seq: ['ذاكرت رياضيات امبارح؟', 'ذاكرت قد ايه النهارده؟'], fx: 'F1', intents: ['subject-total', 'total'] },
    // B07: two subjects, one window, and a declared tie.
    { q: 'قارن بين رياضيات وفيزياء', fx: 'F1', intent: 'compare', contains: ['رياضيات', 'فيزياء'] },
    { q: 'قارن رياضيات الاسبوع ده باللي فات', fx: 'F1', intent: 'compare', subject: 'q1', contains: ['رياضيات', 'الأسبوع'] },
    // B08: a period is passed to every branch, a past goal is not invented, and
    // the method/rest/encouragement asks are their own intents.
    { q: 'امتى اكتر وقت الاسبوع ده؟', fx: 'F1', intent: 'peak-hours', contains: ['الأسبوع ده'] },
    { q: 'هدف الاسبوع اللي فات', fx: 'F1', intent: 'week-goal', contains: ['مفيش سجل'] },
    { q: 'نسبه الراحه', fx: 'F1', intent: 'rest-ratio', contains: ['النهاردة'] },
    { q: 'عايز ارتاح', fx: 'F1', intent: 'break', contains: ['استراحة'] },
    { q: 'اشرحلي', fx: 'F1', intent: 'method', contains: ['دقيقة'] },
    { q: 'شجعني', fx: 'F1', intent: 'motivate', contains: ['10 دقايق'] },
    // B10: a median is called a median, not an average.
    { q: 'طريقة بومودورو', fx: 'F1', intent: 'method', contains: ['وسيط'] },
    // B06: never start a subject the sentence did not clearly name.
    { q: 'مش عايز ابدا رياضيات', fx: 'F1', intent: 'start', contains: ['مش هبدأ'], notContains: ['هبدأ · رياضيات'] },
    { q: 'لا تبدا رياضيات', fx: 'F1', intent: 'start', contains: ['مش هبدأ'] },
    { q: 'ابدا كيميا', fx: 'F1', intent: 'start', contains: ['كيميا'], subject: 'q3' },
    // R2.1: the four regressions this round closed. Every Arabic example is the
    // brief's own wording, and the case asserts intent, period and subject, not
    // only a substring.
    { q: 'اقترح خطه لبكره', fx: 'F1', intent: 'plan', contains: ['فاضل 1 يوم'], period: 'day' },
    { q: 'امتحان الرياضيات بكره، اعمل ايه؟', fx: 'F1', intent: 'plan', contains: ['فاضل 1 يوم', 'رياضيات'], period: 'day', subject: 'q1' },
    { q: 'ذاكرت قد ايه بكره؟', fx: 'F1', intent: 'honest', contains: ['بكره'], period: 'future' },
    { q: 'كسرت السلسله امتى؟', fx: 'F1', intent: 'streak-break', contains: ['السلسلة'], period: 'all' },
    { q: 'امتى افضل يوم؟', fx: 'F1', intent: 'best-day', contains: ['أفضل يوم'], period: 'all' },
    { q: 'امتحان الرياضيات امتى؟', fx: 'F1', intent: 'honest', period: 'all' },
    { q: 'امتى اخر مره ذاكرت بالليل؟', fx: 'F1', intent: 'last-studied', period: 'all' },
    { q: 'ذاكرت درس الرياضيات قد ايه النهارده؟', fx: 'F1', intent: 'subject-total', period: 'day', subject: 'q1' },
    { q: 'فهمت الدرس، ذاكرت قد ايه؟', fx: 'F1', intent: 'total', period: 'day' },
    { q: 'ذاكرت رياضيات قد ايه عشان الدرجات؟', fx: 'F1', intent: 'subject-total', period: 'day', subject: 'q1' },
    { q: 'ازاي انام كويس قبل الامتحان؟', fx: 'F1', intent: 'method', period: 'day' },
    // R2.3: one matcher, and a start that never guesses.
    { q: 'ذاكرت كيميا قد ايه النهارده؟', fx: 'F1', intent: 'subject-total', period: 'day', subject: 'q3' },
    { q: 'ابدا', fx: 'F1', intent: 'ambiguous' },
    // R2.5/R2.6: the break length that was asked for, and an average session.
    { q: 'استراحه 20 دقيقه', fx: 'F1', intent: 'break', contains: ['20 د'] },
    { q: 'ابدا استراحه', fx: 'F1', intent: 'break' },
    { q: 'متوسط جلسه كام؟', fx: 'F1', intent: 'avg', contains: ['متوسط الجلسة'] },
    { q: 'اسوا يوم', fx: 'F1', intent: 'worst-day' },
    { q: 'بتبدا مذاكرتي الساعه كام؟', fx: 'F1', intent: 'start-hour' },
    // R2.5: every deadline is read as the days it means.
    { q: 'امتحان الرياضيات بعد اسبوعين، اعمل ايه؟', fx: 'F1', intent: 'plan', contains: ['فاضل 14 يوم'], subject: 'q1' },
    { q: 'امتحان فيزياء بعد شهرين، اعمل ايه؟', fx: 'F1', intent: 'plan', contains: ['فاضل 60 يوم'], subject: 'q2' },
    // R2.6: one definition per figure, and the question's own window.
    { q: 'اطول جلسه في رياضيات', fx: 'F1', intent: 'longest', subject: 'q1' },
    { q: 'ايه ترند المذاكرة؟', fx: 'F1', intent: 'trend' },
    { q: 'كام مره ذاكرت النهارده؟', fx: 'F1', intent: 'count', period: 'day' },
    { q: 'متوسط جلسه كام؟', fx: 'F1', intent: 'avg', period: 'all' }
  ];

  // ---- the seam: everything the app is allowed to call ---------------------
  return {
    answer: botAnswer,
    knowledge: botKnowledge,
    html: botHtml,
    plain: botPlain,
    corpus: BOT_CORPUS,
    fx: botFx,
    methods: BOT_METHODS,
    period: botPeriod,
    markNames: botMarkNames,
    // U-18: the sheet wiring that used to live below moved to ui.js and needs
    // the bilingual helper, so the pure surface carries it.
    S: S,
    coverage: coverage,
    // U-19: the shell, the assistant and the cache name are three literals
    // that must be bumped together. The app checks this one against its own
    // APP_VERSION at boot and a check reads sw.js, so a mismatch cannot ship
    // quietly.
    version: 'v24.8.12',
    owner: BOT_OWNER,
    routeKey: botRouteKey,
    knowledgeBuilds: function(){ return knBuilds; }
  };
};
