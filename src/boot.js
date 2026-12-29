// Offline bootstrap: load src/main.js and show a visible error if it cannot load.
(function () {
  function fail() {
    try {
      var el = document.getElementById('console');
      if (el) {
        el.textContent =
          '[-] Failed to load the ElNino chain.\n' +
          '[-] Check your network connection, then reload the page or restart the PS5.\n';
      }
      var status = document.getElementById('status-text');
      if (status) status.textContent = 'Load failed';
      var banner = document.getElementById('restart-banner');
      if (banner) banner.hidden = false;
    } catch (ignore) {}
  }
  var script = document.createElement('script');
  script.src = 'src/main.js?v=' + Date.now();
  script.async = false;
  script.onerror = fail;
  (document.body || document.head || document.documentElement).appendChild(script);
})();
