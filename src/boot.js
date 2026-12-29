// Offline bootstrap: load src/main.js, enable beacon logging, and show a
// visible error if it cannot load.
(function () {
  // Log every run to the piboi /beacon/* receiver (disable with ?probe=0).
  try {
    window.PROBE_SEND = !/[?&]probe=0\b/.test(window.location.search || '');
  } catch (ignore) {
    window.PROBE_SEND = true;
  }

  function fail() {
    try {
      if (navigator && typeof navigator.sendBeacon === 'function') {
        navigator.sendBeacon(
          '/beacon/BOOT_ERROR?rid=boot-error&seq=' + Date.now() + '&ts=' + Date.now(),
          'Failed to load src/main.js'
        );
      }
    } catch (ignore_beacon) {}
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
