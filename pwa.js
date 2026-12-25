/* PWA: the offline shell, plus the "new version is ready" bar. Fails silently
   on file:// and in browsers that have no service worker. */
(function(){
  if(!('serviceWorker' in navigator) || location.protocol.indexOf('http') !== 0) return;
  var upd = document.getElementById('upd'), updBtn = document.getElementById('updBtn');
  var swReg = null, reloadWanted = false, updShown = false;

  // The bar belongs to a genuinely new worker that is installed behind a page
  // that is already controlled. A first-install claim, or a claim caused by
  // another tab's update, is not a reason to show it.
  function showUpd(){
    if(updShown || !upd) return;
    updShown = true;
    upd.classList.add('on');
  }

  navigator.serviceWorker.addEventListener('controllerchange', function(){
    // UI-19: reload ONLY on controllerchange when this page asked for the
    // swap. The old 1.5s safety reload could fire before activation, reload
    // under the old worker, and then controllerchange no longer reloaded —
    // the page stayed on the old build with the bar back.
    if(reloadWanted){
      reloadWanted = false;
      location.reload();
      return;
    }
    // Another tab accepted the update and claimed this one: this page is
    // now served by the new worker while running old code. Say so and offer
    // the reload instead of silently mixing releases on lazy fetches.
    if(upd){
      updShown = true;
      upd.classList.add('on');
      var lbl = upd.querySelector('span');
      if(lbl) lbl.textContent = 'التحديث اتثبت من تاب تاني — حدّث عشان تكمل بالنسخة الجديدة';
    }
  });

  if(updBtn) updBtn.addEventListener('click', function(){
    // Already claimed by another tab's update: a plain reload lands on the
    // new build; there is no waiting worker to message.
    if(swReg && !swReg.waiting && !swReg.installing){ location.reload(); return; }
    reloadWanted = true;
    updBtn.disabled = true;
    // UI-19: no timed safety reload. If activation never lands, re-enable
    // the button and say so honestly instead of reloading under the old
    // worker and pretending the update happened.
    setTimeout(function(){
      if(!reloadWanted) return;
      reloadWanted = false;
      updBtn.disabled = false;
      var lbl2 = upd ? upd.querySelector('span') : null;
      if(lbl2) lbl2.textContent = 'التحديث لسه مجهزش — جرّب تدوس حدّث تاني';
    }, 10000);
    try{
      if(swReg && swReg.waiting){
        swReg.waiting.postMessage({ type: 'SKIP_WAITING' });
        return;
      }
      if(swReg && swReg.installing){
        swReg.installing.addEventListener('statechange', function(){
          if(swReg.waiting) swReg.waiting.postMessage({ type: 'SKIP_WAITING' });
        });
        return;
      }
    }catch(e){}
    reloadWanted = false;
    updBtn.disabled = false;
    location.reload();
  });

  // v15: an installed app that is resumed rather than reopened could run an old
  // build for days, because nothing ever asked the browser to look. One check
  // per resume, at most every thirty minutes.
  var lastUpdCheck = 0;
  // UI-19: a long visible session also checks periodically (30 min), not
  // only on resume.
  setInterval(function(){
    if(document.hidden || !swReg || !swReg.update) return;
    var nowI = Date.now();
    if(nowI - lastUpdCheck < 30 * 60000) return;
    lastUpdCheck = nowI;
    try{ swReg.update().catch(function(){}); }catch(e){}
  }, 5 * 60000);
  document.addEventListener('visibilitychange', function(){
    if(document.hidden || !swReg || !swReg.update) return;
    var now = Date.now();
    if(now - lastUpdCheck < 30 * 60000) return;
    lastUpdCheck = now;
    try{ swReg.update().catch(function(){}); }catch(e){}
  });

  window.addEventListener('load', function(){
    navigator.serviceWorker.register('./sw.js', { scope: './' }).then(function(reg){
      swReg = reg;
      lastUpdCheck = Date.now();
      if(reg.waiting && navigator.serviceWorker.controller) showUpd();
      reg.addEventListener('updatefound', function(){
        var nw = reg.installing;
        if(!nw) return;
        nw.addEventListener('statechange', function(){
          if(nw.state === 'installed' && navigator.serviceWorker.controller) showUpd();
        });
      });
    }).catch(function(e){ if(window.console && console.warn) console.warn('service worker registration failed', e && e.name); });
  });
})();
