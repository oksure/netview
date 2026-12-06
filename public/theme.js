// Applies the saved or system colour theme before first paint (CSP allows same-origin scripts only).
(function () {
  var pref = 'system';
  try { pref = localStorage.getItem('netview-theme') || 'system'; } catch (e) {}
  var dark = pref === 'dark' || (pref !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
})();
