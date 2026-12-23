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
    { id: 'sleep', names: ['انام', 'النوم', 'نوم كويس', 'نوم', 'sleep', 'ارتاح'],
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
      if(w.indexOf(' ') > -1){
        // AS-1: «واقل مادة» / «واللي فات» — the conjunction is attached to
        // the first word of the phrase, so try the de-attached reading too.
        var q2 = q.split(' ').map(function(x){ return (x.length > 2 && (x.charAt(0) === 'و' || x.charAt(0) === 'ل')) ? x.slice(1) : x; }).join(' ');
        if((' ' + q + ' ').indexOf(' ' + w + ' ') > -1 || (' ' + q2 + ' ').indexOf(' ' + w + ' ') > -1) return true;
      }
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

  // Cloud A-02: common subject names the app may not have. Naming one that
  // is not a subject here must be answered honestly, never with the
  // all-subjects total dressed as that subject's time.
  var B_KNOWN_SUBJ = ['كيمياء','كيميا','تاريخ','جغرافيا','فلسفه','منطق','احصاء','محاسبه','اقتصاد',
    'قانون','طب','هندسه','برمجه','علوم','رياضيات','فيزياء','احياء','عربي','انجليزي','فرنساوي',
    'الماني','جيولوجيا','نحو','بلاغه','ادب','حاسوب','كمبيوتر','تسويق','اداره','صيدله','تمريض'];
  function bUnknownSubjWord(t, st){
    var toks = botTokens(t);
    var have = {};
    ((st && st.subjects) || []).forEach(function(s){ have[botNorm(s.name)] = 1; });
    if(have['كيميا']) have['كيمياء'] = 1;   // alias of an existing subject
    for(var i = 0; i < toks.length; i++){
      var w = bStripArt(toks[i].replace(/^[وفبل]/, ''));
      if(B_KNOWN_SUBJ.indexOf(w) > -1 && !have[w]) return w;
    }
    return null;
  }
  // S2.2: ONE subject matcher for every branch. A name matches as a whole
  // token sequence (article-insensitive, so «رياضيات» finds «الرياضيات»),
  // every part counts including a trailing number («فيزياء 1» is not
  // «فيزياء 2»), the longest name wins at a span, and a bare shared base
  // («فيزياء» with فيزياء 1/2) is reported as ties instead of guessed.
  function bStripArt(w){ return (w.length > 3 && w.slice(0, 2) === 'ال') ? w.slice(2) : w; }
  function bTokEq(a, b){
    if(bStripArt(a) === bStripArt(b)) return true;
    // «وفيزياء» is و + فيزياء: the conjunction is attached, not part of the name
    if(a.length > 2 && (a.charAt(0) === 'و' || a.charAt(0) === 'ف' || a.charAt(0) === 'ب' || a.charAt(0) === 'ل')) return bStripArt(a.slice(1)) === bStripArt(b);
    return false;
  }
  function bMatchSubjects(st, raw){
    var toks = botTokens(raw), list = (st && st.subjects) || [], exact = [], partial = [], i, j;
    for(i = 0; i < list.length; i++){
      var nm = botNorm(list[i].name);
      if(!nm) continue;
      var parts = nm.split(' '), at = -1;
      for(j = 0; j + parts.length <= toks.length; j++){
        var ok = true;
        for(var k = 0; k < parts.length; k++){
          if(!bTokEq(toks[j + k], parts[k])){ ok = false; break; }
        }
        if(ok){ at = j; break; }
      }
      if(at < 0 && nm === 'كيميا'){
        for(j = 0; j < toks.length; j++) if(bTokEq(toks[j], 'كيمياء')){ at = j; parts = ['كيمياء']; break; }
      }
      if(at < 0){
        var ens = B_EN_SUBJ[nm] || B_EN_SUBJ[list[i].name] || null;
        if(ens) for(var ei = 0; ei < ens.length; ei++){
          var ep = botNorm(ens[ei]).split(' ');
          for(j = 0; j + ep.length <= toks.length; j++){
            var eok = true;
            for(var ek = 0; ek < ep.length; ek++) if(toks[j + ek] !== ep[ek]){ eok = false; break; }
            if(eok){ at = j; parts = ep; break; }
          }
          if(at > -1) break;
        }
      }
      if(at > -1){
        exact.push({ sub: list[i], at: at, span: parts.length, weak: nm.length === 2 });
      }else if(parts.length > 1){
        // the shared base alone: «فيزياء» when only فيزياء 1/2 exist
        var base = parts.slice(0, parts.length - 1), bat = -1;
        for(j = 0; j + base.length <= toks.length; j++){
          var bok = true;
          for(var bk = 0; bk < base.length; bk++) if(!bTokEq(toks[j + bk], base[bk])){ bok = false; break; }
          if(bok){ bat = j; break; }
        }
        if(bat > -1) partial.push({ sub: list[i], at: bat });
      }
    }
    exact.sort(function(a, b){ return a.at - b.at || b.span - a.span; });
    // suppress a shorter name contained in a longer match at the same span
    var kept = [];
    for(i = 0; i < exact.length; i++){
      var covered = false;
      for(j = 0; j < kept.length; j++){
        if(exact[i].at >= kept[j].at && exact[i].at + exact[i].span <= kept[j].at + kept[j].span){ covered = true; break; }
      }
      if(!covered) kept.push(exact[i]);
    }
    return { exact: kept, partial: partial };
  }
  function botFindSubject(st, tokens, raw){
    var m = bMatchSubjects(st, raw);
    var best = m.exact.length ? m.exact[0].sub : null;
    var weak = m.exact.length ? !!m.exact[0].weak : false;
    var ties = [];
    if(!best && m.partial.length > 1) ties = m.partial.map(function(x){ return x.sub; });
    else if(!best && m.partial.length === 1){ best = m.partial[0].sub; }
    var shortHit = m.exact.filter(function(x){ return x.weak; }).map(function(x){ return x.sub; });
    return { sub: best, ties: ties, shortHit: shortHit, weak: weak };
  }

  // ---- period extraction -------------------------------------------------
  function botPeriod(q, st, now){
    var t = botNorm(q);
    var t0 = deps.midnight(now);
    var out = null;
    var hasLast = botHasPhrase(t, ['اللي فات', 'اللي فاتت', 'الماضي', 'السابق']) || /(^|\s)قبل(\s|$)/.test(t) || /\b(last|previous)\b/.test(t);
    // AS-4: «الاسبوع ده احسن من اللي فات» names the current window first;
    // the bare «اللي فات» is the comparison side, not this window's offset.
    if(botHasPhrase(t, ['الاسبوع ده', 'الشهر ده', 'اسبوع ده', 'شهر ده'])) hasLast = false;
    // AS-7: a named month («شهر يناير 2026»), a numbered month («شهر 12»)
    // and an ISO date are exact windows for bDateWin; the generic
    // month/week words here used to steal them («الشهر ده» for January).
    if(/(^|\s)شهر\s+\d{1,2}(\s|$)/.test(t)) return null;
    if(/(^|\s)20\d{2}\/\d{1,2}\/\d{1,2}(\s|$)/.test(t)) return null;
    if(typeof B_MONTHS !== 'undefined'){
      for(var nmi = 0; nmi < B_MONTHS.length; nmi++){
        if(new RegExp('(^|\\s)و?' + B_MONTHS[nmi] + '(\\s|$)').test(t)) return null;
      }
    }
    // B05: longest phrase first, and «امس» needs a word boundary: it sits inside
    // «امسح» (delete), so «امسح آخر جلسة» was read as "yesterday".
    var yesterdayHit = botHasPhrase(t, ['امبارح']) || /(^|\s)امس(\s|$)/.test(t) || /\byesterday\b/.test(t);
    // S2.1: «الشهرين اللي فاتوا» is the last two whole calendar months.
    if(botHasPhrase(t, ['الشهرين اللي فاتوا', 'الشهرين الماضيين', 'اخر شهرين تقويميين'])){
      var nd = new Date(now), m2to = new Date(nd.getFullYear(), nd.getMonth(), 1).getTime();
      var m2from = new Date(nd.getFullYear(), nd.getMonth() - 2, 1).getTime();
      return { kind: 'last2m', offset: -1, from: m2from, to: m2to,
        pFrom: new Date(nd.getFullYear(), nd.getMonth() - 4, 1).getTime(), pTo: m2from,
        label: 'الشهرين اللي فاتوا', labelEn: 'the last two months', basis: 'الشهرين اللي فاتوا' };
    }
    if(botHasPhrase(t, ['اول امبارح', 'أول امبارح', 'قبل امبارح'])) out = { kind: 'day', offset: -2 };
    else if(/(^|\s)و?(النهارده|انهارده|اليوم|دلوقتي|الليله|الليلة)(\s|$)/.test(t) || /\btoday\b/.test(t)) out = { kind: 'day', offset: 0 };
    else if(yesterdayHit) out = { kind: 'day', offset: -1 };
    else if(botHasPhrase(t, ['الاسبوعين', 'اسبوعين'])){
      // B05: the last two weeks, not the last one.
      var f3 = deps.addDays(t0, -13);
      return { kind: 'lastN', n: 14, from: f3, to: deps.addDays(t0, 1), pFrom: deps.addDays(f3, -14), pTo: f3,
        label: 'آخر ' + deps.dayCount(14), labelEn: 'the last 14 days', rel: true };
    }
    else if(/(^|\s)و?(الشهر|شهر|شهرين|الشهرين|month)(\s|$)/.test(t)) out = { kind: 'month', offset: hasLast ? -1 : 0 };
    else if(/(^|\s)و?(الاسبوع|اسبوع|week)(\s|$)/.test(t)) out = { kind: 'week', offset: hasLast ? -1 : 0 };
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
    // S2.1: one date parser. Explicit years are kept, invalid dates are a
    // clarification (never a silent rollover), a year-less range that crosses
    // the new year resolves to the past and labels its years, and a single
    // d/m[/yyyy] is a date, not a range.
    var fracDur = /(ساعه|ساعة|دقيقه|دقيقة|hour|min)/.test(t) && !/(من|لـ|الي|إلى|to)/.test(t);
    function mkDate(y, mo, d){
      var ms = new Date(y, mo - 1, d).getTime(), dt = new Date(ms);
      if(!isFinite(ms) || dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
      return ms;
    }
    function invalidDate(txt){
      return { kind: 'invalid', offset: 0, from: null, to: null, pFrom: null, pTo: null,
        label: txt, labelEn: txt, basis: txt };
    }
    if(!fracDur){
      var rng = /(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{4}))?\s*(?:لـ|ل|الى|إلى|to|-|و)\s*(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{4}))?/.exec(t);
      if(rng){
        var yNow = new Date(now).getFullYear();
        var y1 = rng[3] ? +rng[3] : null, y2 = rng[6] ? +rng[6] : null;
        var a, b;
        if(y1 && !y2) y2 = (+rng[5] < +rng[2]) ? y1 + 1 : y1;
        if(y2 && !y1) y1 = (+rng[2] > +rng[5]) ? y2 - 1 : y2;
        if(!y1 && !y2){
          y2 = yNow; y1 = (+rng[2] > +rng[5]) ? y2 - 1 : y2;
          b = mkDate(y2, +rng[5], +rng[4]);
          if(b !== null && b > t0){ y1--; y2--; }
        }
        a = mkDate(y1, +rng[2], +rng[1]); b = mkDate(y2, +rng[5], +rng[4]);
        if(a === null || b === null) return invalidDate(rng[0]);
        if(b < a){ var revR = invalidDate(rng[0]); revR.basis = 'reversed'; return revR; }
        return { kind: 'range', offset: 0, from: a, to: deps.addDays(b, 1), pFrom: null, pTo: null,
          label: deps.fmtDayShort(a) + ' ' + y1 + ' – ' + deps.fmtDayShort(b) + ' ' + y2,
          labelEn: enDate(a) + ' ' + y1 + ' – ' + enDate(b) + ' ' + y2,
          basis: deps.fmtDayShort(a) + ' ' + y1 + ' – ' + deps.fmtDayShort(b) + ' ' + y2 };
      }
      var one = /(?:^|\s)(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{4}))?(?:\s|$)/.exec(t);
      if(one){
        var oy = one[3] ? +one[3] : new Date(now).getFullYear();
        var oms = mkDate(oy, +one[2], +one[1]);
        if(oms === null) return invalidDate(one[0].trim());
        if(!one[3] && oms > t0){ oy--; oms = mkDate(oy, +one[2], +one[1]); }
        return { kind: 'date', offset: 0, from: oms, to: deps.addDays(oms, 1),
          pFrom: deps.addDays(oms, -1), pTo: oms,
          label: deps.fmtDayShort(oms) + ' ' + oy, labelEn: enDate(oms) + ' ' + oy,
          basis: deps.fmtDayShort(oms) + ' ' + oy };
      }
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
  var knCache = { key: '', cheap: '', kn: null, st: null }, knBuilds = 0;
  function botKnowledge(st, now){
    // A state snapshot may carry its own general goals/last-export (the corpus
    // fixtures do, explicitly zero). Only a live snapshot without those fields
    // reads the device settings through deps: otherwise Ibrahim's real 14h
    // day goal leaked into fixture answers and the corpus judged the fixture
    // by his settings instead of by the state it was handed.
    var ownNum = function(k){
      return st && typeof st[k] === 'number' && isFinite(st[k]) ? Math.max(0, st[k]) : null;
    };
    var dayGoal = ownNum('dayGoal'), weekGoal = ownNum('weekGoal'), lastExport = ownNum('lastExport');
    var dirty = ownNum('dirtyCount');   // PF-16: a fixture carries its own, never the live counter
    if(dayGoal === null) dayGoal = deps.dayGoal ? deps.dayGoal() : 0;
    if(weekGoal === null) weekGoal = deps.weekGoal ? deps.weekGoal() : 0;
    if(lastExport === null) lastExport = deps.lastExport ? deps.lastExport() : 0;
    if(dirty === null) dirty = deps.dirtyCount ? deps.dirtyCount() : 0;
    // B11: the goals are part of the answer and are not in the store's revision,
    // so changing the day goal used to leave the old one in the cache for up to
    // a minute. They are in the key now. The boundary records are too: a
    // fixture and the live store can share counts, revision and minute (both
    // held 17 sessions on the device that found this), and counts alone would
    // hand one state's snapshot to the other.
    var ses = (st && st.sessions) || [], brk = (st && st.breaks) || [], sub = (st && st.subjects) || [];
    var edge = function(list){
      if(!list.length) return '-';
      var a = list[0], b = list[list.length - 1];
      return a.id + ':' + a.s + ':' + a.e + '..' + b.id + ':' + b.s + ':' + b.e;
    };
    // PF-4: a cache HIT used to pay a full-history hash first (542 ms
    // desktop at 250k, ~0.9 s on the audit VM, per question). The live
    // store is one object mutated only through save(), which bumps the
    // revision in the key — so identity + revision + minute + counts +
    // goals is a sound hit test for it, with no scan. A different object
    // (corpus fixture, comparison) still pays the content hash below,
    // because two fixtures can share revision, minute and counts.
    var cheapKey = (deps.getRev ? deps.getRev() : '?') + '|' + Math.floor(now / 60000) + '|' +
      ses.length + '|' + brk.length + '|' + sub.length + '|' +
      ((st && st.lessons) || []).length + '|' + ((st && st.exams) || []).length + '|' +
      dayGoal + '|' + weekGoal + '|' + lastExport + '|' + dirty + '|' + ((st && st.clearedAt) || 0) + '|' +
      (st && st.active ? [st.active.type, st.active.sid, st.active.s, st.active.target || 0,
        st.active.targetHit ? 1 : 0, st.active.lid || '', st.active.rev || 0, st.active.note || ''].join(':') : '-');
    var isLive = false;
    try{ isLive = !!(deps.load && deps.load() === st); }catch(e){}
    if(isLive && knCache.kn && knCache.st === st && knCache.cheap === cheapKey) return knCache.kn;
    // A20: edge records alone let two different middles share a snapshot.
    // A cheap rolling hash over every record/subject/lesson/exam identity
    // field makes the key content-addressed without serialising the store.
    // PF-5: the field lists cover what answers read — break notes, subject
    // colours, lesson doneAt/revLast/createdAt, exam upd, active targetHit.
    var hash = 2166136261;
    var mix = function(v){
      var str = String(v === null || v === undefined ? '' : v);
      for(var hi = 0; hi < str.length; hi++){ hash ^= str.charCodeAt(hi); hash = (hash * 16777619) >>> 0; }
      hash ^= 124; hash = (hash * 16777619) >>> 0;
    };
    var mixRecs = function(list, fields){
      for(var ri = 0; ri < list.length; ri++) for(var fi = 0; fi < fields.length; fi++) mix(list[ri] && list[ri][fields[fi]]);
    };
    mixRecs(sub, ['id', 'name', 'color', 'goal', 'weeklyGoal', 'archived']);
    mixRecs(ses, ['id', 'sid', 's', 'e', 'lid', 'note']);
    mixRecs(brk, ['id', 'sid', 's', 'e', 'note']);
    mixRecs((st && st.lessons) || [], ['id', 'sid', 'title', 'status', 'ord', 'revStep', 'revDue', 'doneAt', 'revLast', 'createdAt']);
    mixRecs((st && st.exams) || [], ['id', 'sid', 'date', 'title', 'targetMins', 'planStart', 'createdAt', 'upd']);
    if(st && st.active) mixRecs([st.active], ['type', 'sid', 's', 'lid', 'rev', 'target', 'targetHit', 'note']);
    var key = cheapKey + '|' + hash + '|' + edge(ses) + '|' + edge(brk);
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
      // S2.4: a future-dated record is never "last time" and never a length.
      if(sr.s >= now) continue;
      var srE = Math.min(sr.e, now);
      if(b.last === null || srE > b.last) b.last = srE;
      if(srE > sr.s) b.lens.push(srE - sr.s);
    }
    // S2.4: the running session counts where the UI counts it.
    if(st.active && st.active.type === 'study'){
      var ab = bySid[st.active.sid] || (bySid[st.active.sid] = { last: null, lens: [] });
      ab.last = now;
      if(now > st.active.s) ab.lens.push(now - st.active.s);
    }
    for(i = 0; i < list.length; i++){
      var s = list[i], got = bySid[s.id] || { last: null, lens: [] };
      var lens = got.lens.sort(function(a, b2){ return a - b2; });
      subs.push({ id: s.id, name: s.name, goal: s.goal || null, weeklyGoal: s.weeklyGoal || null,
        weekMs: weekBySubj[s.id] || 0, allMs: all.bySubj[s.id] || 0, last: got.last,
        medianMs: bMedianVal(lens) });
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
      dayGoal: dayGoal, weekGoal: weekGoal, subs: subs,
      lastExport: lastExport, dirtyCount: dirty, overlaps: deps.findOverlaps(st, now),   // ST-6/ST-10: clipped at the snapshot's clock
      sessions: st.sessions.length, breaks: st.breaks.length, subjects: st.subjects.length,
      restPerHour: deps.restPerHourMs(week.study.ms ? week : { study: all, brk: breaksAll })
    };
    knCache = { key: key, cheap: cheapKey, kn: out, st: st };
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
    // S2.5: a literal %%mz0%% typed by the user must stay literal: pick a
    // placeholder prefix that occurs neither in the text nor in any name.
    while(s.indexOf(PH) > -1 || list.some(function(x){ return String(x || '').indexOf(PH) > -1; })) PH += '%mz';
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
    { id: 'current-streak', kw: [[6, ['ورا بعض', 'على التوالي']], [4, ['سلسله', 'سلسلة', 'سلسلتي', 'streak']], [2, ['كام', 'how']]] },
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
    { id: 'rest-ratio', kw: [[5, ['نسبه الراحه', 'نسبه راحه', 'نسبة راحة', 'كام راحه', 'راحه لكل ساعه', 'عدد الاستراحات', 'rest ratio', 'break ratio']]] },
    { id: 'goal', kw: [[6, ['هدف اليوم', 'هدف النهارده', 'day goal', 'daily goal']], [3, ['هدف', 'goal']]] },
    { id: 'week-goal', kw: [[6, ['هدف الاسبوع', 'هدف اسبوعي', 'week goal', 'weekly goal']]] },
    { id: 'backup-status', kw: [[6, ['نسخه احتياطيه', 'نسخة احتياطية', 'باك اب', 'backup', 'اخر نسخه']], [3, ['نسختي', 'احتياطي', 'احتياطيه', 'نسخه']]] },
    { id: 'records', kw: [[5, ['عدد السجلات', 'عدد سجلات', 'كام سجل', 'records', 'how many records']]] },
    { id: 'tags', kw: [[5, ['الانشطه', 'الأنشطة', 'وسوم', 'tags', 'activities']]] },
    { id: 'compare', kw: [[6, ['مقارنه', 'مقارنة', 'compare', 'قارن']], [2, ['افضل من', 'احسن من', 'better than']]] },
    { id: 'plan', kw: [[6, ['خطه', 'خطة', 'plan', 'اقترح', 'اعمل ايه', 'اعمل إيه', 'انظم', 'نظملي']], [3, ['امتحان', 'exam', 'بعد اسبوع', 'بعد يوم']]] },
    { id: 'stop', kw: [[6, ['وقف', 'اقفل الجلسه', 'انهي', 'stop', 'end session']]] },
    { id: 'break', kw: [[5, ['استراحه', 'استراحة', 'break']], [3, ['عايز استراحه', 'خد استراحه', 'عايز راحه', 'خد راحه', 'دقايق راحه', 'وقت راحه', 'عايز ارتاح', 'محتاج ارتاح', 'take a break', 'take a rest']]] },
    { id: 'start', kw: [[5, ['ابدا', 'ابدأ', 'شغل', 'start']], [2, ['ابدا جلسه', 'ابدأ جلسه', 'جلسه جديده', 'start a session', 'start session']]] },
    { id: 'method', kw: [[4, ['ازاي', 'إزاي', 'how do i', 'how to', 'اشرحلي', 'اشرح لي', 'عايز انام', 'عاوز انام', 'انام كويس']], [4, ['طريقه', 'طريقة', 'method', 'فاينمان', 'بومودورو', 'لايتنر', 'تكرار متباعد', 'التكرار المتباعد', 'تكرار', 'spaced', 'leitner', 'feynman']], [3, ['احفظ', 'مذاكره صح', 'study better', 'انسي', 'forget', 'تركيز', 'focus', 'مراجعه', 'review']]] },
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

  // A01/A02: one median definition everywhere — the true median (mean of
  // the two middles), future records excluded, running session clipped.
  function bMedianVal(sorted){
    if(!sorted.length) return 0;
    var m = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2;
  }
  function botMedianSession(kn){
    var lens = [], now = kn.now;
    for(var i = 0; i < kn.st.sessions.length; i++){
      var s = kn.st.sessions[i];
      if(s.s < now && Math.min(s.e, now) > s.s) lens.push(Math.min(s.e, now) - s.s);
    }
    if(kn.st.active && kn.st.active.type === 'study' && kn.st.active.s < now)
      lens.push(now - kn.st.active.s);
    lens.sort(function(a, b){ return a - b; });
    return bMedianVal(lens);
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
    return bMedianVal(v);
  }
  function botMedianBreak(kn){
    var v = [], i, b;
    for(i = 0; i < kn.st.breaks.length; i++){
      b = kn.st.breaks[i];
      if(b.s < kn.now && Math.min(b.e, kn.now) > b.s) v.push(Math.min(b.e, kn.now) - b.s);
    }
    if(v.length < 3) return 0;
    v.sort(function(x, y){ return x - y; });
    return bMedianVal(v);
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
    var achievedAr = '', achievedEn = '';
    var wsPlan = deps.startOfWeek(kn.now);
    var weekDaysLeft = Math.max(1, 7 - Math.round((deps.midnight(kn.now) - wsPlan) / 86400000));
    // S2.3: every goal source counts — subject weekly, general weekly,
    // subject daily, general daily — and an achieved goal is a state, not
    // "no goal set" with a start chip.
    var weeklyGoalMin = (sub && sub.weeklyGoal) ? sub.weeklyGoal : (!sub && kn.weekGoal ? kn.weekGoal : 0);
    var weeklyDone = sub ? sub.weekMs : kn.week.study.ms;
    var weekLeft = weeklyGoalMin ? weeklyGoalMin * 60000 - weeklyDone : 0;
    var subDayLeft = (sub && sub.goal) ? sub.goal * 60000 - (kn.today.study.bySubj[sub.id] || 0) : 0;
    var dayLeft = kn.dayGoal ? kn.dayGoal * 60000 - kn.today.study.ms : 0;
    var medDay = botMedianDay(kn);
    if(weeklyGoalMin && weekLeft > 0){
      var goalNameAr = sub ? 'هدف ' + sub.name + ' الأسبوعي' : 'هدف الأسبوع';
      var goalNameEn = sub ? sub.name + "'s weekly goal" : 'the week goal';
      if(deadlineDays > weekDaysLeft){
        // S2.3: a horizon longer than the week: the weekly goal renews, so the
        // sustainable rate is goal/7, and the reply explains the mapping
        // instead of silently front-loading this week's remainder.
        perDay = Math.ceil(weeklyGoalMin * 60000 / 7);
        targetWhyAr = 'معدل ' + goalNameAr + ' المستدام';
        targetWhyEn = 'the sustainable rate of ' + goalNameEn;
        spreadAr = ' (' + dur2(weeklyGoalMin * 60000, false) + ' كل أسبوع، والهدف بيتجدد؛ باقي الأسبوع ده ' +
          dur2(weekLeft, false) + ' على ' + day2(weekDaysLeft, false) + ')';
        spreadEn = ' (' + dur2(weeklyGoalMin * 60000, true) + ' a week, renewing; ' +
          dur2(weekLeft, true) + ' left this week over ' + day2(weekDaysLeft, true) + ')';
      }else{
        var daysLeft = deadlineDays > 0 ? Math.min(deadlineDays, weekDaysLeft) : weekDaysLeft;
        if(daysLeft < 1) daysLeft = 1;
        perDay = Math.ceil(weekLeft / daysLeft);
        targetWhyAr = 'باقي ' + goalNameAr;
        targetWhyEn = 'the rest of ' + goalNameEn;
        spreadAr = ' (' + dur2(weekLeft, false) + ' على ' + day2(daysLeft, false) + ')';
        spreadEn = ' (' + dur2(weekLeft, true) + ' over ' + day2(daysLeft, true) + ')';
      }
    }else if(sub && sub.goal && subDayLeft > 0){
      perDay = subDayLeft;
      targetWhyAr = 'باقي هدف ' + sub.name + ' النهاردة';
      targetWhyEn = 'what is left of ' + sub.name + "'s goal today";
    }else if(kn.dayGoal && dayLeft > 0){
      perDay = dayLeft;
      targetWhyAr = 'باقي هدف النهاردة';
      targetWhyEn = "what is left of today's goal";
    }else if(weeklyGoalMin && weekLeft <= 0){
      achievedAr = 'خلصت ' + (sub ? 'هدف ' + sub.name + ' الأسبوعي' : 'هدف الأسبوع') + ' خلاص. ارتاح، وأي زيادة اختيارية.';
      achievedEn = 'The weekly goal is already done. Rest; anything more is optional.';
    }else if(sub && sub.goal && subDayLeft <= 0){
      achievedAr = 'خلصت هدف ' + sub.name + ' النهاردة خلاص. ارتاح، وأي زيادة اختيارية.';
      achievedEn = sub.name + "'s goal for today is already done. Rest; anything more is optional.";
    }else if(kn.dayGoal && dayLeft <= 0){
      achievedAr = 'خلصت هدف النهاردة خلاص. ارتاح، وأي زيادة اختيارية.';
      achievedEn = "Today's goal is already done. Rest; anything more is optional.";
    }else if(medDay > 0){
      perDay = medDay;
      targetWhyAr = 'من وسيط أيامك';
      targetWhyEn = 'from your average day';
    }

    // ---- the session length: his median, or a default that says it is one.
    // A clamp is printed next to his real median, never instead of it.
    var subCount = sub ? botSessionCount(kn, sub) : 0;
    var rawLen = (sub && sub.medianMs) ? sub.medianMs : botMedianSession(kn);
    var len, lenTagAr, lenTagEn;
    if(rawLen > 0){
      var rounded = Math.round(rawLen / 300000) * 300000;
      len = Math.max(20 * 60000, Math.min(90 * 60000, rounded));
      if(len !== rounded){
        lenTagAr = '(مقترح — وسيط جلستك ' + dur2(rawLen, false) + ')';
        lenTagEn = '(suggested — your median is ' + dur2(rawLen, true) + ')';
      }else if(sub && subCount === 0){
        // S2.3: a brand-new subject has no median of its own; the general
        // median is a suggestion, never "from your data: 0 sessions".
        lenTagAr = '(افتراضي — لسه مفيش جلسات للمادة دي)';
        lenTagEn = '(default — no sessions for this subject yet)';
      }else{
        lenTagAr = '(من بياناتك: ' + ses2(botSessionCount(kn, sub), false) + ')';
        lenTagEn = '(from your data: ' + ses2(botSessionCount(kn, sub), true) + ')';
      }
    }else{
      len = 25 * 60000;
      lenTagAr = '(افتراضي)';
      lenTagEn = '(default)';
    }

    // S2.3: one rest source for the total and the advice, and rest sits
    // BETWEEN sessions: two 1h sessions with a 30m median break need one
    // 30m rest, not an hour.
    var rest, restTagAr, restTagEn;
    var medBreak = botMedianBreak(kn);
    if(medBreak > 0){
      rest = Math.max(1, Math.round(medBreak / 60000));
      restTagAr = '(من بياناتك)'; restTagEn = '(from your data)';
    }else if(kn.restPerHour > 0){
      rest = Math.max(1, Math.round(kn.restPerHour * (len / deps.HOUR) / 60000));
      restTagAr = '(من بياناتك)'; restTagEn = '(from your data)';
    }else{
      rest = 5;
      restTagAr = '(افتراضي)'; restTagEn = '(default)';
    }
    var count = perDay > 0 ? Math.max(1, Math.ceil(perDay / len)) : 0;
    var restMs = Math.max(0, count - 1) * rest * 60000;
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
    if(achievedAr){
      // A16: an achieved goal gets no work step and no start chip.
      r.head = { label: S('الهدف', 'Target'), value: S('خلصته', 'done'), unit: null };
      r.note = S(achievedAr, achievedEn);
      var behindDone = botBehind(kn, sub);
      if(behindDone) r.lines.push({ k: S('أقل مادة تقدمًا', 'Furthest behind'),
        v: S(behindDone.name + ' — ' + dur2(behindDone.weekMs, false), behindDone.name + ' — ' + dur2(behindDone.weekMs, true)) });
      r.chips.push({ t: S('افتح الإحصائيات', 'Open stats'), op: 'stats' });
      return r;
    }
    // A16: the last session is only the remainder, never a full extra one
    // silently added on top of the target.
    var lastLen = count > 0 ? perDay - (count - 1) * len : len;
    var sessTxtAr = count > 1
      ? (lastLen < len ? ses2(count - 1, false) + ' × ' + dur2(len, false) + ' + جلسة أخيرة ' + dur2(lastLen, false)
                       : ses2(count, false) + ' × ' + dur2(len, false))
      : dur2(lastLen, false);
    var sessTxtEn = count > 1
      ? (lastLen < len ? ses2(count - 1, true) + ' of ' + dur2(len, true) + ' + a last ' + dur2(lastLen, true)
                       : ses2(count, true) + ' of ' + dur2(len, true))
      : dur2(lastLen, true);
    // AS-12: with no goal and no history there is no work step to command;
    // the answer asks for a goal instead of prescribing a default session.
    if(perDay > 0) r.steps.push(S((deadlineDays > 0 ? 'فاضل ' + day2(deadlineDays, false) : 'من غير موعد') +
      ' · ' + sessTxtAr +
      ' النهاردة، راحة ' + dur2(restMs, false) + ' ' + restTagAr,
      (deadlineDays > 0 ? deadlineDays + ' days left' : 'no deadline') +
      ' · ' + sessTxtEn +
      ', with ' + dur2(restMs, true) + ' of rest ' + restTagEn));
    if(win.ok || kn.peak >= 0) r.steps.push(S(whenAr + ' — حطّ الجزء الصعب هناك', whenEn + ' — put the hard part there'));
    if(count > 1) r.steps.push(S('راحة ' + rest + ' د بين كل جلستين ' + restTagAr,
      rest + ' minutes of rest between sessions ' + restTagEn));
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
    if(achievedAr){
      r.head = { label: S('الهدف', 'Target'), value: S('خلصته', 'done'), unit: null };
      r.note = S(achievedAr, achievedEn);
    }else if(perDay <= 0){
      r.note = S('مفيش هدف متحدد ولسه مفيش بيانات كفاية أحسب منها هدف. حدد هدفك وأنا أحسب اليوم.',
        'No goal is set and there is not enough history to derive one. Set a goal and I will work out the day.');
      r.chips.push({ t: S('حدد هدفك', 'Set your goal'), op: 'goal' });
    }else if(defsAr.length){
      r.note = S('الافتراضيات: ' + defsAr.join('، ') + ' — مش من بياناتك.',
        'Defaults in this plan: ' + defsEn.join(', ') + '. They are not from your data.');
    }
    if(perDay > 0) r.chips.push({ t: S('ابدأ ' + Math.round(len / 60000) + ' د', 'Start ' + Math.round(len / 60000) + 'm'), op: 'target', mins: Math.round(len / 60000), sid: sub ? sub.id : null });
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
    { k: ['بعد المغرب', 'بالليل', 'الليل', 'الليله', 'الليلة', 'المسا'], from: 17, to: 28, ar: 'بالليل', en: 'the evening' }
  ];
  var B_UNTRACKED = [
    { k: ['امتحان', 'امتحانات', 'exam'], what: 'مواعيد الامتحانات', en: 'exam dates', chip: 'ذاكرت قد ايه الاسبوع ده؟' },
    { k: ['صفحه', 'صفحات', 'page'], what: 'عدد الصفحات', en: 'page counts', chip: 'ذاكرت قد ايه النهارده؟' },
    { k: ['درجاتي', 'درجاته', 'درجاتها', 'درجته', 'درجتها', 'درجات', 'درجه', 'درجة', 'grade', 'grades'], what: 'الدرجات', en: 'grades', chip: 'ذاكرت قد ايه الشهر ده؟' },
    { k: ['فاهم', 'فهمت', 'الاستيعاب', 'دروس', 'درس'], what: 'الفهم أو الدروس', en: 'how much you understood', chip: 'ذاكرت قد ايه الاسبوع ده؟' },
    { k: ['اخويا', 'اخويا', 'صحابي', 'حد تاني', 'brother'], what: 'مذاكرة حد تاني', en: 'anyone else', chip: 'ذاكرت قد ايه النهارده؟' },
    { k: ['حضور', 'غياب', 'attendance'], what: 'الحضور والغياب', en: 'attendance', chip: 'ذاكرت قد ايه الشهر ده؟' },
    { k: ['نوم', 'النوم', 'نمت', 'نمنا', 'sleep'], what: 'النوم', en: 'sleep', chip: 'امتي اكتر وقت بذاكر فيه؟' },
    { k: ['كتاب', 'كتب', 'book'], what: 'الكتب', en: 'books', chip: 'عدد السجلات' },
    { k: ['منهج', 'ترم', 'curriculum', 'syllabus'], what: 'المنهج والترم', en: 'the syllabus or the term', chip: 'هدف الاسبوع كام؟' },
    { k: ['زمايلي', 'زملاي', 'زملائي', 'اصحابي', 'peers', 'classmates'], what: 'مذاكرة حد تاني', en: 'anyone else', chip: 'متوسط مذاكرتي في اليوم كام؟' }
  ];

  // every phrase below is normalised before it is looked for, so hamza,
  // taa marbuta and alef maqsura variants all match the same entry
  function bIn(t, list){
    // A21: substring matching stole «درست» for «درس», «قبل» inside other
    // words and «منوم» for «نوم». A keyword is a whole token (prefix-aware,
    // like botAnyHit) or a whole phrase; never a substring of a longer word.
    var toks = null;
    for(var i = 0; i < list.length; i++){
      var w = botNorm(list[i]);
      if(!w) continue;
      if(w.indexOf(' ') > -1){
        var t2 = t.split(' ').map(function(x){ return (x.length > 2 && (x.charAt(0) === 'و' || x.charAt(0) === 'ل')) ? x.slice(1) : x; }).join(' ');
        if((' ' + t + ' ').indexOf(' ' + w + ' ') > -1 || (' ' + t2 + ' ').indexOf(' ' + w + ' ') > -1) return true;
      }else{
        if(!toks) toks = botTokens(t);
        if(botWordHit(toks, w)) return true;
      }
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
    // AS-7: exact forms the generic period words used to steal or truncate:
    // ISO dates, numbered months, and named-month ranges with both ends.
    var iso = /(?:^|\s)(20\d{2})\/(\d{1,2})\/(\d{1,2})(?:\s|$)/.exec(t);
    if(iso){
      var ia = new Date(+iso[1], +iso[2] - 1, +iso[3]).getTime();
      if(new Date(ia).getMonth() !== +iso[2] - 1 || new Date(ia).getDate() !== +iso[3])
        return { kind: 'invalid', offset: 0, from: null, to: null, label: iso[0].trim(), labelEn: iso[0].trim(), basis: iso[0].trim() };
      return { kind: 'date', from: ia, to: deps.addDays(ia, 1), pFrom: deps.addDays(ia, -1), pTo: ia,
        label: deps.fmtDayShort(ia) + ' ' + iso[1], labelEn: enDate(ia) + ' ' + iso[1],
        basis: deps.fmtDayShort(ia) + ' ' + iso[1], offset: 0 };
    }
    var numMo = /(?:^|\s)شهر\s+(\d{1,2})(?:\s|$)/.exec(t);
    if(numMo){
      var nm = parseInt(numMo[1], 10);
      if(nm < 1 || nm > 12)
        return { kind: 'invalid', offset: 0, from: null, to: null, label: numMo[0].trim(), labelEn: numMo[0].trim(), basis: numMo[0].trim() };
      var ny = y, curMo = new Date(now).getMonth() + 1;
      // «شهر 12 اللي فات» said in December is last December, not November;
      // a numbered month still ahead this year is last year's occurrence.
      if(nm > curMo || (nm === curMo && bIn(t, ['اللي فات', 'اللي فاتت', 'الماضي']))) ny = y - 1;
      var nf = new Date(ny, nm - 1, 1).getTime(), nlab = B_MONTHS[nm - 1] + ' ' + ny;
      return { kind: 'month', from: nf, to: new Date(ny, nm, 1).getTime(),
        pFrom: new Date(ny, nm - 2, 1).getTime(), pTo: nf,
        label: nlab, labelEn: nlab, basis: nlab, offset: 0 };
    }
    var namedRng = new RegExp('(\\d{1,2})\\s+(' + B_MONTHS.join('|') + ')(?:\\s+(20\\d{2}))?\\s*(?:لـ|ل|الى|إلى|to|-)\\s*(\\d{1,2})\\s+(' + B_MONTHS.join('|') + ')(?:\\s+(20\\d{2}))?').exec(t);
    if(namedRng){
      var mo1 = B_MONTHS.indexOf(namedRng[2]), mo2 = B_MONTHS.indexOf(namedRng[5]);
      var ry1 = namedRng[3] ? +namedRng[3] : null, ry2 = namedRng[6] ? +namedRng[6] : null;
      if(ry1 && !ry2) ry2 = mo2 < mo1 ? ry1 + 1 : ry1;
      if(ry2 && !ry1) ry1 = mo1 > mo2 ? ry2 - 1 : ry2;
      if(!ry1 && !ry2){ ry2 = y; ry1 = mo1 > mo2 ? ry2 - 1 : ry2;
        if(new Date(ry2, mo2, +namedRng[4]).getTime() > deps.midnight(now)){ ry1--; ry2--; } }
      var ra2 = new Date(ry1, mo1, +namedRng[1]).getTime(), rb2 = new Date(ry2, mo2, +namedRng[4]).getTime();
      if(new Date(ra2).getMonth() !== mo1 || new Date(rb2).getMonth() !== mo2)
        return { kind: 'invalid', offset: 0, from: null, to: null, label: namedRng[0], labelEn: namedRng[0], basis: namedRng[0] };
      if(rb2 < ra2)
        return { kind: 'invalid', offset: 0, from: null, to: null, label: namedRng[0], labelEn: namedRng[0], basis: 'reversed' };
      var rlab = deps.fmtDayShort(ra2) + ' ' + ry1 + ' – ' + deps.fmtDayShort(rb2) + ' ' + ry2;
      return { kind: 'range', offset: 0, from: ra2, to: deps.addDays(rb2, 1), pFrom: null, pTo: null,
        label: rlab, labelEn: enDate(ra2) + ' ' + ry1 + ' – ' + enDate(rb2) + ' ' + ry2, basis: rlab };
    }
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
    // AS-7: «يوم الحد» is Sunday; «يوم السبت اللي فات» said on a Saturday
    // is the Saturday before, not today.
    var aliases = [['الاحد', 'الحد'], ['الاتنين', 'الاثنين'], ['الثلاثاء', 'التلات'],
      ['الاربع', 'الاربعاء'], ['الخميس'], ['الجمعه'], ['السبت']];
    var strictPast = bIn(t, ['اللي فات', 'اللي فاتت', 'الماضي', 'السابق']);
    var tClean = t.split(' ').map(function(x){ return (x.length > 2 && (x.charAt(0) === 'و' || x.charAt(0) === 'ل')) ? x.slice(1) : x; }).join(' ');
    for(var i = 0; i < B_WEEKDAYS.length; i++){
      var hitWd = false;
      for(var ai = 0; ai < aliases[i].length; ai++) if(bHasWord(tClean, aliases[i][ai])) hitWd = true;
      if(!hitWd) continue;
      var cur = deps.midnight(now), k = 0;
      if(new Date(cur).getDay() === i && !strictPast) k = -1;   // today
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
    // S2.1/B04: longest phrase first, spans consumed — «الشهر اللي فات» must
    // not also count as «الشهر» (this month), which turned one named window
    // into a comparison against itself.
    t = t.split(' ').map(function(x){ return (x.length > 2 && (x.charAt(0) === 'و' || x.charAt(0) === 'ل')) ? x.slice(1) : x; }).join(' ');
    var phrases = [
      ['الشهرين اللي فاتوا', 'last2m', -1], ['الشهر اللي فات', 'month', -1], ['الشهر ده', 'month', 0],
      ['الاسبوع اللي فات', 'week', -1], ['الاسبوع ده', 'week', 0],
      ['اخر اسبوعين', 'lastN', 14], ['اخر 7 ايام', 'lastN', 7],
      ['اول امبارح', 'day', -2],
      ['النهارده', 'day', 0], ['انهارده', 'day', 0], ['امبارح', 'day', -1],
      ['كل الوقت', 'all', 0], ['اجمالي', 'all', 0], ['الشهر', 'month', 0], ['الاسبوع', 'week', 0]
    ];
    var claimed = [], hits = [], i, j;
    for(i = 0; i < phrases.length; i++){
      var w = botNorm(phrases[i][0]), at = t.indexOf(w);
      while(at > -1){
        var overlap = false;
        for(j = 0; j < claimed.length; j++) if(at < claimed[j][1] && at + w.length > claimed[j][0]){ overlap = true; break; }
        if(!overlap){
          claimed.push([at, at + w.length]);
          hits.push({ at: at, kind: phrases[i][1], offset: phrases[i][2] });
        }
        at = t.indexOf(w, at + 1);
      }
    }
    hits.sort(function(a, b){ return a.at - b.at; });
    var out = [], seen = {};
    for(i = 0; i < hits.length; i++){
      var key = hits[i].kind + ':' + hits[i].offset;
      if(seen[key]) continue;
      seen[key] = 1;
      if(hits[i].kind === 'lastN'){
        var from = deps.addDays(deps.midnight(now), -(hits[i].offset - 1));
        out.push({ kind: 'lastN', n: hits[i].offset, from: from, to: deps.addDays(deps.midnight(now), 1), pFrom: deps.addDays(from, -hits[i].offset), pTo: from,
          label: 'آخر ' + deps.dayCount(hits[i].offset), labelEn: 'the last ' + hits[i].offset + ' days', basis: 'آخر ' + deps.dayCount(hits[i].offset), offset: 0 });
      }else if(hits[i].kind === 'last2m'){
        var nd2 = new Date(now), l2to = new Date(nd2.getFullYear(), nd2.getMonth(), 1).getTime();
        var l2from = new Date(nd2.getFullYear(), nd2.getMonth() - 2, 1).getTime();
        out.push({ kind: 'last2m', from: l2from, to: l2to, pFrom: new Date(nd2.getFullYear(), nd2.getMonth() - 4, 1).getTime(), pTo: l2from,
          label: 'الشهرين اللي فاتوا', labelEn: 'the last two months', basis: 'الشهرين اللي فاتوا', offset: -1 });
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
    // S2.2: the same matcher as everywhere else, exact names in question order.
    return bMatchSubjects(st, t).exact.map(function(x){ return { sub: x.sub, at: x.at }; });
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
    // A03/A04: the night window belongs to the evening it started on, so a
    // 01:00-03:00 session is inside *yesterday's* 17:00-04:00 window; the
    // day loop must start a day early. Bounds are calendar hours (DST-safe),
    // and every segment is clipped to the asked window and to now, so a
    // midnight-crossing session is counted once per asked day, never twice.
    var ps = deps.periodStats(st, from, to, now, true), ms = 0, its = (ps.study.items || []);
    var cap = Math.min(to, now);
    for(var i = 0; i < its.length; i++){
      var it = its[i];
      if(sid && it.sid !== sid) continue;
      var a = Math.max(it.s, from), b = Math.min(it.e, cap);
      if(b <= a) continue;
      var d0 = deps.addDays(deps.midnight(a), -1), d1 = deps.midnight(b);
      for(var d = d0; d <= d1; d = deps.addDays(d, 1)){
        var dd = new Date(d);
        var ws0 = new Date(dd.getFullYear(), dd.getMonth(), dd.getDate(), hFrom).getTime();
        var we0 = new Date(dd.getFullYear(), dd.getMonth(), dd.getDate(), hTo).getTime();
        var ws = Math.max(a, ws0), we = Math.min(b, we0);
        if(we > ws) ms += we - ws;
      }
    }
    return ms;
  }

  // AS-8: one night definition, matching the README promise — the night
  // belongs to the evening it started on (17:00-04:00), so a 01:00-03:00
  // session is last night's, not today's. The asked window selects which
  // evenings count; the segment itself may cross midnight past the
  // window's calendar end, and the comparison total is labelled as the
  // calendar total so the rows are never claimed to sum to it at a boundary.
  function bDaypartMs(st, sid, W, now, hFrom, hTo){
    var ms = 0, list = (st.sessions || []).slice();
    if(st.active && st.active.type === 'study')
      list.push({ sid: st.active.sid, s: st.active.s, e: now });
    var firstDay = deps.midnight(W.from), lastDay = deps.midnight(Math.max(W.from, W.to - 1));
    for(var i = 0; i < list.length; i++){
      var it = list[i];
      if(sid && it.sid !== sid) continue;
      var a = it.s, b = Math.min(it.e, now);
      if(!(b > a)) continue;
      var d0 = deps.addDays(deps.midnight(a), -1), d1 = deps.midnight(b);
      for(var d = d0; d <= d1; d = deps.addDays(d, 1)){
        if(d < firstDay || d > lastDay) continue;
        var dd = new Date(d);
        var ws = new Date(dd.getFullYear(), dd.getMonth(), dd.getDate(), hFrom).getTime();
        var we = new Date(dd.getFullYear(), dd.getMonth(), dd.getDate(), hTo).getTime();
        var seg = Math.min(b, we) - Math.max(a, ws);
        if(seg > 0) ms += seg;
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

  // F2: lessons, read defensively — an older state has no lessons array and
  // a dangling lid is not a lesson. Sorted the way the sheet shows them.
  function bLessonsOf(st, sid){
    return (st.lessons || []).filter(function(l){ return l && l.sid === sid; })
      .sort(function(a, b){
        return (a.ord - b.ord) || ((a.createdAt || 0) - (b.createdAt || 0)) ||
          (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0));
      });
  }
  function bLessonProg(list){
    var done = 0, review = 0, next = null;
    for(var i = 0; i < list.length; i++){
      if(list[i].status === 'done') done++;
      else if(!next) next = list[i];
      if(list[i].status === 'review') review++;
    }
    return { done: done, total: list.length, review: review, next: next };
  }
  function bLessonChips(r, sub, prog){
    // F2: an archived subject answers when asked by name, but its lessons
    // stay hidden — the chip goes to the subjects screen to unarchive first.
    if(sub.archived) r.chips.push({ t: S('افتح المواد', 'Open subjects'), op: 'subjects' });
    else r.chips.push({ t: S('افتح الدروس', 'Open lessons'), op: 'lessons', sid: sub.id });
    if(prog.next && !sub.archived){
      // LE-10: a flagged «محتاج مراجعة» next lesson starts as a REVIEW
      // session, so stopping advances the ladder instead of asking
      // «خلصت الدرس؟» over a review that just happened.
      if(prog.next.status === 'review')
        r.chips.push({ t: S('ابدأ مراجعة «' + prog.next.title + '»', 'Start reviewing the next lesson'),
          op: 'review', sid: sub.id, lid: prog.next.id });
      else
        r.chips.push({ t: S('ابدأ «' + prog.next.title + '»', 'Start the next lesson'),
          op: 'start', sid: sub.id, lid: prog.next.id });
    }
  }


  // F3: the review queue, mirrored from the app's reviewQueue() — same
  // membership, same order, so the assistant and the home card can never
  // disagree about what is due. Read defensively: a state without lessons
  // or review fields is an empty queue, never a crash.
  function bRevStep(l){
    var s = l && l.revStep;
    return (typeof s === 'number' && isFinite(s) && Math.floor(s) === s && s >= 0 && s <= 5) ? s : 0;
  }
  function bRevDue(l){
    var d = l && l.revDue;
    return (typeof d === 'number' && isFinite(d) && d > 0) ? d : null;
  }
  function bReviewQueue(st, now){
    var today = deps.midnight(now), out = [], i, l, sub;
    var subs = st.subjects || [], list = st.lessons || [];
    function subOf(sid){ for(var j = 0; j < subs.length; j++) if(subs[j].id === sid) return subs[j]; return null; }
    for(i = 0; i < list.length; i++){
      l = list[i];
      if(!l) continue;
      sub = subOf(l.sid);
      if(!sub || sub.archived) continue;
      var due = bRevDue(l);
      var member = l.status === 'review' || (l.status === 'done' && due !== null && due <= today);
      if(!member) continue;
      out.push({ lesson: l, sub: sub, due: due === null ? today : due,
        overdue: due === null ? 0 : deps.calendarDays(due, today),
        subjOrder: subs.indexOf(sub) });
    }
    out.sort(function(a, b){
      return (a.due - b.due) || (a.subjOrder - b.subjOrder) ||
        (a.lesson.ord - b.lesson.ord) ||
        ((a.lesson.createdAt || 0) - (b.lesson.createdAt || 0)) ||
        (a.lesson.id < b.lesson.id ? -1 : (a.lesson.id > b.lesson.id ? 1 : 0));
    });
    return out;
  }
  function bReviewLabel(item, en){
    if(item.lesson.status === 'review' && bRevDue(item.lesson) === null)
      return en ? 'needs review' : 'محتاج مراجعة';
    if(item.overdue === 1) return en ? 'since yesterday' : 'من امبارح';
    if(item.overdue > 1) return en ? item.overdue + ' days overdue' : 'من ' + deps.dayCount(item.overdue);
    return item.lesson.status === 'review' ? (en ? 'needs review' : 'محتاج مراجعة')
                                           : (en ? 'today' : 'النهاردة');
  }
  // F3: find the lesson a question names, by its title. Whole-title phrase
  // first, then every title word present («ال»-insensitive); longest title
  // wins, and a real tie is reported as a tie, never guessed.
  function bFindLesson(st, t, sub){
    // A12: a named subject constrains the search, and a title matches as a
    // token sequence — never as a substring of a longer word.
    var list = st.lessons || [], best = [], bestScore = 0, i, l;
    var toks = botTokens(t).map(botStripPrefix);
    for(i = 0; i < list.length; i++){
      l = list[i];
      if(!l || !l.title) continue;
      if(sub && l.sid !== sub.id) continue;
      var title = botNorm(l.title);
      var words = botTokens(title).map(botStripPrefix);
      if(!words.length) continue;
      var score = 0, contiguous = false;
      for(var j = 0; j + words.length <= toks.length; j++){
        var ok = true;
        for(var k = 0; k < words.length; k++) if(toks[j + k] !== words[k]){ ok = false; break; }
        if(ok){ contiguous = true; break; }
      }
      if(contiguous) score = 100 + title.length;
      else{
        var hit = 0;
        for(var w = 0; w < words.length; w++) if(toks.indexOf(words[w]) > -1) hit++;
        if(hit === words.length) score = title.length;
      }
      if(score > bestScore){ bestScore = score; best = [l]; }
      else if(score && score === bestScore) best.push(l);
    }
    return best;
  }

  // one question in, one reasoned answer out, or null when the legacy path
  // already answers it correctly
  // F1: exams, mirrored from the app's examPlan so the assistant and the
  // sheet quote the same numbers. Defensive: a state without exams (an
  // old fixture, a pre-F1 backup) reads as none saved.
  function bExamDaysLeft(date, now){
    var a = new Date(deps.midnight(now)), b = new Date(deps.midnight(date));
    return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) -
      Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000);
  }
  function bExamCountdown(daysLeft){
    if(daysLeft <= 0) return 'النهاردة';
    if(daysLeft === 1) return 'بكرة';
    return 'فاضل ' + deps.dayCount(daysLeft);
  }
  function bUpcomingExams(st, now, sid){
    var out = [];
    ((st && st.exams) || []).forEach(function(e){
      if(!e || e.sid === 'old-subject') return;
      if(sid && e.sid !== sid) return;
      var sub = (st.subjects || []).filter(function(x){ return x.id === e.sid; })[0];
      if(!sub) return;
      if(sub.archived && !sid) return;   // F1: archived only when asked by name
      var dl = bExamDaysLeft(e.date, now);
      if(dl < 0) return;
      out.push({ exam: e, sub: sub, daysLeft: dl });
    });
    out.sort(function(a, b){
      return a.exam.date - b.exam.date || a.exam.createdAt - b.exam.createdAt ||
        (a.exam.id < b.exam.id ? -1 : 1);
    });
    return out;
  }
  // LE-11: an exact mirror of the app's examPlan, including the edges
  // that used to diverge internally: a past weekly/lessons exam has NO
  // plan (kind null, no negative remaining), status exists only while
  // the exam is today-or-ahead, and planStart at/after the exam date
  // expects the whole target (behind), not zero (ahead). The b4 parity
  // diagnostic locks kind/status/line against the app over a fixture
  // table, past/today/restart included.
  function bExamPlan(st, e, now){
    var daysLeft = bExamDaysLeft(e.date, now);
    var plan = { daysLeft: daysLeft, kind: null, studiedMins: 0,
      remainingMins: null, perDayMins: null, remainingLessons: null,
      perDayLessons: null, status: null };
    if(e.targetMins){
      var to = Math.min(now, deps.addDays(e.date, 1));
      var from = e.planStart || e.createdAt || 0;
      var stats = to > from ? deps.periodStats(st, from, to, now) : null;
      plan.kind = 'target';
      plan.studiedMins = stats ? Math.floor(((stats.study.bySubj[e.sid] || 0)) / 60000) : 0;
      plan.remainingMins = Math.max(0, e.targetMins - plan.studiedMins);
      if(daysLeft > 0) plan.perDayMins = Math.ceil(plan.remainingMins / Math.max(1, daysLeft));
      if(daysLeft >= 0){
        var start = e.planStart || e.createdAt || now;
        var totalWin = e.date - start;
        var expected = totalWin > 0
          ? e.targetMins * Math.max(0, Math.min(1, (now - start) / totalWin)) : e.targetMins;
        if(expected <= 0) plan.status = plan.studiedMins > 0 ? 'ahead' : 'on';
        else if(plan.studiedMins > expected * 1.1) plan.status = 'ahead';
        else if(plan.studiedMins < expected * 0.9) plan.status = 'behind';
        else plan.status = 'on';
      }
      return plan;
    }
    if(daysLeft < 0) return plan;
    var sub = (st.subjects || []).filter(function(x){ return x.id === e.sid; })[0];
    if(sub && sub.weeklyGoal){
      plan.kind = 'weekly';
      plan.remainingMins = Math.ceil(sub.weeklyGoal * daysLeft / 7);
      if(daysLeft > 0) plan.perDayMins = Math.ceil(plan.remainingMins / Math.max(1, daysLeft));
      return plan;
    }
    var list = bLessonsOf(st, e.sid);
    if(list.length){
      var prog = bLessonProg(list);
      plan.kind = 'lessons';
      plan.remainingLessons = prog.total - prog.done;
      if(daysLeft > 0) plan.perDayLessons = Math.ceil(plan.remainingLessons / Math.max(1, daysLeft));
    }
    return plan;
  }
  function bExamStatusLabel(status){
    return status === 'ahead' ? 'متقدم' : status === 'behind' ? 'متأخر شوية' : status === 'on' ? 'ماشي على الخطة' : '';
  }
  // F1: word-for-word the app's examPlanLine, so both surfaces agree.
  function bExamPlanLine(plan){
    if(!plan || !plan.kind) return '';
    if(plan.kind === 'target'){
      if(plan.daysLeft <= 0)
        return plan.remainingMins > 0
          ? 'فاضل ' + deps.fmtDur(plan.remainingMins * 60000) + ' من الهدف'
          : 'وصلت لهدف الخطة';
      if(plan.remainingMins <= 0) return 'وصلت لهدف الخطة' +
        (plan.status ? ' · ' + bExamStatusLabel(plan.status) : '');
      return 'محتاج حوالي ' + deps.fmtDur(plan.perDayMins * 60000) + ' في اليوم' +
        (plan.status ? ' · ' + bExamStatusLabel(plan.status) : '');
    }
    if(plan.kind === 'weekly'){
      if(plan.daysLeft <= 0) return '';
      return 'محتاج حوالي ' + deps.fmtDur(plan.perDayMins * 60000) + ' في اليوم (من هدفك الأسبوعي)';
    }
    if(plan.kind === 'lessons'){
      if(plan.remainingLessons <= 0) return 'خلصت دروس المادة';
      if(plan.daysLeft <= 0) return 'فاضل ' + deps.lessonCount(plan.remainingLessons);
      return 'فاضل ' + deps.lessonCount(plan.remainingLessons) + ' · حوالي ' +
        deps.lessonCount(plan.perDayLessons) + ' في اليوم';
    }
    return '';
  }

  // A11/A22: the previous window of an exact named window (أكتوبر 2026 ->
  // سبتمبر 2026), shifted on the calendar, never re-derived from today.
  function bPrevWindow(w, st, now){
    if(!w || !w.kind) return w;
    if(w.kind === 'month' && w.from){
      var d = new Date(w.from);
      var f = new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime();
      var lab = B_MONTHS[new Date(f).getMonth()] + ' ' + new Date(f).getFullYear();
      return { kind: 'month', offset: (w.offset || 0) - 1, from: f, to: w.from,
        pFrom: new Date(d.getFullYear(), d.getMonth() - 2, 1).getTime(), pTo: f,
        label: lab, labelEn: lab, basis: lab };
    }
    if((w.kind === 'date' || w.kind === 'range' || w.kind === 'last2m' || w.kind === 'lastN') && w.from && w.to){
      var len = w.to - w.from;
      return { kind: w.kind, offset: (w.offset || 0) - 1, n: w.n || null,
        from: w.from - len, to: w.from, pFrom: w.from - 2 * len, pTo: w.from - len,
        label: deps.fmtDayShort(w.from - len), labelEn: enDate(w.from - len),
        basis: deps.fmtDayShort(w.from - len) };
    }
    var pv = deps.rangeOf(w.kind, st, now, (w.offset || 0) - 1);
    return { kind: w.kind, offset: (w.offset || 0) - 1, from: pv.from, to: pv.to,
      pFrom: pv.pFrom, pTo: pv.pTo, label: pv.label,
      labelEn: botPeriodEn(w.kind, (w.offset || 0) - 1, pv, now), basis: pv.label };
  }

  function bNewAnswer(raw, st, now, ctx, knIn){
    var t = botNorm(raw + ' ' + botEn2Ar(raw));
    if(!t) return null;
    var toks = botTokens(t);
    var kn = knIn || botKnowledge(st, now);
    var subs = bSubs(st, t);
    var sub = subs.length ? subs[0].sub : null;
    // S2.2: an ambiguity chip carries the resolved subject id for one turn.
    if(ctx && ctx.forceSid){
      var fs = st.subjects.filter(function(x){ return x.id === ctx.forceSid; })[0];
      if(fs){ sub = fs; subs = [{ sub: fs, at: 0 }]; }
    }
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
      if(bIn(t, ['اللي فات', 'واللي فات', 'الماضي', 'اللي فاتت', 'واللي فاتت', 'اللي قبله', 'اللي قبلها', 'واللي قبله', 'واللي قبلها', 'قبله', 'قبلها']) && ctx.period.kind){
        per = bPrevWindow(ctx.period, st, now);
      }else{
        per = ctx.period;
      }
      ellip = true;
    }
    var W = per || bAll(st, now);
    if(!W.basis) W.basis = W.label;
    if(W.kind === 'invalid'){
      var ri = botReply('clarify', 'list');
      if(W.basis === 'reversed'){
        ri.head = { label: S('النطاق ده معكوس', 'That range is reversed'), value: null, unit: null };
        bNote(ri, '«' + W.label + '» نهايته قبل بدايته. اكتبه من اليوم الأقدم للأحدث.',
          '"' + W.label + '" ends before it starts. Write it from the earlier day to the later one.');
      }else{
        ri.head = { label: S('التاريخ ده مش موجود', 'That date does not exist'), value: null, unit: null };
        bNote(ri, '«' + W.label + '» مش تاريخ حقيقي في التقويم. اكتبه بصيغة يوم/شهر/سنة صحيحة، زي 28/12/2025.',
          '"' + W.label + '" is not a real calendar date. Write it as a valid day/month/year.');
      }
      ri.chips.push({ t: S('ذاكرت قد ايه النهارده؟', 'How much did I study today?'), op: 'ask', q: 'ذاكرت قد ايه النهارده؟' });
      ri.slots = { period: 'clarify', subject: null };
      return ri;
    }
    var ps = deps.periodStats(st, W.from, W.to, now);
    var r;
    // A07: activities are the legacy engine's, on the named window —
    // «الانشطه كل الوقت/الشهر ده» used to be stolen by a total branch.
    if(bIn(t, ['الانشطه', 'الأنشطة', 'انشطه', 'أنشطة', 'وسوم', 'tags', 'activities'])) return null;

    // S2.2: a bare shared base («فيزياء» with فيزياء 1/2) asks, with sid chips
    // that resolve in one tap instead of re-asking by name forever.
    if(!sub && !(ctx && ctx.forceSid)){
      var pm = bMatchSubjects(st, raw);
      if(pm.partial.length > 1 && !bIn(t, ['قارن', 'مقارنه', 'مقارنة', 'ولا'])){
        var amb2 = botReply('ambiguous', 'list');
        amb2.head = { label: S('تقصد أنهي مادة؟', 'Which subject do you mean?'), value: null, unit: null };
        var startQ = bIn(t, ['ابدا', 'ابدأ', 'start']);
        for(var ai2 = 0; ai2 < pm.partial.length; ai2++){
          var cand2 = pm.partial[ai2].sub;
          amb2.chips.push(startQ ? { t: S(cand2.name, cand2.name), op: 'start', sid: cand2.id }
                                 : { t: S(cand2.name, cand2.name), op: 'ask', q: raw, sid: cand2.id });
        }
        amb2.slots = { period: per ? per.kind : 'day', offset: per ? (per.offset || 0) : 0, subject: null };
        return amb2;
      }
      if(pm.partial.length === 1) sub = pm.partial[0].sub;
    }

    // AS-10: «عايز خطة نوم قبل الامتحان» is not a study plan, and a
    // compound «نمت كام ساعة وذاكرت قد ايه؟» answers the tracked half and
    // declares the untracked half instead of staying silent about it.
    var untrackedWhat = bIn(t, ['درجاتي', 'درجته', 'درجاته', 'درجتها']) ? B_UNTRACKED[2]
      : (bIn(t, ['صفحه', 'صفحات', 'صفحتي']) && bIn(t, ['كام', 'خلصت', 'قريت'])) ? B_UNTRACKED[1]
      : (bIn(t, ['نمت', 'نومي كام', 'ساعات نومي']) || (bIn(t, ['نوم']) && bIn(t, ['خطه', 'خطة']))) ? B_UNTRACKED[6] : null;
    if(untrackedWhat && !bIn(t, ['ازاي', 'كيف'])){
      if(bIn(t, ['ذاكرت']) && bIn(t, ['قد ايه', 'قد إيه', 'اد ايه'])){
        var cw2 = per || { kind: 'day', offset: 0, from: deps.midnight(now), to: deps.addDays(deps.midnight(now), 1),
          label: 'النهاردة', labelEn: 'today', basis: 'النهاردة' };
        var cps2 = deps.periodStats(st, cw2.from, cw2.to, now);
        r = bHead('total', cw2.label, cw2.labelEn, deps.fmtDur(cps2.study.ms), enDur(cps2.study.ms), null, null);
        bRow(r, 'الجلسات', 'Sessions', deps.sesCount(cps2.study.startedCount), ses2(cps2.study.startedCount, true));
        bNote(r, 'ده وقت مذاكرتك في ' + cw2.basis + '. أما ' + untrackedWhat.what +
          ' فمش مسجلة عندي، فمش هخترع لها رقم.',
          'That is your study time. ' + untrackedWhat.en + ' is not recorded here.');
        r.chips.push({ t: S('افتح الإحصائيات', 'Open stats'), op: 'stats' });
        r.chips.push({ t: S('الجلسات', 'Sessions'), op: 'sessions' });
        r.slots = { period: cw2.kind, offset: cw2.offset || 0, subject: null, compound: true, from: cw2.from, to: cw2.to, label: cw2.label, labelEn: cw2.labelEn };
        return r;
      }
      return bRefuse(untrackedWhat);
    }
    // AS-3 + Cloud A-01/A-02: exclusion must never invert, every named
    // subject is excluded (not only the first), and an excluded or asked
    // subject that does not exist is named honestly instead of ignored
    // or answered with the all-subjects total.
    var exclPhrase = bIn(t, ['من غير', 'ما عدا', 'ماعدا', 'عدا', 'بدون']);
    if(exclPhrase && !bIn(t, ['ابدا', 'ابدأ', 'وقف', 'خطه', 'خطة'])){
      var unknownExcl = subs.length ? null : bUnknownSubjWord(t, st);
      if(unknownExcl){
        var ru = botReply('honest', 'list');
        ru.head = { label: S('مفيش مادة بالاسم ده', 'No subject with that name'), value: null, unit: null };
        bNote(ru, 'مفيش عندك مادة اسمها «' + unknownExcl + '»، فمش هقدر أستبعدها من الحساب. المواد اللي عندك: ' +
          (st.subjects || []).filter(function(x){ return !x.archived; }).map(function(x){ return x.name; }).join('، ') + '.',
          'You have no subject called that, so it cannot be excluded.');
        ru.chips.push({ t: S('ذاكرت قد ايه النهارده؟', 'How much today?'), op: 'ask', q: 'ذاكرت قد ايه النهارده؟' });
        ru.slots = { period: per ? per.kind : 'day', offset: per ? (per.offset || 0) : 0, subject: null };
        return ru;
      }
      if(subs.length){
        var ew = per || { kind: 'day', offset: 0, from: deps.midnight(now), to: deps.addDays(deps.midnight(now), 1),
          label: 'النهاردة', labelEn: 'today', basis: 'النهاردة' };
        var eps2 = deps.periodStats(st, ew.from, ew.to, now);
        var exclMs = eps2.study.ms, exclNames = [];
        subs.forEach(function(x){
          exclMs -= (eps2.study.bySubj[x.sub.id] || 0);
          exclNames.push(x.sub.name);
        });
        exclMs = Math.max(0, exclMs);
        var exclLabel = exclNames.join(' و ');
        r = bHead('total', ew.label + ' من غير ' + exclLabel, ew.labelEn + ' without ' + exclLabel,
          deps.fmtDur(exclMs), enDur(exclMs), null, null);
        bRow(r, 'كل المواد', 'All subjects', deps.fmtDur(eps2.study.ms), enDur(eps2.study.ms));
        subs.forEach(function(x){
          bRow(r, x.sub.name, x.sub.name, deps.fmtDur(eps2.study.bySubj[x.sub.id] || 0), enDur(eps2.study.bySubj[x.sub.id] || 0));
        });
        bNote(r, deps.fmtDur(exclMs) + ' في ' + ew.basis + ' من غير ' + exclLabel + '.',
          enDur(exclMs) + ' in ' + ew.labelEn + ' without ' + exclLabel + '.');
        r.slots = { period: ew.kind, offset: ew.offset || 0, subject: null, compound: true, from: ew.from, to: ew.to, label: ew.label, labelEn: ew.labelEn };
        return r;
      }
    }
    // Cloud A-02: «ذاكرت تاريخ قد ايه» with no such subject answered the
    // all-subjects total. A known subject word with no matching subject
    // is an honest no-such-subject, in a total-shaped question.
    if(!sub && !subs.length && bIn(t, ['ذاكرت', 'مذاكره', 'مذاكرتي']) && bIn(t, ['قد ايه', 'قد إيه', 'اد ايه', 'كام'])){
      var unknownAsk = bUnknownSubjWord(t, st);
      if(unknownAsk){
        var ra2 = botReply('honest', 'list');
        ra2.head = { label: S('مفيش مادة بالاسم ده', 'No subject with that name'), value: null, unit: null };
        bNote(ra2, 'مفيش عندك مادة اسمها «' + unknownAsk + '». المواد اللي عندك: ' +
          (st.subjects || []).filter(function(x){ return !x.archived; }).map(function(x){ return x.name; }).join('، ') +
          '. لو قصدك مجموع كل المواد، اسأل «ذاكرت قد ايه» من غير اسم مادة.',
          'You have no subject called that. Ask without a subject name for the overall total.');
        ra2.chips.push({ t: S('ذاكرت قد ايه النهارده؟', 'How much today?'), op: 'ask', q: 'ذاكرت قد ايه النهارده؟' });
        ra2.slots = { period: per ? per.kind : 'day', offset: per ? (per.offset || 0) : 0, subject: null };
        return ra2;
      }
    }
    if(subs.length > 1 && bIn(t, ['ذاكرت', 'قد ايه', 'قد إيه', 'كام']) &&
       !bIn(t, ['ولا', 'قارن', 'مقارنه', 'مقارنة', 'اكتر من', 'احسن من', 'افضل من', 'ابدا', 'ابدأ', 'وقف', 'بين'])){
      var sw = per || bAll(st, now);
      var sps = deps.periodStats(st, sw.from, sw.to, now), sumMs = 0, si3;
      r = botReply('total', 'stat');
      for(si3 = 0; si3 < subs.length; si3++){
        var sms2 = sps.study.bySubj[subs[si3].sub.id] || 0;
        sumMs += sms2;
        bRow(r, subs[si3].sub.name, subs[si3].sub.name, deps.fmtDur(sms2), enDur(sms2));
      }
      r.head = { label: S(sw.label, sw.labelEn), value: S(deps.fmtDur(sumMs), enDur(sumMs)), unit: null };
      bNote(r, 'مجموع ' + subs.map(function(x){ return x.sub.name; }).join(' و ') + ' في ' + sw.basis + '.',
        'The sum of the named subjects in ' + sw.labelEn + '.');
      r.slots = { period: sw.kind, offset: sw.offset || 0, subject: null, compound: true, from: sw.from, to: sw.to, label: sw.label, labelEn: sw.labelEn };
      return r;
    }
    // AS-1: «اكتر مادة الشهر ده» then «واللي فات؟» asks for the top subject
    // of last month. The previous answer's subject is its result, not the
    // topic, so it must not be inherited as a subject-total question.
    if(ellip && ctx && (ctx.intent === 'top-subject' || ctx.intent === 'least-subject') && !subs.length &&
       bIn(t, ['اللي فات', 'اللي فاتت', 'الماضي']) && !bIn(t, ['اكتر ماده', 'اقل ماده', 'اكتر مادة', 'اقل مادة'])){
      var isLeastF = ctx.intent === 'least-subject';
      var fps = deps.periodStats(st, W.from, W.to, now), fb = fps.study.bySubj;
      var fTopId = null, fTopMs = 0, fsid;
      for(fsid in fb){ if(fb[fsid] > 0 && (fTopId === null || (isLeastF ? fb[fsid] < fTopMs : fb[fsid] > fTopMs))){ fTopMs = fb[fsid]; fTopId = fsid; } }
      var fTies = fTopId ? st.subjects.filter(function(x){ return (fb[x.id] || 0) === fTopMs; }) : [];
      r = bHead(ctx.intent, (isLeastF ? 'أقل مادة · ' : 'أكتر مادة · ') + W.label,
        (isLeastF ? 'Least studied · ' : 'Most studied · ') + W.labelEn,
        fTopId ? fTies.map(function(x){ return x.name; }).join(' و ') : 'مفيش مذاكرة',
        fTopId ? fTies.map(function(x){ return x.name; }).join(' and ') : 'nothing logged',
        fTopId ? deps.fmtDur(fTopMs) : null, fTopId ? enDur(fTopMs) : null);
      bNote(r, fTopId ? (isLeastF ? 'أقل مادة في ' : 'أكتر مادة في ') + W.basis + '.'
                      : 'مفيش مذاكرة مسجلة في ' + W.basis + '.',
        fTopId ? 'Over ' + W.labelEn + '.' : 'No study logged over ' + W.labelEn + '.');
      r.slots = { period: W.kind, offset: W.offset || 0, subject: fTies.length === 1 ? fTopId : null,
        ellip: true, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
      return r;
    }
    // ---- F1: exams ---------------------------------------------------------
    // Before the untracked refusal (which lists «مواعيد الامتحانات»): an
    // exam date/countdown is tracked now. The boundary stays narrow —
    // grades, pages and sleep questions are NOT stolen, a method question
    // («ازاي اذاكر للامتحان؟») stays a method question, and a plan question
    // with no saved exam falls through to today's plan answer unchanged.
    var examWord = bIn(t, ['امتحان', 'امتحانات', 'امتحاني', 'امتحاناتي', 'exam']);
    var examRefusal = bIn(t, ['درجاتي', 'درجاته', 'درجاتها', 'درجته', 'درجتها', 'درجات', 'درجه', 'درجة', 'grade', 'grades',
      'صفحه', 'صفحات', 'صفحتي', 'page', 'نوم', 'بنام', 'نمت', 'انام', 'sleep']);
    var examPlanAsk = examWord && !examRefusal &&
      bIn(t, ['اعمل ايه', 'اعمل إيه', 'خطه', 'خطة', 'اقترح', 'انظم', 'نظملي', 'plan']);
    // AS-11: «ايه الامتحانات اللي عندي؟» is a list question; AS-1: after an
    // exam answer, «وفاضل قد ايه؟» continues it without repeating «امتحان».
    var examListAsk = bIn(t, ['امتحانات', 'امتحاناتي']) && bIn(t, ['عندي', 'ايه', 'إيه']);
    var examFollow = ctx && (ctx.intent === 'exam-next' || ctx.intent === 'exam-countdown' || ctx.intent === 'exam-plan') &&
      short && bIn(t, ['فاضل', 'امتى', 'امتي', 'كام يوم']);
    var examWhenAsk = ((examWord || examListAsk || examFollow) && !examRefusal && !examPlanAsk &&
      (examListAsk || examFollow ||
       bIn(t, ['امتى', 'امتي', 'اقرب', 'أقرب', 'فاضل', 'كام يوم', 'امتحاني', 'امتحاناتي', 'موعد', 'معاد'])));
    if(examWhenAsk || examPlanAsk){
      var upExams = bUpcomingExams(st, now, sub ? sub.id : null);
      // F1: a plan question with nothing saved keeps today's behaviour.
      if(examPlanAsk && !upExams.length && !sub) upExams = bUpcomingExams(st, now, null);
      if(!(examPlanAsk && !upExams.length)){
        var r;
        if(!upExams.length){
          r = botReply('exams-none', 'stat');
          var noneVal = sub ? 'لسه مسجلتش امتحان ل' + sub.name : 'لسه مسجلتش امتحانات';
          r.head = { label: S('الامتحانات', 'Exams'), value: S(noneVal, 'No exams saved yet'), unit: null };
          bNote(r, noneVal + '. ضيفه من «الامتحانات» في الشاشة الرئيسية وهتابع معاك العد والخطة.',
            'No exams saved yet. Add one from Exams on the home screen.');
          r.chips.push({ t: S('ضيف امتحان', 'Add an exam'), op: 'exams', sid: sub ? sub.id : null });
          r.slots = { period: 'all', subject: sub ? sub.id : null };
          return r;
        }
        var first = upExams[0];
        var ties = upExams.filter(function(x){ return x.exam.date === first.exam.date; });
        var intent = examPlanAsk ? 'exam-plan' : (sub ? 'exam-countdown' : 'exam-next');
        r = botReply(intent, 'stat');
        var firstName = first.sub.name + (first.exam.title ? ' · ' + first.exam.title : '');
        r.head = { label: S(sub ? 'امتحان ' + sub.name : (ties.length > 1 ? 'اقرب امتحانات' : 'اقرب امتحان'),
                            sub ? 'Exam: ' + sub.name : 'Next exam'),
          value: S(bExamCountdown(first.daysLeft), first.daysLeft + ' day(s) left'),
          unit: S(firstName, firstName) };
        var shownEx = (sub || examPlanAsk ? upExams.slice(0, 3) : upExams.slice(0, 5));
        for(var exi = 0; exi < shownEx.length; exi++){
          var it = shownEx[exi];
          var planLine = bExamPlanLine(bExamPlan(st, it.exam, now));
          bRow(r, it.sub.name + (it.exam.title ? ' · ' + it.exam.title : ''),
            it.sub.name + (it.exam.title ? ' · ' + it.exam.title : ''),
            deps.fmtDayShort(it.exam.date) + ' · ' + bExamCountdown(it.daysLeft) +
              (planLine ? ' · ' + planLine : ''),
            enDate(it.exam.date) + ' · ' + it.daysLeft + ' day(s) left');
        }
        var firstPlan = bExamPlanLine(bExamPlan(st, first.exam, now));
        // AS-11: a stated «بعد 3 ايام» that disagrees with the registered
        // exam is surfaced; the plan stays on the registered date.
        var statedM = /بعد\s+(\d{1,3})\s*(يوم|ايام)/.exec(t);
        var statedDays = statedM ? parseInt(statedM[1], 10) : null;
        var note = 'امتحان ' + firstName + ' يوم ' + deps.fmtDayLong(first.exam.date) +
          '، ' + bExamCountdown(first.daysLeft) + '.' +
          (firstPlan ? ' ' + firstPlan + '.' : '') +
          (ties.length > 1 && !sub ? ' وفي ' + ties.length + ' امتحانات في نفس اليوم.' : '') +
          (first.sub.archived ? ' المادة دي مؤرشفة، فالامتحان مش بيظهر في الشاشة الرئيسية.' : '') +
          (examPlanAsk && statedDays !== null && statedDays !== first.daysLeft
            ? ' انت قلت بعد ' + deps.dayCount(statedDays) + '، بس الامتحان المسجل ' + bExamCountdown(first.daysLeft) + '، فالخطة محسوبة على المسجل.'
            : '');
        bNote(r, note, 'Next exam: ' + firstName + ', ' + first.daysLeft + ' day(s) left.');
        if(examPlanAsk && !first.sub.archived)
          r.chips.push({ t: S('ابدأ ' + first.sub.name, 'Start ' + first.sub.name),
            op: 'start', sid: first.sub.id });
        r.chips.push({ t: S('افتح الامتحانات', 'Open exams'), op: 'exams',
          sid: sub ? sub.id : null });
        r.slots = { period: 'all',
          subject: sub ? sub.id : (ties.length > 1 ? null : first.sub.id) };
        return r;
      }
    }

    // ---- F3: spaced reviews ----------------------------------------------
    // Before the lesson-progress branch and the untracked refusal: a review
    // question is tracked now. The spaced-repetition *method* question
    // («ايه التكرار المتباعد؟») is not stolen — it names the method, not
    // the queue. A duration question mentioning a lesson is not stolen
    // either (same guard as F2).
    var revMethod = bIn(t, ['متباعد', 'تكرار']);
    var revDuration = bIn(t, ['ذاكرت']) && bIn(t, ['قد ايه', 'قد إيه', 'اد ايه']);
    // AS-11: verb forms route too — «امتى هراجع درس الكسور؟»,
    // «هراجع ايه النهارده؟», «ايه مراجعاتي؟», and tomorrow's queue is
    // computed (overdue/flagged carry over, plus due tomorrow), not
    // today's list relabelled.
    var revVerb = bIn(t, ['هراجع', 'اراجع', 'أراجع', 'هراجعه', 'اراجعه', 'مراجعاتي']);
    var revNext = !revMethod && !revDuration && bIn(t, ['امتى', 'امتي']) &&
      (bIn(t, ['مراجعه', 'مراجعة', 'مراجعات']) || revVerb);
    var revTomorrow = !revMethod && !revDuration && !revNext &&
      bIn(t, ['بكره', 'بكرة']) && (bIn(t, ['مراجعه', 'مراجعة', 'مراجعات', 'مراجعاتي']) || revVerb);
    var revQueue = !revMethod && !revDuration && !revNext && !revTomorrow &&
      (bIn(t, ['مراجعات', 'مراجعاتي']) || revVerb ||
       (bIn(t, ['مراجعه', 'مراجعة']) && bIn(t, ['النهارده', 'انهارده', 'عندي'])));
    if(revTomorrow){
      var tom = deps.addDays(deps.midnight(now), 1), tq = [], tli;
      var allLes = st.lessons || [];
      for(tli = 0; tli < allLes.length; tli++){
        var tl = allLes[tli];
        if(!tl) continue;
        var tsub = st.subjects.filter(function(x){ return x.id === tl.sid; })[0];
        if(!tsub || tsub.archived) continue;
        if(sub && tl.sid !== sub.id) continue;
        var tdue = bRevDue(tl);
        if(tl.status === 'review' || (tl.status === 'done' && tdue !== null && tdue <= tom))
          tq.push({ lesson: tl, sub: tsub, due: tdue === null ? deps.midnight(now) : tdue });
      }
      tq.sort(function(a, b){ return a.due - b.due; });
      r = botReply('reviews-tomorrow', 'stat');
      if(!tq.length){
        r.head = { label: S('مراجعات بكره', "Tomorrow's reviews"),
          value: S('مفيش مراجعات مستحقة بكره', 'No reviews due tomorrow'), unit: null };
        bNote(r, 'مفيش مراجعات مستحقة بكره' + (sub ? ' في ' + sub.name : '') + '.', 'No reviews due tomorrow.');
      }else{
        r.head = { label: S('مراجعات بكره', "Tomorrow's reviews"),
          value: S(String(tq.length), String(tq.length)), unit: null };
        for(var tqi = 0; tqi < Math.min(5, tq.length); tqi++)
          bRow(r, tq[tqi].lesson.title, tq[tqi].lesson.title,
            tq[tqi].sub.name + ' · ' + (tq[tqi].due <= deps.midnight(now) ? 'مستحقة من النهاردة أو قبلها' : 'بكره'),
            tq[tqi].sub.name);
        bNote(r, 'عندك ' + tq.length + ' مراجعة هتبقى مستحقة بكره، شاملة اللي مستحقة النهاردة ولسه ما اتعملتش.',
          tq.length + ' review(s) will be due tomorrow, including any still due today.');
      }
      r.slots = { period: 'day', offset: 1, subject: sub ? sub.id : null };
      return r;
    }
    if(revQueue){
      var queue = bReviewQueue(st, now);
      if(sub) queue = queue.filter(function(x){ return x.sub.id === sub.id; });
      r = botReply('reviews-today', 'stat');
      if(!queue.length){
        r.head = { label: S('مراجعات النهاردة', "Today's reviews"),
          value: S('مفيش مراجعات مستحقة النهاردة', 'No reviews due today'), unit: null };
        bNote(r, 'مفيش مراجعات مستحقة النهاردة' + (sub ? ' في ' + sub.name : '') + '.',
          'No reviews due today.');
      }else{
        r.head = { label: S('مراجعات النهاردة', "Today's reviews"),
          value: S(String(queue.length), String(queue.length)), unit: null };
        var shownQ = queue.slice(0, 5);
        for(var qi = 0; qi < shownQ.length; qi++)
          bRow(r, shownQ[qi].lesson.title, shownQ[qi].lesson.title,
            shownQ[qi].sub.name + ' · ' + bReviewLabel(shownQ[qi]),
            shownQ[qi].sub.name + ' · ' + bReviewLabel(shownQ[qi], true));
        bNote(r, 'عندك ' + queue.length + ' مراجعة مستحقة النهاردة' +
          (queue.length > shownQ.length ? '، و' + (queue.length - shownQ.length) + ' كمان' : '') +
          '. أول واحدة «' + queue[0].lesson.title + '» (' + queue[0].sub.name + ').',
          queue.length + ' review(s) due today.');
        // F3: start the first one — never a chip that completes a review
        // the user has not done.
        r.chips.push({ t: S('ابدأ مراجعة «' + queue[0].lesson.title + '»', 'Start the first review'),
          op: 'review', sid: queue[0].sub.id, lid: queue[0].lesson.id });
      }
      r.slots = { period: 'day', subject: sub ? sub.id : null };
      return r;
    }
    if(revNext){
      var found = bFindLesson(st, t, sub);
      r = botReply('review-next', 'stat');
      if(found.length > 1){
        r.head = { label: S('مراجعة أنهي درس؟', 'Which lesson?'),
          value: S('في ' + found.length + ' دروس بالاسم ده', found.length + ' lessons share that name'), unit: null };
        for(var fi = 0; fi < found.length; fi++){
          var fsub = st.subjects.filter(function(x){ return x.id === found[fi].sid; })[0];
          bRow(r, found[fi].title, found[fi].title, fsub ? fsub.name : '', fsub ? fsub.name : '');
          if(fsub && !fsub.archived)
            r.chips.push({ t: S('دروس ' + fsub.name, 'Lessons of ' + fsub.name), op: 'lessons', sid: fsub.id });
        }
        bNote(r, 'في أكتر من درس بالاسم ده، فمش هخمّن. افتح دروس المادة اللي تقصدها.',
          'More than one lesson has that name; I will not guess.');
        r.slots = { period: 'all', subject: null };
        return r;
      }
      if(!found.length){
        r.head = { label: S('مراجعة الدرس', 'Lesson review'),
          value: S('مش لاقي درس بالاسم ده', 'No lesson by that name'), unit: null };
        bNote(r, 'مش لاقي درس بالاسم ده في دروسك. اسألني «عندي مراجعات ايه النهاردة؟» وأقولك المستحق.',
          'No lesson by that name.');
        r.chips.push({ t: S('عندي مراجعات ايه النهاردة؟', 'What reviews are due today?'),
          op: 'ask', q: 'عندي مراجعات ايه النهاردة؟' });
        r.slots = { period: 'all', subject: null };
        return r;
      }
      var les = found[0];
      var lsub = st.subjects.filter(function(x){ return x.id === les.sid; })[0];
      var due = bRevDue(les), step = bRevStep(les), today = deps.midnight(now);
      var inQueue = lsub && !lsub.archived &&
        (les.status === 'review' || (les.status === 'done' && due !== null && due <= today));
      var val, note, valEn, noteEn;
      // LE-6: the flag wins over graduation, exactly as the sheet line —
      // a graduated lesson flagged again is in today's queue with a start
      // chip, so the answer must not say its reviews are finished.
      if(step >= 5 && due === null && les.status !== 'review'){
        val = 'خلصت مراجعاته'; valEn = 'Reviews finished';
        note = 'درس «' + les.title + '» خلصت مراجعاته، مفيش مراجعة جاية متجدولة.';
        noteEn = 'Its reviews are finished; none scheduled.';
      }else if(les.status === 'review'){
        val = 'محتاج مراجعة — مستحقة النهاردة'; valEn = 'Needs review — due today';
        note = 'درس «' + les.title + '» متعلّم محتاج مراجعة، فهو في مراجعات النهاردة.';
        noteEn = 'Flagged as needing review, so it is in today\'s queue.';
      }else if(les.status === 'done' && due !== null && due <= today){
        var od = deps.calendarDays(due, today);
        val = od === 1 ? 'مستحقة من امبارح' : (od > 1 ? 'مستحقة من ' + deps.dayCount(od) : 'مستحقة النهاردة');
        valEn = od === 1 ? 'Due since yesterday' : (od > 1 ? 'Due ' + od + ' days ago' : 'Due today');
        note = 'مراجعة درس «' + les.title + '» ' + val + '.';
        noteEn = 'Its review is due.';
      }else if(les.status === 'done' && due !== null){
        val = due === deps.addDays(today, 1) ? 'بكرة' : deps.fmtDayShort(due);
        valEn = due === deps.addDays(today, 1) ? 'Tomorrow' : enDate(due);
        note = 'المراجعة الجاية لدرس «' + les.title + '» ' +
          (due === deps.addDays(today, 1) ? 'بكرة' : 'يوم ' + deps.fmtDayShort(due)) + '.';
        noteEn = 'Next review is scheduled.';
      }else if(les.status === 'done'){
        val = 'لسه مفيش مراجعة متجدولة'; valEn = 'No review scheduled yet';
        note = 'درس «' + les.title + '» خلص، بس لسه مفيش مراجعة متجدولة له.';
        noteEn = 'Done, but no review is scheduled for it yet.';
      }else if(due !== null){
        val = 'المراجعة واقفة دلوقتي'; valEn = 'Review paused';
        note = 'مراجعة درس «' + les.title + '» واقفة عشان الدرس مش متعلّم خلص، وكانت مستحقة يوم ' +
          deps.fmtDayShort(due) + '. لما يرجع خلص هتكمل من بكرة على الأقل.';
        noteEn = 'Paused while the lesson is not marked done.';
      }else{
        val = 'لسه مفيش مراجعة متجدولة'; valEn = 'No review scheduled yet';
        note = 'درس «' + les.title + '» لسه مخلصش، فمفيش مراجعة متجدولة له.';
        noteEn = 'Not finished yet, so no review is scheduled.';
      }
      if(lsub && lsub.archived){ note += ' المادة دي مؤرشفة، فالدرس مش بيظهر في مراجعات النهاردة.';
        noteEn += ' The subject is archived.'; }
      r.head = { label: S('مراجعة «' + les.title + '»', 'Review of ' + les.title),
        value: S(val, valEn), unit: lsub ? S(lsub.name, lsub.name) : null };
      bNote(r, note, noteEn);
      if(inQueue)
        r.chips.push({ t: S('ابدأ مراجعة «' + les.title + '»', 'Start this review'),
          op: 'review', sid: les.sid, lid: les.id });
      else if(lsub && !lsub.archived)
        r.chips.push({ t: S('افتح الدروس', 'Open lessons'), op: 'lessons', sid: lsub.id });
      else if(lsub && lsub.archived)
        r.chips.push({ t: S('افتح المواد', 'Open subjects'), op: 'subjects' });
      r.slots = { period: 'all', subject: lsub ? lsub.id : null };
      return r;
    }

    // ---- F2: lessons ------------------------------------------------------
    // Before the untracked refusal (which lists «دروس»): a lesson-progress
    // question is tracked now. A duration question that merely mentions a
    // lesson («ذاكرت درس الرياضيات قد ايه النهارده؟») is not stolen — it has
    // ذاكرت + قد ايه and no خلصت/فاضل/دروسي shape.
    var lesDuration = (bIn(t, ['ذاكرت']) && bIn(t, ['قد ايه', 'قد إيه', 'اد ايه'])) ||
      bIn(t, ['صفحه', 'صفحات', 'صفحتي']);   // AS-10: pages are not lessons
    var lesSummary = !lesDuration && bIn(t, ['دروسي وصلت لفين', 'دروسي', 'تقدم الدروس', 'وصلت لفين في الدروس']);
    var lesRemaining = !lesDuration && sub && bIn(t, ['اللي فاضل', 'فاضل ايه', 'فاضل إيه', 'باقي دروس', 'باقي ايه']);
    // AS-1: «خلصت كام درس فيزياء؟» then «وكيميا؟» keeps the lessons intent.
    var lesFollow = ctx && (ctx.intent === 'lessons-progress' || ctx.intent === 'lessons-remaining') && short;
    var lesProgress = !lesDuration && sub && !lesRemaining &&
      (bIn(t, ['خلصت كام درس', 'كام درس خلصت', 'خلصت قد ايه من دروس', 'دروس', 'درس']) || lesFollow);
    // AS-11: «خلصت دروس ايه؟» lists the done lessons.
    if(!lesDuration && !sub && bIn(t, ['خلصت دروس ايه', 'خلصت دروس إيه', 'الدروس اللي خلصتها', 'دروس خلصتها'])){
      var doneLes = (st.lessons || []).filter(function(l){
        var ls = st.subjects.filter(function(x){ return x.id === l.sid; })[0];
        return l.status === 'done' && ls && !ls.archived;
      });
      r = botReply('lessons-summary', 'stat');
      r.head = { label: S('الدروس اللي خلصتها', 'Lessons you finished'),
        value: S(doneLes.length ? String(doneLes.length) : 'لسه مفيش', String(doneLes.length)), unit: null };
      for(var dli = 0; dli < Math.min(8, doneLes.length); dli++){
        var dsub = st.subjects.filter(function(x){ return x.id === doneLes[dli].sid; })[0];
        bRow(r, doneLes[dli].title, doneLes[dli].title, dsub ? dsub.name : '', dsub ? dsub.name : '');
      }
      bNote(r, doneLes.length ? 'خلصت ' + doneLes.length + ' درس في المواد الشغالة.'
                              : 'لسه مخلصتش دروس في المواد الشغالة.',
        doneLes.length + ' lesson(s) done in live subjects.');
      r.chips.push({ t: S('افتح المواد', 'Open subjects'), op: 'subjects' });
      r.slots = { period: 'all', subject: null };
      return r;
    }
    if(lesSummary && !sub){
      var liveSubs = st.subjects.filter(function(x){ return !x.archived; });
      var totDone = 0, totAll = 0, firstOpen = null;
      r = botReply('lessons-summary', 'stat');
      for(var li = 0; li < liveSubs.length; li++){
        var lp0 = bLessonProg(bLessonsOf(st, liveSubs[li].id));
        totDone += lp0.done; totAll += lp0.total;
        if(!firstOpen && lp0.next) firstOpen = { sub: liveSubs[li], prog: lp0 };
        bRow(r, liveSubs[li].name, liveSubs[li].name,
          lp0.total ? lp0.done + '/' + lp0.total + (lp0.review ? ' · ' + lp0.review + ' محتاج مراجعة' : '')
                    : 'لسه مضفتش دروس',
          lp0.total ? lp0.done + '/' + lp0.total : 'no lessons yet');
      }
      r.head = { label: S('دروسك وصلت لفين', 'Your lessons'),
        value: S(totAll ? totDone + '/' + totAll : 'لسه مضفتش دروس لأي مادة',
                 totAll ? totDone + '/' + totAll : 'No lessons yet'), unit: null };
      bNote(r, totAll ? 'خلصت ' + totDone + ' من ' + totAll + ' درس في المواد الشغالة.'
                      : 'لسه مضفتش دروس لأي مادة. افتح أي مادة وضيف دروسها.',
        totAll ? totDone + ' of ' + totAll + ' lessons done.' : 'No lessons added yet.');
      if(firstOpen) bLessonChips(r, firstOpen.sub, firstOpen.prog);
      else r.chips.push({ t: S('افتح المواد', 'Open subjects'), op: 'subjects' });
      r.slots = { period: 'all', subject: null };
      return r;
    }
    if((lesProgress || lesRemaining) && sub){
      var list = bLessonsOf(st, sub.id), prog = bLessonProg(list);
      if(!prog.total){
        r = botReply(lesRemaining ? 'lessons-remaining' : 'lessons-progress', 'stat');
        r.head = { label: S('دروس ' + sub.name, 'Lessons of ' + sub.name),
          value: S('لسه مضفتش دروس ل' + sub.name, 'No lessons for ' + sub.name + ' yet'), unit: null };
        bNote(r, 'لسه مضفتش دروس ل' + sub.name + '. ضيفها من شاشة المواد وهتابعها معاك هنا.',
          'No lessons added for ' + sub.name + ' yet.');
        bLessonChips(r, sub, prog);
        r.slots = { period: 'all', subject: sub.id };
        return r;
      }
      if(lesRemaining){
        var rest = list.filter(function(l){ return l.status !== 'done'; });
        r = botReply('lessons-remaining', 'stat');
        r.head = { label: S('اللي فاضل في ' + sub.name, 'Remaining in ' + sub.name),
          value: S(rest.length ? rest.length + ' من ' + prog.total : 'خلصت كل دروس ' + sub.name,
                   rest.length ? rest.length + ' of ' + prog.total : 'All done'), unit: null };
        var shown = rest.slice(0, 5);
        for(var ri2 = 0; ri2 < shown.length; ri2++){
          bRow(r, shown[ri2].title, shown[ri2].title,
            shown[ri2].status === 'doing' ? 'بذاكره' :
            shown[ri2].status === 'review' ? 'محتاج مراجعة' : 'لسه',
            shown[ri2].status);
        }
        bNote(r, rest.length
          ? 'فاضل ' + rest.length + ' من ' + prog.total + ' درس في ' + sub.name +
            (rest.length > shown.length ? '، و' + (rest.length - shown.length) + ' كمان' : '') + '.'
          : 'خلصت كل دروس ' + sub.name + ' (' + prog.done + '/' + prog.total + ').',
          rest.length ? rest.length + ' remaining.' : 'All lessons done.');
        bLessonChips(r, sub, prog);
        r.slots = { period: 'all', subject: sub.id };
        return r;
      }
      r = botReply('lessons-progress', 'stat');
      r.head = { label: S('دروس ' + sub.name, 'Lessons of ' + sub.name),
        value: S(prog.done + '/' + prog.total, prog.done + '/' + prog.total), unit: null };
      bRow(r, 'خلص', 'Done', String(prog.done), String(prog.done));
      bRow(r, 'فاضل', 'Remaining', String(prog.total - prog.done), String(prog.total - prog.done));
      if(prog.review) bRow(r, 'محتاج مراجعة', 'Needs review', String(prog.review), String(prog.review));
      if(prog.next) bRow(r, 'اللي جاي', 'Next', prog.next.title, prog.next.title);
      bNote(r, 'خلصت ' + prog.done + ' من ' + prog.total + ' درس في ' + sub.name +
        '، وفاضل ' + (prog.total - prog.done) + '.',
        prog.done + ' of ' + prog.total + ' lessons done in ' + sub.name + '.');
      bLessonChips(r, sub, prog);
      r.slots = { period: 'all', subject: sub.id };
      return r;
    }

    // ---- 0. what the sentence is, before what it mentions ----------------
    // S2.4: one definition inside the assistant — minutes are clipped to the
    // window (a midnight-crossing session splits by day), the displayed count
    // is sessions that STARTED in the window, the average divides clipped
    // minutes by sessions OVERLAPPING it, and the longest is the longest
    // clipped contribution. The running session counts; future records don't.
    function bOverlap(subId){
      var n = 0, bestSeg = 0, bestRec = null, oi;
      for(oi = 0; oi < st.sessions.length; oi++){
        var os = st.sessions[oi];
        if(os.s >= now || (subId && os.sid !== subId)) continue;
        var seg = Math.min(os.e, W.to, now) - Math.max(os.s, W.from);
        if(seg > 0){ n++; if(seg > bestSeg){ bestSeg = seg; bestRec = os; } }
      }
      if(st.active && st.active.type === 'study' && (!subId || st.active.sid === subId)){
        var aseg = Math.min(now, W.to) - Math.max(st.active.s, W.from);
        if(aseg > 0){ n++; if(aseg > bestSeg){ bestSeg = aseg; bestRec = { sid: st.active.sid, s: st.active.s, active: true }; } }
      }
      return { n: n, best: bestSeg, rec: bestRec };
    }
    var noSessions = !st.sessions.length && !(st.active && st.active.type === 'study');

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

    // AS-7: an explicit future date has no figure either («ذاكرت 20 ديسمبر»
    // said on the 19th answered «0د» as if the day had happened).
    if(!planVerb && per && per.from && per.from > deps.midnight(now) &&
       (per.kind === 'date' || per.kind === 'month' || per.kind === 'range') &&
       !bIn(t, ['امتحان', 'امتحانات', 'مراجعه', 'مراجعة', 'مراجعات', 'هدف'])){
      var rfu = botReply('honest', 'list');
      rfu.head = { label: S('مفيش بيانات عن المستقبل', 'No data for the future'), value: null, unit: null };
      bNote(rfu, '«' + per.label + '» لسه مجاش. بسجل اللي حصل، مش اللي هيحصل.',
        per.labelEn + ' has not happened yet. I record what happened, not what will.');
      rfu.chips.push({ t: S('ذاكرت قد ايه النهارده؟', 'How much did I study today?'), op: 'ask', q: 'ذاكرت قد ايه النهارده؟' });
      rfu.slots = { period: 'future', subject: null };
      return rfu;
    }
    // AS-7: «من يومين / من 3 ايام» is ambiguous (that day, or since then);
    // clarify instead of silently answering today.
    var relDays = /(?:^|\s)من\s+(يومين|(\d{1,3})\s*(يوم|ايام))(?:\s|$)/.exec(t);
    if(relDays && t.indexOf('اليوم نفسه') < 0){   // Cloud A-03: filler words must not change the reading
      var rdN = relDays[2] ? parseInt(relDays[2], 10) : 2;
      var rcl = botReply('clarify', 'list');
      rcl.head = { label: S('تقصد إيه؟', 'Which did you mean?'), value: null, unit: null };
      bNote(rcl, '«من ' + (rdN === 2 ? 'يومين' : rdN + ' ايام') + '» ممكن تبقى اليوم نفسه أو الفترة من ساعتها لحد النهاردة.',
        'That can mean that day itself, or the span since then.');
      rcl.chips.push({ t: S('اليوم نفسه', 'That day'), op: 'ask', q: rdN === 2 ? 'ذاكرت اول امبارح قد ايه؟' : 'ذاكرت قد ايه في اليوم نفسه من ' + rdN + ' ايام؟' });
      rcl.chips.push({ t: S('آخر ' + rdN + ' أيام', 'The last ' + rdN + ' days'), op: 'ask', q: 'ذاكرت اخر ' + rdN + ' ايام قد ايه؟' });
      rcl.slots = { period: 'clarify', subject: null };
      return rcl;
    }
    // Cloud A-03: «من اسبوع / من شهر / من شهرين» is the same ambiguity:
    // that long ago, or for that long. It used to silently answer the
    // current week/month. «الشهرين اللي فاتوا» keeps its exact window.
    var relSpan = /(?:^|\s)من\s+(اسبوعين|اسبوع|شهرين|شهر|سنه)(?:\s|$)/.exec(t);
    if(relSpan && !bIn(t, ['اللي فات', 'اللي فاتت', 'اللي فاتوا', 'اخر', 'آخر'])){
      var rsW = relSpan[1];
      var rsDays = rsW === 'اسبوع' ? 7 : (rsW === 'اسبوعين' ? 14 : (rsW === 'شهر' ? 30 : (rsW === 'شهرين' ? 60 : 365)));
      var rcs = botReply('clarify', 'list');
      rcs.head = { label: S('تقصد إيه؟', 'Which did you mean?'), value: null, unit: null };
      bNote(rcs, '«من ' + rsW + '» ممكن تبقى من ' + rsW + ' لحد النهاردة، أو الفترة اللي قبلها. اختار قصدك.',
        'That can mean the span since then, or the period before it.');
      rcs.chips.push({ t: S('آخر ' + rsDays + ' يوم', 'The last ' + rsDays + ' days'), op: 'ask', q: 'ذاكرت اخر ' + rsDays + ' ايام قد ايه؟' });
      rcs.chips.push({ t: S(rsW === 'شهر' || rsW === 'شهرين' ? 'الشهر اللي فات' : 'الأسبوع اللي فات', 'The previous period'),
        op: 'ask', q: rsW === 'شهر' || rsW === 'شهرين' ? 'ذاكرت قد ايه الشهر اللي فات؟' : 'ذاكرت قد ايه الاسبوع اللي فات؟' });
      rcs.slots = { period: 'clarify', subject: null };
      return rcs;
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
          // AS-10: «درجاتي عاملة ايه في امتحان فيزياء امتى؟» asks about
          // grades; the exam-date entry must not answer it first.
          if(uu.what === 'مواعيد الامتحانات' &&
             bIn(t, ['درجاتي', 'درجته', 'درجاته', 'درجتها', 'صفحه', 'صفحات', 'نمت'])) continue;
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
       !bIn(t, ['سلسله', 'سلسلة', 'سلسلتي', 'هتتكسر', 'streak', 'افضل يوم', 'احسن يوم', 'اعلي يوم', 'كسرت', 'اتكسرت'])) return null;

    // ---- 2. counts ------------------------------------------------------
    if(!bIn(t, ['عدد السجلات', 'كام سجل']) && bIn(t, ['كام استراحه', 'كام استراحة', 'عدد الاستراحات'])){
      // B10: a break that starts before the window and runs into it is one
      // break in this window, which is what its time already counted. Counting
      // only starts made «0 استراحة، وقت الراحة 30د» possible.
      var bc = 0, bi;
      // A06: future breaks are not counted; the running break is.
      for(bi = 0; bi < st.breaks.length; bi++){
        var bb = st.breaks[bi];
        if(bb.s < now && bb.e > W.from && bb.s < Math.min(W.to, now)) bc++;
      }
      if(st.active && st.active.type === 'break' && st.active.s < now &&
         now > W.from && st.active.s < Math.min(W.to, now)) bc++;
      // AS-9: breaks are not linked to a subject, so a subject-named break
      // count is declared as all-subject instead of silently pretending.
      r = bHead('count', 'الاستراحات' + (sub ? ' · كل المواد' : ''), 'Breaks', deps.brkCount(bc), bc + (bc === 1 ? ' break' : ' breaks'), W.label, W.labelEn);
      bRow(r, 'وقت الراحة', 'Rest time', deps.fmtDur(deps.periodStats(st, W.from, W.to, now).brk.ms), enDur(deps.periodStats(st, W.from, W.to, now).brk.ms));
      bNote(r, deps.brkCount(bc) + ' مسجلة في ' + W.basis + (sub ? '، وده لكل المواد لأن الاستراحات مش مربوطة بمادة.' : '.'),
        bc + ' recorded in ' + W.labelEn + (sub ? ', for all subjects: breaks are not linked to a subject.' : '.'));
      r.slots = { period: W.kind, offset: W.offset || 0, subject: sub ? sub.id : null, n: W.n || null, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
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
      var cnt = (ps.study.startedSubjCount && ps.study.startedSubjCount[sub.id]) || 0;
      var sms = ps.study.bySubj[sub.id] || 0;
      r = bHead('count', 'مرات مذاكرة ' + sub.name, 'Sessions of ' + sub.name, deps.sesCount(cnt), ses2(cnt, true), W.label, W.labelEn);
      bRow(r, 'إجمالي الوقت', 'Total time', deps.fmtDur(sms), enDur(sms));
      bNote(r, deps.sesCount(cnt) + ' بدأت في ' + W.basis + '، والوقت محسوب بالدقايق اللي جوه الفترة.', cnt + ' session(s) started in ' + W.labelEn + '; the time is the minutes inside the window.');
      r.slots = { period: W.kind, offset: W.offset || 0, subject: sub.id, n: W.n || null, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
      return r;
    }
    if(!sub && bIn(t, ['عدد الجلسات', 'كام جلسه', 'كام جلسة', 'كم جلسة', 'كام مره ذاكرت', 'كام مرة ذاكرت', 'عدد مرات المذاكرة'])){
      r = bHead('count', 'الجلسات', 'Sessions', deps.sesCount(ps.study.startedCount), ses2(ps.study.startedCount, true), W.label, W.labelEn);
      bRow(r, 'إجمالي الوقت', 'Total time', deps.fmtDur(ps.study.ms), enDur(ps.study.ms));
      bNote(r, deps.sesCount(ps.study.startedCount) + ' بدأت في ' + W.basis + '.', ps.study.startedCount + ' session(s) started in ' + W.labelEn + '.');
      r.slots = { period: W.kind, offset: W.offset || 0, subject: null, n: W.n || null, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
      return r;
    }

    if(!sub && bIn(t, ['كام يوم', 'عدد الايام', 'ايام بذاكر', 'كم يوم']) &&
       !bIn(t, ['ورا بعض', 'على التوالي'])){   // AS-13: that is the current streak
      var wd3 = ps.days, tot3 = bDaysInWindow(W, now);
      r = bHead('count', 'أيام فيها مذاكرة', 'Days with study', deps.dayCount(wd3), day2(wd3, true), W.label, W.labelEn);
      bRow(r, 'أيام الفترة', 'Days in the window', deps.dayCount(tot3), day2(tot3, true));
      bNote(r, deps.dayCount(wd3) + ' فيها مذاكرة من ' + deps.dayCount(tot3) + ' في ' + W.basis + '.',
        wd3 + ' study days out of ' + tot3 + ' in ' + W.labelEn + '.');
      r.slots = { period: W.kind, offset: W.offset || 0, subject: null, n: W.n || null, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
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
    if(sub && bIn(t, ['هدف']) && !bIn(t, ['هوصل', 'هاوصل', 'لو كملت', 'بالمعدل', 'بمعدلي', 'بمعدل', 'هيتحقق', 'هخلص الهدف', 'هخلص هدف'])){
      var wk = bIn(t, ['اسبوعي', 'weekly', 'الاسبوع']);
      // A09: goals have no history; a past window gets that said plainly,
      // never today's goal dressed as that period's.
      if(per && ((per.offset || 0) < 0 || (per.to && per.to <= deps.midnight(now)))){
        var curGoal = wk ? sub.weeklyGoal : sub.goal;
        r = bHead('goal-subject', 'هدف ' + sub.name + ' · ' + W.label, sub.name + "'s goal · " + W.labelEn,
          'مفيش سجل', 'not recorded', null, null);
        bNote(r, 'بحفظ الهدف الحالي بس، مش هدف كل فترة. الهدف الحالي ' +
          (curGoal ? deps.minCount(curGoal) : 'مش متحدد') + '.',
          'I keep the current goal only. It is ' + (curGoal ? min2(curGoal, true) : 'not set') + '.');
        r.slots = { period: W.kind, offset: W.offset || 0, subject: sub.id, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
        return r;
      }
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

    // AS-13: «سلسلتي هتتكسر امتى؟» is the current streak and its break
    // condition, not the peak hour.
    if(bIn(t, ['هتتكسر', 'هتنكسر', 'تتكسر امتى', 'سلسلتي هتتكسر'])){
      r = botReply('streak-break', 'stat');
      var todayMs = kn.today.study.ms;
      r.head = { label: S('السلسلة الحالية', 'Current streak'),
        value: S(deps.dayCount(kn.streak.current), day2(kn.streak.current, true)), unit: null };
      bRow(r, 'أطول سلسلة', 'Longest', deps.dayCount(kn.streak.best), day2(kn.streak.best, true));
      bNote(r, todayMs >= deps.STREAK_MIN
        ? 'النهاردة محسوب خلاص (' + deps.fmtDur(todayMs) + ')، فالسلسلة هتتكسر لو بكره خلص من غير ' + deps.minCount(deps.STREAK_MIN / 60000) + ' مذاكرة على الأقل.'
        : 'لو النهاردة خلص من غير ما توصل ' + deps.minCount(deps.STREAK_MIN / 60000) + ' مذاكرة، السلسلة هتقف عند ' + deps.dayCount(kn.streak.current) + '.',
        'The streak breaks if a day ends under ' + min2(deps.STREAK_MIN / 60000, true) + ' of study.');
      r.slots = { period: 'all', offset: 0, subject: null };
      return r;
    }
    // AS-13: longest break, shortest session, monthly average, daily median.
    if(bIn(t, ['اطول استراحه', 'اطول استراحة', 'اكبر استراحه'])){
      var lbMs = 0, lbi;
      for(lbi = 0; lbi < st.breaks.length; lbi++){
        var lb = st.breaks[lbi];
        if(lb.s < now) lbMs = Math.max(lbMs, Math.min(lb.e, now) - lb.s);
      }
      if(st.active && st.active.type === 'break') lbMs = Math.max(lbMs, now - st.active.s);
      r = bHead('longest-break', 'أطول استراحة', 'Longest break',
        lbMs ? deps.fmtDur(lbMs) : 'لسه مفيش', lbMs ? enDur(lbMs) : 'none yet', 'كل الوقت', 'all time');
      bNote(r, lbMs ? 'أطول استراحة مسجلة على كل الوقت، والجارية محسوبة.' : 'لسه مفيش استراحات مسجلة.',
        lbMs ? 'The longest recorded break, running one included.' : 'No breaks recorded yet.');
      r.slots = { period: 'all', offset: 0, subject: null };
      return r;
    }
    if(bIn(t, ['اقصر جلسه', 'اقصر جلسة', 'اصغر جلسه'])){
      var shMs = 0, shi;
      for(shi = 0; shi < st.sessions.length; shi++){
        var shs = st.sessions[shi];
        if(shs.s >= now || (sub && shs.sid !== sub.id)) continue;
        var shLen = Math.min(shs.e, W.to, now) - Math.max(shs.s, W.from);
        if(shLen > 0 && (!shMs || shLen < shMs)) shMs = shLen;
      }
      r = bHead('shortest', 'أقصر جلسة' + (sub ? ' · ' + sub.name : ''), 'Shortest session',
        shMs ? deps.fmtDur(shMs) : 'لسه مفيش جلسات', shMs ? enDur(shMs) : 'no sessions yet', W.label, W.labelEn);
      bNote(r, shMs ? 'أقصر مساهمة جوه ' + W.basis + '.' : 'لسه مفيش جلسات في ' + W.basis + '.',
        shMs ? 'The shortest contribution inside ' + W.labelEn + '.' : 'No sessions in ' + W.labelEn + '.');
      r.slots = { period: W.kind, offset: W.offset || 0, subject: sub ? sub.id : null, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
      return r;
    }
    if(bIn(t, ['متوسطي الشهري', 'متوسط شهري', 'المتوسط الشهري'])){
      var mKeys = Object.keys(kn.all.byDay).sort();
      var mSpan = 1;
      if(mKeys.length){
        var mf = deps.parseDay(mKeys[0]), mn = new Date(now);
        mSpan = Math.max(1, (mn.getFullYear() - new Date(mf).getFullYear()) * 12 +
          (mn.getMonth() - new Date(mf).getMonth()) + 1);
      }
      var mAvg = Math.round(kn.all.ms / mSpan);
      r = bHead('avg', 'متوسطك الشهري', 'Your monthly average', deps.fmtDur(mAvg), enDur(mAvg), 'كل الوقت', 'all time');
      bRow(r, 'إجمالي', 'Total', deps.fmtDur(kn.all.ms), enDur(kn.all.ms));
      bNote(r, deps.fmtDur(kn.all.ms) + ' على ' + mSpan + ' شهر تقويمي من أول سجل عندك.',
        enDur(kn.all.ms) + ' over ' + mSpan + ' calendar month(s) since your first record.');
      r.slots = { period: 'all', offset: 0, subject: null };
      return r;
    }
    if(bIn(t, ['وسيط يومي', 'الوسيط اليومي', 'وسيط الايام'])){
      var dVals = Object.keys(kn.all.byDay).map(function(k){ return kn.all.byDay[k]; })
        .filter(function(v){ return v > 0; }).sort(function(a, b){ return a - b; });
      var dMed = dVals.length ? bMedianVal(dVals) : 0;
      r = bHead('median', 'وسيط يومك', 'Your median day',
        dVals.length ? deps.fmtDur(dMed) : 'لسه مفيش', dVals.length ? enDur(dMed) : 'not yet', 'كل الوقت', 'all time');
      if(dVals.length) bRow(r, 'أيام فيها مذاكرة', 'Study days', deps.dayCount(dVals.length), day2(dVals.length, true));
      bNote(r, dVals.length ? 'وسيط إجمالي كل يوم فيه مذاكرة على كل الوقت.' : 'لسه مفيش أيام فيها مذاكرة.',
        dVals.length ? 'The median daily total over study days.' : 'No study days yet.');
      r.slots = { period: 'all', offset: 0, subject: null };
      return r;
    }
    // ---- 4. the streak, and the day it broke ---------------------------
    if(bIn(t, ['كسرت السلسله', 'كسرت السلسلة', 'اتكسرت', 'السلسله اتكسرت', 'اخر يوم مذاكرته'])){
      // S2.4: the FIRST missed day of the most recent gap. Studied 14-16,
      // nothing 17-19: the streak broke on the 17th, not today. Today itself
      // is never the break (the day is not over).
      var sbKeys = Object.keys(kn.all.byDay).filter(function(k){ return (kn.all.byDay[k] || 0) >= deps.STREAK_MIN; }).sort();
      var broken = null;
      if(sbKeys.length){
        var sbFirst = deps.midnight(deps.parseDay(sbKeys[0]));
        var sbEnd = deps.addDays(deps.midnight(now), -1), runS = null, sd = sbFirst;
        while(sd <= sbEnd){
          if((kn.all.byDay[deps.dayKey(sd)] || 0) >= deps.STREAK_MIN){ if(runS !== null){ broken = runS; runS = null; } }
          else if(runS === null) runS = sd;
          sd = deps.addDays(sd, 1);
        }
        if(runS !== null) broken = runS;
      }
      r = botReply('streak-break', 'stat');
      if(!broken){
        r.head = { label: S('السلسلة', 'Streak'), value: S('لسه مفيش كسر', 'no break yet'), unit: null };
        bNote(r, sbKeys.length ? 'مفيش يوم فاتك من أول سجل لامبارح.' : 'لسه مفيش جلسات أحسب منها سلسلة.',
          sbKeys.length ? 'No missed day from your first record to yesterday.' : 'No sessions yet to measure a streak from.');
      }else{
        var sbAgo = deps.calendarDays(deps.midnight(broken), deps.midnight(now));
        r.head = { label: S('أول يوم كسر السلسلة', 'The first missed day'), value: S(deps.fmtDayShort(broken), enDate(broken)),
          unit: S('من ' + deps.dayCount(sbAgo), deps.dayCount(sbAgo) + ' ago') };
        bRow(r, 'السلسلة الحالية', 'Current streak', deps.dayCount(kn.streak.current), day2(kn.streak.current, true));
        bNote(r, 'اليوم بيتحسب في السلسلة لو فيه ' + deps.minCount(deps.STREAK_MIN / 60000) + ' مذاكرة على الأقل، والنهاردة لسه مخلصش فمش بيتحسب كسر.',
          'A day counts toward the streak with at least ' + min2(deps.STREAK_MIN / 60000, true) + ' of study; today is not over, so it is not a break.');
      }
      r.slots = { period: 'all', offset: 0, subject: null };
      return r;
    }

    // ---- 5. trend ------------------------------------------------------
    if(bIn(t, ['بتحسن', 'بتتحسن', 'اتحسن', 'زادت', 'قلت', 'تطور', 'احسن من الاول', 'مستواي', 'ترند', 'trend'])){
      // S2.4: the trend respects the named subject and the named period,
      // compared against the equal window before it.
      var tw2 = (per && per.kind && per.kind !== 'all') ? per : null;
      var tFrom, tTo, pFrom2, pTo2, labA, labE, trendSlots;
      if(tw2){
        tFrom = tw2.from; tTo = tw2.to;
        var tLen = tTo - tFrom;
        pTo2 = tw2.pTo || tFrom; pFrom2 = tw2.pFrom || (tFrom - tLen);
        labA = tw2.label; labE = tw2.labelEn;
        trendSlots = { period: tw2.kind, offset: tw2.offset || 0, subject: sub ? sub.id : null, n: tw2.n || null, from: tw2.from, to: tw2.to };
      }else{
        tFrom = deps.addDays(deps.midnight(now), -6); tTo = deps.addDays(deps.midnight(now), 1);
        pFrom2 = deps.addDays(tFrom, -7); pTo2 = tFrom;
        labA = 'آخر 7 أيام'; labE = 'last 7 days';
        trendSlots = { period: 'lastN', offset: 0, subject: sub ? sub.id : null, n: 7 };
      }
      // S10: a partial current period compares against the same elapsed
      // slice of the previous period, not the whole of it.
      var elapsed = Math.min(tTo, now) - tFrom;
      if(elapsed > 0 && tTo > now && pTo2 - pFrom2 > elapsed) pTo2 = pFrom2 + elapsed;
      var curPs = deps.periodStats(st, tFrom, tTo, now), prevPs = deps.periodStats(st, pFrom2, pTo2, now);
      var cur7 = sub ? (curPs.study.bySubj[sub.id] || 0) : curPs.study.ms;
      var prev7 = sub ? (prevPs.study.bySubj[sub.id] || 0) : prevPs.study.ms;
      var dd = cur7 - prev7;
      if(!cur7 && !prev7){
        r = bHead('trend', 'الترند', 'Trend', 'لسه مفيش جلسات', 'no sessions yet', labA, labE);
        bNote(r, 'لسه مفيش جلسات في ' + labA + ' ولا اللي قبلها أحسب منها ترند' + (sub ? ' لـ ' + sub.name : '') + '.',
          'No sessions in ' + labE + ' or the period before to measure a trend from.');
        r.slots = trendSlots;
        return r;
      }
      r = bHead('trend', (sub ? sub.name + ' · ' : '') + (dd > 0 ? 'مذاكرتك بتزيد' : (dd < 0 ? 'مذاكرتك بتقل' : 'مذاكرتك ثابتة')),
        (sub ? sub.name + ' · ' : '') + (dd > 0 ? 'Your study is up' : (dd < 0 ? 'Your study is down' : 'Your study is level')),
        (dd >= 0 ? '+' : '−') + deps.fmtDur(Math.abs(dd)), (dd >= 0 ? '+' : '−') + enDur(Math.abs(dd)), labA, labE);
      bRow(r, labA, labE, deps.fmtDur(cur7), enDur(cur7));
      bRow(r, 'الفترة اللي قبلها', 'The period before', deps.fmtDur(prev7), enDur(prev7));
      bNote(r, 'مقارنة ' + labA + ' بنفس الجزء اللي عدى من الفترة اللي قبلها' + (sub ? ' في ' + sub.name : '') + '.',
        labE + ' against the same elapsed slice of the period before' + (sub ? ' for ' + sub.name : '') + '.');
      r.slots = trendSlots;
      return r;
    }

    // ---- 5b. median session length (S2.1: «وسيط الجلسات كام؟») ----------
    if(bIn(t, ['وسيط الجلسات', 'وسيط جلسات', 'وسيط جلسه', 'وسيط الجلسه', 'median'])){
      var medLens = [];
      for(var mdi = 0; mdi < st.sessions.length; mdi++){
        var mds = st.sessions[mdi];
        if(mds.s >= W.from && mds.s < W.to && mds.s < now && (!sub || mds.sid === sub.id))
          medLens.push(Math.min(mds.e, now) - mds.s);
      }
      if(st.active && st.active.type === 'study' && st.active.s >= W.from && st.active.s < W.to && (!sub || st.active.sid === sub.id))
        medLens.push(now - st.active.s);
      medLens.sort(function(a, b){ return a - b; });
      var medVal = medLens.length ? (medLens.length % 2 ? medLens[(medLens.length - 1) / 2]
        : (medLens[medLens.length / 2 - 1] + medLens[medLens.length / 2]) / 2) : 0;
      r = bHead('median', 'وسيط الجلسة' + (sub ? ' · ' + sub.name : '') + ' · ' + W.label, 'Median session · ' + W.labelEn,
        medLens.length ? deps.fmtDur(medVal) : 'لسه مفيش جلسات', medLens.length ? enDur(medVal) : 'no sessions yet',
        sub ? sub.name : null, sub ? sub.name : null);
      if(medLens.length) bRow(r, 'الجلسات', 'Sessions', deps.sesCount(medLens.length), ses2(medLens.length, true));
      else bNote(r, 'لسه مفيش جلسات في ' + W.basis + ' أحسب منها وسيط.', 'No sessions in ' + W.labelEn + ' to take a median of.');
      r.slots = { period: W.kind, offset: W.offset || 0, subject: sub ? sub.id : null, n: W.n || null, from: W.from, to: W.to };
      return r;
    }

    // ---- 6. averages ---------------------------------------------------
    if(bIn(t, ['متوسط جلسه', 'متوسط جلسة']) && sub){
      var all1 = deps.periodStats(st, W.from, W.to, now);
      var cnt1 = bOverlap(sub.id).n, ms1 = all1.study.bySubj[sub.id] || 0;
      var mean1 = cnt1 > 0 ? Math.round(ms1 / cnt1) : 0;
      var med1 = 0, lens = [], si;
      for(si = 0; si < st.sessions.length; si++){
        var ls1 = st.sessions[si];
        if(ls1.sid === sub.id && ls1.s >= W.from && ls1.s < W.to && ls1.s < now) lens.push(Math.min(ls1.e, now) - ls1.s);
      }
      if(st.active && st.active.type === 'study' && st.active.sid === sub.id && st.active.s >= W.from && st.active.s < W.to) lens.push(now - st.active.s);
      lens.sort(function(a, b){ return a - b; });
      if(lens.length) med1 = bMedianVal(lens);
      r = bHead('avg', 'متوسط جلسة ' + sub.name, 'Average ' + sub.name + ' session', cnt1 ? deps.fmtDur(mean1) : 'لسه مفيش جلسات', cnt1 ? enDur(mean1) : 'no sessions yet', W.label, W.labelEn);
      bRow(r, 'وسيط الجلسة', 'Median session', deps.fmtDur(med1), enDur(med1));
      bRow(r, 'عدد الجلسات', 'Sessions', deps.sesCount(cnt1), ses2(cnt1, true));
      bNote(r, deps.fmtDur(ms1) + ' على ' + deps.sesCount(cnt1) + ' في ' + W.basis + '.', enDur(ms1) + ' over ' + cnt1 + ' session(s) in ' + W.labelEn + '.');
      r.slots = { period: W.kind, offset: W.offset || 0, subject: sub.id, n: W.n || null, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
      return r;
    }
    // R2.6: «متوسط جلسه كام؟» is a count question about session length.
    if(!sub && bIn(t, ['متوسط جلسه', 'متوسط الجلسه', 'متوسط الجلسة', 'طول الجلسه', 'طول الجلسة', 'average session'])){
      var asl = deps.periodStats(st, W.from, W.to, now), asN = bOverlap(null).n, asMs = asl.study.ms;
      var asAvg = asN > 0 ? Math.round(asMs / asN) : 0;
      r = bHead('avg', 'متوسط الجلسة', 'Average session', asN ? deps.fmtDur(asAvg) : 'لسه مفيش جلسات', asN ? enDur(asAvg) : 'no sessions yet', W.label, W.labelEn);
      bRow(r, 'عدد الجلسات', 'Sessions', deps.sesCount(asN), ses2(asN, true));
      bNote(r, deps.fmtDur(asMs) + ' على ' + deps.sesCount(asN) + ' في ' + W.basis + '.', enDur(asMs) + ' over ' + asN + ' session(s) in ' + W.labelEn + '.');
      r.slots = { period: W.kind, offset: W.offset || 0, subject: null, n: W.n || null, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
      return r;
    }
    if(bIn(t, ['متوسط']) && bIn(t, ['في اليوم', 'يومي', 'لكل يوم', 'per day'])){
      // A08: no named period means the whole calendar span since the first
      // record (empty days included), with study days shown beside it —
      // dividing by study days alone inflated the daily average.
      // AS-5: «متوسط مذاكرتي في اليوم» — «اليوم» there is the rate's unit,
      // not today's window; only an explicit «النهارده» scopes it to today.
      var isAll = !per || per.kind === 'all' ||
        (per.kind === 'day' && (per.offset || 0) === 0 && bIn(t, ['في اليوم']) && !bIn(t, ['النهارده', 'انهارده']));
      var av = isAll ? bAll(st, now) : W, aps = deps.periodStats(st, av.from, av.to, now);
      var totMs = sub ? (aps.study.bySubj[sub.id] || 0) : aps.study.ms;
      var div = bDaysInWindow(av, now);
      var avg = div > 0 ? Math.round(totMs / div) : 0;
      r = bHead('avg', 'متوسط المذاكرة في اليوم' + (sub ? ' · ' + sub.name : ''),
        'Average per day' + (sub ? ' · ' + sub.name : ''), deps.fmtDur(avg), enDur(avg), av.label, av.labelEn);
      bRow(r, 'إجمالي', 'Total', deps.fmtDur(totMs), enDur(totMs));
      bRow(r, 'أيام الفترة', 'Days in the period', deps.dayCount(div), day2(div, true));
      if(!sub) bRow(r, 'أيام فيها مذاكرة', 'Study days', deps.dayCount(aps.days), day2(aps.days, true));
      bNote(r, deps.fmtDur(totMs) + ' على ' + deps.dayCount(div) + ' من الفترة' +
        (!sub ? '، منها ' + deps.dayCount(aps.days) + ' فيها مذاكرة' : '') + '.',
        enDur(totMs) + ' over ' + div + ' calendar days' +
        (!sub ? ', ' + aps.days + ' of them with study' : '') + '.');
      r.slots = { period: av.kind, offset: av.offset || 0, subject: sub ? sub.id : null,
        n: av.n || null, from: av.from, to: av.to, label: av.label, labelEn: av.labelEn };
      return r;
    }

    // ---- 7. longest session -------------------------------------------
    if(bIn(t, ['اطول جلسه', 'اطول جلسة'])){
      var ovL = bOverlap(sub ? sub.id : null);
      r = bHead('longest', (sub ? sub.name + ' · ' : '') + 'أطول جلسة', (sub ? sub.name + ' · ' : '') + 'Longest session',
        ovL.best ? deps.fmtDur(ovL.best) : 'لسه مفيش جلسات', ovL.best ? enDur(ovL.best) : 'no sessions yet', W.label, W.labelEn);
      if(ovL.rec){
        bRow(r, 'المادة', 'Subject', deps.subjectName(st, ovL.rec.sid), deps.subjectName(st, ovL.rec.sid));
        bRow(r, 'اليوم', 'Day', deps.fmtDayShort(ovL.rec.s), enDate(ovL.rec.s));
        if(ovL.rec.active) bRow(r, 'الحالة', 'State', 'جارية دلوقتي', 'running now');
      }
      bNote(r, 'أطول مساهمة جوه ' + W.basis + '؛ الجلسة العابرة لمنتصف الليل بتتقسم على اليومين، والجارية محسوبة.',
        'The longest contribution inside ' + W.labelEn + '; a midnight-crossing session is split by day, and the running session counts.');
      r.slots = { period: W.kind, offset: W.offset || 0, subject: sub ? sub.id : null, n: W.n || null, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
      return r;
    }

    // ---- 8. when the day usually starts -------------------------------
    if(bIn(t, ['بتبدا', 'بتبدأ', 'ابدا مذاكرتي', 'اول ما ابدا', 'الساعه كام عاده', 'بتبدأ الساعة'])){
      // R2.7: this walked every session once per day — quadratic, 52 seconds at
      // 73,020 sessions. One pass keeps the earliest start of each day.
      var firsts = {}, kk, jj;
      for(jj = 0; jj < st.sessions.length; jj++){
        var ss = st.sessions[jj];
        if(!(ss.e > ss.s) || ss.s >= now) continue;
        var dkk = deps.dayKey(ss.s), hh = new Date(ss.s).getHours();
        if(firsts[dkk] === undefined || hh < firsts[dkk]) firsts[dkk] = hh;
      }
      var hv = [];
      for(kk in firsts) hv.push(firsts[kk]);
      hv.sort(function(a, b){ return a - b; });
      var med = hv.length ? Math.round(bMedianVal(hv)) : -1;
      var earliest = hv.length ? hv[0] : -1;
      r = bHead('start-hour', 'بتبدأ مذاكرتك عادة', 'You usually start', med >= 0 ? deps.hourLabel(med) : 'لسه مفيش', med >= 0 ? hourLabelEn(med) : 'not yet', null, null);
      if(earliest >= 0) bRow(r, 'أبدر بداية', 'Earliest start', deps.hourLabel(earliest), hourLabelEn(earliest));
      bNote(r, 'وسيط أول ساعة مذاكرة في ' + deps.dayCount(hv.length) + '.', 'The median first study hour across ' + hv.length + ' days.');
      r.slots = { period: 'all', subject: null };
      return r;
    }

    // ---- 9. which weekday -------------------------------------------------
    if(bIn(t, ['اكتر يوم في الاسبوع', 'افضل يوم في الاسبوع', 'يوم الاسبوع', 'اي يوم بذاكر', 'انهي يوم']) && !bIn(t, ['اللي فات', 'اللي فاتت', 'الماضي'])){
      // B04: «افضل يوم الاسبوع اللي فات» is asked about last week, and the answer
      // was the busiest weekday over all time.
      // AS-6: «افضل يوم في الاسبوع؟» asks about weekdays in general, not
      // this week; only an explicit «الاسبوع ده / اللي فات / الشهر» scopes it.
      var wdGeneric = bIn(t, ['في الاسبوع', 'يوم الاسبوع']) &&
        !bIn(t, ['الاسبوع ده', 'الاسبوع اللي فات', 'الشهر', 'الشهر ده', 'الشهر اللي فات']);
      var wdByDay = (!wdGeneric && W && W.kind && W.kind !== 'all') ? deps.periodStats(st, W.from, W.to, now).study.byDay : kn.all.byDay;
      var wdsum = [0, 0, 0, 0, 0, 0, 0], wk2;
      for(wk2 in wdByDay){ wdsum[new Date(deps.parseDay(wk2)).getDay()] += wdByDay[wk2]; }
      var bw = 0, bi2;
      for(bi2 = 1; bi2 < 7; bi2++){ if(wdsum[bi2] > wdsum[bw]) bw = bi2; }
      var namesAr = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];
      var namesEn = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      var wdWin0 = (!wdGeneric && W && W.kind && W.kind !== 'all') ? W : null;
      if(!(wdsum[bw] > 0)){
        r = bHead('weekday', 'أكتر يوم بتذاكر فيه', 'Your busiest weekday', 'لسه مفيش جلسات', 'no sessions yet', null, null);
        bNote(r, 'لسه مفيش جلسات أحسب منها أكتر يوم.', 'No sessions yet to name a busiest weekday.');
        r.slots = { period: wdWin0 ? wdWin0.kind : 'all', offset: wdWin0 ? (wdWin0.offset || 0) : 0, subject: null };
        return r;
      }
      var wdTies = [];
      for(bi2 = 0; bi2 < 7; bi2++) if(wdsum[bi2] === wdsum[bw]) wdTies.push(bi2);
      r = bHead('weekday', 'أكتر يوم بتذاكر فيه', 'Your busiest weekday',
        wdTies.map(function(x){ return namesAr[x]; }).join(' و '), wdTies.map(function(x){ return namesEn[x]; }).join(' and '),
        deps.fmtDur(wdsum[bw]), enDur(wdsum[bw]));
      for(bi2 = 0; bi2 < 7; bi2++){
        if(wdsum[bi2] > 0) bRow(r, namesAr[bi2], namesEn[bi2], deps.fmtDur(wdsum[bi2]), enDur(wdsum[bi2]));
      }
      var wdWin = (!wdGeneric && W && W.kind && W.kind !== 'all') ? W : null;
      bNote(r, wdWin ? 'مجموع كل يوم في الأسبوع على ' + wdWin.basis + '.' : 'مجموع كل يوم في الأسبوع على كل الوقت.',
        wdWin ? 'Each weekday over ' + wdWin.labelEn + '.' : 'Each weekday over all time.');
      r.slots = { period: wdWin ? wdWin.kind : 'all', subject: null };
      return r;
    }

    // ---- 10. distribution ------------------------------------------------
    if(bIn(t, ['توزيع', 'نسبه كل ماده', 'نسبة كل مادة', 'ترتيب المواد', 'كل ماده قد ايه'])){
      // S2.4: rows reconcile with the total — archived subjects are named as
      // archived, everything past the shown rows (and records of deleted
      // subjects) lands in an explicit «أخرى» row, and every row carries its
      // percentage of the displayed total.
      var rows = [], ri;
      for(ri = 0; ri < st.subjects.length; ri++){
        var dms2 = ps.study.bySubj[st.subjects[ri].id] || 0;
        if(dms2 > 0) rows.push({ name: st.subjects[ri].name + (st.subjects[ri].archived ? ' (مؤرشفة)' : ''), ms: dms2 });
      }
      rows.sort(function(a, b){ return b.ms - a.ms || (a.name < b.name ? -1 : 1); });
      r = bHead('rank', 'توزيع المواد', 'Subjects', W.label, W.labelEn, deps.fmtDur(ps.study.ms), enDur(ps.study.ms));
      if(!(ps.study.ms > 0)){
        bNote(r, 'لسه مفيش جلسات في ' + W.basis + ' أوزعها.', 'No sessions in ' + W.labelEn + ' to distribute.');
      }else{
        var shown = 0;
        for(ri = 0; ri < Math.min(6, rows.length); ri++){
          shown += rows[ri].ms;
          var pct1 = Math.round((rows[ri].ms / ps.study.ms) * 100);
          bRow(r, rows[ri].name, rows[ri].name, deps.fmtDur(rows[ri].ms) + ' · ' + deps.pctTxt(pct1), enDur(rows[ri].ms) + ' · ' + deps.pctTxt(pct1));
        }
        var otherMs = ps.study.ms - shown;
        if(otherMs > 0){
          var pct2 = Math.round((otherMs / ps.study.ms) * 100);
          bRow(r, 'أخرى', 'Other', deps.fmtDur(otherMs) + ' · ' + deps.pctTxt(pct2), enDur(otherMs) + ' · ' + deps.pctTxt(pct2));
        }
        bNote(r, 'كل مادة في ' + W.basis + '، والمؤرشفة موسومة، والباقي في «أخرى» عشان الصفوف تجمع الإجمالي.',
          'Each subject in ' + W.labelEn + '; archived ones are marked and the rest is in Other so rows add up.');
      }
      r.slots = { period: W.kind, offset: W.offset || 0, subject: null, n: W.n || null, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
      return r;
    }

    // ---- 10b. largest gap (S2.4: «اكبر فجوه») ----------------------------
    if(bIn(t, ['اكبر فجوه', 'اكبر فجوة', 'اطول فجوه', 'اطول فترة من غير مذاكرة', 'biggest gap'])){
      var gKeys = Object.keys(kn.all.byDay).filter(function(k){ return kn.all.byDay[k] > 0; }).sort();
      r = bHead('gaps', 'أكبر فجوة', 'Biggest gap', 'لسه مفيش', 'not yet', null, null);
      if(gKeys.length){
        var gFrom = deps.midnight(deps.parseDay(gKeys[0])), gEnd = deps.addDays(deps.midnight(now), -1);
        var run = 0, runStart = null, bestRun = 0, bestStart = null, gd = gFrom;
        while(gd <= gEnd){
          if((kn.all.byDay[deps.dayKey(gd)] || 0) > 0){ run = 0; runStart = null; }
          else { if(!run) runStart = gd; run++; if(run > bestRun){ bestRun = run; bestStart = runStart; } }
          gd = deps.addDays(gd, 1);
        }
        if(bestRun > 0){
          r.head.value = S(deps.dayCount(bestRun), day2(bestRun, true));
          bRow(r, 'من', 'From', deps.fmtDayShort(bestStart), enDate(bestStart));
          bRow(r, 'إلى', 'To', deps.fmtDayShort(deps.addDays(bestStart, bestRun - 1)), enDate(deps.addDays(bestStart, bestRun - 1)));
          bNote(r, 'أطول تتابع أيام من غير مذاكرة من أول سجل لامبارح.', 'The longest run of days without study, from your first record to yesterday.');
        }else bNote(r, 'مفيش يوم فاضي من أول سجل لامبارح.', 'No empty day from your first record to yesterday.');
      }else bNote(r, 'لسه مفيش جلسات أحسب منها فجوة.', 'No sessions yet to measure a gap from.');
      r.slots = { period: 'all', offset: 0, subject: null };
      return r;
    }

    // ---- 11. empty days --------------------------------------------------
    if(bIn(t, ['ايام فاضيه', 'مش بذاكر فيها', 'مش بذاكر خالص', 'ايام من غير مذاكره']) || (bIn(t, ['ايام']) && bIn(t, ['مش بذاكر']))){
      var have = {}, gk;
      for(gk in ps.study.byDay){ if(ps.study.byDay[gk] > 0) have[gk] = 1; }
      // A10: arithmetic, not a capped walk — 499 empty days are 499.
      var missing = Math.max(0, bDaysInWindow(W, now) - Object.keys(have).length);
      if(W.from > now) missing = 0;
      r = bHead('gaps', 'أيام من غير مذاكرة', 'Days without study',
        noSessions ? 'لسه مفيش جلسات' : (missing ? deps.dayCount(missing) : 'مفيش'),
        noSessions ? 'no sessions yet' : (missing ? day2(missing, true) : 'none'), W.label, W.labelEn);
      bNote(r, missing ? 'من ' + deps.dayCount(bDaysInWindow(W, now)) + ' في ' + W.basis + '.' : 'كل يوم عدى في ' + W.basis + ' فيه مذاكرة.',
        missing ? 'out of ' + bDaysInWindow(W, now) + ' days in ' + W.labelEn + '.' : 'Every elapsed day in ' + W.labelEn + ' has study.');
      r.slots = { period: W.kind, offset: W.offset || 0, subject: null, n: W.n || null, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
      return r;
    }

    // ---- 12. regularity --------------------------------------------------
    if(bIn(t, ['منتظم', 'بانتظام', 'منظم في مذاكرتي'])){
      if(noSessions){
        r = bHead('regular', 'انتظامك', 'Your regularity', 'لسه مفيش جلسات', 'no sessions yet', null, null);
        bNote(r, 'لسه مفيش جلسات أحسب منها انتظام.', 'No sessions yet to measure regularity from.');
        r.slots = { period: 'all', offset: 0, subject: null };
        return r;
      }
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
    // «قارن رياضيات الاسبوع ده باللي فات»: one named window plus an explicit
    // comparison against the previous one of the same kind.
    if(twoWins.length === 1 && bIn(t, ['باللي فات', 'ولا اللي فات', 'واللي فات', 'من اللي فات', 'اللي فات']) &&
       bIn(t, ['قارن', 'مقارنه', 'مقارنة', 'ولا', 'compare', 'احسن', 'افضل', 'اكتر من', 'اسوا', 'أسوأ']) &&
       (twoWins[0].kind === 'week' || twoWins[0].kind === 'month' || twoWins[0].kind === 'day')){
      var pw2 = deps.rangeOf(twoWins[0].kind, st, now, (twoWins[0].offset || 0) - 1);
      twoWins.push({ kind: twoWins[0].kind, from: pw2.from, to: pw2.to, pFrom: pw2.pFrom, pTo: pw2.pTo,
        label: pw2.label, labelEn: botPeriodEn(twoWins[0].kind, (twoWins[0].offset || 0) - 1, pw2, now),
        basis: pw2.label, offset: (twoWins[0].offset || 0) - 1 });
    }
    // B07: «قارن بين رياضيات وفيزياء» names two subjects and no window, and the
    // verb was not in this list, so it fell to the legacy engine and compared
    // today with yesterday across all subjects.
    // R2.2: two windows joined by a comparison word are compared here, before
    // any single-window branch answers half of the question («انهارده ولا امبارح
    // اكتر؟» was answered as yesterday alone).
    if(twoWins.length >= 2 && subs.length < 2 && bIn(t, ['ولا', 'قارن', 'مقارنه', 'مقارنة', 'احسن من', 'افضل من', 'اكتر من', 'احسن', 'اسوا', 'أسوأ', 'compare'])){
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
      r.slots = { period: w1.kind, offset: w1.offset || 0, subject: sub ? sub.id : null };
      return r;
    }

    // B04: the top subject inside the window the sentence names.
    // the window the sentence names: the resolved period, or the first window the
    // date parser found («الشهر اللي فات» arrives as a window, not as a period)
    var Wnamed = (W && W.kind && W.kind !== 'all') ? W : (twoWins.length ? twoWins[0] : null);
    if(!sub && Wnamed && bIn(t, ['اكتر ماده', 'اكتر مادة', 'اعلي ماده', 'اقل ماده', 'top subject', 'most studied']) &&
       bIn(t, ['ذاكرت', 'مذاكره', 'وقت', 'مذاكرتي'])){
      var W = Wnamed;
      var isLeastW = bIn(t, ['اقل ماده', 'اقل مادة']);
      var wps = deps.periodStats(st, W.from, W.to, now), wb = wps.study.bySubj;
      var topId = null, topMs = 0, sid3;
      for(sid3 in wb){ if(wb[sid3] > 0 && (topId === null || (isLeastW ? wb[sid3] < topMs : wb[sid3] > topMs))){ topMs = wb[sid3]; topId = sid3; } }
      if(topId){
        var topSub = null, sj3;
        for(sj3 = 0; sj3 < st.subjects.length; sj3++) if(st.subjects[sj3].id === topId) topSub = st.subjects[sj3];
        if(topSub){
          var wTies = st.subjects.filter(function(x){ return (wb[x.id] || 0) === topMs; });
          r = bHead(isLeastW ? 'least-subject' : 'top-subject',
            (isLeastW ? 'أقل مادة · ' : 'أكتر مادة · ') + W.label, (isLeastW ? 'Least studied · ' : 'Most studied · ') + W.labelEn,
            wTies.map(function(x){ return x.name; }).join(' و '), wTies.map(function(x){ return x.name; }).join(' and '),
            deps.fmtDur(topMs), enDur(topMs));
          bNote(r, (isLeastW ? 'أقل مادة في ' : 'أكتر مادة في ') + W.basis + ' من إجمالي وقت كل مادة' + (wTies.length > 1 ? '، ومتعادلين' : '') + '.',
            (isLeastW ? 'The least studied subject over ' : 'The most studied subject over ') + W.labelEn + (wTies.length > 1 ? ', tied' : '') + '.');
          r.slots = { period: W.kind, offset: W.offset || 0, subject: wTies.length > 1 ? null : topId, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
          return r;
        }
      }
      // an empty window is an answer about that window, not an all-time figure
      r = bHead('top-subject', 'أكتر مادة · ' + W.label, 'Most studied · ' + W.labelEn, null, null, null, null);
      r.head.value = S('مفيش مذاكرة', 'nothing logged');
      bNote(r, 'مفيش مذاكرة مسجلة في ' + W.basis + '.', 'No study logged over ' + W.labelEn + '.');
      r.chips.push({ t: S('اكتر مادة في كل الوقت', 'Most studied ever'), op: 'ask', q: 'ايه اكتر ماده ذاكرتها' });
      r.slots = { period: W.kind, offset: W.offset || 0, subject: null, n: W.n || null, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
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
      r.slots = { period: cw.kind, offset: cw.offset || 0, subject: tieSubs ? null : bigger.id };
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
      // AS-9: «افضل يوم لرياضيات» is that subject's best day, not the day total.
      var bd;
      if(sub){
        var bdMap = {}, bdi;
        for(bdi = 0; bdi < st.sessions.length; bdi++){
          var bds = st.sessions[bdi];
          if(bds.sid !== sub.id) continue;
          var ba = Math.max(bds.s, W.from), bb2 = Math.min(bds.e, W.to, now);
          while(bb2 > ba){
            var bDayEnd = deps.addDays(deps.midnight(ba), 1), bSeg = Math.min(bb2, bDayEnd);
            var bKey = deps.dayKey(ba);
            bdMap[bKey] = (bdMap[bKey] || 0) + (bSeg - ba);
            ba = bSeg;
          }
        }
        bd = Object.keys(bdMap).sort().map(function(k){ return { key: k, ms: bdMap[k] }; });
      }else bd = bDayKeysBetween(st, W.from, W.to, now);
      r = botReply('best-day', 'stat');
      if(!bd.length){
        r.head = { label: S('أفضل يوم' + (sub ? ' · ' + sub.name : ''), 'Best day'), value: S('لسه مفيش', 'not yet'), unit: null };
        bNote(r, 'مفيش مذاكرة مسجلة في ' + W.basis + '.', 'Nothing logged in ' + W.labelEn + '.');
      }else{
        var top = bd[0], ti;
        for(ti = 1; ti < bd.length; ti++){ if(bd[ti].ms > top.ms) top = bd[ti]; }
        var bdTies = bd.filter(function(x){ return x.ms === top.ms; });
        r.head = { label: S('أفضل يوم' + (sub ? ' · ' + sub.name : ''), 'Best day'), value: S(deps.fmtDur(top.ms), enDur(top.ms)),
          unit: S(bdTies.map(function(x){ return deps.fmtDayShort(deps.parseDay(x.key)); }).join(' و '),
                  bdTies.map(function(x){ return enDate(deps.parseDay(x.key)); }).join(' and ')) };
        bNote(r, 'أعلى يوم في ' + W.basis + ' من ' + deps.dayCount(bd.length) + ' فيها مذاكرة' + (bdTies.length > 1 ? '، ومتعادلين' : '') + '.',
          'The highest day in ' + W.labelEn + (bdTies.length > 1 ? ', tied' : '') + '.');
      }
      r.slots = { period: W.kind, offset: W.offset || 0, subject: sub ? sub.id : null, n: W.n || null, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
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
        // AS-6: a worst-day tie names every tied day, like the best day does.
        var sdTies = sd.filter(function(x){ return x.ms === low.ms; });
        r.head = { label: S('أقل يوم', 'Smallest day'), value: S(deps.fmtDur(low.ms), enDur(low.ms)),
          unit: S(sdTies.map(function(x){ return deps.fmtDayShort(deps.parseDay(x.key)); }).join(' و '),
                  sdTies.map(function(x){ return enDate(deps.parseDay(x.key)); }).join(' and ')) };
        bNote(r, 'أقل يوم فيه مذاكرة في ' + W.basis + (sdTies.length > 1 ? '، ومتعادلين' : '') + '.',
          'The smallest day in ' + W.labelEn + (sdTies.length > 1 ? ', tied' : '') + '.');
      }
      r.slots = { period: W.kind, offset: W.offset || 0, subject: null, n: W.n || null, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
      return r;
    }

    // ---- 14. projection --------------------------------------------------
    if(bIn(t, ['لو كملت', 'هوصل', 'هاوصل', 'بالمعدل', 'بمعدلي', 'بمعدل', 'هخلص هدف', 'projection', 'on track'])){
      // AS-14: a daily-goal projection stays daily and says so.
      if(!sub && bIn(t, ['هدف اليوم', 'هدف النهارده', 'الهدف اليومي']) && !bIn(t, ['الاسبوعي', 'اسبوعي'])){
        if(!kn.dayGoal){
          r = bHead('projection', 'إسقاط هدف اليوم', "Today's goal projection", 'مفيش هدف يومي', 'no daily goal', null, null);
          bNote(r, 'حدد هدف يومي الأول وأنا أحسب هتوصل له بمعدلك ولا لأ.', 'Set a daily goal first and I will project it.');
          r.chips.push({ t: S('حدد هدفك', 'Set your goal'), op: 'goal' });
          r.slots = { period: 'day', offset: 0, subject: null };
          return r;
        }
        var dDone = kn.today.study.ms, dLeft = Math.max(0, kn.dayGoal * 60000 - dDone);
        var dRateFrom = deps.addDays(deps.midnight(now), -6);
        var dRatePs = deps.periodStats(st, dRateFrom, deps.addDays(deps.midnight(now), 1), now);
        var dRate = dRatePs.study.ms / 7;
        r = bHead('projection', 'إسقاط هدف اليوم', "Today's goal projection",
          dLeft > 0 ? deps.fmtDur(dLeft) : 'خلصته', dLeft > 0 ? enDur(dLeft) : 'done',
          dLeft <= 0 ? 'خلصت هدف اليوم' : (dRate >= kn.dayGoal * 60000 ? 'أيوه، بمعدلك الحالي توصل' : 'لأ، بمعدلك الحالي مش هتوصل'),
          dLeft <= 0 ? 'done' : (dRate >= kn.dayGoal * 60000 ? 'yes, at your current rate' : 'no, at your current rate'));
        bRow(r, 'ذاكرت النهاردة', 'Studied today', deps.fmtDur(dDone), enDur(dDone));
        bRow(r, 'معدلك اليومي الفعلي', 'Your actual daily rate', deps.fmtDur(dRate), enDur(dRate));
        bNote(r, 'هدف اليوم ' + deps.minCount(kn.dayGoal) + '، ومعدلك الفعلي ' + deps.fmtDur(dRate) + ' في اليوم (آخر 7 أيام شاملين النهاردة).',
          "Today's goal against your actual daily rate over the last 7 days.");
        r.slots = { period: 'day', offset: 0, subject: null };
        return r;
      }
      var projGoalMin = sub ? (sub.weeklyGoal || 0) : kn.weekGoal;
      if(!projGoalMin){
        r = bHead('projection', 'الإسقاط', 'Projection', 'مفيش هدف أسبوعي', 'no weekly goal', null, null);
        bNote(r, 'حدد هدف أسبوعي الأول وأنا أحسب هتوصل ولا لأ.', 'Set a weekly goal first and I will project it.');
        r.chips.push({ t: S('حدد هدفك', 'Set your goal'), op: 'goal' });
        r.slots = { period: 'week', offset: 0, subject: sub ? sub.id : null };
        return r;
      }
      var wsP = deps.startOfWeek(now);
      var weekPs = deps.periodStats(st, wsP, deps.addDays(wsP, 7), now);
      var doneW = sub ? (weekPs.study.bySubj[sub.id] || 0) : weekPs.study.ms;
      var leftW = Math.max(0, projGoalMin * 60000 - doneW);
      var daysLeftW = Math.max(1, 7 - Math.round((deps.midnight(now) - wsP) / 86400000));
      var needPerDay = leftW > 0 ? Math.ceil(leftW / daysLeftW) : 0;
      // S2.3: the actual rate over the last up-to-7 days INCLUDING today and
      // the days before this week — on Saturday there is no earlier week day,
      // but there is today and there is history.
      var firstKeyP = Object.keys(kn.all.byDay).sort()[0];
      var spanDays = firstKeyP ? Math.round((deps.midnight(now) - deps.parseDay(firstKeyP)) / 86400000) + 1 : 0;
      var rateDays = Math.max(1, Math.min(7, spanDays || 1));
      var rateFrom = deps.addDays(deps.midnight(now), -(rateDays - 1));
      var ratePs = deps.periodStats(st, rateFrom, deps.addDays(deps.midnight(now), 1), now);
      var rateMs = sub ? (ratePs.study.bySubj[sub.id] || 0) : ratePs.study.ms;
      var rate = rateMs / rateDays;
      // A15: today is already inside doneW and inside the rate; projecting
      // a full extra today double-counted it. Remaining = rest of today
      // (only the part of the rate not yet done) + full days after today.
      var todayPs = deps.periodStats(st, deps.midnight(now), deps.addDays(deps.midnight(now), 1), now);
      var todayMs = sub ? (todayPs.study.bySubj[sub.id] || 0) : todayPs.study.ms;
      var projected = doneW + Math.max(0, rate - todayMs) + rate * Math.max(0, daysLeftW - 1);
      var willReach = leftW <= 0 || projected >= projGoalMin * 60000;
      r = bHead('projection', 'إسقاط ' + (sub ? 'هدف ' + sub.name + ' الأسبوعي' : 'هدف الأسبوع') + ' · محتاج في اليوم', 'Needed per day',
        leftW > 0 ? deps.fmtDur(needPerDay) : 'خلصته', leftW > 0 ? enDur(needPerDay) : 'done',
        willReach ? 'أيوه، بمعدلك الحالي توصل' : 'لأ، بمعدلك الحالي مش هتوصل',
        willReach ? 'yes, at your current rate you reach it' : 'no, at your current rate you fall short');
      bRow(r, 'الباقي من الهدف', 'Left of the goal', deps.fmtDur(leftW), enDur(leftW));
      bRow(r, sub ? 'ذاكرت ' + sub.name + ' الأسبوع ده' : 'ذاكرت الأسبوع ده', 'Studied this week', deps.fmtDur(doneW), enDur(doneW));
      bRow(r, 'معدلك اليومي الفعلي', 'Your actual daily rate', deps.fmtDur(rate), enDur(rate));
      bNote(r, leftW <= 0 ? 'الهدف الأسبوعي خلص خلاص.'
        : 'باقي ' + deps.fmtDur(leftW) + ' على ' + day2(daysLeftW, false) + ' فاضلين في الأسبوع، ومعدلك الفعلي ' +
          deps.fmtDur(rate) + ' في اليوم (آخر ' + day2(rateDays, false) + ' شاملين النهاردة).',
        leftW <= 0 ? 'The weekly goal is already done.'
        : dur2(leftW, true) + ' left over ' + day2(daysLeftW, true) + ', at an actual rate of ' + dur2(rate, true) +
          ' a day (last ' + rateDays + ' days including today).');
      r.slots = { period: 'week', offset: 0, subject: sub ? sub.id : null };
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
      // A05: the comparison reads the named subject and named period.
      for(di = 0; di < dpW.length; di++)
        dpMs[di] = bDaypartMs(st, sub ? sub.id : null, W, now, dpW[di].from, dpW[di].to);
      var dpTotal = sub ? (ps.study.bySubj[sub.id] || 0) : ps.study.ms;
      for(di = 1; di < dpW.length; di++) if(dpMs[di] > dpMs[dpTop]) dpTop = di;
      var dpTies = 0;
      for(di = 0; di < dpW.length; di++) if(dpMs[di] === dpMs[dpTop]) dpTies++;
      var dpRowK = function(w){ return w.ar + ' (' + deps.hourLabel(w.from % 24) + ' لـ ' + deps.hourLabel(w.to % 24) + ')'; };
      var dpRowKe = function(w){ return w.rowEn + ' (' + hourLabelEn(w.from % 24) + ' to ' + hourLabelEn(w.to % 24) + ')'; };
      var dpRows = function(rep){
        for(var dj = 0; dj < dpW.length; dj++) bRow(rep, dpRowK(dpW[dj]), dpRowKe(dpW[dj]), deps.fmtDur(dpMs[dj]), enDur(dpMs[dj]));
        bRow(rep, 'كل المذاكرة في الفترة (باليوم التقويمي)', 'All study in the window (calendar days)', deps.fmtDur(dpTotal), enDur(dpTotal));
      };
      if(!(dpMs[dpTop] > 0)){
        r = bHead('daypart', 'الصبح ولا العصر ولا بالليل', 'Morning, afternoon or evening', 'مفيش بيانات', 'no data', null, null);
        dpRows(r);
        bNote(r, 'مفيش ولا دقيقة مسجلة في النوافذ التلاتة، فمفيش ناحية أختارها.', 'Not one minute is logged in the three windows, so there is no side to pick.');
        r.slots = { period: W.kind, offset: W.offset || 0, subject: sub ? sub.id : null, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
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
        'النوافذ التلاتة بتغطي اليوم كله' + (sub ? ' في ' + sub.name : '') + ' في ' + W.basis +
        '، والليل بيتحسب على اليوم اللي بدأ فيه (5 م – 4 ص)، فممكن صف الليل يختلف عن مجموع اليوم التقويمي عند الحد.',
        (dpTies > 1 ? 'The top window is not alone, so there is no single one to pick. ' : '') +
        'The three windows cover the whole day over ' + W.labelEn + '; the night belongs to the evening it started on.');
      r.slots = { period: W.kind, offset: W.offset || 0, subject: sub ? sub.id : null, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
      return r;
    }

    // ---- 18. one daypart, on its own, inside the window the question named --
    for(var hi = 0; hi < B_HOURS.length; hi++){
      if(!bIn(t, B_HOURS[hi].k)) continue;
      // v24.6.10: the same bounds the comparison uses, so «بالليل» on its own
      // counts the hours after midnight too instead of stopping at 11 م.
      var hms = bDaypartMs(st, sub ? sub.id : null, W, now, B_HOURS[hi].from, B_HOURS[hi].to), dAll = (W.kind === 'all');
      r = bHead('daypart', 'مذاكرة ' + (sub ? sub.name + ' ' : '') + B_HOURS[hi].ar + (dAll ? '' : ' · ' + W.label),
        'Study ' + (sub ? 'of ' + sub.name + ' ' : '') + B_HOURS[hi].en + (dAll ? '' : ' · ' + W.labelEn),
        hms > 0 ? deps.fmtDur(hms) : 'مفيش', hms > 0 ? enDur(hms) : 'none',
        dAll ? 'كل الوقت' : null, dAll ? 'all time' : null);
      if(hms > 0){
        bRow(r, 'الساعات', 'Hours', deps.hourLabel(B_HOURS[hi].from % 24) + ' – ' + deps.hourLabel(B_HOURS[hi].to % 24), hourLabelEn(B_HOURS[hi].from % 24) + ' – ' + hourLabelEn(B_HOURS[hi].to % 24));
        bNote(r, deps.fmtDur(hms) + (dAll ? ' في النافذة دي على كل الوقت.' : ' في النافذة دي في ' + W.basis + '.') +
          (B_HOURS[hi].to > 24 ? ' الليل بيتحسب على اليوم اللي بدأ فيه (5 م – 4 ص).' : ''),
          enDur(hms) + (dAll ? ' in that window over all time.' : ' in that window in ' + W.labelEn + '.') +
          (B_HOURS[hi].to > 24 ? ' The night belongs to the evening it started on.' : ''));
      }else{
        bNote(r, dAll ? 'مفيش ولا دقيقة مسجلة في النافذة دي على كل الوقت.' : 'مفيش ولا دقيقة مسجلة في النافذة دي في ' + W.basis + '.',
          dAll ? 'Not one minute is logged in that window.' : 'Not one minute is logged in that window in ' + W.labelEn + '.');
      }
      r.slots = { period: W.kind, offset: W.offset || 0, subject: sub ? sub.id : null, n: W.n || null, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
      return r;
    }

    // ---- 19. a single named day, or a month named by name ----------------
    if((W.kind === 'date' || W.kind === 'month' || W.kind === 'range' || W.kind === 'last2m') && !planVerb &&
       !bIn(t, ['هدف', 'اكتر ماده', 'اقل ماده', 'افضل يوم', 'اطول جلسه', 'توزيع', 'ترند', 'كام مره', 'كام جلسه'])){
      var dps = deps.periodStats(st, W.from, W.to, now);
      var dms = sub ? (dps.study.bySubj[sub.id] || 0) : dps.study.ms;
      var dcnt = sub ? ((dps.study.startedSubjCount && dps.study.startedSubjCount[sub.id]) || 0) : dps.study.startedCount;
      r = bHead(sub ? 'subject-total' : 'total', W.label, W.labelEn, deps.fmtDur(dms), enDur(dms), sub ? sub.name : null, sub ? sub.name : null);
      if(dms > 0){
        bRow(r, 'الجلسات', 'Sessions', deps.sesCount(dcnt), ses2(dcnt, true));
        bNote(r, deps.fmtDur(dms) + (sub ? ' لـ ' + sub.name : '') + ' في ' + W.basis + '.', enDur(dms) + (sub ? ' for ' + sub.name : '') + ' on ' + W.labelEn + '.');
      }else{
        var keys3 = Object.keys(kn.all.byDay).sort();
        var firstRec = keys3.length ? deps.parseDay(keys3[0]) : now;
        bNote(r, 'مفيش مذاكرة مسجلة في ' + W.basis + '.' + (W.from < firstRec ? ' ومفيش بيانات قبل ' + deps.fmtDayShort(firstRec) + '.' : ''),
          'Nothing logged on ' + W.labelEn + '.' + (W.from < firstRec ? ' Your first record is ' + enDate(firstRec) + '.' : ''));
      }
      r.slots = { period: W.kind, offset: W.offset || 0, subject: sub ? sub.id : null, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
      return r;
    }

    // ---- 20. a duration about an inherited subject ---------------------
    if(inheritedSub && bIn(t, ['كام ساعه', 'كام ساعة', 'قد ايه', 'قد إيه', 'وقت', 'كام دقيقه'])){
      var ims = ps.study.bySubj[sub.id] || 0;
      r = bHead('subject-total', W.label, W.labelEn, deps.fmtDur(ims), enDur(ims), sub.name, sub.name);
      if(ims > 0){
        bRow(r, 'الجلسات', 'Sessions', deps.sesCount((ps.study.startedSubjCount && ps.study.startedSubjCount[sub.id]) || 0), ses2((ps.study.startedSubjCount && ps.study.startedSubjCount[sub.id]) || 0, true));
        bNote(r, deps.fmtDur(ims) + ' لـ ' + sub.name + ' في ' + W.basis + '.', enDur(ims) + ' for ' + sub.name + ' in ' + W.labelEn + '.');
      }else{
        bNote(r, 'مفيش مذاكرة مسجلة لـ ' + sub.name + ' في ' + W.basis + '.', 'Nothing logged for ' + sub.name + ' in ' + W.labelEn + '.');
      }
      r.slots = { period: W.kind, offset: W.offset || 0, subject: sub.id, n: W.n || null, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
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
        var lowTies = live3.filter(function(x){ return (ps.study.bySubj[x.id] || 0) === low2.ms; });
        r.head = { label: S('أقل مادة', 'Least studied'),
          value: lowTies.length > 1 ? S(lowTies.map(function(x){ return x.name; }).join(' و '), lowTies.map(function(x){ return x.name; }).join(' and ')) : SR(low2.sub.name),
          unit: S(W.label, W.labelEn) };
        bRow(r, 'إجمالي', 'Total', deps.fmtDur(low2.ms), enDur(low2.ms));
        bRow(r, 'الأسبوع ده', 'This week', deps.fmtDur(deps.periodStats(st, deps.rangeOf('week', st, now, 0).from, deps.rangeOf('week', st, now, 0).to, now).study.bySubj[low2.sub.id] || 0), enDur(deps.periodStats(st, deps.rangeOf('week', st, now, 0).from, deps.rangeOf('week', st, now, 0).to, now).study.bySubj[low2.sub.id] || 0));
        if(low2.ms === 0) bNote(r, 'عندك ' + deps.subjCount(zeros) + ' من غير جلسة في ' + W.basis + '.', zeros + ' subject(s) with no session at all in ' + W.labelEn + '.');
        else bNote(r, 'أقل مادة في ' + W.basis + ' من إجمالي وقت كل مادة.', 'The smallest subject total in ' + W.labelEn + '.');
      }
      r.slots = { period: W.kind, offset: W.offset || 0, subject: (low2 && !(typeof lowTies !== 'undefined' && lowTies.length > 1)) ? low2.sub.id : null, n: W.n || null, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
      return r;
    }

    // ---- 22. an elliptical follow-up about the previous window ----------
    if(ellip && !bIn(t, ['هدف', 'سلسله', 'سلسلة', 'اكتر ماده', 'اقل ماده'])){
      var eps = deps.periodStats(st, W.from, W.to, now);
      var ems = sub ? (eps.study.bySubj[sub.id] || 0) : eps.study.ms;
      var ecnt = sub ? ((eps.study.startedSubjCount && eps.study.startedSubjCount[sub.id]) || 0) : eps.study.startedCount;
      r = bHead(sub ? 'subject-total' : 'total', W.label, W.labelEn, deps.fmtDur(ems), enDur(ems),
        sub ? sub.name : null, sub ? sub.name : null);
      bRow(r, 'الجلسات', 'Sessions', deps.sesCount(ecnt), ses2(ecnt, true));
      bNote(r, deps.fmtDur(ems) + (sub ? ' لـ ' + sub.name : '') + ' في ' + W.basis + '.',
        enDur(ems) + (sub ? ' for ' + sub.name : '') + ' in ' + W.labelEn + '.');
      r.slots = { period: W.kind, offset: W.offset || 0, subject: sub ? sub.id : null, ellip: true, n: W.n || null, from: W.from, to: W.to, label: W.label, labelEn: W.labelEn };
      return r;
    }

    return null;
  }

  /* ---------- v24 · provenance -------------------------------------------
     Every figure a reply prints is traced to the field it came from. The
     ledger is built from the state in the same turn, so a number that no
     field produces shows up as an empty source instead of passing as data. */
  // AS-15: a value can come from several derivations; the ledger keeps
  // every source per value instead of whichever registered first.
  function bProvAdd(map, v, src){
    var s = String(v === null || v === undefined ? '' : v), re = /\d+/g, m;
    while((m = re.exec(s))){
      if(!map[m[0]]) map[m[0]] = [];
      if(map[m[0]].indexOf(src) < 0) map[m[0]].push(src);
    }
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
      for(k in (ps.study.startedSubjCount || {})){
        bProvAdd(map, ps.study.startedSubjCount[k], 'startedSubjCount(' + k + ')');
        bProvAdd(map, deps.sesCount(ps.study.startedSubjCount[k] || 0), 'startedSubjCount(' + k + ')');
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
    // AS-15: distribution percentages, exam dates/countdowns/plan figures,
    // subject-goal remainders and lesson/review counts are derivations too.
    var distPs = deps.periodStats(st, deps.rangeOf('all', st, now, 0).from,
      deps.rangeOf('all', st, now, 0).to, now);
    if(distPs.study.ms > 0){
      for(k in distPs.study.bySubj){
        var dpct = Math.round((distPs.study.bySubj[k] / distPs.study.ms) * 100);
        bProvAdd(map, deps.pctTxt(dpct), 'distribution%(' + k + ')');
        bProvAdd(map, dpct, 'distribution%(' + k + ')');
      }
    }
    var winTags = [['day', 0], ['week', 0], ['month', 0], ['all', 0]];
    for(i = 0; i < winTags.length; i++){
      var wr = deps.rangeOf(winTags[i][0], st, now, winTags[i][1]);
      var wps2 = deps.periodStats(st, wr.from, wr.to, now);
      if(wps2.study.ms > 0) for(k in wps2.study.bySubj){
        var wpct = Math.round((wps2.study.bySubj[k] / wps2.study.ms) * 100);
        bProvAdd(map, deps.pctTxt(wpct), 'distribution%(' + winTags[i][0] + ',' + k + ')');
      }
    }
    var examsL = (st && st.exams) || [];
    for(i = 0; i < examsL.length; i++){
      var ex2 = examsL[i];
      if(!ex2) continue;
      bProvAdd(map, deps.fmtDayShort(ex2.date), 'exams.date');
      bProvAdd(map, deps.fmtDayLong(ex2.date), 'exams.date');
      bProvAdd(map, enDate(ex2.date), 'exams.date');
      bProvAdd(map, new Date(ex2.date).getFullYear(), 'exams.date.year');
      var dl2 = bExamDaysLeft(ex2.date, now);
      bProvAdd(map, dl2, 'exams.daysLeft');
      bProvAdd(map, deps.dayCount(Math.max(0, dl2)), 'exams.daysLeft');
      bProvAdd(map, bExamCountdown(dl2), 'exams.countdown');
      var eplan = bExamPlan(st, ex2, now);
      if(eplan.perDayMins){ bProvAdd(map, deps.fmtDur(eplan.perDayMins * 60000), 'examPlan.perDayMins'); bProvAdd(map, enDur(eplan.perDayMins * 60000), 'examPlan.perDayMins'); }
      if(eplan.remainingMins !== null && eplan.remainingMins !== undefined){
        bProvAdd(map, deps.fmtDur(eplan.remainingMins * 60000), 'examPlan.remainingMins');
        bProvAdd(map, enDur(eplan.remainingMins * 60000), 'examPlan.remainingMins');
      }
      if(eplan.remainingLessons !== null && eplan.remainingLessons !== undefined){
        bProvAdd(map, eplan.remainingLessons, 'examPlan.remainingLessons');
        bProvAdd(map, deps.lessonCount(eplan.remainingLessons), 'examPlan.remainingLessons');
        if(eplan.perDayLessons){ bProvAdd(map, eplan.perDayLessons, 'examPlan.perDayLessons'); bProvAdd(map, deps.lessonCount(eplan.perDayLessons), 'examPlan.perDayLessons'); }
      }
      if(ex2.targetMins) bProvAdd(map, ex2.targetMins, 'exams.targetMins');
    }
    for(i = 0; i < kn.subs.length; i++){
      var sg = kn.subs[i];
      if(sg.goal){
        var sLeft = Math.max(0, sg.goal * 60000 - (kn.today.study.bySubj[sg.id] || 0));
        var sOver = Math.max(0, (kn.today.study.bySubj[sg.id] || 0) - sg.goal * 60000);
        bProvAdd(map, deps.fmtDur(sLeft), 'subjects.goal.left');
        bProvAdd(map, enDur(sLeft), 'subjects.goal.left');
        bProvAdd(map, deps.fmtDur(sOver), 'subjects.goal.over');
      }
      if(sg.weeklyGoal){
        var wLeft2 = Math.max(0, sg.weeklyGoal * 60000 - sg.weekMs);
        bProvAdd(map, deps.fmtDur(wLeft2), 'subjects.weeklyGoal.left');
        bProvAdd(map, enDur(wLeft2), 'subjects.weeklyGoal.left');
      }
    }
    var lessonsL = (st && st.lessons) || [];
    bProvAdd(map, lessonsL.length, 'lessons.length');
    var lesBySubj = {};
    for(i = 0; i < lessonsL.length; i++){
      if(!lessonsL[i]) continue;
      var lb = lesBySubj[lessonsL[i].sid] || (lesBySubj[lessonsL[i].sid] = { total: 0, done: 0, review: 0 });
      lb.total++;
      if(lessonsL[i].status === 'done') lb.done++;
      if(lessonsL[i].status === 'review') lb.review++;
      var rdue = bRevDue(lessonsL[i]);
      if(rdue){ bProvAdd(map, deps.fmtDayShort(rdue), 'lessons.revDue'); bProvAdd(map, enDate(rdue), 'lessons.revDue'); }
    }
    for(k in lesBySubj){
      bProvAdd(map, lesBySubj[k].total, 'lessons.total(' + k + ')');
      bProvAdd(map, lesBySubj[k].done, 'lessons.done(' + k + ')');
      bProvAdd(map, lesBySubj[k].total - lesBySubj[k].done, 'lessons.remaining(' + k + ')');
      bProvAdd(map, lesBySubj[k].review, 'lessons.review(' + k + ')');
    }
    bProvAdd(map, bReviewQueue(st, now).length, 'reviewQueue.length');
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
      out.push({ value: m[0], src: map[m[0]] ? map[m[0]].join(' | ') : null,
        sources: map[m[0]] || [] });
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
    if(ctx && ctx.forceSid){
      var fs2 = st.subjects.filter(function(x){ return x.id === ctx.forceSid; })[0];
      if(fs2){ sub = fs2; subHit = { sub: fs2, ties: [], shortHit: [], weak: false }; }
    }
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
        amb.chips.push({ t: S(tn.name, tn.name), op: bIn(q, ['ابدا', 'ابدأ', 'start']) ? 'start' : 'ask', q: raw, sid: tn.id });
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

    // AS-1: «هدف اليوم كام؟» then «والاسبوع؟» is the week goal, not today's
    // total; the previous intent is part of the context ui.js already sends.
    if(ctx && (ctx.intent === 'goal' || ctx.intent === 'week-goal') && shortFollow &&
       perNamed && (per.kind === 'week' || per.kind === 'day') && !sub)
      id = per.kind === 'week' ? 'week-goal' : 'goal';
    // a subject named with a period and nothing else is a subject total, and a
    // bare period ("الأسبوع اللي فات") is a question about that period
    // AS-2: «متوقفش الجلسة» scores no intent; the negation gate below
    // still needs to see it as a stop.
    if(!id && tokens.some(function(x){ return /^(ما|مت).*(وقف|قفل).*ش$/.test(x); })) id = 'stop';
    if(!id && tokens.some(function(x){ return /^(ما|مت).*بدا.*ش$/.test(x); })) id = 'start';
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

    // AS-2: negation stops actions. «اوعى تبدا»، «مش عايز استراحة»،
    // «بلاش استراحة»، «لا توقف الجلسة» and ما…ش forms («متبداش»,
    // «متوقفش») acknowledge and offer no action chip.
    var negAction = bIn(q, ['اوعي', 'اوعى', 'بلاش', 'مش عايز', 'مش عاوز', 'مش هبدا', 'مش هوقف',
        'لا تبدا', 'لا تبدأ', 'لا توقف', 'لا تقفل', 'ماتبدا', 'ما تبدا', 'مش دلوقتي']) ||
      tokens.some(function(x){ return /^ما.+ش$/.test(x) || /^مت.+ش$/.test(x); });
    if(negAction && (id === 'start' || id === 'stop' || id === 'break' ||
        bIn(q, ['ابدا', 'ابدأ', 'وقف', 'توقف', 'استراحه', 'استراحة']) ||
        tokens.some(function(x){ return /^(ما|مت).*(بدا|وقف|قفل|استراح).*ش$/.test(x); }))){
      var negId = id === 'stop' || bIn(q, ['توقف', 'لا توقف']) ||
          tokens.some(function(x){ return /^(ما|مت).*(وقف|قفل).*ش$/.test(x); }) ? 'stop'
        : (id === 'break' || bIn(q, ['استراحه', 'استراحة'])) && !bIn(q, ['ابدا', 'ابدأ']) ? 'break' : 'start';
      r = botReply(negId, 'list');
      r.head = { label: S(negId === 'stop' ? 'مش هوقف حاجة' : negId === 'break' ? 'مفيش استراحة' : 'مش هبدأ حاجة',
        negId === 'stop' ? 'Nothing stopped' : negId === 'break' ? 'No break' : 'Nothing started'),
        value: null, unit: null };
      r.note = S('تمام، مفيش حاجة اتغيرت. قولي لو غيرت رأيك.', 'Fine, nothing was changed.');
      if(negId === 'start') r.chips.push({ t: S('أنا جاهز', "I'm ready"), op: 'ask', q: 'ابدا' });
      r.slots = { period: per.kind, subject: null };
      return r;
    }
    // AS-2: «وقف رياضيات وابدأ فيزياء» starts the second subject (the chip
    // displaces and saves the running one, announced in ui.js), never the
    // most-studied subject.
    var compoundSubs = bMatchSubjects(st, raw).exact;
    if(bIn(q, ['وقف', 'اقفل']) && bIn(q, ['ابدا', 'ابدأ']) && compoundSubs.length > 1){
      var startSub = compoundSubs[compoundSubs.length - 1].sub;
      r = botReply('start', 'list');
      r.head = { label: S('هبدأ', 'Starting'), value: SR(startSub.name), unit: null };
      r.note = S('دوس ابدأ ' + startSub.name + '، والجلسة الشغالة هتتوقف وتتحفظ الأول.',
        'Tap start ' + startSub.name + '; the running session is stopped and saved first.');
      r.chips.push({ t: S('ابدأ ' + startSub.name, 'Start ' + startSub.name), op: 'start', sid: startSub.id });
      r.slots = { period: per.kind, subject: startSub.id };
      return r;
    }

    if(id === 'goal'){
      r = botReply('goal', 'stat');
      if(perNamed && ((per.offset || 0) < 0 || (per.to && per.to <= deps.midnight(now)))){
        r.head = { label: S('هدف ' + per.label, 'The goal of ' + per.labelEn), value: S('مفيش سجل', 'not recorded'), unit: null };
        r.note = S('بحفظ الهدف الحالي بس، مش هدف كل يوم. الهدف الحالي ' +
          (kn.dayGoal ? min2(kn.dayGoal, false) : 'مش متحدد') + '.',
          'I keep the current goal only. It is ' + (kn.dayGoal ? min2(kn.dayGoal, true) : 'not set') + '.');
        r.slots = { period: per.kind, offset: per.offset || 0, subject: null, from: per.from, to: per.to, label: per.label, labelEn: per.labelEn };
        return r;
      }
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
      if(perNamed && ((per.offset || 0) < 0 || (per.to && per.to <= deps.midnight(now)))){
        r.head = { label: S('هدف ' + per.label, 'The goal of ' + per.labelEn), value: S('مفيش سجل', 'not recorded'), unit: null };
        r.note = S('بحفظ الهدف الحالي بس، مش هدف كل أسبوع. الهدف الحالي ' + (wg ? min2(wg, false) : 'مش متحدد') + '.',
          'I keep the current goal only, not a goal per week. The current one is ' + (wg ? min2(wg, true) : 'not set') + '.');
        r.slots = { period: per.kind, offset: per.offset || 0, subject: null, from: per.from, to: per.to, label: per.label, labelEn: per.labelEn };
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
      var pkHours = pkScoped ? (cur.study.byHour || []) : kn.all.byHour;
      // AS-9: «امتى اكتر وقت بذاكر رياضيات فيه؟» reads that subject's hours.
      if(sub){
        pkHours = [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0];
        var pkFrom = pkScoped ? per.from : 0, pkTo = pkScoped ? per.to : now;
        for(var pki = 0; pki < st.sessions.length; pki++){
          var pks = st.sessions[pki];
          if(pks.sid !== sub.id) continue;
          var pa = Math.max(pks.s, pkFrom), pb = Math.min(pks.e, pkTo, now);
          while(pb > pa){
            var phEnd = new Date(pa); phEnd.setMinutes(0, 0, 0); phEnd = phEnd.getTime() + deps.HOUR;
            var pSeg = Math.min(pb, phEnd);
            pkHours[new Date(pa).getHours()] += pSeg - pa;
            pa = pSeg;
          }
        }
        pkScoped = true;
      }
      if(pkScoped){
        var hb = pkHours, bestH = -1, bestMs = -1;
        for(var hh2 = 0; hh2 < 24; hh2++){ if((hb[hh2] || 0) > bestMs){ bestMs = hb[hh2] || 0; bestH = hh2; } }
        if(bestMs > 0){ pkHour = bestH; pkMs = bestMs; } else { pkHour = -1; pkMs = 0; }
      }
      var pkTies = [];
      if(pkHour >= 0) for(var ph = 0; ph < 24; ph++) if((pkHours[ph] || 0) === pkMs && pkMs > 0) pkTies.push(ph);
      if(pkHour < 0){
        r.head = { label: S('أكتر ساعة', 'Peak hour'), value: S('لسه مفيش', 'not yet'), unit: null };
        r.note = S('سجّل شوية جلسات وأنا أقولك أحسن وقت.', 'Log a few sessions and I will tell you.');
      }else{
        var pw = pkScoped ? { ok: false, why: perNamed ? 'scoped' : 'subject' } : botWindow(kn);
        r.head = { label: S('أكتر ساعة بتذاكر فيها' + (sub ? ' ' + sub.name : '') + (pkScoped && perNamed ? ' · ' + per.label : ''), 'Your peak hour' + (pkScoped ? ' · ' + per.labelEn : '')),
          value: S(pkTies.map(function(x){ return deps.hourLabel(x); }).join(' و '), pkTies.map(function(x){ return hourLabelEn(x); }).join(' and ')), unit: null };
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
          r.note = S('الساعات محسوبة على ' + (per.basis || per.label) + ' بس' + (sub ? ' في ' + sub.name : '') + '.', 'The hours are counted over ' + per.labelEn + ' only.');
        }else if(pw.why === 'subject'){
          r.note = S('الساعات محسوبة على كل الوقت' + (sub ? ' في ' + sub.name : '') + '.', 'The hours are counted over all time.');
        }else if(pw.why === 'flat'){
          r.note = S('الساعات اللي حواليها فاضية، فمفيش نافذة أوسع.', 'The hours around it are empty, so there is no wider window.');
        }else{
          r.note = S('لسه البيانات قليلة تحدد أحسن نافذة. سجّل شوية جلسات كمان وأنا أحسبها.',
            'Not enough data yet to pick a window. Log a few more sessions and I will work it out.');
        }
      }
      r.slots = pkScoped ? { period: perNamed ? per.kind : 'all', offset: perNamed ? (per.offset || 0) : 0, subject: sub ? sub.id : null, n: per.n || null }
                         : { period: 'all', offset: 0, subject: sub ? sub.id : null };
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
          var twTies = st.subjects.filter(function(x){ return (twb[x.id] || 0) === twMs && twMs > 0; });
          r.head = { label: S(lab + ' · ' + tw.label, labEn + ' · ' + tw.labelEn),
            value: twTies.length > 1 ? S(twTies.map(function(x){ return x.name; }).join(' و '), twTies.map(function(x){ return x.name; }).join(' and ')) : SR(twSub.name),
            unit: S(deps.fmtDur(twMs), enDur(twMs)) };
          r.lines.push({ k: S('إجمالي', 'Total'), v: S(deps.fmtDur(twMs), enDur(twMs)) });
          bNote(r, lab + ' في ' + tw.basis + ' من إجمالي وقت كل مادة' + (twTies.length > 1 ? '، ومتعادلين' : '') + '.',
            labEn + ' over ' + tw.labelEn + (twTies.length > 1 ? ', tied' : '') + '.');
          r.slots = { period: tw.kind, offset: tw.offset || 0, subject: twTies.length > 1 ? null : twTop, from: tw.from, to: tw.to, label: tw.label, labelEn: tw.labelEn };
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
        if(st.subjects.length){
          r.head = { label: S(id === 'top-subject' ? 'أكتر مادة' : 'أقل مادة', id === 'top-subject' ? 'Most studied' : 'Least studied'),
            value: S('لسه مفيش جلسات', 'no sessions yet'), unit: null };
          bNote(r, 'عندك ' + deps.subjCount(st.subjects.length) + ' متسجلة، بس لسه مفيش جلسات أحسب منها.',
            'You have ' + st.subjects.length + ' subject(s) logged, but no sessions yet.');
        }else{
          r.head = { label: S('مفيش مواد متسجلة', 'No subjects logged'), value: null, unit: null };
          r.chips.push({ t: S('ضيف مادة', 'Add a subject'), op: 'subjects' });
        }
      }else{
        var pickTies = withData.filter(function(x){ return x.allMs === pickSub.allMs; });
        r.head = { label: S(id === 'top-subject' ? 'أكتر مادة' : 'أقل مادة', id === 'top-subject' ? 'Most studied' : 'Least studied'),
          value: pickTies.length > 1 ? S(pickTies.map(function(x){ return x.name; }).join(' و '), pickTies.map(function(x){ return x.name; }).join(' and ')) : SR(pickSub.name), unit: null };
        r.lines.push({ k: S('إجمالي', 'Total'), v: S(dur2(pickSub.allMs, false), dur2(pickSub.allMs, true)) });
        r.lines.push({ k: S('الأسبوع ده', 'This week'), v: S(dur2(pickSub.weekMs, false), dur2(pickSub.weekMs, true)) });
        // AS-6: on a tie the last-time row names its subject, or it reads
        // as if it belonged to both.
        if(pickSub.last) r.lines.push({ k: S('آخر مرة' + (pickTies.length > 1 ? ' · ' + pickSub.name : ''), 'Last time'), v: S(deps.fmtDayShort(pickSub.last) + ' · ' + deps.fmtTime(pickSub.last), enDate(pickSub.last)) });
      }
      r.slots = { period: 'all', offset: 0, subject: (pickSub && !(typeof pickTies !== 'undefined' && pickTies.length > 1)) ? pickSub.id : null };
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
      r.head = { label: S('راحة من إجمالي الوقت' + (sub ? ' · كل المواد' : '') + ' · ' + per.label, 'Rest of total time · ' + per.labelEn), value: S(deps.pctTxt(share), deps.pctTxt(share)), unit: null };
      if(sub) r.note = S('الاستراحات مش مربوطة بمادة، فالنسبة دي لكل المواد.', 'Breaks are not linked to a subject, so this share is for all subjects.');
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
      r.lines.push({ k: S('تغييرات من آخر نسخة', 'Changes since then'), v: S(deps.chgCount(kn.dirtyCount), kn.dirtyCount + ' changes') });
      r.lines.push({ k: S('سجلات متداخلة', 'Overlapping records'), v: S(deps.sesCount(kn.overlaps.recs) + (kn.overlaps.recs ? ' · ' + deps.fmtDur(kn.overlaps.ms) : ''), kn.overlaps.recs + ' · ' + enDur(kn.overlaps.ms)) });
      r.chips.push({ t: S('اعمل نسخة', 'Back up now'), op: 'export' });
      r.slots = { period: 'all', subject: null };
      return r;
    }

    if(id === 'records'){
      r = botReply('records', 'list');
      // S2.4: a named window is counted and labelled; no window means all time.
      var recScoped = !!(perNamed && per.kind && per.kind !== 'all');
      var recSes = kn.sessions, recBrk = kn.breaks;
      if(recScoped){
        recSes = 0; recBrk = 0;
        for(var rci = 0; rci < st.sessions.length; rci++) if(st.sessions[rci].s >= per.from && st.sessions[rci].s < per.to) recSes++;
        for(var rci2 = 0; rci2 < st.breaks.length; rci2++) if(st.breaks[rci2].s >= per.from && st.breaks[rci2].s < per.to) recBrk++;
      }
      if(sub){
        // AS-9: «عدد سجلات رياضيات» counts that subject's sessions; breaks
        // stay declared all-subject.
        recSes = 0;
        for(var rci3 = 0; rci3 < st.sessions.length; rci3++){
          var rcs = st.sessions[rci3];
          if(rcs.sid !== sub.id) continue;
          if(recScoped && !(rcs.s >= per.from && rcs.s < per.to)) continue;
          recSes++;
        }
      }
      r.head = { label: S('السجلات' + (sub ? ' · ' + sub.name : '') + ' · ' + (recScoped ? per.label : 'كل الوقت'), 'Records · ' + (recScoped ? per.labelEn : 'all time')),
        value: S(deps.sesCount(recSes), ses2(recSes, true)), unit: null };
      r.lines.push({ k: S('استراحات' + (sub ? ' (كل المواد)' : ''), 'Breaks'), v: S(deps.brkCount(recBrk), recBrk + ' breaks') });
      if(!sub) r.lines.push({ k: S('مواد', 'Subjects'), v: S(deps.subjCount(kn.subjects), kn.subjects + ' subjects') });
      if(!recScoped && !sub) r.lines.push({ k: S('متداخلة', 'Overlapping'), v: S(kn.overlaps.recs ? deps.sesCount(kn.overlaps.recs) : 'مفيش', kn.overlaps.recs ? String(kn.overlaps.recs) : 'none') });
      r.slots = recScoped ? { period: per.kind, offset: per.offset || 0, subject: sub ? sub.id : null, n: per.n || null }
                          : { period: 'all', offset: 0, subject: sub ? sub.id : null };
      return r;
    }

    if(id === 'tags'){
      r = botReply('tags', 'list');
      // S2.4: tags are measured on the named window (default: this week) and
      // the window is named in the answer and the slots.
      var tagWin = perNamed ? per : deps.rangeOf('week', st, now, 0);
      if(!tagWin.label) tagWin.label = 'الأسبوع ده';
      if(!tagWin.labelEn) tagWin.labelEn = 'this week';
      var tagKind = perNamed ? per.kind : 'week';
      var tagOff = perNamed ? (per.offset || 0) : 0;
      var tagPs = deps.periodStats(st, tagWin.from, tagWin.to, now, true);
      // AS-9: «انشطة رياضيات الاسبوع ده» reads that subject's records only.
      if(sub && tagPs.study && tagPs.study.items)
        tagPs = { study: { ms: tagPs.study.bySubj[sub.id] || 0,
          items: tagPs.study.items.filter(function(x){ return x.sid === sub.id; }) }, brk: tagPs.brk };
      var rows = (deps.activityBreakdown(tagPs).rows || []);
      if(!rows.length){
        r.head = { label: S('الأنشطة', 'Activities'), value: S('مفيش وسوم', 'no tags yet'), unit: null };
      }else{
        var actEn = { 'بدون تصنيف': 'Untagged', 'أنشطة أخرى': 'Other activities', 'مراجعة': 'Review', 'حل مسائل': 'Problem solving', 'محاضرة': 'Lecture', 'تلخيص': 'Summary', 'تطبيق عملي': 'Hands-on practice' };
        r.head = { label: S('أكتر نشاط' + (sub ? ' · ' + sub.name : '') + ' · ' + (tagWin.label || 'الأسبوع ده'), 'Top activity · ' + (tagWin.labelEn || 'this week')), value: S(rows[0].name, actEn[rows[0].name] || rows[0].name), unit: S(deps.pctTxt(rows[0].pct), deps.pctTxt(rows[0].pct)) };
        for(var ai = 0; ai < Math.min(4, rows.length); ai++){
          r.lines.push({ k: S(rows[ai].name, actEn[rows[ai].name] || rows[ai].name),
            v: S(deps.fmtDur(rows[ai].ms) + ' · ' + deps.pctTxt(rows[ai].pct), enDur(rows[ai].ms) + ' · ' + deps.pctTxt(rows[ai].pct)) });
        }
      }
      r.slots = { period: tagKind, offset: tagOff, subject: sub ? sub.id : null, n: (perNamed && per.n) || null, from: tagWin.from, to: tagWin.to, label: tagWin.label, labelEn: tagWin.labelEn };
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
        if(!cb.length){
          askB.head = { label: S('ضيف مادة الأول', 'Add a subject first'), value: null, unit: null };
          askB.chips.push({ t: S('ضيف مادة', 'Add a subject'), op: 'subjects' });
          bNote(askB, 'لسه مفيش مواد متسجلة أبدأها. ضيف مادة الأول.', 'No subjects logged yet. Add one first.');
        }else bNote(askB, 'قولي المادة الأول وأنا أبدأ.', 'Name the subject and I will start it.');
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
        r.head = { label: st.active.type === 'break' ? S('استراحة شغالة', 'Break running') : S('جلسة شغالة', 'Session running'), value: S(deps.fmtClock(now - st.active.s), deps.fmtClock(now - st.active.s)), unit: null };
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
      if(bIn(q, ['انام', 'النوم', 'نوم كويس'])) want = BOT_METHODS.filter(function(x){ return x.id === 'sleep'; })[0];
      for(var mi = 0; !want && mi < BOT_METHODS.length; mi++){
        var M = BOT_METHODS[mi];
        // a method's own name can be a phrase ("التكرار المتباعد"), so it goes
        // through the same phrase-aware matcher as the intent keywords
        if(botAnyHit(q, tokens, M.names)){ want = M; break; }
        if(want) break;
      }
      if(!want){
        // A24: no method named — suggest from the data, but say it is a
        // suggestion and offer the alternatives as chips instead of a
        // silent choice presented as the answer.
        var least = kn.subs.filter(function(x){ return !x.archived; }).slice().sort(function(a, b){ return a.weekMs - b.weekMs; })[0];
        var lowRest = kn.restPerHour < 5 * 60000;
        var mid = { pomodoro: 'pomodoro', recall: 'recall', spaced: 'spaced', interleave: 'interleave', feynman: 'feynman', leitner: 'leitner' };
        var pickId = lowRest ? mid.pomodoro : (least && least.weekMs === 0 ? mid.interleave : mid.recall);
        want = BOT_METHODS.filter(function(m){ return m.id === pickId; })[0] || BOT_METHODS[0];
        var alt = botReply('method', 'steps');
        var noDataMethod = !kn.subs.length && !kn.all.ms;
        alt.head = { label: S((noDataMethod ? 'اقتراح افتراضي: ' : 'اقتراح من بياناتك: ') + want.names[0],
          (noDataMethod ? 'Default suggestion: ' : 'Suggested from your data: ') + want.id), value: null, unit: null };
        for(var stp0 = 0; stp0 < want.steps.length; stp0++) alt.steps.push(S(want.steps[stp0][0], want.steps[stp0][1]));
        alt.note = S(noDataMethod ? 'ده اقتراح افتراضي، لسه مفيش بيانات أحسب منها. اختار طريقة تانية لو حابب.'
                                  : 'ده اقتراح على حسب بياناتك، مش الطريقة الوحيدة. اختار طريقة تانية لو حابب.',
          noDataMethod ? 'A default suggestion; there is no data yet to derive one from.'
                       : 'A suggestion from your data, not the only method. Pick another if you like.');
        var altIds = ['pomodoro', 'recall', 'spaced', 'feynman'];
        for(var ai3 = 0; ai3 < altIds.length; ai3++){
          if(altIds[ai3] === want.id) continue;
          var am = BOT_METHODS.filter(function(m){ return m.id === altIds[ai3]; })[0];
          if(am) alt.chips.push({ t: S(am.names[0], am.id), op: 'ask', q: 'طريقة ' + am.names[0] });
        }
        if(kn.subs.length) alt.chips.push({ t: S('ابدأ جلسة', 'Start a session'), op: 'start', sid: kn.subs[0].id });
        else alt.chips.push({ t: S('ضيف مادة', 'Add a subject'), op: 'subjects' });
        alt.slots = { period: per.kind, subject: null, method: want.id };
        return alt;
      }
      r = botReply('method', 'steps');
      r.head = { label: S(want.names[0], want.id), value: null, unit: null };
      for(var stp = 0; stp < want.steps.length; stp++) r.steps.push(S(want.steps[stp][0], want.steps[stp][1]));
      var tie;
      if(want.tie === 'session'){
        var med = botMedianSession(kn);
        tie = med > 0 ? S('وسيط جلستك ' + dur2(med, false) + '، فخليها ' + Math.round(med / 60000) + ' + راحة ' + Math.max(5, Math.round((kn.restPerHour || 5 * 60000) / 60000)) + ' د.',
          'Your median session is ' + dur2(med, true) + ', so keep it at ' + Math.round(med / 60000) + ' plus ' + Math.max(5, Math.round((kn.restPerHour || 5 * 60000) / 60000)) + ' minutes of rest.')
          : S('لسه مفيش جلسات أحسب منها وسيط، فابدأ بـ 25 دقيقة (افتراضي) + راحة 5 د.',
          'No sessions yet for a median, so start with 25 minutes (default) plus 5 minutes of rest.');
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
      // F3: the spaced method names the real queue when there is one;
      // empty queue, the answer is byte-identical to what it always was.
      if(want.id === 'spaced'){
        var rq = bReviewQueue(st, now);
        if(rq.length) tie = S(tie.ar + ' وعندك ' + rq.length + ' مراجعة مستحقة النهاردة، أولها «' +
            rq[0].lesson.title + '».',
          tie.en + ' You have ' + rq.length + ' review(s) due today.');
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
    var cnt = sub ? ((cur.study.startedSubjCount && cur.study.startedSubjCount[sub.id]) || 0) : cur.study.startedCount;
    var headLabel = S(sub ? per.label : per.label, sub ? per.labelEn : per.labelEn);
    r.head = { label: headLabel, value: S(dur2(ms, false), dur2(ms, true)), unit: sub ? SR(sub.name) : null };
    if(ms > 0){
      r.lines.push({ k: S('الجلسات', 'Sessions'), v: S(ses2(cnt, false), ses2(cnt, true)) });
      // S2.4: the average divides clipped minutes by sessions overlapping the
      // window — the same definition as the avg branch.
      var ovCnt = sub ? (cur.study.subjCount[sub.id] || 0) : cur.study.count;
      var avgSes = ovCnt > 0 ? Math.round(ms / ovCnt) : 0;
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
    r.slots = { period: per.kind + (per.offset ? ':' + per.offset : ''), subject: sub ? sub.id : null, inherited: inherited, n: per.n || null, from: per.from, to: per.to, label: per.label, labelEn: per.labelEn };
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
    'honest': 'new', 'clarify': 'new', 'median': 'new',
    // v24.6.8: the new engine answers these, and the map did not say so, so its
    // reply was discarded and the legacy engine answered «مش فاهم السؤال ده».
    'longest': 'new', 'worst-day': 'new', 'avg': 'new', 'trend': 'new', 'daypart': 'new',
    'start-hour': 'new', 'weekday': 'new', 'regular': 'new', 'rank': 'new', 'gaps': 'new',
    'count': 'new', 'goal-subject': 'new', 'projection': 'new', 'streak-break': 'new',
    // F2: lesson progress is the new engine's, like the refusal it replaces.
    'lessons-progress': 'new', 'lessons-remaining': 'new', 'lessons-summary': 'new',
    // F3: the review queue and next-review answers are the new engine's.
    'reviews-today': 'new', 'review-next': 'new', 'reviews-tomorrow': 'new',
    'longest-break': 'new', 'shortest': 'new',
    // F1: exam countdown/plan answers are the new engine's, like the
    // refusal they replace.
    'exam-next': 'new', 'exam-countdown': 'new', 'exam-plan': 'new', 'exams-none': 'new'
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
    if(intent === 'total' && slots && (slots.period === 'month' || slots.period === 'range' || slots.period === 'last2m')) return 'total:date';
    // AS-1: an elliptical follow-up («واللي فات؟») is answered by the new
    // engine, which computed the previous window; routing it to legacy
    // re-inherited the same period and the answer never advanced.
    if((intent === 'total' || intent === 'subject-total' || intent === 'top-subject' || intent === 'least-subject') && slots && slots.ellip) return 'total:date';
    // AS-3/AS-10: sum/exclusion/compound answers are the new engine's.
    if(intent === 'total' && slots && slots.compound) return 'total:date';
    return intent;
  }
  function botOwnerOf(key){ return (key && BOT_OWNER[key]) || 'legacy'; }
  function botWindowFor(slots, st, now){
    if(!slots || !slots.period) return null;
    var kind = slots.period, off = slots.offset || 0;
    // A11/A22: an exact named window rides in the slots; reconstructing it
    // from kind+offset turned «أكتوبر 2026» into the current month.
    if(slots.from && slots.to && kind !== 'all'){
      var exLab = slots.label || (kind === 'month'
        ? B_MONTHS[new Date(slots.from).getMonth()] + ' ' + new Date(slots.from).getFullYear()
        : deps.fmtDayShort(slots.from));
      return { kind: kind, offset: off, n: slots.n || null, from: slots.from, to: slots.to,
        pFrom: slots.pFrom || null, pTo: slots.pTo || null,
        label: exLab, labelEn: slots.labelEn || exLab, basis: slots.basis || exLab };
    }
    if(kind === 'day' || kind === 'week' || kind === 'month' || kind === 'all'){
      var r = deps.rangeOf(kind, st, now, off);
      return { kind: kind, offset: off, from: r.from, to: r.to, pFrom: r.pFrom, pTo: r.pTo,
        label: r.label, labelEn: botPeriodEn(kind, off, r, now), basis: r.label };
    }
    if(kind === 'lastN' && slots.n){
      var from = deps.addDays(deps.midnight(now), -(slots.n - 1));
      return { kind: 'lastN', n: slots.n, offset: 0, from: from, to: deps.addDays(deps.midnight(now), 1),
        pFrom: deps.addDays(from, -slots.n), pTo: from,
        label: 'آخر ' + deps.dayCount(slots.n), labelEn: 'the last ' + slots.n + ' days', basis: 'آخر ' + deps.dayCount(slots.n) };
    }
    if((kind === 'date' || kind === 'range' || kind === 'last2m') && slots.from && slots.to){
      return { kind: kind, offset: off, from: slots.from, to: slots.to, pFrom: null, pTo: null,
        label: slots.label || deps.fmtDayShort(slots.from), labelEn: slots.labelEn || enDate(slots.from),
        basis: slots.label || deps.fmtDayShort(slots.from) };
    }
    return null;
  }
  function botAnswer(raw, st, now, ctx, opts){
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
    // S2.2/S2.5: slots always carry subject (null clears context) and offset,
    // and provenance is built only when a caller asks for it.
    if(!r.slots) r.slots = {};
    // legacy branches wrote 'month:-1' as one string; slots are kind + offset
    if(typeof r.slots.period === 'string' && r.slots.period.indexOf(':') > -1){
      var pp2 = r.slots.period.split(':');
      r.slots.period = pp2[0];
      if(r.slots.offset === undefined) r.slots.offset = parseInt(pp2[1], 10) || 0;
    }
    if(!r._names || !r._names.length)
      r._names = (st.subjects || []).map(function(x){ return x.name; });
    if(r.slots.subject === undefined) r.slots.subject = null;
    if(r.slots.offset === undefined) r.slots.offset = 0;
    if(opts && opts.prov){ try{ r.prov = bProvList(r, st, now, kn); }catch(e){ r.prov = []; } }
    return r;
  }

  // ---- rendering: three shapes, one data path ----------------------------
  function botHtml(r, en){
    var H = [];
    function t(x){
      if(!x) return '';
      var v = en ? x.en : x.ar;
      if(x.raw) return '<span data-raw>' + deps.esc(v) + '</span>';
      return botMarkNames(v, r._names || []);
    }
    if(r.shape === 'stat' && r.head){
      H.push('<div class="bStat"><div class="bK">' + t(r.head.label) + '</div>' +
        (r.head.value ? '<div class="bV">' + t(r.head.value) + '</div>' : '') +
        (r.head.unit ? '<div class="bU">' + t(r.head.unit) + '</div>' : '') + '</div>');
    }else if(r.head){
      // A17: a list/steps head carries its value too — dropping it lost
      // the subject name in «اكتر مادة» from the HTML while plain kept it.
      H.push('<div class="bK">' + t(r.head.label) + '</div>' +
        (r.head.value ? '<div class="bV">' + t(r.head.value) + '</div>' : '') +
        (r.head.unit ? '<div class="bU">' + t(r.head.unit) + '</div>' : ''));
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

  // ---- the corpus fixtures and cases (count stated at BOT_CORPUS) --------
  function botFxInner(kind, now){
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
    // S2.5 fixtures: archived subject, subjects without sessions, a
    // midnight-crossing session, exact ties, numbered subjects, dated
    // history for date parsing, and a broken streak.
    if(kind === 'F5'){
      var A9 = { id: 'q9', name: 'تاريخ', color: '#999999', goal: null, weeklyGoal: null, archived: true };
      return { v: 2, subjects: [S1, A9], active: null, breaks: [],
        sessions: [rec('h2', 'q9', [1, 10, 90]), rec('h1', 'q1', [0, 9, 60])] };
    }
    if(kind === 'F6') return { v: 2, subjects: [S1, S2], sessions: [], breaks: [], active: null };
    if(kind === 'F7') return { v: 2, subjects: [S1], active: null, breaks: [],
      sessions: [rec('m1', 'q1', [1, 23, 120]), rec('m2', 'q1', [0, 9, 30])] };
    if(kind === 'F8') return { v: 2, subjects: [S1, S2], active: null, breaks: [],
      sessions: [rec('t1', 'q1', [0, 9, 60]), rec('t2', 'q2', [0, 14, 60])] };
    if(kind === 'F9'){
      var P1 = { id: 'p1', name: 'فيزياء 1', color: '#7FB3E8', goal: 60, weeklyGoal: 300, archived: false };
      var P2 = { id: 'p2', name: 'فيزياء 2', color: '#8FD6A8', goal: 45, weeklyGoal: 200, archived: false };
      return { v: 2, subjects: [P1, P2], active: null, breaks: [],
        sessions: [rec('n1', 'p1', [0, 9, 60]), rec('n2', 'p2', [0, 11, 30])] };
    }
    if(kind === 'F10'){
      var abs = function(y, mo, dd, h, mins){ var st0 = new Date(y, mo - 1, dd, h).getTime();
        return { id: 'x' + y + mo + dd, sid: 'q1', s: st0, e: st0 + mins * 60000, note: null, act: null }; };
      return { v: 2, subjects: [S1, S2], active: null, breaks: [],
        sessions: [abs(2024, 2, 29, 10, 50), abs(2025, 12, 30, 10, 60), abs(2026, 1, 2, 10, 30),
                   abs(2026, 10, 15, 10, 70), abs(2026, 11, 10, 10, 40)] };
    }
    // F2: lessons — progress, remaining (capped), all-done, none, archived.
    if(kind === 'F12'){
      var A9b = { id: 'q9', name: 'تاريخ', color: '#999999', goal: null, weeklyGoal: null, archived: true };
      var les = function(id, sid, title, status, ord){
        return { id: id, sid: sid, title: title, status: status, ord: ord,
          createdAt: t0, upd: t0, doneAt: status === 'done' ? t0 : null };
      };
      return { v: 4, subjects: [S1, S2, S3, S4, A9b], active: null, breaks: [],
        sessions: [rec('a1', 'q1', [0, 16, 60], 'مراجعة'), rec('a2', 'q2', [0, 18, 40])],
        lessons: [
          les('l1', 'q1', 'الكسور', 'done', 1024), les('l2', 'q1', 'النسب', 'done', 2048),
          les('l3', 'q2', 'الحركة', 'done', 1024), les('l4', 'q2', 'القوى', 'doing', 2048),
          les('l5', 'q2', 'الطاقة', 'review', 3072),
          les('l6', 'q3', 'الذرة', 'done', 1024), les('l7', 'q3', 'الروابط', 'doing', 2048),
          les('l8', 'q3', 'الأحماض', 'todo', 3072), les('l9', 'q3', 'القواعد', 'todo', 4096),
          les('m1', 'q3', 'الأملاح', 'todo', 5120), les('m2', 'q3', 'التحليل', 'todo', 6144),
          les('m3', 'q3', 'الغازات', 'todo', 7168), les('m4', 'q3', 'العضوية', 'review', 8192),
          les('m5', 'q9', 'الحضارة', 'done', 1024), les('m6', 'q9', 'الخرائط', 'todo', 2048)
        ] };
    }
    // F3: review ladders — overdue, due today, flagged, graduated, future,
    // paused, and an archived subject's lesson that must stay out.
    if(kind === 'F13'){
      var A9c = { id: 'q9', name: 'تاريخ', color: '#999999', goal: null, weeklyGoal: null, archived: true };
      var rles = function(id, sid, title, status, ord, step, due){
        return { id: id, sid: sid, title: title, status: status, ord: ord,
          createdAt: t0, upd: t0, doneAt: status === 'done' ? t0 : null,
          revStep: step, revDue: due, revLast: step ? t0 : null };
      };
      return { v: 4, subjects: [S1, S2, S3, A9c], active: null, breaks: [],
        sessions: [rec('a1', 'q1', [0, 16, 60], 'مراجعة')],
        lessons: [
          rles('r1', 'q1', 'الاحتمالات', 'done', 1024, 0, t0),
          rles('r2', 'q2', 'الحركة', 'done', 1024, 1, deps.addDays(t0, -3)),
          rles('r3', 'q2', 'القوى', 'review', 2048, 0, null),
          rles('r4', 'q1', 'الكسور', 'done', 2048, 5, null),
          rles('r5', 'q3', 'الذرة', 'done', 1024, 2, deps.addDays(t0, 7)),
          rles('r6', 'q3', 'الروابط', 'doing', 2048, 1, deps.addDays(t0, -1)),
          rles('r7', 'q9', 'الحضارة', 'done', 1024, 0, deps.addDays(t0, -5))
        ] };
    }
    // F1: exams — a tie for nearest (physics target plan + chemistry
    // lessons plan), a weekly-derived math exam, an archived history exam
    // that stays out of «اقرب امتحان», and a past biology exam.
    if(kind === 'F14'){
      var A9d = { id: 'q9', name: 'تاريخ', color: '#999999', goal: null, weeklyGoal: null, archived: true };
      var ex = function(id, sid, inDays, title, target, planBack){
        return { id: id, sid: sid, date: deps.addDays(t0, inDays), title: title,
          targetMins: target, planStart: deps.addDays(t0, -planBack),
          createdAt: deps.addDays(t0, -planBack), upd: deps.addDays(t0, -planBack) };
      };
      var cles = function(id, title, status, ord){
        return { id: id, sid: 'q3', title: title, status: status, ord: ord,
          createdAt: t0, upd: t0, doneAt: status === 'done' ? t0 : null };
      };
      return { v: 5, subjects: [S1, S2, S3, S4, A9d], active: null, breaks: [],
        sessions: [rec('e1', 'q2', [2, 10, 60]), rec('e2', 'q1', [0, 16, 60]),
                   rec('e3', 'q2', [0, 18, 40])],
        lessons: [cles('c1', 'الذرة', 'done', 1024), cles('c2', 'الروابط', 'doing', 2048),
                  cles('c3', 'الأحماض', 'todo', 3072), cles('c4', 'القواعد', 'todo', 4096)],
        exams: [
          ex('x1', 'q2', 7, '', 600, 7),
          ex('x2', 'q3', 7, 'نص السنة', null, 7),
          ex('x3', 'q1', 20, '', null, 0),
          ex('x4', 'q9', 3, '', 300, 4),
          ex('x5', 'q4', -2, '', 120, 9)
        ] };
    }
    // AS-6: four weekdays tied at 1h, nothing on Saturday (the corpus
    // clock is a Saturday) — weekday/worst-day tie naming.
    if(kind === 'F15') return { v: 2, subjects: [S1, S2], active: null, breaks: [],
      sessions: [rec('w1', 'q1', [4, 10, 60]), rec('w2', 'q1', [3, 10, 60]),
                 rec('w3', 'q1', [2, 10, 60]), rec('w4', 'q1', [1, 10, 60])] };
    if(kind === 'F11') return { v: 2, subjects: [S1], active: null, breaks: [],
      sessions: [rec('s1', 'q1', [5, 10, 60]), rec('s2', 'q1', [4, 10, 60]), rec('s3', 'q1', [3, 10, 60])] };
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
  // Every fixture is a complete snapshot, general goals and last export
  // included: zero, on purpose. Without these fields botKnowledge fell back
  // to the device's real settings, so the corpus passed on a fresh profile
  // and failed on a device whose owner had set a goal.
  function botFx(kind, now){
    var st = botFxInner(kind, now);
    st.dayGoal = 0; st.weekGoal = 0; st.lastExport = 0;
    return st;
  }
  // S2.5/F1 + Arena A + audit26 batch 3 + LE-10: 279 cases. Every case (and every sequence turn) declares
  // intent, period (kind[:offset]) and subject (null asserts none), and the
  // exact chips as {op, sid, mins, lid?, q?}. The diagnostics runner fails a case that
  // is missing any of those fields, an unknown fixture, or any xfail.
  var BOT_CORPUS = [
    {"q": "هدف اليوم كام؟", "fx": "F1", "intent": "goal", "period": "day", "subject": null, "chips": [{"op": "goal", "sid": null, "mins": null}]},
    {"q": "امتى اكتر وقت بذاكر فيه؟", "fx": "F1", "intent": "peak-hours", "period": "all", "subject": null, "chips": [], "contains": ["ساعة", "4 م", "3س 45د", "6س 20د"], "notContains": ["أحسن نافذة"]},
    {"q": "ايه اطول سلسلة ايام عندي؟", "fx": "F1", "intent": "best-streak", "period": "all", "subject": null, "chips": [], "contains": ["أطول سلسلة"], "notContains": ["جلسة"]},
    {"q": "الشهر اللي فات ذاكرت قد ايه؟", "fx": "F1", "intent": "total", "period": "month:-1", "subject": null, "chips": [], "contains": ["الشهر اللي فات"], "notContains": ["الشهر ده"]},
    {"q": "امبارح ذاكرت قد ايه؟", "fx": "F1", "intent": "total", "period": "day:-1", "subject": null, "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}], "contains": ["أمس"], "notContains": ["النهاردة"]},
    {"q": "امتحان الرياضيات بعد اسبوع، اعمل ايه؟", "fx": "F1", "intent": "plan", "period": "week", "subject": "q1", "chips": [{"op": "target", "sid": "q1", "mins": 60}, {"op": "stats", "sid": null, "mins": null}], "contains": ["رياضيات", "لكل يوم", "هدف رياضيات الأسبوعي"]},
    {"q": "نسيت اذاكر خالص", "fx": "F1", "intent": "motivate", "period": "day", "subject": null, "chips": [{"op": "target", "sid": "q1", "mins": 10}], "contains": ["10 دقايق"]},
    {"q": "اقترح خطة", "fx": "F1", "intent": "plan", "period": "day", "subject": null, "chips": [{"op": "target", "sid": null, "mins": 45}, {"op": "stats", "sid": null, "mins": null}], "contains": ["راحة", "من وسيط أيامك"]},
    {"q": "ذاكرت قد ايه النهارده؟", "fx": "F1", "intent": "total", "period": "day", "subject": null, "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}], "contains": ["2س"], "notContains": ["25د"]},
    {"q": "ذاكرت قد ايه الاسبوع ده؟", "fx": "F1", "intent": "total", "period": "week", "subject": null, "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}], "contains": ["الأسبوع"], "notContains": ["4س 45د"]},
    {"q": "الأسبوع اللي فات", "fx": "F1", "intent": "total", "period": "week:-1", "subject": null, "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}], "contains": ["الأسبوع اللي فات"], "notContains": ["الأسبوع ده"]},
    {"q": "الشهر ده", "fx": "F1", "intent": "total", "period": "month", "subject": null, "chips": [], "contains": ["الشهر"], "notContains": ["4س 45د"]},
    {"q": "كل الوقت", "fx": "F1", "intent": "total", "period": "all", "subject": null, "chips": [], "contains": ["كل الوقت"], "notContains": ["8س 45د"]},
    {"q": "اخر 7 ايام", "fx": "F1", "intent": "total", "period": "lastN", "subject": null, "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}], "contains": ["آخر 7"], "notContains": ["12س 40د"]},
    {"q": "من 1/12 لـ 5/12", "fx": "F1", "intent": "total", "period": "range", "subject": null, "chips": [], "contains": ["–"]},
    {"q": "ذاكرت رياضيات امبارح؟", "fx": "F1", "intent": "subject-total", "period": "day:-1", "subject": "q1", "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}], "contains": ["رياضيات", "أمس"]},
    {"q": "فيزياء الاسبوع ده", "fx": "F1", "intent": "subject-total", "period": "week", "subject": "q2", "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}], "contains": ["فيزياء"]},
    {"q": "كيميا", "fx": "F1", "intent": "subject-total", "period": "day", "subject": "q3", "chips": [{"op": "ask", "sid": null, "mins": null, "q": "كيميا كل الوقت"}], "contains": ["كيميا"]},
    {"q": "السلسلة كام؟", "fx": "F1", "intent": "current-streak", "period": "all", "subject": null, "chips": [], "contains": ["السلسلة"]},
    {"q": "افضل يوم عندي", "fx": "F1", "intent": "best-day", "period": "all", "subject": null, "chips": [], "contains": ["أفضل يوم"]},
    {"q": "اكتر مادة ذاكرتها", "fx": "F1", "intent": "top-subject", "period": "all", "subject": "q1", "chips": [], "contains": ["رياضيات"]},
    {"q": "اقل مادة", "fx": "F1", "intent": "least-subject", "period": "all", "subject": "q3", "chips": [], "contains": ["كيميا"]},
    {"q": "امتى اخر مرة ذاكرت كيميا؟", "fx": "F1", "intent": "last-studied", "period": "all", "subject": "q3", "chips": [], "contains": ["كيميا"]},
    {"q": "نسبة الراحة عندي كام؟", "fx": "F1", "intent": "rest-ratio", "period": "day", "subject": null, "chips": [], "contains": ["راحة لكل ساعة"]},
    {"q": "هدف الاسبوع كام؟", "fx": "F1", "intent": "week-goal", "period": "week", "subject": null, "chips": [{"op": "goal", "sid": null, "mins": null}], "contains": ["هدف الأسبوع"]},
    {"q": "ايه حالة نسختي الاحتياطية؟", "fx": "F1", "intent": "backup-status", "period": "all", "subject": null, "chips": [{"op": "export", "sid": null, "mins": null}], "contains": ["نسخة"]},
    {"q": "عدد السجلات", "fx": "F1", "intent": "records", "period": "all", "subject": null, "chips": [], "contains": ["السجلات"]},
    {"q": "الانشطة بتاعتي", "fx": "F1", "intent": "tags", "period": "week", "subject": null, "chips": [], "contains": ["نشاط"]},
    {"q": "قارن الاسبوع ده باللي فات", "fx": "F1", "intent": "compare", "period": "week", "subject": null, "chips": [], "contains": ["الأسبوع"]},
    {"q": "ابدا رياضيات", "fx": "F1", "intent": "start", "period": "day", "subject": "q1", "chips": [{"op": "start", "sid": "q1", "mins": null}, {"op": "target", "sid": "q1", "mins": 25}], "contains": ["رياضيات"]},
    {"q": "وقف الجلسة", "fx": "F1", "intent": "stop", "period": "day", "subject": null, "chips": [{"op": "start", "sid": "q1", "mins": null}], "contains": ["جلسة"]},
    {"q": "عايز استراحة", "fx": "F1", "intent": "break", "period": "day", "subject": null, "chips": [{"op": "break", "sid": null, "mins": 5}], "contains": ["استراحة"]},
    {"q": "ازاي احفظ اسرع؟", "fx": "F1", "intent": "method", "period": "day", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "طريقة بومودورو"}, {"op": "ask", "sid": null, "mins": null, "q": "طريقة استدعاء"}, {"op": "ask", "sid": null, "mins": null, "q": "طريقة التكرار المتباعد"}, {"op": "ask", "sid": null, "mins": null, "q": "طريقة فاينمان"}, {"op": "start", "sid": "q1", "mins": null}], "contains": ["دقيقة"]},
    {"q": "اشرحلي طريقة فاينمان", "fx": "F1", "intent": "method", "period": "day", "subject": null, "chips": [{"op": "start", "sid": "q1", "mins": null}], "contains": ["اشرح"]},
    {"q": "ايه التكرار المتباعد؟", "fx": "F1", "intent": "method", "period": "day", "subject": null, "chips": [{"op": "start", "sid": "q1", "mins": null}], "contains": ["راجع"], "notContains": ["مستحقة النهاردة"]},
    {"q": "ازاي اركز اكتر؟", "fx": "F1", "intent": "method", "period": "day", "subject": null, "chips": [{"op": "start", "sid": "q1", "mins": null}], "contains": ["الموبايل"]},
    {"q": "طريقة بومودورو", "fx": "F1", "intent": "method", "period": "day", "subject": null, "chips": [{"op": "start", "sid": "q1", "mins": null}], "contains": ["25", "وسيط"]},
    {"q": "ازاي اذاكر للامتحان؟", "fx": "F1", "intent": "method", "period": "day", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "طريقة بومودورو"}, {"op": "ask", "sid": null, "mins": null, "q": "طريقة استدعاء"}, {"op": "ask", "sid": null, "mins": null, "q": "طريقة التكرار المتباعد"}, {"op": "ask", "sid": null, "mins": null, "q": "طريقة فاينمان"}, {"op": "start", "sid": "q1", "mins": null}], "contains": ["دقيقة"]},
    {"q": "اذاكرت كام النهارده", "fx": "F1", "intent": "total", "period": "day", "subject": null, "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}], "contains": ["2س"], "notContains": ["25د"]},
    {"q": "ذاكرت قد اية انهاردة", "fx": "F1", "intent": "total", "period": "day", "subject": null, "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}], "contains": ["النهاردة"], "notContains": ["25د"]},
    {"q": "ذكارتي", "fx": "F1", "intent": "unknown", "period": "day", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه النهارده؟"}, {"op": "ask", "sid": null, "mins": null, "q": "اقترح خطة"}]},
    {"q": "كلام غير مفهوم تماماً", "fx": "F1", "intent": "unknown", "period": "day", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه النهارده؟"}, {"op": "ask", "sid": null, "mins": null, "q": "اقترح خطة"}], "notContains": ["مساعد مذاكرتي"]},
    {"q": "ذاكرت قد ايه النهارده؟", "fx": "F2", "intent": "total", "period": "day", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "كل الوقت"}], "contains": ["مفيش مذاكرة"], "notContains": ["2س"]},
    {"q": "هدف اليوم كام؟", "fx": "F2", "intent": "goal", "period": "day", "subject": null, "chips": [{"op": "goal", "sid": null, "mins": null}]},
    {"q": "اقترح خطة", "fx": "F2", "intent": "plan", "period": "day", "subject": null, "chips": [{"op": "goal", "sid": null, "mins": null}, {"op": "stats", "sid": null, "mins": null}], "contains": ["مفيش هدف", "افتراضي"], "notContains": ["25د النهاردة", "وسيط جلستك"]},
    {"q": "السلسلة كام؟", "fx": "F2", "intent": "current-streak", "period": "all", "subject": null, "chips": [], "contains": ["السلسلة"]},
    {"q": "ذاكرت قد ايه النهارده؟", "fx": "F3", "intent": "total", "period": "day", "subject": null, "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}], "contains": ["25د"], "notContains": ["2س"]},
    {"q": "اكتر مادة", "fx": "F3", "intent": "top-subject", "period": "all", "subject": "q1", "chips": [], "contains": ["رياضيات"]},
    {"q": "اقترح خطة", "fx": "F3", "intent": "plan", "period": "day", "subject": null, "chips": [{"op": "goal", "sid": null, "mins": null}, {"op": "stats", "sid": null, "mins": null}], "contains": ["جلسة", "من بياناتك", "مفيش هدف"]},
    {"q": "ذاكرت قد ايه النهارده؟", "fx": "F4", "intent": "total", "period": "day", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "كل الوقت"}], "contains": ["مفيش مذاكرة"]},
    {"q": "ذاكرت قد ايه كل الوقت", "fx": "F4", "intent": "total", "period": "all", "subject": null, "chips": [], "contains": ["1س"], "notContains": ["12س"]},
    {"q": "السلسلة كام؟", "fx": "F4", "intent": "current-streak", "period": "all", "subject": null, "chips": [], "contains": ["السلسلة"]},
    {"q": "اقترح خطة", "fx": "F4", "intent": "plan", "period": "day", "subject": null, "chips": [{"op": "goal", "sid": null, "mins": null}, {"op": "stats", "sid": null, "mins": null}], "contains": ["طول الجلسة", "مفيش هدف"]},
    {"q": "ذاكرت قد ايه كل الوقت", "fx": "F1", "intent": "total", "period": "all", "subject": null, "chips": [], "notContains": ["2 جلسة"]},
    {"q": "عدد السجلات", "fx": "F3", "intent": "records", "period": "all", "subject": null, "chips": [], "contains": ["جلسة"]},
    {"q": "كل الوقت", "fx": "F3", "intent": "total", "period": "all", "subject": null, "chips": [], "notContains": ["جلسة واحدة"]},
    {"q": "how much did I study today?", "fx": "F1", "intent": "total", "period": "day", "subject": null, "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}], "contains": ["النهاردة"]},
    {"q": "suggest a plan", "fx": "F1", "intent": "plan", "period": "day", "subject": null, "chips": [{"op": "target", "sid": null, "mins": 45}, {"op": "stats", "sid": null, "mins": null}], "contains": ["راحة", "من وسيط أيامك"]},
    {"q": "my streak", "fx": "F1", "intent": "current-streak", "period": "all", "subject": null, "chips": [], "contains": ["السلسلة"]},
    {"q": "start math", "fx": "F1", "intent": "start", "period": "day", "subject": "q1", "chips": [{"op": "start", "sid": "q1", "mins": null}, {"op": "target", "sid": "q1", "mins": 25}], "contains": ["رياضيات"]},
    {"fx": "F1", "turns": [{"q": "ذاكرت رياضيات امبارح؟", "intent": "subject-total", "period": "day:-1", "subject": "q1", "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}]}, {"q": "وكم الاسبوع ده؟", "intent": "subject-total", "period": "week", "subject": "q1", "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}]}, {"q": "وامبارح؟", "intent": "subject-total", "period": "day:-1", "subject": "q1", "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}]}]},
    {"q": "امتحان الرياضيات امتى؟", "fx": "F1", "intent": "exams-none", "period": "all", "subject": "q1", "chips": [{"op": "exams", "sid": "q1", "mins": null}], "contains": ["لسه مسجلتش امتحان لرياضيات"], "notContains": ["مواعيد الامتحانات"]},
    {"q": "كام ساعه نمت امبارح؟", "fx": "F1", "intent": "honest", "period": "all", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "امتي اكتر وقت بذاكر فيه؟"}], "contains": ["النوم"]},
    {"q": "قريت كام صفحه النهارده؟", "fx": "F1", "intent": "honest", "period": "all", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه النهارده؟"}], "contains": ["عدد الصفحات"]},
    {"q": "درجاتي في الرياضيات؟", "fx": "F1", "intent": "honest", "period": "all", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه الشهر ده؟"}]},
    {"q": "ذاكرت قد ايه 11 ديسمبر؟", "fx": "F1", "intent": "total", "period": "date", "subject": null, "chips": [], "contains": ["ديسمبر"], "notContains": ["النهاردة"]},
    {"q": "يوم الجمعه؟", "fx": "F1", "intent": "total", "period": "date", "subject": null, "chips": [], "contains": ["الجمعة"]},
    {"q": "اقل ماده كل الوقت", "fx": "F1", "intent": "least-subject", "period": "all", "subject": "q3", "chips": [], "contains": ["أقل مادة"]},
    {"q": "افضل يوم كل الوقت", "fx": "F1", "intent": "best-day", "period": "all", "subject": null, "chips": [], "contains": ["أفضل يوم"]},
    {"q": "اطول جلسه كل الوقت", "fx": "F1", "intent": "longest", "period": "all", "subject": null, "chips": [], "contains": ["أطول جلسة"]},
    {"q": "توزيع المواد كل الوقت", "fx": "F1", "intent": "rank", "period": "all", "subject": null, "chips": [], "contains": ["رياضيات"]},
    {"q": "ايام فاضيه كل الوقت", "fx": "F1", "intent": "gaps", "period": "all", "subject": null, "chips": []},
    {"q": "انا منتظم كل الوقت؟", "fx": "F1", "intent": "regular", "period": "all", "subject": null, "chips": []},
    {"q": "ابدا رياضيات الصبح", "fx": "F1", "intent": "start", "period": "day", "subject": "q1", "chips": [{"op": "start", "sid": "q1", "mins": null}, {"op": "target", "sid": "q1", "mins": 25}], "contains": ["رياضيات"]},
    {"q": "صباح الخير", "fx": "F1", "intent": "greeting", "period": "day", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه النهارده؟"}, {"op": "ask", "sid": null, "mins": null, "q": "اقترح خطة"}], "contains": ["أهلاً"], "notContains": ["مذاكرة الصبح"]},
    {"q": "الليله ذاكرت قد ايه؟", "fx": "F1", "intent": "daypart", "period": "day", "subject": null, "chips": [], "contains": ["بالليل", "النهاردة"]},
    {"q": "ذاكرت رياضيات الصبح النهارده؟", "fx": "F1", "intent": "daypart", "period": "day", "subject": "q1", "chips": [], "contains": ["رياضيات"]},
    {"q": "امتى اخر مره ذاكرت بالليل؟", "fx": "F1", "intent": "last-studied", "period": "all", "subject": "q1", "chips": [], "notContains": ["0 يوم"]},
    {"q": "اجمالي الاسبوع ده", "fx": "F1", "intent": "total", "period": "week", "subject": null, "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}], "contains": ["الأسبوع"], "notContains": ["كل الوقت"]},
    {"q": "اول امبارح", "fx": "F1", "intent": "total", "period": "day:-2", "subject": null, "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}]},
    {"q": "الاسبوع الجاي", "fx": "F1", "intent": "honest", "period": "future", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه النهارده؟"}], "contains": ["مفيش بيانات"]},
    {"q": "بكره", "fx": "F1", "intent": "honest", "period": "future", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه النهارده؟"}], "contains": ["مفيش بيانات"]},
    {"q": "الاسبوعين اللي فاتوا", "fx": "F1", "intent": "total", "period": "lastN", "subject": null, "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}]},
    {"q": "امسح اخر جلسه", "fx": "F1", "intent": "unknown", "period": "day", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه النهارده؟"}, {"op": "ask", "sid": null, "mins": null, "q": "اقترح خطة"}], "notContains": ["أمس"]},
    {"fx": "F1", "turns": [{"q": "ذاكرت رياضيات امبارح؟", "intent": "subject-total", "period": "day:-1", "subject": "q1", "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}]}, {"q": "ذاكرت قد ايه النهارده؟", "intent": "total", "period": "day", "subject": null, "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}]}]},
    {"q": "قارن بين رياضيات وفيزياء", "fx": "F1", "intent": "compare", "period": "all", "subject": "q1", "chips": [], "contains": ["رياضيات", "فيزياء"]},
    {"q": "قارن رياضيات الاسبوع ده باللي فات", "fx": "F1", "intent": "compare", "period": "week", "subject": "q1", "chips": [], "contains": ["رياضيات", "الأسبوع"]},
    {"q": "امتى اكتر وقت الاسبوع ده؟", "fx": "F1", "intent": "peak-hours", "period": "week", "subject": null, "chips": [], "contains": ["الأسبوع ده"]},
    {"q": "هدف الاسبوع اللي فات", "fx": "F1", "intent": "week-goal", "period": "week:-1", "subject": null, "chips": [], "contains": ["مفيش سجل"]},
    {"q": "نسبه الراحه", "fx": "F1", "intent": "rest-ratio", "period": "day", "subject": null, "chips": [], "contains": ["النهاردة"]},
    {"q": "عايز ارتاح", "fx": "F1", "intent": "break", "period": "day", "subject": null, "chips": [{"op": "break", "sid": null, "mins": 5}], "contains": ["استراحة"]},
    {"q": "اشرحلي", "fx": "F1", "intent": "method", "period": "day", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "طريقة بومودورو"}, {"op": "ask", "sid": null, "mins": null, "q": "طريقة استدعاء"}, {"op": "ask", "sid": null, "mins": null, "q": "طريقة التكرار المتباعد"}, {"op": "ask", "sid": null, "mins": null, "q": "طريقة فاينمان"}, {"op": "start", "sid": "q1", "mins": null}], "contains": ["دقيقة"]},
    {"q": "شجعني", "fx": "F1", "intent": "motivate", "period": "day", "subject": null, "chips": [{"op": "target", "sid": "q1", "mins": 10}], "contains": ["10 دقايق"]},
    {"q": "مش عايز ابدا رياضيات", "fx": "F1", "intent": "start", "period": "day", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ابدا"}], "contains": ["مش هبدأ"], "notContains": ["هبدأ · رياضيات"]},
    {"q": "لا تبدا رياضيات", "fx": "F1", "intent": "start", "period": "day", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ابدا"}], "contains": ["مش هبدأ"]},
    {"q": "ابدا كيميا", "fx": "F1", "intent": "start", "period": "day", "subject": "q3", "chips": [{"op": "start", "sid": "q3", "mins": null}, {"op": "target", "sid": "q3", "mins": 25}], "contains": ["كيميا"]},
    {"q": "اقترح خطه لبكره", "fx": "F1", "intent": "plan", "period": "day", "subject": null, "chips": [{"op": "target", "sid": null, "mins": 45}, {"op": "stats", "sid": null, "mins": null}], "contains": ["فاضل 1 يوم"]},
    {"q": "امتحان الرياضيات بكره، اعمل ايه؟", "fx": "F1", "intent": "plan", "period": "day", "subject": "q1", "chips": [{"op": "target", "sid": "q1", "mins": 60}, {"op": "stats", "sid": null, "mins": null}], "contains": ["فاضل 1 يوم", "رياضيات"]},
    {"q": "ذاكرت قد ايه بكره؟", "fx": "F1", "intent": "honest", "period": "future", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه النهارده؟"}], "contains": ["بكره"]},
    {"q": "كسرت السلسله امتى؟", "fx": "F1", "intent": "streak-break", "period": "all", "subject": null, "chips": [], "contains": ["السلسلة"]},
    {"q": "امتى افضل يوم؟", "fx": "F1", "intent": "best-day", "period": "all", "subject": null, "chips": [], "contains": ["أفضل يوم"]},
    {"q": "ذاكرت درس الرياضيات قد ايه النهارده؟", "fx": "F1", "intent": "subject-total", "period": "day", "subject": "q1", "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}]},
    {"q": "فهمت الدرس، ذاكرت قد ايه؟", "fx": "F1", "intent": "total", "period": "day", "subject": null, "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}]},
    {"q": "ذاكرت رياضيات قد ايه عشان الدرجات؟", "fx": "F1", "intent": "subject-total", "period": "day", "subject": "q1", "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}]},
    {"q": "ازاي انام كويس قبل الامتحان؟", "fx": "F1", "intent": "method", "period": "day", "subject": null, "chips": [{"op": "start", "sid": "q1", "mins": null}]},
    {"q": "ذاكرت كيميا قد ايه النهارده؟", "fx": "F1", "intent": "subject-total", "period": "day", "subject": "q3", "chips": [{"op": "ask", "sid": null, "mins": null, "q": "كيميا كل الوقت"}]},
    {"q": "ابدا", "fx": "F1", "intent": "ambiguous", "period": "day", "subject": null, "chips": [{"op": "start", "sid": "q1", "mins": null}, {"op": "start", "sid": "q2", "mins": null}, {"op": "start", "sid": "q4", "mins": null}, {"op": "start", "sid": "q3", "mins": null}]},
    {"q": "استراحه 20 دقيقه", "fx": "F1", "intent": "break", "period": "day", "subject": null, "chips": [{"op": "break", "sid": null, "mins": 20}], "contains": ["20 د"]},
    {"q": "ابدا استراحه", "fx": "F1", "intent": "break", "period": "day", "subject": null, "chips": [{"op": "break", "sid": null, "mins": 5}]},
    {"q": "متوسط جلسه كام؟", "fx": "F1", "intent": "avg", "period": "all", "subject": null, "chips": [], "contains": ["متوسط الجلسة"]},
    {"q": "اسوا يوم", "fx": "F1", "intent": "worst-day", "period": "all", "subject": null, "chips": []},
    {"q": "بتبدا مذاكرتي الساعه كام؟", "fx": "F1", "intent": "start-hour", "period": "all", "subject": null, "chips": []},
    {"q": "امتحان الرياضيات بعد اسبوعين، اعمل ايه؟", "fx": "F1", "intent": "plan", "period": "lastN", "subject": "q1", "chips": [{"op": "target", "sid": "q1", "mins": 60}, {"op": "stats", "sid": null, "mins": null}], "contains": ["فاضل 14 يوم"]},
    {"q": "امتحان فيزياء بعد شهرين، اعمل ايه؟", "fx": "F1", "intent": "plan", "period": "month", "subject": "q2", "chips": [{"op": "target", "sid": "q2", "mins": 45}, {"op": "stats", "sid": null, "mins": null}], "contains": ["فاضل 60 يوم"]},
    {"q": "اطول جلسه في رياضيات", "fx": "F1", "intent": "longest", "period": "all", "subject": "q1", "chips": []},
    {"q": "ايه ترند المذاكرة؟", "fx": "F1", "intent": "trend", "period": "lastN", "subject": null, "chips": []},
    {"q": "كام مره ذاكرت النهارده؟", "fx": "F1", "intent": "count", "period": "day", "subject": null, "chips": []},
    {"q": "ايه اكتر ماده ذاكرتها الشهر اللي فات؟", "fx": "F10", "intent": "top-subject", "period": "month:-1", "subject": "q1", "chips": [], "contains": ["رياضيات", "40د"], "notContains": ["الشهر ده"]},
    {"q": "اكتر ماده الاسبوع اللي فات", "fx": "F1", "intent": "top-subject", "period": "week:-1", "subject": "q1", "chips": [], "contains": ["رياضيات", "الأسبوع اللي فات"]},
    {"q": "افضل يوم الاسبوع اللي فات", "fx": "F1", "intent": "best-day", "period": "week:-1", "subject": null, "chips": [], "contains": ["أفضل يوم", "16 ديسمبر"], "notContains": ["الأحد · 0د"]},
    {"q": "من 28/12/2025 لـ3/1/2026", "fx": "F10", "intent": "total", "period": "range", "subject": null, "chips": [], "contains": ["1س 30د", "2025", "2026"]},
    {"q": "من 28/12 لـ3/1", "fx": "F10", "intent": "total", "period": "range", "subject": null, "chips": [], "contains": ["1س 30د", "28 ديسمبر 2025"]},
    {"q": "من 31/2 لـ5/3", "fx": "F1", "intent": "clarify", "period": "clarify", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه النهارده؟"}], "contains": ["مش موجود"]},
    {"q": "من 1/13 لـ5/13", "fx": "F1", "intent": "clarify", "period": "clarify", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه النهارده؟"}], "contains": ["مش موجود"]},
    {"q": "31/2", "fx": "F1", "intent": "clarify", "period": "clarify", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه النهارده؟"}], "contains": ["مش موجود"]},
    {"q": "29/2/2026", "fx": "F1", "intent": "clarify", "period": "clarify", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه النهارده؟"}], "contains": ["مش موجود"]},
    {"q": "29/2/2024", "fx": "F10", "intent": "total", "period": "date", "subject": null, "chips": [], "contains": ["50د", "2024"]},
    {"q": "اكتوبر 2026", "fx": "F10", "intent": "total", "period": "month", "subject": null, "chips": [], "contains": ["1س 10د", "اكتوبر 2026"]},
    {"q": "الشهرين اللي فاتوا", "fx": "F10", "intent": "total", "period": "last2m:-1", "subject": null, "chips": [], "contains": ["1س 50د", "الشهرين اللي فاتوا"]},
    {"q": "اخر 0 يوم", "fx": "F1", "intent": "clarify", "period": "clarify", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "اخر 7 ايام"}, {"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه النهارده؟"}], "contains": ["مش فترة"]},
    {"q": "وسيط الجلسات كام؟", "fx": "F1", "intent": "median", "period": "all", "subject": null, "chips": [], "contains": ["وسيط الجلسة", "45د"]},
    {"q": "ازاي انام كويس قبل الامتحان؟", "fx": "F1", "intent": "method", "period": "day", "subject": null, "chips": [{"op": "start", "sid": "q1", "mins": null}], "contains": ["نام 7-8 ساعات"]},
    {"q": "ازاي انام كويس؟", "fx": "F1", "intent": "method", "period": "day", "subject": null, "chips": [{"op": "start", "sid": "q1", "mins": null}], "contains": ["نام 7-8 ساعات"]},
    {"q": "عايز انام كويس", "fx": "F1", "intent": "method", "period": "day", "subject": null, "chips": [{"op": "start", "sid": "q1", "mins": null}], "contains": ["نام 7-8 ساعات"]},
    {"q": "كام ساعه نمت امبارح؟", "fx": "F1", "intent": "honest", "period": "all", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "امتي اكتر وقت بذاكر فيه؟"}], "contains": ["النوم"], "notContains": ["نام 7-8"]},
    {"q": "ذاكرت فيزياء 1 قد ايه؟", "fx": "F9", "intent": "subject-total", "period": "day", "subject": "p1", "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}], "contains": ["فيزياء 1", "1س"]},
    {"q": "ابدا فيزياء 1", "fx": "F9", "intent": "start", "period": "day", "subject": "p1", "chips": [{"op": "start", "sid": "p1", "mins": null}, {"op": "target", "sid": "p1", "mins": 25}], "contains": ["فيزياء 1"]},
    {"q": "كام مره ذاكرت فيزياء 1؟", "fx": "F9", "intent": "count", "period": "all", "subject": "p1", "chips": [], "contains": ["فيزياء 1", "1 جلسة"]},
    {"q": "ذاكرت فيزياء قد ايه؟", "fx": "F9", "intent": "ambiguous", "period": "day", "subject": null, "chips": [{"op": "ask", "sid": "p1", "mins": null, "q": "ذاكرت فيزياء قد ايه؟"}, {"op": "ask", "sid": "p2", "mins": null, "q": "ذاكرت فيزياء قد ايه؟"}], "contains": ["تقصد أنهي مادة"]},
    {"q": "ابدا فيزياء", "fx": "F9", "intent": "ambiguous", "period": "day", "subject": null, "chips": [{"op": "start", "sid": "p1", "mins": null, "q": "ابدا فيزياء"}, {"op": "start", "sid": "p2", "mins": null, "q": "ابدا فيزياء"}], "contains": ["تقصد أنهي مادة"]},
    {"q": "توزيع المواد", "fx": "F5", "intent": "rank", "period": "all", "subject": null, "chips": [], "contains": ["تاريخ (مؤرشفة)", "1س 30د"]},
    {"q": "اكتر ماده", "fx": "F6", "intent": "top-subject", "period": "all", "subject": null, "chips": [], "contains": ["لسه مفيش جلسات"], "notContains": ["مفيش مواد متسجلة"]},
    {"q": "افضل يوم في الاسبوع؟", "fx": "F6", "intent": "weekday", "period": "all", "subject": null, "chips": [], "contains": ["لسه مفيش جلسات"], "notContains": ["الأحد"]},
    {"q": "انا منتظم كل الوقت؟", "fx": "F6", "intent": "regular", "period": "all", "subject": null, "chips": [], "contains": ["لسه مفيش جلسات"], "notContains": ["0%"]},
    {"q": "ايه ترند المذاكرة؟", "fx": "F6", "intent": "trend", "period": "lastN", "subject": null, "chips": [], "contains": ["لسه مفيش جلسات"], "notContains": ["بتزيد"]},
    {"q": "طريقة بومودورو", "fx": "F6", "intent": "method", "period": "day", "subject": null, "chips": [{"op": "start", "sid": "q1", "mins": null}], "contains": ["لسه مفيش جلسات", "25 دقيقة"], "notContains": ["وسيط جلستك 0د"]},
    {"q": "ذاكرت قد ايه النهارده؟", "fx": "F7", "intent": "total", "period": "day", "subject": null, "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}], "contains": ["1س 30د", "45د"]},
    {"q": "متوسط جلسه كام النهارده؟", "fx": "F7", "intent": "avg", "period": "day", "subject": null, "chips": [], "contains": ["45د", "جلستين"]},
    {"q": "اطول جلسه النهارده", "fx": "F7", "intent": "longest", "period": "day", "subject": null, "chips": [], "contains": ["1س"]},
    {"q": "كام مره ذاكرت رياضيات النهارده؟", "fx": "F7", "intent": "count", "period": "day", "subject": "q1", "chips": [], "contains": ["1 جلسة", "1س 30د"]},
    {"q": "اكتر ماده", "fx": "F8", "intent": "top-subject", "period": "all", "subject": null, "chips": [], "contains": ["رياضيات و فيزياء"]},
    {"q": "اقل ماده", "fx": "F8", "intent": "least-subject", "period": "all", "subject": null, "chips": [], "contains": ["رياضيات و فيزياء"]},
    {"q": "امتى اكتر وقت بذاكر فيه؟", "fx": "F8", "intent": "peak-hours", "period": "all", "subject": null, "chips": [], "contains": ["9 ص و 2 م"]},
    {"q": "كسرت السلسله امتى؟", "fx": "F11", "intent": "streak-break", "period": "all", "subject": null, "chips": [], "contains": ["17 ديسمبر"], "notContains": ["19 ديسمبر"]},
    {"q": "اكبر فجوه", "fx": "F11", "intent": "gaps", "period": "all", "subject": null, "chips": [], "contains": ["أكبر فجوة", "17 ديسمبر"]},
    {"q": "ترند رياضيات", "fx": "F1", "intent": "trend", "period": "lastN", "subject": "q1", "chips": [], "contains": ["رياضيات"]},
    {"q": "ترند الاسبوع ده", "fx": "F1", "intent": "trend", "period": "week", "subject": null, "chips": [], "contains": ["الأسبوع ده"]},
    {"q": "الانشطه الاسبوع اللي فات", "fx": "F1", "intent": "tags", "period": "week:-1", "subject": null, "chips": [], "contains": ["الأسبوع اللي فات"]},
    {"q": "عدد السجلات الاسبوع ده", "fx": "F1", "intent": "records", "period": "week", "subject": null, "chips": [], "contains": ["الأسبوع ده", "3 جلسات"]},
    {"fx": "F1", "turns": [{"q": "ذاكرت رياضيات قد ايه النهارده؟", "intent": "subject-total", "period": "day", "subject": "q1", "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}]}, {"q": "ذاكرت قد ايه النهارده؟", "intent": "total", "period": "day", "subject": null, "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}]}, {"q": "و الاسبوع اللي فات؟", "intent": "total", "period": "week:-1", "subject": null, "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}]}]},
    {"q": "خلصت كام درس فيزياء؟", "fx": "F12", "intent": "lessons-progress", "period": "all", "subject": "q2", "chips": [{"op": "lessons", "sid": "q2", "mins": null}, {"op": "start", "sid": "q2", "mins": null, "lid": "l4"}], "contains": ["1/3", "القوى", "فاضل 2"]},
    {"q": "ايه اللي فاضل في كيميا؟", "fx": "F12", "intent": "lessons-remaining", "period": "all", "subject": "q3", "chips": [{"op": "lessons", "sid": "q3", "mins": null}, {"op": "start", "sid": "q3", "mins": null, "lid": "l7"}], "contains": ["الروابط", "و2 كمان", "7 من 8"]},
    {"q": "دروسي وصلت لفين؟", "fx": "F12", "intent": "lessons-summary", "period": "all", "subject": null, "chips": [{"op": "lessons", "sid": "q2", "mins": null}, {"op": "start", "sid": "q2", "mins": null, "lid": "l4"}], "contains": ["4/13", "فيزياء", "1/3", "كيميا", "1/8"], "notContains": ["تاريخ"]},
    {"q": "خلصت كام درس فيزياء؟", "fx": "F13", "intent": "lessons-progress", "period": "all", "subject": "q2", "chips": [{"op": "lessons", "sid": "q2", "mins": null}, {"op": "review", "sid": "q2", "mins": null, "lid": "r3"}], "contains": ["1/2", "القوى", "محتاج مراجعة"]},
    {"q": "خلصت كام درس أحياء؟", "fx": "F12", "intent": "lessons-progress", "period": "all", "subject": "q4", "chips": [{"op": "lessons", "sid": "q4", "mins": null}], "contains": ["لسه مضفتش دروس لأحياء"], "notContains": ["0/0"]},
    {"q": "ايه اللي فاضل في رياضيات؟", "fx": "F12", "intent": "lessons-remaining", "period": "all", "subject": "q1", "chips": [{"op": "lessons", "sid": "q1", "mins": null}], "contains": ["خلصت كل دروس رياضيات", "2/2"]},
    {"q": "خلصت كام درس فيزياء؟", "fx": "F9", "intent": "ambiguous", "period": "day", "subject": null, "chips": [{"op": "ask", "sid": "p1", "mins": null, "q": "خلصت كام درس فيزياء؟"}, {"op": "ask", "sid": "p2", "mins": null, "q": "خلصت كام درس فيزياء؟"}], "contains": ["تقصد أنهي مادة"]},
    {"q": "ذاكرت درس الرياضيات قد ايه النهارده؟", "fx": "F12", "intent": "subject-total", "period": "day", "subject": "q1", "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}], "contains": ["رياضيات"], "notContains": ["2/2"]},
    {"q": "دروسي وصلت لفين؟", "fx": "F6", "intent": "lessons-summary", "period": "all", "subject": null, "chips": [{"op": "subjects", "sid": null, "mins": null}], "contains": ["لسه مضفتش دروس لأي مادة"], "notContains": ["0/0"]},
    {"q": "عندي مراجعات ايه النهاردة؟", "fx": "F13", "intent": "reviews-today", "period": "day", "subject": null, "chips": [{"op": "review", "sid": "q2", "mins": null, "lid": "r2"}], "contains": ["الحركة", "من 3 أيام", "الاحتمالات", "القوى", "محتاج مراجعة"], "notContains": ["الحضارة", "الذرة"]},
    {"q": "عندي مراجعات ايه النهاردة؟", "fx": "F6", "intent": "reviews-today", "period": "day", "subject": null, "chips": [], "contains": ["مفيش مراجعات مستحقة النهاردة"]},
    {"q": "امتى مراجعة درس الاحتمالات؟", "fx": "F13", "intent": "review-next", "period": "all", "subject": "q1", "chips": [{"op": "review", "sid": "q1", "mins": null, "lid": "r1"}], "contains": ["الاحتمالات", "مستحقة النهاردة"]},
    {"q": "امتى مراجعة درس الكسور؟", "fx": "F13", "intent": "review-next", "period": "all", "subject": "q1", "chips": [{"op": "lessons", "sid": "q1", "mins": null}], "contains": ["الكسور", "خلصت مراجعاته"]},
    {"q": "امتى مراجعة درس الذرة؟", "fx": "F13", "intent": "review-next", "period": "all", "subject": "q3", "chips": [{"op": "lessons", "sid": "q3", "mins": null}], "contains": ["الذرة", "26 ديسمبر"], "notContains": ["مستحقة"]},
    {"q": "امتى مراجعة درس الروابط؟", "fx": "F13", "intent": "review-next", "period": "all", "subject": "q3", "chips": [{"op": "lessons", "sid": "q3", "mins": null}], "contains": ["الروابط", "واقفة"]},
    {"q": "ايه التكرار المتباعد؟", "fx": "F13", "intent": "method", "period": "day", "subject": null, "chips": [{"op": "start", "sid": "q1", "mins": null}], "contains": ["راجع", "3 مراجعة مستحقة النهاردة", "الحركة"]},
    {"q": "ايه اقرب امتحان؟", "fx": "F14", "intent": "exam-next", "period": "all", "subject": null, "chips": [{"op": "exams", "sid": null, "mins": null}], "contains": ["فيزياء", "كيميا", "فاضل 7 أيام", "2 امتحانات في نفس اليوم"], "notContains": ["تاريخ"]},
    {"q": "فاضل قد ايه على امتحان فيزياء؟", "fx": "F14", "intent": "exam-countdown", "period": "all", "subject": "q2", "chips": [{"op": "exams", "sid": "q2", "mins": null}], "contains": ["فاضل 7 أيام", "محتاج حوالي 1س 12د في اليوم", "متأخر شوية"]},
    {"q": "امتحاني امتى؟", "fx": "F6", "intent": "exams-none", "period": "all", "subject": null, "chips": [{"op": "exams", "sid": null, "mins": null}], "contains": ["لسه مسجلتش امتحانات"]},
    {"q": "امتحان كيميا بعد اسبوع اعمل ايه؟", "fx": "F14", "intent": "exam-plan", "period": "all", "subject": "q3", "chips": [{"op": "start", "sid": "q3", "mins": null}, {"op": "exams", "sid": "q3", "mins": null}], "contains": ["كيميا", "فاضل 7 أيام", "فاضل 3 دروس", "نص السنة"]},
    {"q": "درجاتي في امتحان فيزياء؟", "fx": "F14", "intent": "honest", "period": "all", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه الشهر ده؟"}], "contains": ["الدرجات"], "notContains": ["فاضل 7 أيام"]},
    {"q": "قريت كام صفحه قبل امتحان فيزياء؟", "fx": "F14", "intent": "honest", "period": "all", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه النهارده؟"}], "contains": ["عدد الصفحات"], "notContains": ["فاضل 7 أيام"]},
    {"q": "امتحان تاريخ امتى؟", "fx": "F14", "intent": "exam-countdown", "period": "all", "subject": "q9", "chips": [{"op": "exams", "sid": "q9", "mins": null}], "contains": ["تاريخ", "فاضل 3 أيام", "مؤرشفة"]},
    {"q": "امتحان رياضيات امتى؟", "fx": "F14", "intent": "exam-countdown", "period": "all", "subject": "q1", "chips": [{"op": "exams", "sid": "q1", "mins": null}], "contains": ["فاضل 20 يوم", "محتاج حوالي", "هدفك الأسبوعي"]},
    {"q": "الانشطه كل الوقت", "fx": "F1", "intent": "tags", "period": "all", "subject": null, "chips": [], "contains": ["كل الوقت", "مراجعة"]},
    {"q": "الانشطه الشهر ده", "fx": "F1", "intent": "tags", "period": "month", "subject": null, "chips": [], "contains": ["الشهر ده"]},
    {"q": "الصبح ولا بالليل فيزياء الاسبوع ده؟", "fx": "F1", "intent": "daypart", "period": "week", "subject": "q2", "chips": [], "contains": ["فيزياء", "الأسبوع ده", "40د"]},
    {"q": "متوسط مذاكرتي اليومي", "fx": "F1", "intent": "avg", "period": "all", "subject": null, "chips": [], "contains": ["1س 9د", "أيام الفترة", "11 يوم"]},
    {"q": "هدف امبارح كام؟", "fx": "F1", "intent": "goal", "period": "day:-1", "subject": null, "chips": [], "contains": ["مفيش سجل", "الهدف الحالي"]},
    {"q": "هدف رياضيات الاسبوع اللي فات", "fx": "F1", "intent": "goal-subject", "period": "week:-1", "subject": "q1", "chips": [], "contains": ["مفيش سجل"]},
    {"q": "اكتر مادة الشهر ده", "fx": "F1", "intent": "top-subject", "period": "month", "subject": "q1", "chips": [], "contains": ["رياضيات", "6س 10د"]},
    {"q": "عندي منوم، ذاكرت قد ايه النهارده؟", "fx": "F1", "intent": "total", "period": "day", "subject": null, "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}], "contains": ["2س"], "notContains": ["مش عندي بيانات"]},
    {"q": "وسيط الجلسات كام؟", "fx": "F1", "intent": "median", "period": "all", "subject": null, "chips": [], "contains": ["45د"]},
    {"q": "ذاكرت رياضيات بالليل امبارح قد ايه؟", "fx": "F7", "intent": "daypart", "period": "day:-1", "subject": "q1", "chips": [], "contains": ["2س", "الليل بيتحسب على اليوم اللي بدأ فيه"], "notContains": ["مفيش"]},
    {"q": "ذاكرت رياضيات بالليل النهارده قد ايه؟", "fx": "F7", "intent": "daypart", "period": "day", "subject": "q1", "chips": [], "contains": ["مفيش"]},
    {"q": "امتى مراجعة درس الحركة في رياضيات؟", "fx": "F12", "intent": "review-next", "period": "all", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "عندي مراجعات ايه النهاردة؟"}], "contains": ["مش لاقي درس"]},
    {"fx": "F10", "turns": [{"q": "ذاكرت أكتوبر 2026 قد ايه؟", "intent": "total", "period": "month", "subject": null, "chips": [], "contains": ["اكتوبر 2026", "1س 10د"]}, {"q": "واللي فات؟", "intent": "total", "period": "month:-1", "subject": null, "chips": [], "contains": ["سبتمبر 2026"]}]},
    {"q": "امتحان فيزياء امتى؟", "fx": "F9", "intent": "ambiguous", "period": "day", "subject": null, "chips": [{"op": "ask", "sid": "p1", "mins": null, "q": "امتحان فيزياء امتى؟"}, {"op": "ask", "sid": "p2", "mins": null, "q": "امتحان فيزياء امتى؟"}], "contains": ["تقصد أنهي مادة"]},
    // AS-1..AS-15 (v24.8.29): every acceptance question verbatim.
    {"fx": "F1", "turns": [{"q": "ذاكرت قد ايه الاسبوع ده؟", "intent": "total", "period": "week", "subject": null, "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}], "contains": ["2س"]}, {"q": "واللي فات؟", "intent": "total", "period": "week:-1", "subject": null, "chips": [], "contains": ["الأسبوع اللي فات", "7س 55د"]}]},
    {"fx": "F1", "turns": [{"q": "ذاكرت رياضيات امبارح؟", "intent": "subject-total", "period": "day:-1", "subject": "q1", "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}], "contains": ["1س 5د"]}, {"q": "والنهارده؟", "intent": "subject-total", "period": "day", "subject": "q1", "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}], "contains": ["النهاردة", "1س 20د"]}]},
    {"fx": "F1", "turns": [{"q": "اكتر مادة الشهر ده", "intent": "top-subject", "period": "month", "subject": "q1", "chips": [], "contains": ["رياضيات"]}, {"q": "واللي فات؟", "intent": "top-subject", "period": "month:-1", "subject": null, "chips": [], "contains": ["نوفمبر 2026", "مفيش مذاكرة"]}]},
    {"fx": "F1", "turns": [{"q": "هدف اليوم كام؟", "intent": "goal", "period": "day", "subject": null, "chips": [{"op": "goal", "sid": null, "mins": null}]}, {"q": "والاسبوع؟", "intent": "week-goal", "period": "week", "subject": null, "chips": [{"op": "goal", "sid": null, "mins": null}], "contains": ["هدف الأسبوع"]}]},
    {"fx": "F1", "turns": [{"q": "اكتر مادة", "intent": "top-subject", "period": "all", "subject": "q1", "chips": [], "contains": ["رياضيات"]}, {"q": "واقل مادة؟", "intent": "least-subject", "period": "all", "subject": "q3", "chips": [], "contains": ["كيميا", "1س 40د"]}]},
    {"fx": "F12", "turns": [{"q": "خلصت كام درس فيزياء؟", "intent": "lessons-progress", "period": "all", "subject": "q2", "chips": [{"op": "lessons", "sid": "q2", "mins": null}, {"op": "start", "sid": "q2", "mins": null, "lid": "l4"}], "contains": ["1/3"]}, {"q": "واللي فاضل؟", "intent": "lessons-remaining", "period": "all", "subject": "q2", "chips": [{"op": "lessons", "sid": "q2", "mins": null}, {"op": "start", "sid": "q2", "mins": null, "lid": "l4"}], "contains": ["2 من 3", "القوى"]}]},
    {"fx": "F12", "turns": [{"q": "خلصت كام درس فيزياء؟", "intent": "lessons-progress", "period": "all", "subject": "q2", "chips": [{"op": "lessons", "sid": "q2", "mins": null}, {"op": "start", "sid": "q2", "mins": null, "lid": "l4"}], "contains": ["1/3"]}, {"q": "وكيميا؟", "intent": "lessons-progress", "period": "all", "subject": "q3", "chips": [{"op": "lessons", "sid": "q3", "mins": null}, {"op": "start", "sid": "q3", "mins": null, "lid": "l7"}], "contains": ["دروس كيميا", "1/8"]}]},
    {"fx": "F14", "turns": [{"q": "امتى اقرب امتحان؟", "intent": "exam-next", "period": "all", "subject": null, "chips": [{"op": "exams", "sid": null, "mins": null}], "contains": ["فاضل 7 أيام"]}, {"q": "وفاضل قد ايه؟", "intent": "exam-next", "period": "all", "subject": null, "chips": [{"op": "exams", "sid": null, "mins": null}], "contains": ["فاضل 7 أيام"]}]},
    {"q": "اوعى تبدا رياضيات", "fx": "F1", "intent": "start", "period": "day", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ابدا"}], "contains": ["مش هبدأ حاجة"]},
    {"q": "مش عايز استراحة", "fx": "F1", "intent": "break", "period": "day", "subject": null, "chips": [], "contains": ["مفيش استراحة"]},
    {"q": "بلاش استراحة دلوقتي", "fx": "F1", "intent": "break", "period": "day", "subject": null, "chips": [], "contains": ["مفيش استراحة"]},
    {"q": "لا توقف الجلسة", "fx": "F1", "intent": "stop", "period": "day", "subject": null, "chips": [], "contains": ["مش هوقف حاجة"]},
    {"q": "متبداش رياضيات", "fx": "F1", "intent": "start", "period": "day", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ابدا"}], "contains": ["مش هبدأ حاجة"]},
    {"q": "متوقفش الجلسة", "fx": "F1", "intent": "stop", "period": "day", "subject": null, "chips": [], "contains": ["مش هوقف حاجة"]},
    {"q": "وقف رياضيات وابدأ فيزياء", "fx": "F1", "intent": "start", "period": "day", "subject": "q2", "chips": [{"op": "start", "sid": "q2", "mins": null}], "contains": ["فيزياء", "هتتوقف وتتحفظ"]},
    {"q": "ذاكرت رياضيات وفيزياء قد ايه النهارده؟", "fx": "F1", "intent": "total", "period": "day", "subject": null, "chips": [], "contains": ["2س", "رياضيات", "1س 20د", "فيزياء", "40د"]},
    {"q": "ذاكرت قد ايه من غير رياضيات النهارده؟", "fx": "F1", "intent": "total", "period": "day", "subject": null, "chips": [], "contains": ["من غير رياضيات", "40د"]},
    {"q": "كل المواد ما عدا رياضيات", "fx": "F1", "intent": "total", "period": "day", "subject": null, "chips": [], "contains": ["من غير رياضيات", "40د"]},
    {"q": "الاسبوع ده احسن من اللي فات ولا اسوا؟", "fx": "F1", "intent": "compare", "period": "week", "subject": null, "chips": [], "contains": ["الأسبوع ده", "2س", "7س 55د", "أقل بـ 5س 55د"]},
    {"q": "ذاكرت الاسبوع ده اكتر من اللي فات؟", "fx": "F1", "intent": "compare", "period": "week", "subject": null, "chips": [], "contains": ["2س", "7س 55د"]},
    {"q": "الشهر ده احسن من اللي فات؟", "fx": "F1", "intent": "compare", "period": "month", "subject": null, "chips": [], "contains": ["الشهر ده", "12س 40د", "الشهر اللي فات"]},
    {"q": "ذاكرت امبارح ولا اول امبارح اكتر؟", "fx": "F1", "intent": "compare", "period": "day:-1", "subject": null, "chips": [], "contains": ["1س 5د", "1س 10د"]},
    {"q": "متوسط مذاكرتي في اليوم كام؟", "fx": "F1", "intent": "avg", "period": "all", "subject": null, "chips": [], "contains": ["1س 9د", "11 يوم"]},
    {"q": "متوسط مذاكرتي اليومي كام؟", "fx": "F1", "intent": "avg", "period": "all", "subject": null, "chips": [], "contains": ["1س 9د", "11 يوم"]},
    {"q": "افضل يوم في الاسبوع؟", "fx": "F15", "intent": "weekday", "period": "all", "subject": null, "chips": [], "contains": ["التلات", "الأربع", "الخميس", "الجمعة", "1س"]},
    {"q": "اسوا يوم", "fx": "F15", "intent": "worst-day", "period": "all", "subject": null, "chips": [], "contains": ["15 ديسمبر", "16 ديسمبر", "17 ديسمبر", "18 ديسمبر", "متعادلين"]},
    {"q": "اكتر مادة", "fx": "F8", "intent": "top-subject", "period": "all", "subject": null, "chips": [], "contains": ["رياضيات", "فيزياء", "آخر مرة · رياضيات"]},
    {"q": "ذاكرت شهر يناير 2026 قد ايه؟", "fx": "F1", "intent": "total", "period": "month", "subject": null, "chips": [], "contains": ["يناير 2026", "0د"]},
    {"q": "من 10 ديسمبر لـ 15 ديسمبر", "fx": "F1", "intent": "total", "period": "range", "subject": null, "chips": [], "contains": ["10 ديسمبر 2026", "15 ديسمبر 2026", "5س 30د"]},
    {"q": "بين 10/12 و15/12", "fx": "F1", "intent": "total", "period": "range", "subject": null, "chips": [], "contains": ["5س 30د"]},
    {"q": "ذاكرت 20 ديسمبر 2026", "fx": "F1", "intent": "honest", "period": "future", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه النهارده؟"}], "contains": ["لسه مجاش"]},
    {"q": "يوم السبت اللي فات", "fx": "F1", "intent": "total", "period": "date", "subject": null, "chips": [], "contains": ["السبت 12 ديسمبر", "1س 10د"]},
    {"q": "شهر 12 اللي فات", "fx": "F1", "intent": "total", "period": "month", "subject": null, "chips": [], "contains": ["ديسمبر 2025", "0د"]},
    {"q": "من 15 ديسمبر لـ 10 ديسمبر", "fx": "F1", "intent": "clarify", "period": "clarify", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه النهارده؟"}], "contains": ["النطاق ده معكوس"]},
    {"q": "من يومين", "fx": "F1", "intent": "clarify", "period": "clarify", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت اول امبارح قد ايه؟"}, {"op": "ask", "sid": null, "mins": null, "q": "ذاكرت اخر 2 ايام قد ايه؟"}], "contains": ["تقصد إيه؟"]},
    {"q": "من 3 ايام", "fx": "F1", "intent": "clarify", "period": "clarify", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه في اليوم نفسه من 3 ايام؟"}, {"op": "ask", "sid": null, "mins": null, "q": "ذاكرت اخر 3 ايام قد ايه؟"}], "contains": ["تقصد إيه؟"]},
    {"q": "يوم الحد", "fx": "F1", "intent": "total", "period": "date", "subject": null, "chips": [], "contains": ["الأحد 13 ديسمبر", "50د"]},
    {"q": "2026/12/19", "fx": "F1", "intent": "total", "period": "date", "subject": null, "chips": [], "contains": ["19 ديسمبر 2026", "2س"]},
    {"q": "ذاكرت بالليل امبارح؟", "fx": "F7", "intent": "daypart", "period": "day:-1", "subject": null, "chips": [], "contains": ["2س", "الليل بيتحسب على اليوم اللي بدأ فيه"]},
    {"q": "امتى اكتر وقت بذاكر رياضيات فيه؟", "fx": "F1", "intent": "peak-hours", "period": "all", "subject": "q1", "chips": [], "contains": ["رياضيات", "4 م", "كل الوقت في رياضيات"]},
    {"q": "افضل يوم لرياضيات", "fx": "F1", "intent": "best-day", "period": "all", "subject": "q1", "chips": [], "contains": ["أفضل يوم", "رياضيات", "1س 20د"]},
    {"q": "نسبة راحة رياضيات", "fx": "F1", "intent": "rest-ratio", "period": "day", "subject": "q1", "chips": [], "contains": ["كل المواد"]},
    {"q": "عدد سجلات رياضيات", "fx": "F1", "intent": "records", "period": "all", "subject": "q1", "chips": [], "contains": ["السجلات", "رياضيات", "7 جلسات"]},
    {"q": "انشطة رياضيات الاسبوع ده", "fx": "F1", "intent": "tags", "period": "week", "subject": "q1", "chips": [], "contains": ["رياضيات", "مراجعة", "1س"]},
    {"q": "كام استراحة خدت في رياضيات؟", "fx": "F1", "intent": "count", "period": "all", "subject": "q1", "chips": [], "contains": ["كل المواد", "1 استراحة"]},
    {"q": "وسيط جلسات رياضيات كام؟", "fx": "F1", "intent": "median", "period": "all", "subject": "q1", "chips": [], "contains": ["وسيط الجلسة", "رياضيات", "1س"]},
    {"q": "درجاتي عاملة ايه في امتحان فيزياء امتى؟", "fx": "F1", "intent": "honest", "period": "all", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه الشهر ده؟"}], "contains": ["الدرجات"]},
    {"q": "امتحان فيزياء درجته كام؟", "fx": "F1", "intent": "honest", "period": "all", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه الشهر ده؟"}], "contains": ["الدرجات"]},
    {"q": "خلصت كام صفحة من دروس فيزياء؟", "fx": "F1", "intent": "honest", "period": "all", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه النهارده؟"}], "contains": ["عدد الصفحات"]},
    {"q": "عايز خطة نوم قبل الامتحان", "fx": "F1", "intent": "honest", "period": "all", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "امتي اكتر وقت بذاكر فيه؟"}], "contains": ["النوم"]},
    {"q": "نمت كام ساعة وذاكرت قد ايه؟", "fx": "F1", "intent": "total", "period": "day", "subject": null, "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}], "contains": ["2س", "النوم فمش مسجلة"]},
    {"q": "امتى هراجع درس الكسور؟", "fx": "F13", "intent": "review-next", "period": "all", "subject": "q1", "chips": [{"op": "lessons", "sid": "q1", "mins": null}], "contains": ["الكسور", "خلصت مراجعاته"]},
    {"q": "درس الكسور هراجعه امتى؟", "fx": "F13", "intent": "review-next", "period": "all", "subject": "q1", "chips": [{"op": "lessons", "sid": "q1", "mins": null}], "contains": ["الكسور"]},
    {"q": "عندي مراجعة ايه بكره؟", "fx": "F13", "intent": "reviews-tomorrow", "period": "day:1", "subject": null, "chips": [], "contains": ["مراجعات بكره", "الحركة"]},
    {"q": "مراجعات بكره ايه؟", "fx": "F13", "intent": "reviews-tomorrow", "period": "day:1", "subject": null, "chips": [], "contains": ["مراجعات بكره"]},
    {"q": "ايه الامتحانات اللي عندي؟", "fx": "F14", "intent": "exam-next", "period": "all", "subject": null, "chips": [{"op": "exams", "sid": null, "mins": null}], "contains": ["فيزياء", "كيميا", "فاضل 7 أيام"]},
    {"q": "ايه مراجعاتي؟", "fx": "F13", "intent": "reviews-today", "period": "day", "subject": null, "chips": [{"op": "review", "sid": "q2", "mins": null, "lid": "r2"}], "contains": ["مراجعات النهاردة", "الحركة"]},
    {"q": "هراجع ايه النهارده؟", "fx": "F13", "intent": "reviews-today", "period": "day", "subject": null, "chips": [{"op": "review", "sid": "q2", "mins": null, "lid": "r2"}], "contains": ["مراجعات النهاردة"]},
    {"q": "خلصت دروس ايه؟", "fx": "F12", "intent": "lessons-summary", "period": "all", "subject": null, "chips": [{"op": "subjects", "sid": null, "mins": null}], "contains": ["الدروس اللي خلصتها", "الكسور", "الحركة"]},
    {"q": "خطة لامتحان فيزياء بعد 3 ايام", "fx": "F14", "intent": "exam-plan", "period": "all", "subject": "q2", "chips": [{"op": "start", "sid": "q2", "mins": null}, {"op": "exams", "sid": "q2", "mins": null}], "contains": ["فاضل 7 أيام", "انت قلت بعد 3 أيام", "الخطة محسوبة على المسجل"]},
    {"q": "ازاي احفظ اسرع؟", "fx": "F2", "intent": "method", "period": "day", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "طريقة استدعاء"}, {"op": "ask", "sid": null, "mins": null, "q": "طريقة التكرار المتباعد"}, {"op": "ask", "sid": null, "mins": null, "q": "طريقة فاينمان"}, {"op": "subjects", "sid": null, "mins": null}], "contains": ["اقتراح افتراضي"]},
    {"q": "ابدا", "fx": "F2", "intent": "ambiguous", "period": "day", "subject": null, "chips": [{"op": "subjects", "sid": null, "mins": null}], "contains": ["ضيف مادة الأول"]},
    {"q": "سلسلتي هتتكسر امتى؟", "fx": "F1", "intent": "streak-break", "period": "all", "subject": null, "chips": [], "contains": ["السلسلة الحالية", "11 يوم", "هتتكسر لو بكره"]},
    {"q": "ذاكرت كام يوم ورا بعض؟", "fx": "F1", "intent": "current-streak", "period": "all", "subject": null, "chips": [], "contains": ["السلسلة الحالية", "11 يوم"]},
    {"q": "اطول استراحة خدتها كام؟", "fx": "F1", "intent": "longest-break", "period": "all", "subject": null, "chips": [], "contains": ["أطول استراحة", "10د"]},
    {"q": "متوسطي الشهري كام؟", "fx": "F1", "intent": "avg", "period": "all", "subject": null, "chips": [], "contains": ["متوسطك الشهري", "12س 40د"]},
    {"q": "وسيط يومي كام؟", "fx": "F1", "intent": "median", "period": "all", "subject": null, "chips": [], "contains": ["وسيط يومك", "1س 10د"]},
    {"q": "اقصر جلسة عملتها كام؟", "fx": "F1", "intent": "shortest", "period": "all", "subject": null, "chips": [], "contains": ["أقصر جلسة", "20د"]},
    {"q": "بمعدلي ده هخلص هدف رياضيات الاسبوعي؟", "fx": "F1", "intent": "projection", "period": "week", "subject": "q1", "chips": [], "contains": ["إسقاط هدف رياضيات الأسبوعي"]},
    {"q": "لو كملت بمعدلي هوصل لهدف اليوم؟", "fx": "F1", "intent": "projection", "period": "day", "subject": null, "chips": [{"op": "goal", "sid": null, "mins": null}], "contains": ["إسقاط هدف اليوم", "مفيش هدف يومي"]},
    {"q": "توزيع المواد", "fx": "F1", "intent": "rank", "period": "all", "subject": null, "chips": [], "contains": ["49%", "24%"]},
    {"q": "هدف رياضيات كام؟", "fx": "F1", "intent": "goal-subject", "period": "day", "subject": "q1", "chips": [], "contains": ["90 دقيقة", "الباقي", "10د"]},
    // Cloud A-01..A-04 (v24.8.36): every acceptance question verbatim.
    {"q": "ذاكرت قد ايه الأسبوع ده من غير رياضيات ولا فيزياء", "fx": "F1", "intent": "total", "period": "week", "subject": null, "chips": [], "contains": ["من غير رياضيات و فيزياء", "0د"]},
    {"q": "ذاكرت قد ايه الأسبوع ده من غير رياضيات وفيزياء", "fx": "F1", "intent": "total", "period": "week", "subject": null, "chips": [], "contains": ["من غير رياضيات و فيزياء", "0د"]},
    {"q": "ذاكرت قد ايه من غير تاريخ النهارده؟", "fx": "F1", "intent": "honest", "period": "day", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه النهارده؟"}], "contains": ["مفيش عندك مادة اسمها «تاريخ»"]},
    {"q": "ذاكرت تاريخ قد ايه الأسبوع ده", "fx": "F1", "intent": "honest", "period": "week", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه النهارده؟"}], "contains": ["مفيش عندك مادة اسمها «تاريخ»"], "notContains": ["2س"]},
    {"q": "ذاكرت كيمياء قد ايه النهارده؟", "fx": "F1", "intent": "subject-total", "period": "day", "subject": "q3", "chips": [{"op": "ask", "sid": null, "mins": null, "q": "كيميا كل الوقت"}], "contains": ["كيميا"]},
    {"q": "ذاكرت قد ايه من 3 ايام", "fx": "F1", "intent": "clarify", "period": "clarify", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه في اليوم نفسه من 3 ايام؟"}, {"op": "ask", "sid": null, "mins": null, "q": "ذاكرت اخر 3 ايام قد ايه؟"}], "contains": ["تقصد إيه؟"]},
    {"q": "ذاكرت قد ايه من اسبوع", "fx": "F1", "intent": "clarify", "period": "clarify", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت اخر 7 ايام قد ايه؟"}, {"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه الاسبوع اللي فات؟"}], "contains": ["تقصد إيه؟"]},
    {"q": "ذاكرت قد ايه من شهرين", "fx": "F1", "intent": "clarify", "period": "clarify", "subject": null, "chips": [{"op": "ask", "sid": null, "mins": null, "q": "ذاكرت اخر 60 ايام قد ايه؟"}, {"op": "ask", "sid": null, "mins": null, "q": "ذاكرت قد ايه الشهر اللي فات؟"}], "contains": ["تقصد إيه؟"]},
    {"fx": "F1", "turns": [{"q": "ذاكرت قد ايه امبارح", "intent": "total", "period": "day:-1", "subject": null, "chips": [{"op": "stats", "sid": null, "mins": null}, {"op": "sessions", "sid": null, "mins": null}], "contains": ["أمس", "1س 5د"]}, {"q": "واللي قبله؟", "intent": "total", "period": "day:-2", "subject": null, "chips": [], "contains": ["1س 10د"], "notContains": ["أمس · 1س 5د"]}]},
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
    windowFor: botWindowFor,
    provenance: function(r, st, now){ return bProvList(r, st, now, botKnowledge(st, now)); },
    markNames: botMarkNames,
    // U-18: the sheet wiring that used to live below moved to ui.js and needs
    // the bilingual helper, so the pure surface carries it.
    S: S,
    coverage: coverage,
    // U-19: the shell, the assistant and the cache name are three literals
    // that must be bumped together. The app checks this one against its own
    // APP_VERSION at boot and a check reads sw.js, so a mismatch cannot ship
    // quietly.
    version: 'v24.8.38',
    owner: BOT_OWNER,
    routeKey: botRouteKey,
    // LE-11: the mirrored exam plan, exposed so a diagnostic can lock it
    // against the app's own computation over past/today/restart fixtures.
    examPlan: function(st, e, now){
      var p = bExamPlan(st, e, now);
      return { kind: p.kind, status: p.status, daysLeft: p.daysLeft,
        studiedMins: p.studiedMins, remainingMins: p.remainingMins,
        perDayMins: p.perDayMins, remainingLessons: p.remainingLessons,
        perDayLessons: p.perDayLessons, line: bExamPlanLine(p) };
    },
    knowledgeBuilds: function(){ return knBuilds; }
  };
};
