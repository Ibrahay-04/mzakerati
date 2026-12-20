/* v20: the English layer is removed. What is left is the shape the rest of the
   app already calls through: L() and raw() stay as pass-throughs, and the
   window.MZK_LANG surface the checks touch answers "Arabic, nothing to convert".
   The mzakerati.lang key is left on the device untouched and is not read. */
(function(){
  window.MZK_LANG = {
    active: function(){ return false; },
    lang: function(){ return 'ar'; },
    conv: function(t){ return t; },
    convHtml: function(h){ return h; },
    convHtmlForce: function(h){ return h; },
    convertNode: function(){},
    set: function(){}
  };
})();
