// Sets data-mantine-color-scheme before first paint, and keeps it in step with
// the system setting. A stored "light" or "dark" under mantine-color-scheme-value
// pins it. This is a file of its own because the CSP allows no inline script.
(function () {
  var query = window.matchMedia('(prefers-color-scheme: dark)');
  function pinned() {
    try {
      var value = window.localStorage.getItem('mantine-color-scheme-value');
      return value === 'light' || value === 'dark' ? value : null;
    } catch (error) {
      return null;
    }
  }
  function apply() {
    document.documentElement.setAttribute('data-mantine-color-scheme', pinned() || (query.matches ? 'dark' : 'light'));
  }
  apply();
  if (typeof query.addEventListener === 'function') query.addEventListener('change', apply);
  else query.addListener(apply);
})();
