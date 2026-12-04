// Sets data-mantine-color-scheme from the system setting before first paint and
// keeps it in step. It is a separate file because the CSP allows no inline script.
(function () {
  var query = window.matchMedia('(prefers-color-scheme: dark)');
  function apply() {
    document.documentElement.setAttribute('data-mantine-color-scheme', query.matches ? 'dark' : 'light');
  }
  apply();
  if (typeof query.addEventListener === 'function') query.addEventListener('change', apply);
  else query.addListener(apply);
})();
