//#region Errors
function notify_restart() {
  try {
    if (typeof show_restart_notice === 'function') show_restart_notice();
  } catch (ignore) {}
}

window.onerror = function (message, source, line, column, error) {
  let msg = message;

  if (error && error.stack) {
    msg += `\n${error.stack}`;
  } else {
    msg += `\n@${source}:${line}:${column}`;
  }

  logger.error(msg);
  notify_restart();
  return true;
};

window.onunhandledrejection = function (event) {
  const err = event.reason;

  let msg = err && err.message ? err.message : String(err);

  if (err && err.stack) {
    msg += `\n${err.stack}`;
  }

  logger.error(msg);
  notify_restart();
};
//#endregion

//#region Loader
const LOAD_TIMEOUT_MS = 15000;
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

const FALLBACK_BASE = 'https://breadjs.github.io/elnino/';

function load_script(src, tried_fallback) {
  const original = src;
  if (CHAIN_BASE && src.indexOf('://') === -1) {
    src = CHAIN_BASE + src;
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timeout loading script: ${src}`));
    }, LOAD_TIMEOUT_MS);

    function cleanup() {
      clearTimeout(timer);
      script.onload = null;
      script.onerror = null;
      script.remove();
    }

    script.src = src.includes('?') ? src : `${src}?v=${CACHE_TAG}`;
    script.onload = () => {
      cleanup();
      resolve();
    };
    script.onerror = () => {
      cleanup();
      // A local host can intermittently fail to serve a file (see index.html).
      // Retry once from the canonical GitHub Pages copy before giving up.
      if (!tried_fallback) {
        load_script(FALLBACK_BASE + original.replace(/^\.?\//, ''), true).then(resolve, reject);
        return;
      }
      reject(new Error(`Failed to load script: ${src}`));
    };

    document.head.appendChild(script);
  });
}
//#endregion

//#region Bootstrap
async function main() {
  await load_script('src/core.js');
  logger.init();

  version.init();

  // Optional explicit firmware override: some 14.42 consoles report
  // "PlayStation 5/14.23" in the User-Agent, which makes the chain load the
  // 14.23 offsets/calibration and die in the native stage with
  // P12FD_ENTRY_MISS (issue #119). `?fw=14.42` forces the firmware string.
  const fw_override = /(?:\?|&)fw=([0-9]{2}\.[0-9]{2})\b/.exec(window.location.search);
  if (fw_override) {
    const ua_fw = FW_VERSION;
    FW_VERSION = fw_override[1];
    logger.info(`Firmware override: ?fw=${FW_VERSION} (User-Agent reported ${ua_fw})`);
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

  await load_script(`src/firmware/offsets/${FW_VERSION}.js`);
  if (typeof OFFSETS === 'undefined' || OFFSETS.firmware !== FW_VERSION) {
    throw new Error(`Offsets do not match firmware ${FW_VERSION}`);
  }
  if (OFFSETS.calibrated === false) {
    logger.info(`offsets: placeholder values for ${FW_VERSION}`);
  }
  await load_script(`src/firmware/calibration/${FW_VERSION}.js`);
  if (typeof GEOMETRY === 'undefined' || GEOMETRY.firmware !== FW_VERSION) {
    throw new Error(`Calibration does not match firmware ${FW_VERSION}`);
  }
  if (!GEOMETRY.calibrated) {
    logger.info(`geometry: placeholder values for ${FW_VERSION}`);
  }
  await load_script('src/firmware/impl.js');
  await load_script('src/webkit/arw.js');
  const bootScript = /(?:\?|&)(?:full|debug|slow)=1\b/.test(window.location.search)
 ? 'src/native/boot.original.js'
 : 'src/native/boot.fast.js';
 await load_script(bootScript);
  await load_script('src/native/rop.js');
  await load_script('src/native/call.js');
  await load_script('src/native/arena.js');
  await load_script('src/userland.js');
  await load_script('src/webkit/fontranges-entry.js');

  const result = await fontranges_main();

  if (!result.ok) {
    logger.error(`verdict: ${result.verdict}`);
    notify_restart();
    return;
  }

  show_success();
  logger.info(`pid = ${result.verdict}`);

  // Chain is done and elfldr is up on 127.0.0.1:9021. Auto-load the Payload
  // Manager the same way the working button does: a TOP-LEVEL NAVIGATION to
  // elfldr's ?uri endpoint (NOT XHR -- a navigation to http://127.0.0.1 is not
  // mixed-content-blocked, so this works from https/GitHub too). elfldr
  // downloads + spawns pldmgr itself. We wait a moment so elfldr has bound 9021.
  try {
    // NOTE: must be an UNCOMPRESSED host. GitHub Pages (and many CDNs) gzip
    // this .elf (Content-Encoding: gzip), which elfldr's sceHttp fetch cannot
    // handle -- it mallocs Content-Length (the COMPRESSED size) and reads gzip
    // bytes, so the ELF is corrupt/truncated. raw.githubusercontent.com serves
    // it raw: application/octet-stream, real Content-Length, no gzip, 200 direct
    // (no redirect). Change the owner/repo/branch here if you fork or rename.
    // `?pldmgr=0` skips the Payload Manager handoff (debugging);
    // `?pldmgr=<url>` overrides the payload source.
    const pldmgr_param = /(?:\?|&)pldmgr=([^&]*)/.exec(window.location.search);
    if (pldmgr_param && pldmgr_param[1] === '0') {
      logger.info('pldmgr autoload disabled by ?pldmgr=0');
      return;
    }
    const pmUrl =
      pldmgr_param && pldmgr_param[1]
        ? decodeURIComponent(pldmgr_param[1])
        : 'https://raw.githubusercontent.com/BreadJS/elnino/main/payloads/pldmgr_v0.6.6.elf';
    const dest = 'http://127.0.0.1:9021/?uri=' + encodeURIComponent(pmUrl);
    logger.info('');
    logger.info('=== Jailbreak complete — loading PS5 Payload Manager v0.6.6 now… ===');
    logger.info(`via elfldr: ${dest}`);
    setTimeout(() => { try { window.location.href = dest; } catch (e) {} }, 3000);
  } catch (e) {
    logger.error(`pldmgr autoload: ${(e && e.message) || e}`);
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

main().catch((error) => logger.error((error && error.stack) || error));
