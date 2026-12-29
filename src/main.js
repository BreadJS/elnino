//#region Errors
// Report errors even if src/core.js (which defines logger) failed to load.
function report_error(msg) {
  if (typeof logger !== 'undefined' && logger && logger.error) {
    logger.error(msg);
    return;
  }
  try {
    const el = document.getElementById('console');
    if (el) {
      const span = document.createElement('span');
      span.className = 'log-err';
      span.textContent = `[-] ${String(msg).replace(/\n/g, '\n[-] ')}\n`;
      el.appendChild(span);
    }
    const banner = document.getElementById('restart-banner');
    if (banner) banner.hidden = false;
    const status = document.getElementById('status-text');
    if (status) status.textContent = 'Error';
  } catch (ignore) {}
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const ts = Date.now();
      navigator.sendBeacon(
        `/beacon/LOG?rid=boot-error&seq=${ts}&ts=${ts}`,
        String(msg).replace(/\s+/g, ' ').slice(0, 1000)
      );
    }
  } catch (ignore_beacon) {}
}

window.onerror = function (message, source, line, column, error) {
  let msg = message;

  if (error && error.stack) {
    msg += `\n${error.stack}`;
  } else {
    msg += `\n@${source}:${line}:${column}`;
  }

  report_error(msg);
  return true;
};

window.onunhandledrejection = function (event) {
  const err = event.reason;

  let msg = err && err.message ? err.message : String(err);

  if (err && err.stack) {
    msg += `\n${err.stack}`;
  }

  report_error(msg);
};
//#endregion

//#region Loader
// PS5 WebKit can be slow on Wi-Fi / cold DNS; give each script 30 s and retry
// transient load errors twice before failing the chain.
const LOAD_TIMEOUT_MS = 30000;
const LOAD_RETRIES = 2;
const CACHE_TAG = String(Date.now());

// Base URL for the rest of the src/ chain. Derived from where main.js itself
// was loaded from, so if index.html fell back to the GitHub Pages copy of
// main.js, its dependencies are pulled from the same origin rather than from
// the (possibly broken) host the page is served on.
const CHAIN_BASE = (function () {
  const self = document.currentScript && document.currentScript.src;
  // Strip the trailing "src/main.js" (and any query string) to get the root
  // that contains the src/ directory.
  const m = self && self.match(/^(.*\/)src\/main\.js(?:\?.*)?$/);
  return m ? m[1] : '';
})();

function load_script(src) {
  if (CHAIN_BASE && src.indexOf('://') === -1) {
    src = CHAIN_BASE + src;
  }
  return new Promise((resolve, reject) => {
    let attempt = 0;
    function start() {
      const script = document.createElement('script');
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`Timeout loading script: ${src}`));
      }, LOAD_TIMEOUT_MS);

      function cleanup() {
        clearTimeout(timer);
        script.onload = null;
        script.onerror = null;
        script.remove();
      }

      script.onload = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };
      script.onerror = () => {
        if (settled) return;
        settled = true;
        cleanup();
        if (attempt < LOAD_RETRIES) {
          attempt += 1;
          setTimeout(start, 300);
        } else {
          reject(new Error(`Failed to load script: ${src}`));
        }
      };

      const sep = src.includes('?') ? '&' : '?';
      script.async = false; // ordered execution when scripts load in parallel
      script.src = `${src}${sep}v=${CACHE_TAG}&retry=${attempt}`;
      document.head.appendChild(script);
    }
    start();
  });
}
//#endregion

