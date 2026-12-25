/* ui.js — the screens. U-18: the assistant's sheet wiring moved here first, so
   assistant.js can keep the promise in its own header and touch no DOM.

   A factory on the pattern assistant.js proved: it takes the surface it needs
   and returns the one function the app calls. No bundler, no modules: a plain
   script that publishes one name on window. */
(function(){
  'use strict';
  window.MZK_UI_FACTORY = function(){
    // U-18: this was the sheet-wiring IIFE at the tail of assistant.js, a file
    // whose own header says it touches no DOM. It is here now, and assistant.js
    // exports only pure functions. The body is moved, not edited: everything it
    // reached for is an alias at the top.
    function wireBot(BOT, app){
      // D-10: the surface the sheet needs, with a fallback for each piece the
      // assistant may not export. A missing S threw inside setChips on the first
      // greeting; a missing markNames threw on the first chip.
      function escHtml(t){
        return String(t === null || t === undefined ? '' : t).replace(/[&<>"]/g, function(c){
          return c === '&' ? '&amp;' : (c === '<' ? '&lt;' : (c === '>' ? '&gt;' : '&quot;'));
        });
      }
      var botAnswer = BOT.answer, botHtml = BOT.html, botPlain = BOT.plain,
          botKnowledge = BOT.knowledge, botPeriod = BOT.period,
          coverage = BOT.coverage,
          S = BOT.S || function(ar){ return ar; },
          botMarkNames = BOT.markNames || escHtml;
      var load = app.load, haptic = app.haptic, startSubject = app.startSubject, subjectName = app.subjectName,
          setTarget = app.setTarget, stopAll = app.stopAll, toggleBreak = app.toggleBreak, closeSheet = app.closeSheet,
          openStats = app.openStats, openSessions = app.openSessions, openSubjects = app.openSubjects,
          openGoalSheet = app.openGoalSheet, openSheet = app.openSheet, doExport = app.doExport,
          openLessons = app.openLessons, startReview = app.startReview,
          openExams = app.openExams;   // F3/F1
      // the moved body reaches for deps.* in several places; the aliases above
      // are the same functions, so one name covers both spellings
      var deps = app;
    var msgs = document.getElementById('botMsgs'), chips = document.getElementById('botChips'),
        inp = document.getElementById('botIn'), sh = document.getElementById('shBot'), greeted = false;
    // D-10: every node below is dereferenced on the first greeting. A sheet with
    // one id renamed threw here, inside the boot block that also publishes
    // window.APP, so the tracker and the diagnostics went down with the sheet.
    // A missing sheet now says so and leaves the rest of the app alone.
    if(!msgs || !chips || !inp || !sh){
      try{ if(deps.pushError) deps.pushError('ui', 'assistant sheet markup missing', 'wireBot'); }catch(e){}
      return false;
    }
    var ctx = { period: null, subject: null, intent: null, turns: 0 };
    // D-10: this language layer is an inactive stub. Since v20
    // window.MZK_LANG.active() always answers false, so every English literal
    // below is dead and the mzk-lang replay never fires. It is left in place and
    // marked rather than deleted in a defect round; the assistant's own copy
    // still carries both languages.
    function en(){ try{ return !!(window.MZK_LANG && window.MZK_LANG.active()); }catch(e){ return false; } }
    // v18 (I5): the transcript is a static region too. It used to be written
    // in whichever language was active at the time and then left there, so
    // switching back to Arabic left an English conversation inside an Arabic
    // sheet. Every bubble is now recorded and replayed on a language change.
    var botLog = [], botChipsLast = [];
    // UI-10: only the assistant's replies are announced (botLive); the
    // user's own bubble is not read back at them. The transcript itself is
    // not a live region any more.
    function announceBot(t){
      var live = document.getElementById('botLive');
      if(live) live.textContent = String(t || '');
    }
    function sayTextRaw(t, who){
      var d = document.createElement('div');
      d.className = 'bm ' + (who || 'bot');
      d.textContent = t;
      msgs.appendChild(d); msgs.scrollTop = msgs.scrollHeight;
      if(who !== 'me') announceBot(t);
      return d;
    }
    function sayHtmlRaw(html){
      var d = document.createElement('div');
      d.className = 'bm bot rich';
      d.innerHTML = html;
      msgs.appendChild(d); msgs.scrollTop = msgs.scrollHeight;
      announceBot(d.textContent);
      return d;
    }
    // B11: the transcript used to grow for the life of the page — every bubble
    // stayed in the DOM and in botLog, so a long conversation cost memory and a
    // re-render cost more. The last exchanges are what this sheet can use.
    var BOT_LOG_MAX = 40;
    function trimLog(){
      while(botLog.length > BOT_LOG_MAX){
        botLog.shift();
        if(msgs.firstChild) msgs.removeChild(msgs.firstChild);
      }
    }
    function sayText(t, who){ sayTextRaw(t, who); botLog.push({ kind: 'text', v: t, who: who }); trimLog(); }
    function sayLang(ar, en_, who){
      sayTextRaw(en() ? en_ : ar, who);
      botLog.push({ kind: 'lang', ar: ar, en: en_, who: who });
      trimLog();
    }
    function sayHtml(html, reply){ sayHtmlRaw(html); botLog.push({ kind: 'reply', r: reply }); trimLog(); }
    function replayBot(){
      if(!msgs) return;
      // S2.5: build the replay off-screen first; a throwing bubble falls back
      // to text and never leaves a half-cleared transcript or lost chips.
      var frag = document.createDocumentFragment();
      for(var i = 0; i < botLog.length; i++){
        var e = botLog[i], d = document.createElement('div');
        try{
          if(e.kind === 'text'){ d.className = 'bm ' + (e.who || 'bot'); d.textContent = e.v; }
          else if(e.kind === 'lang'){ d.className = 'bm ' + (e.who || 'bot'); d.textContent = en() ? e.en : e.ar; }
          else if(e.kind === 'reply' && e.r){ d.className = 'bm bot rich'; d.innerHTML = botHtml(e.r, en()); }
          else continue;
        }catch(err){
          d.className = 'bm bot';
          try{ d.textContent = (e.r && botPlain) ? botPlain(e.r, en()) : ''; }catch(e2){ d.textContent = ''; }
          try{ if(deps.pushError) deps.pushError('bot', 'replay bubble threw: ' + (err && err.message), 'replayBot'); }catch(e3){}
        }
        frag.appendChild(d);
      }
      msgs.textContent = '';
      msgs.appendChild(frag);
      msgs.scrollTop = msgs.scrollHeight;
      setChips(botChipsLast || []);
    }
    function setChips(list){
      list = list || [];
      botChipsLast = list;
      // UI-6: chips replace themselves; if focus was on a chip, it must
      // land on the first new chip (or the input), not fall out of the dialog.
      var hadChipFocus = !!(document.activeElement && chips.contains &&
        chips.contains(document.activeElement));
      chips.textContent = '';
      var names = [];
      try{ names = (deps.load().subjects || []).map(function(x){ return x.name; }); }catch(e){}
      for(var i = 0; i < list.length; i++){
        (function(c){
          if(!c || !c.t) return;
          var b = document.createElement('button');
          b.type = 'button';
          b.innerHTML = botMarkNames(en() ? c.t.en : c.t.ar, names);
          // UI-10: chips are actions, not toggles — no aria-pressed.
          b.onclick = function(){ doChip(c); };
          chips.appendChild(b);
        })(list[i]);
      }
      if(hadChipFocus){
        var firstChip = chips.querySelector ? chips.querySelector('button') : null;
        try{ (firstChip || inp).focus({ preventScroll: true }); }catch(e){}
      }
    }
    // AS-17: a chip that displaces a running session announces it —
    // «وقفت رياضيات وحفظتها» — instead of only naming the new action.
    // The announcement is proved by re-reading the store: a new record
    // means saved, no new record means the sub-15s discard.
    function displacedNote(before, recBefore){
      if(!before) return '';
      var st = deps.load();
      var recAfter = (st.sessions || []).length + (st.breaks || []).length;
      var who = before.type === 'break' ? 'الاستراحة' : deps.subjectName(st, before.sid);
      return recAfter > recBefore ? 'وقفت ' + who + ' وحفظتها. '
                                  : 'وقفت ' + who + '، بس ما اتحفظتش لأنها أقل من 15 ثانية. ';
    }
    function recCountNow(){
      var st = deps.load();
      return (st.sessions || []).length + (st.breaks || []).length;
    }
    // S2.5: a chip announces only what re-reading the store proves happened.
    function doChip(c){
      deps.haptic(8);
      if(c.op === 'ask'){ ask(c.q, c.sid); return; }
      if(c.op === 'start'){
        if(!c.sid){
          sayLang('اختار مادة الأول عشان أبدأها.', 'Pick a subject first so I can start it.');
          setChips(subjectStartChips());
          return;
        }
        var beforeStart = deps.load().active, recBeforeStart = recCountNow();
        var displacedStart = (beforeStart && !(beforeStart.type === 'study' && beforeStart.sid === c.sid)) ? beforeStart : null;
        deps.startSubject(c.sid, c.lid || null);
        var a1 = deps.load().active;
        if(a1 && a1.type === 'study' && a1.sid === c.sid && (!c.lid || a1.lid === c.lid)){
          sayLang(displacedNote(displacedStart, recBeforeStart) + 'بدأت ' + deps.subjectName(deps.load(), c.sid), 'Started ' + deps.subjectName(deps.load(), c.sid));
          setChips([{ t: S('هدف 25 د', '25m target'), op: 'target', mins: 25, sid: c.sid },
                    { t: S('إيقاف وحفظ', 'Stop & save'), op: 'stop' }]);
        }else{
          sayLang('مقدرتش أبدأ ' + deps.subjectName(deps.load(), c.sid) + ' دلوقتي. جرّب من شاشة المواد.',
                  'I could not start it just now. Try from the subjects screen.');
          setChips([{ t: S('افتح المواد', 'Open subjects'), op: 'subjects' }]);
        }
        return;
      }
      if(c.op === 'target'){
        // A18: a target chip lands only on its own subject's study session.
        // A foreign session or a running break is never silently retargeted
        // or switched away from.
        var before = deps.load().active;
        if(!c.sid){
          sayLang(before ? 'في جلسة شغالة أصلاً، والهدف ده مش مربوط بمادة. وقّفها الأول أو اختار مادة بعد ما تقفلها.'
                         : 'الهدف ده محتاج مادة. اختار مادة وأنا أبدأها بالهدف.',
                  before ? 'A session is already running and this target names no subject. Stop it first.'
                         : 'That target needs a subject. Pick one and I will start it with the target.');
          setChips(before ? [{ t: S('إيقاف وحفظ', 'Stop & save'), op: 'stop' },
                             { t: S('افتح المواد', 'Open subjects'), op: 'subjects' }]
                          : subjectStartChips(c.mins));
          return;
        }
        if(before && (before.type !== 'study' || before.sid !== c.sid)){
          sayLang(before.type === 'break' ? 'الاستراحة شغالة، فمش هحط هدف مذاكرة عليها. وقّفها الأول.'
                                          : 'في جلسة مادة تانية شغالة، فمش هنقل الهدف عليها. وقّفها الأول.',
                  before.type === 'break' ? 'A break is running; I will not put a study target on it. Stop it first.'
                                          : 'Another subject is running; I will not move the target onto it. Stop it first.');
          setChips([{ t: S('إيقاف وحفظ', 'Stop & save'), op: 'stop' },
                    { t: S('افتح المواد', 'Open subjects'), op: 'subjects' }]);
          return;
        }
        if(!before) deps.startSubject(c.sid, c.lid || null);
        var a2 = deps.load().active;
        if(!a2 || a2.type !== 'study' || a2.sid !== c.sid){
          sayLang('مقدرتش أبدأ ' + deps.subjectName(deps.load(), c.sid) + ' دلوقتي، فالهدف ما اتحطش.',
                  'I could not start that subject, so no target was set.');
          setChips([{ t: S('افتح المواد', 'Open subjects'), op: 'subjects' }]);
          return;
        }
        deps.setTarget(c.mins);
        var a3 = deps.load().active;
        if(a3 && a3.type === 'study' && a3.sid === c.sid && a3.target === c.mins)
          sayLang('الهدف: ' + c.mins + ' د', 'Target: ' + c.mins + 'm');
        else sayLang('مقدرتش أحدد الهدف دلوقتي.', 'I could not set the target just now.');
        return;
      }
      if(c.op === 'stop'){
        // A19: announce only what actually happened — nothing running, a
        // sub-15s discard, a clock shift and an over-long session are not
        // «وقفت وحفظت».
        var stBefore = deps.load(), actBefore = stBefore.active;
        if(!actBefore){
          sayLang('مفيش جلسة شغالة أوقفها.', 'Nothing is running to stop.');
          return;
        }
        var durBefore = Date.now() - actBefore.s;
        var recBefore = (stBefore.sessions || []).length + (stBefore.breaks || []).length;
        deps.stopAll();
        var stAfter = deps.load(), actAfter = stAfter.active;
        var recAfter = (stAfter.sessions || []).length + (stAfter.breaks || []).length;
        if(actAfter){
          sayLang(durBefore > 16 * 3600000 ? 'الجلسة لسه شغالة — هي أطول من 16 ساعة ومحتاجة تحدد وقت نهايتها.'
                                           : 'الجلسة لسه شغالة، ما اتقفلتش.',
                  durBefore > 16 * 3600000 ? 'Still running — over 16 hours, it needs an end time.'
                                           : 'Still running; it was not closed.');
          setChips([{ t: S('إيقاف وحفظ', 'Stop & save'), op: 'stop' }]);
        }else if(recAfter > recBefore){
          sayLang('وقفت وحفظت.', 'Stopped and saved.');
          setChips([]);
        }else{
          sayLang('وقفتها، بس ما اتحفظتش لأنها أقل من 15 ثانية.',
                  'Stopped, but not saved — it was under 15 seconds.');
          setChips([]);
        }
        return;
      }
      if(c.op === 'break'){
        var ab = deps.load().active, recBeforeBreak = recCountNow();
        if(ab && ab.type === 'break'){
          // never toggle a running break off while claiming to start one
          sayLang('الاستراحة شغالة أصلاً.', 'A break is already running.');
          setChips([{ t: S('إيقاف وحفظ', 'Stop & save'), op: 'stop' }]);
          return;
        }
        deps.toggleBreak();
        var a4 = deps.load().active;
        if(a4 && a4.type === 'break'){
          if(c.mins) deps.setTarget(c.mins);
          var a5 = deps.load().active;
          sayLang(displacedNote(ab && ab.type === 'study' ? ab : null, recBeforeBreak) +
                  'بدأت استراحة' + (c.mins && a5 && a5.target === c.mins ? ' ' + c.mins + ' د' : ''),
                  'Break started' + (c.mins && a5 && a5.target === c.mins ? ' for ' + c.mins + 'm' : ''));
          setChips([{ t: S('إيقاف وحفظ', 'Stop & save'), op: 'stop' }]);
        }else{
          sayLang('مقدرتش أبدأ الاستراحة دلوقتي.', 'I could not start the break just now.');
        }
        return;
      }
      if(c.op === 'stats'){ deps.closeSheet(); deps.openStats(); return; }
      if(c.op === 'sessions'){ deps.closeSheet(); deps.openSessions(); return; }
      if(c.op === 'subjects'){ deps.closeSheet(); deps.openSubjects(); return; }
      if(c.op === 'review'){
        // F3: start the review session; announce only what re-reading the
        // store proves — a running timer on that lesson, marked as review.
        var beforeRev = deps.load().active, recBeforeRev = recCountNow();
        if(startReview && c.sid && c.lid) startReview(c.sid, c.lid);
        var a6 = deps.load().active;
        if(a6 && a6.type === 'study' && a6.sid === c.sid && a6.lid === c.lid && a6.rev === 1){
          sayLang(displacedNote(beforeRev && !(beforeRev.type === 'study' && beforeRev.sid === c.sid && beforeRev.lid === c.lid) ? beforeRev : null, recBeforeRev) +
                  'بدأت مراجعة ' + deps.subjectName(deps.load(), c.sid),
                  'Started the review for ' + deps.subjectName(deps.load(), c.sid));
          setChips([{ t: S('إيقاف وحفظ', 'Stop & save'), op: 'stop' }]);
        }else{
          sayLang('مقدرتش أبدأ المراجعة دلوقتي. جرّب من مراجعات النهاردة في الشاشة الرئيسية.',
                  'I could not start the review just now.');
          setChips([{ t: S('افتح المواد', 'Open subjects'), op: 'subjects' }]);
        }
        return;
      }
      if(c.op === 'lessons'){
        // F2: open the subject's lesson sheet; say so only if it opened.
        if(openLessons && c.sid){ openLessons(c.sid); return; }
        sayLang('مقدرتش أفتح الدروس دلوقتي.', 'I could not open the lessons just now.');
        return;
      }
      if(c.op === 'exams'){
        // F1: open the exams sheet (a subject's, or all); say so only if
        // the door exists — the sheet itself is the announcement.
        if(openExams){ openExams(c.sid || null); return; }
        sayLang('مقدرتش أفتح الامتحانات دلوقتي.', 'I could not open exams just now.');
        return;
      }
      if(c.op === 'goal'){ deps.openGoalSheet(); return; }
      if(c.op === 'export'){ deps.doExport(); return; }
    }
    function subjectStartChips(mins){
      var out = [], subs = [];
      try{ subs = (deps.load().subjects || []).filter(function(x){ return !x.archived; }); }catch(e){}
      for(var i = 0; i < Math.min(4, subs.length); i++){
        out.push(mins ? { t: S(subs[i].name + ' · ' + mins + ' د', subs[i].name + ' · ' + mins + 'm'), op: 'target', mins: mins, sid: subs[i].id }
                      : { t: S(subs[i].name, subs[i].name), op: 'start', sid: subs[i].id });
      }
      return out;
    }
    function ask(raw, forceSid){
      var q = String(raw || '').trim();
      if(!q) return;
      var fromInput = inp.value.trim() === q;
      sayText(q, 'me');
      var st = deps.load(), now = Date.now(), r = null;
      var askCtx = { period: ctx.period, subject: ctx.subject, intent: ctx.intent, turns: ctx.turns, forceSid: forceSid || null };
      try{ r = botAnswer(q, st, now, askCtx); }catch(e){ r = null; if(window.console && console.warn) console.warn('assistant answer failed', e && e.name); }
      if(!r){
        // the typed text stays in the box when nothing rendered
        sayLang('حصلت مشكلة صغيرة، جرّب صيغة تانية.', 'Something went wrong, try another phrasing.');
        return;
      }
      var html = '';
      try{ html = botHtml(r, en()); }
      catch(e){ html = ''; try{ deps.pushError('bot', 'the assistant renderer threw: ' + (e && e.message), 'ask'); }catch(e2){} }
      try{
        if(html) sayHtml(html, r);
        else sayText(botPlain(r, en()), 'bot');
      }catch(e){
        try{ deps.pushError('bot', 'the assistant plain renderer threw: ' + (e && e.message), 'ask'); }catch(e2){}
        sayLang('حصلت مشكلة صغيرة، جرّب صيغة تانية.', 'Something went wrong, try another phrasing.');
        return;
      }
      if(fromInput) inp.value = '';
      // S2.2: context comes from the reply's slots exactly — a null subject
      // clears it, and the period is the answered window, not a re-derivation.
      ctx.intent = r.intent;
      ctx.turns = (ctx.turns || 0) + 1;
      if(r.slots){
        ctx.subject = r.slots.subject || null;
        ctx.period = (BOT.windowFor && r.slots.period) ? BOT.windowFor(r.slots, st, now) : null;
      }else{
        ctx.subject = null; ctx.period = null;
      }
      if(r.chips && r.chips.length) setChips(r.chips);
      else setChips([]);
    }
    document.addEventListener('mzk-bot-open', function(){
      deps.openSheet(sh);
      if(!greeted){
        greeted = true;
        sayLang('اهلا! اسألني عن وقت مذاكرتك، او اطلب خطة، او قولي "ابدأ [اسم المادة]".',
                'Hi. Ask about your study time, or for a plan.');
        setChips([{ t: S('ذاكرت قد إيه النهاردة؟', 'How much did I study today?'), op: 'ask', q: 'ذاكرت قد ايه النهارده؟' },
                  { t: S('اقترح خطة', 'Suggest a plan'), op: 'ask', q: 'اقترح خطة' },
                  { t: S('ازاي أحفظ أسرع؟', 'How do I remember faster?'), op: 'ask', q: 'ازاي احفظ اسرع؟' }]);
      }
      // AS-18: the transcript and last chips survive closing the sheet, so
      // the context must survive too — a follow-up after reopening keeps
      // its period/subject/intent instead of silently starting over.
      // (First open already starts from the empty ctx above.)
    });
    document.addEventListener('mzk-lang', function(){ try{ replayBot(); }catch(e){} });
    var sendBtn = document.getElementById('botSend');
    if(sendBtn) sendBtn.addEventListener('click', function(){ ask(inp.value); });
    inp.addEventListener('keydown', function(e){ if(e.key === 'Enter'){ e.preventDefault(); ask(inp.value); } });
    // Exposed for the diagnostics corpus, and only there: app.js reads
    // answer/html/plain/knowledge/coverage from this object in its checks.
    // Nothing here is a secret, but it is not a public API either.
    window.MZK_BOT = { ask: ask, answer: botAnswer, html: botHtml, plain: botPlain, knowledge: botKnowledge, coverage: coverage };
    return true;
    }
    return { wireBot: wireBot };
  };
})();
