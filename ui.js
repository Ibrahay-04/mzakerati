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
          openGoalSheet = app.openGoalSheet, openSheet = app.openSheet, doExport = app.doExport;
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
      return;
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
    function sayTextRaw(t, who){
      var d = document.createElement('div');
      d.className = 'bm ' + (who || 'bot');
      d.textContent = t;
      msgs.appendChild(d); msgs.scrollTop = msgs.scrollHeight;
      return d;
    }
    function sayHtmlRaw(html){
      var d = document.createElement('div');
      d.className = 'bm bot rich';
      d.innerHTML = html;
      msgs.appendChild(d); msgs.scrollTop = msgs.scrollHeight;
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
      msgs.textContent = '';
      for(var i = 0; i < botLog.length; i++){
        var e = botLog[i];
        if(e.kind === 'text') sayTextRaw(e.v, e.who);
        else if(e.kind === 'lang') sayTextRaw(en() ? e.en : e.ar, e.who);
        else if(e.kind === 'reply' && e.r) sayHtmlRaw(botHtml(e.r, en()));
      }
      setChips(botChipsLast);
    }
    function setChips(list){
      botChipsLast = list || [];
      chips.textContent = '';
      for(var i = 0; i < list.length; i++){
        (function(c){
          var b = document.createElement('button');
          b.type = 'button';
          // the label may carry the user's own subject name: mark it raw so the
          // translator and the coverage check both leave it alone (v16 D-01)
          b.innerHTML = botMarkNames(en() ? c.t.en : c.t.ar, (deps.load().subjects || []).map(function(x){ return x.name; }));
          b.onclick = function(){ doChip(c); };
          chips.appendChild(b);
        })(list[i]);
      }
    }
    function doChip(c){
      deps.haptic(8);
      var st = deps.load();
      if(c.op === 'ask'){ ask(c.q); return; }
      if(c.op === 'start'){
        if(c.sid) deps.startSubject(c.sid);
        sayLang('بدأت ' + (c.sid ? deps.subjectName(deps.load(), c.sid) : ''), 'Started ' + (c.sid ? deps.subjectName(deps.load(), c.sid) : ''));
        setChips([{ t: S('هدف 25 د', '25m target'), op: 'target', mins: 25, sid: c.sid },
                  { t: S('إيقاف وحفظ', 'Stop & save'), op: 'stop' }]);
        return;
      }
      if(c.op === 'target'){
        if(c.sid && !deps.load().active) deps.startSubject(c.sid);
        deps.setTarget(c.mins);
        sayLang('الهدف: ' + c.mins + ' د', 'Target: ' + c.mins + 'm');
        return;
      }
      if(c.op === 'stop'){ deps.stopAll(); return; }
      if(c.op === 'break'){ deps.toggleBreak(); return; }
      if(c.op === 'stats'){ deps.closeSheet(); deps.openStats(); return; }
      if(c.op === 'sessions'){ deps.closeSheet(); deps.openSessions(); return; }
      if(c.op === 'subjects'){ deps.closeSheet(); deps.openSubjects(); return; }
      if(c.op === 'goal'){ deps.openGoalSheet(); return; }
      if(c.op === 'export'){ deps.doExport(); return; }
    }
    function ask(raw){
      var q = String(raw || '').trim();
      if(!q) return;
      sayText(q, 'me');
      inp.value = '';
      var st = deps.load(), now = Date.now(), r = null;
      try{ r = botAnswer(q, st, now, ctx); }catch(e){ r = null; }
      if(!r){ sayLang('حصلت مشكلة صغيرة، جرّب صيغة تانية.', 'Something went wrong, try another phrasing.'); return; }
      // R2.7: a throwing renderer used to end the handler with nothing on
      // screen and the typed question gone. The reply is shown as text instead,
      // and the error is visible.
      var html = '';
      try{ html = botHtml(r, en()); }
      catch(e){ html = ''; try{ pushError('bot', 'the assistant renderer threw: ' + (e && e.message), 'ask'); }catch(e2){} }
      if(html) sayHtml(html, r);
      else sayText(botPlain(r, en()), 'bot');
      // C-05: context carries until the sheet closes (mzk-bot-open resets it).
      // ctx.turns counts the turns in this conversation; nothing expires them.
      ctx.intent = r.intent;
      ctx.turns = (ctx.turns || 0) + 1;
      if(r.slots){
        if(r.slots.subject) ctx.subject = r.slots.subject;
        var pp = null;
        try{ pp = botPeriod(q, st, now); }catch(e){}
        if(pp) ctx.period = pp;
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
      ctx.period = null; ctx.subject = null; ctx.intent = null; ctx.turns = 0;
    });
    document.addEventListener('mzk-lang', function(){ try{ replayBot(); }catch(e){} });
    var sendBtn = document.getElementById('botSend');
    if(sendBtn) sendBtn.addEventListener('click', function(){ ask(inp.value); });
    inp.addEventListener('keydown', function(e){ if(e.key === 'Enter'){ e.preventDefault(); ask(inp.value); } });
    // exposed for the diagnostics corpus, and only there
    window.MZK_BOT = { ask: ask, answer: botAnswer, html: botHtml, plain: botPlain, knowledge: botKnowledge, coverage: coverage };
    }
    return { wireBot: wireBot };
  };
})();
