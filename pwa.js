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
    // Only reload when this page asked for the swap; anything else would pull
    // the page out from under the user mid-session.
    if(!reloadWanted) return;
    reloadWanted = false;
    location.reload();
  });

  if(updBtn) updBtn.addEventListener('click', function(){
    reloadWanted = true;
    try{
      if(swReg && swReg.waiting){
        swReg.waiting.postMessage({ type: 'SKIP_WAITING' });
        // The message is the fast path; this is only the safety net for a
        // worker that never answers.
        setTimeout(function(){ if(reloadWanted){ reloadWanted = false; location.reload(); } }, 1500);
        return;
      }
      if(swReg && swReg.installing){
        swReg.installing.addEventListener('statechange', function(){
          if(swReg.waiting) swReg.waiting.postMessage({ type: 'SKIP_WAITING' });
        });
        setTimeout(function(){ if(reloadWanted){ reloadWanted = false; location.reload(); } }, 1800);
        return;
      }
    }catch(e){}
    location.reload();
  });

  // v15: an installed app that is resumed rather than reopened could run an old
  // build for days, because nothing ever asked the browser to look. One check
  // per resume, at most every thirty minutes.
  var lastUpdCheck = 0;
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
    }).catch(function(){});
  });
})();