//#region Bootstrap
async function main() {
  await load_script('src/core.js');
  logger.init();

  version.init();

  // Optional firmware override, e.g. ?fw=14.42, for consoles whose browser UA reports another version.
  const fwOverride = /(?:\?|&)fw=(\d+\.\d+)/.exec(window.location.search);
  if (fwOverride) {
    FW_VERSION = fwOverride[1];
    logger.info(`Using firmware override ${FW_VERSION} from ?fw=`);
  } else if (FW_VERSION === '14.23') {
    // Local console is 14.42, but its browser UA reports 14.23.
    FW_VERSION = '14.42';
    logger.info('UA reported 14.23; using local override 14.42');
  }

  await load_script('src/firmware/supported.js');

  if (version.console !== 5) throw new Error(`Unsupported console ${version.console}`);

  // Autodetect firmware, show it under the brand, and gate on the supported list.
  const fw_supported =
    typeof SUPPORTED_FIRMWARES !== 'undefined' && SUPPORTED_FIRMWARES.indexOf(FW_VERSION) !== -1;
  show_firmware(FW_VERSION, fw_supported);

  if (!fw_supported) {
    const list =
      typeof SUPPORTED_FIRMWARES !== 'undefined' ? SUPPORTED_FIRMWARES.join(', ') : '(none)';
    logger.info(`Firmware ${FW_VERSION} is not supported by ElNino.`);
    logger.info(`Supported firmwares: ${list}.`);
    set_status('Unsupported firmware');
    return;
  }

  logger.info(`Detected PS5 firmware ${FW_VERSION} — supported.`);

  const bootScript = /(?:\?|&)(?:full|debug|slow)=1\b/.test(window.location.search)
 ? 'src/native/boot.original.js'
 : 'src/native/boot.fast.js';
  // Fetch the chain scripts in parallel; script.async=false preserves the
  // original execution order (offsets -> calibration -> impl -> arw -> boot ->
  // helpers -> fontranges-entry).
  const chainScripts = [
    `src/firmware/offsets/${FW_VERSION}.js`,
    `src/firmware/calibration/${FW_VERSION}.js`,
    'src/firmware/impl.js',
    'src/webkit/arw.js',
    bootScript,
    'src/native/rop.js',
    'src/native/call.js',
    'src/native/arena.js',
    'src/userland.js',
    'src/webkit/fontranges-entry.js',
  ];
  await Promise.all(chainScripts.map((src) => load_script(src)));

  if (typeof OFFSETS === 'undefined' || OFFSETS.firmware !== FW_VERSION) {
    throw new Error(`Offsets do not match firmware ${FW_VERSION}`);
  }
  if (OFFSETS.calibrated === false) {
    logger.info(`offsets: placeholder values for ${FW_VERSION}`);
  }
  if (typeof GEOMETRY === 'undefined' || GEOMETRY.firmware !== FW_VERSION) {
    throw new Error(`Calibration does not match firmware ${FW_VERSION}`);
  }
  if (!GEOMETRY.calibrated) {
    logger.info(`geometry: placeholder values for ${FW_VERSION}`);
  }

  const result = await fontranges_main();

  if (!result.ok) {
    logger.error(`verdict: ${result.verdict}`);
    return;
  }

  show_success();
  logger.info(`pid = ${result.verdict}`);

  // Chain is done and elfldr is up on 127.0.0.1:9021. Auto-load the Payload
  // Manager the same way the working button does: a TOP-LEVEL NAVIGATION to
  // elfldr's ?uri endpoint (NOT XHR -- a navigation to http://127.0.0.1 is not
  // mixed-content-blocked, so this works from https/GitHub too). elfldr
  // downloads + spawns pldmgr itself. We wait a moment so elfldr has bound 9021.
  // Payload Manager auto-loads by default (the old automatic start).
  // Add ?pldmgr=0 to the page URL to skip it for debugging.
  const autoPayloadManager = !/(?:\?|&)pldmgr=0\b/.test(window.location.search);
  if (autoPayloadManager) {
    try {
      // Offline build: the Payload Manager ELF is served by the local Pi-hole
      // host over plain HTTP (uncompressed, real Content-Length) so no internet
      // access is needed. Change this address if your host uses another IP.
      const pmMatch = /(?:\?|&)pldmgr=([^&]+)/.exec(window.location.search);
      const pmOverride = pmMatch ? decodeURIComponent(pmMatch[1]) : '';
      const pmUrl = pmOverride && pmOverride !== '0'
        ? pmOverride
        : 'http://192.168.1.98/payloads/pldmgr_v0.6.6.bin';
      const dest = 'http://127.0.0.1:9021/?uri=' + encodeURIComponent(pmUrl);
      logger.info('');
      logger.info('=== Jailbreak complete — loading PS5 Payload Manager v0.6.6 now… ===');
      logger.info(`via elfldr: ${dest}`);
      const delayMatch = /(?:\?|&)(?:plddelay|autoloaddelay)=(\d+)/.exec(window.location.search);
      const delay = delayMatch ? Math.max(0, Math.min(60000, Number(delayMatch[1]))) : 500;
      setTimeout(() => { try { window.location.href = dest; } catch (e) {} }, delay);
    } catch (e) {
      logger.error(`pldmgr autoload: ${(e && e.message) || e}`);
    }
  } else {
    logger.info('');
    logger.info('=== Jailbreak complete — elfldr is up in RAM ===');
    logger.info('Payload Manager auto-load skipped (?pldmgr=0 is set).');
  }
}
//#endregion

//#region Firmware UI
// Shows the autodetected firmware under the brand line and colours it by support.
function show_firmware(fw, supported) {
  try {
    const el = document.getElementById('fw-detect');
    if (!el) return;
    el.textContent = `PS5 firmware ${fw} — ${supported ? 'supported' : 'not supported'}`;
    el.classList.remove('fw-ok', 'fw-bad');
    el.classList.add(supported ? 'fw-ok' : 'fw-bad');
    el.hidden = false;
  } catch (ignore) {}
}

// Updates the console status pill (e.g. "Ready" -> "Unsupported firmware").
function set_status(text) {
  try {
    const t = document.getElementById('status-text');
    if (t) t.textContent = text;
  } catch (ignore) {}
}

// Shown once when the chain succeeds: a success banner at the bottom (the green
// twin of the red restart banner) telling the user the jailbreak is done.
function show_success() {
  try {
    const el = document.getElementById('success-banner');
    if (el) {
      el.innerHTML =
        '\uD83C\uDFC4 <strong>Jailbreak complete!</strong> ElNino rode the wave all the way in &mdash; your PS5 is yours now. Go have some fun. \uD83E\uDD19';
      el.hidden = false;
    }
    set_status('Jailbroken');
  } catch (ignore) {}
}
//#endregion

main().catch((error) => report_error((error && error.stack) || error));
