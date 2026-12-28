# ElNino — eymenhuda's Fork

A PS5 WebKit jailbreak chain for firmware **14.00, 14.10, 14.20, 14.22, 14.23, 14.40 and 14.42**, originally by **BreadJS**, **Ascend** & **GK1899**.

Open the page in the PS5 browser and the chain runs automatically — all output shows live in the on-screen **Logs** panel. It runs on any plain static/HTTPS host (network telemetry is off by default); just make sure `elfldr.elf` is served at the site root.

This fork focuses on **speed/timing instrumentation**, a **clean monochrome UI**, and **offline autoloader integration** while leaving the exploit logic itself untouched.

## How to use

### Option A — this fork's web page

1. On your PS5, go to **Settings → Network → Set Up Internet Connection**, edit your connection, and set the **Primary DNS** to **`45.56.67.85`**. Leave the **Secondary DNS** empty.
2. Open the **User's Guide** from Settings — with the DNS set, this opens the browser.
3. Go to **`https://eymenhuda.github.io/elnino/`** (or your own copy of this fork). The chain starts on its own — watch the Logs panel.
4. After the jailbreak completes, the page hands elfldr (`127.0.0.1:9021`) the Payload Manager ELF from this fork (`eymenhuda/elnino/payloads/pldmgr_v0.6.6.elf`).

### Option B — offline homescreen app (recommended)

Use the companion project **[eymenhuda/elnino-autoloader](https://github.com/eymenhuda/elnino-autoloader)**. It installs this ElNino page as a cached homescreen app (**ElNino eymenhuda's Fork**) and, after the chain succeeds, automatically loads the unified autoloader payload (`ps5_autoloader/autoload.txt` or Payload Manager). No PC, DNS or web server is needed after the one-time install.

## Supported firmware

| Firmware | Status |
| :------: | :----- |
| 14.42    | ✅ Supported |
| 14.40    | ✅ Supported |
| 14.23    | ✅ Supported |
| 14.22    | ✅ Supported |
| 14.20    | ✅ Supported |
| 14.10    | ✅ Supported |
| 14.00    | ✅ Supported |

Each firmware requires matching `src/firmware/offsets/<version>.js` and `src/firmware/calibration/<version>.js` files. For the autoloader integration, supported firmware is **14.00 – 14.42**.

## What this fork adds

All changes are in the page/script layer; the WebKit and kernel exploit stages are unchanged.

### 1. Faster, tunable waits and yields

- `p12_setup_wait()` default sleep shortened from **100 ms → 0 ms**; the wait right after each GPU copy keeps a **2 ms safety floor** (1 ms still hit intermittent `P12FD_ENTRY_MISS` after GPU copies).
- `p12fdSpin()` busy-wait default cap lowered from **100–150 ms → 2 ms** (0 ms caused intermittent `P12FD_PIPE_SLOT_FAIL`). Previously 52 calls could block the main thread for ~7.4 s.
- FontRanges redirect yield and stage delay are back to the **v1.0.6-safe 10 ms** defaults; the 3 ms tuning remains available only through URL overrides.
- The v1.0.6-safe wait/yield defaults (`wait=1`, `copywait=1`, `spin=2`, `fryield=10`, `frdelay=10`) are restored for **all firmwares**, including 14.23: faster tuning (0/2 ms waits, 3 ms yields) caused intermittent `P12FD_ENTRY_MISS` / `P12FD_PIPE_SLOT_FAIL` / `P12FD_PIPE_BUF_FAIL` / `P12FD_PIPE_FP_BAD` failures. The fast values can still be tried per-run through URL overrides (`?wait=0&copywait=2&fryield=3&frdelay=3`).
- The one long GPU DMA check keeps its **1000 ms** requested wait (`?gpuwait=`).
- Removed ~1500 lines of unreachable code after the final `P12FD_GPU_WRITE` verdict.
- Native helper modules (`rop.js`, `call.js`, `arena.js`, `userland.js`) are no longer loaded on the exploit path; the small definitions the boot path actually uses (`seed_result`, `next_size_adjust`, `adjust_toggle`, `HEAP_OFFSET`, `heap_top`) are inlined in `src/core.js`.
- The remaining chain scripts are fetched in parallel with ordered execution (`script.async = false`), keeping the offsets → calibration → impl → arw/boot → FontRanges dependency order.
- The fast boot defaults to `src/native/boot.fast.min.js` (esbuild `--minify --target=es2020`, 607 KB → ~190 KB); `?unmin=1` loads the readable `boot.fast.js` for debugging. Regenerate with:
  `esbuild src/native/boot.fast.js --minify --target=es2020 --outfile=src/native/boot.fast.min.js`
- All waits and yields can still be overridden from the URL for A/B testing:
  - `?wait=<ms>` - `p12_setup_wait()` sleep (default `1`)
  - `?copywait=<ms>` - safety floor for the wait right after each GPU copy (default `1`)
  - `?spin=<ms>` - per-call busy-wait cap (default `2`)
  - `?fryield=<ms>` - FontRanges async redirect yield (default `10`)
  - `?frdelay=<ms>` - FontRanges stage delay (default `10`)
  - `?gpuwait=<ms>` — GPU DMA completion wait (default `1000`)

### 2. Built-in phase timing report

- Lightweight `[time]` marks are recorded across the WebKit (`arw`, FontRanges) and native stages and printed in a single batch when the chain settles. No DOM/log work happens mid-run, so the heap stays untouched.
- Per-script load marks (`load: ...`) plus detailed FontRanges, ARW and native phases (GOT scan, GPU write, ELF fetch/copy, etc.) show where time is spent.
- A final `[time] counters:` line reports P45 `frStage` (last/max), total `p12_setup_wait()` calls and requested ms, `p12fdSpin()` calls and capped ms, executed `probePost`/`probePre` calls and `beacon` events.
- Timing is **on by default** - no URL parameter required. Use `?timing=0` to silence it.
- Example output:

  ```
  [time] main: start: +0 ms (total 0 ms)
  [time] main: scripts loaded: +212 ms (total 212 ms)
  [time] native: kernel R/W ready: +1340 ms (total 1552 ms)
  [time] main: chain returned: +1780 ms (total 1780 ms)
  ```

### 3. Payload Manager autoload controls

- After a successful jailbreak, elfldr receives the Payload Manager ELF from the fork's own raw URL (uncompressed `raw.githubusercontent.com`, because elfldr cannot read gzipped GitHub Pages files).
- Handoff on HTTP pages (LAN test server, installed autoloader) polls `127.0.0.1:9021` with `fetch(no-cors)` every 50 ms and navigates as soon as elfldr answers (~475 ms after chain complete on 14.23); HTTPS pages use the proven 500 ms fixed delay.
- Diagnostics:
  - `?nopld=1` — skip the autoload navigation and stay on the result page
  - `?plddelay=<ms>` — explicit fixed wait before navigation (overrides ready-poll default)
  - `?readypoll=0|1` — force ready-poll off/on

### 4. Monochrome UI and fork branding

- Pure black background, no rounded corners, a single monospace font across the page and log panel.
- Colour/emoji stripped from success and restart banners (plain-text banner compatible with the monochrome theme).
- Title shows **ElNino eymenhuda's Fork** and the fork is credited on the page.

## URL options (fork additions)

| Parameter | Default | Effect |
| :-------- | :-----: | :----- |
| `?timing=0` | on | Disable the `[time]` report |
| `?wait=<ms>` | `1` | Kernel setup sleep duration |
| `?copywait=<ms>` | `1` | Safety floor for the wait right after each GPU copy |
| `?spin=<ms>` | `2` | Per-call busy-wait cap |
| `?fryield=<ms>` | `10` | FontRanges redirect yield (0-500) |
| `?frdelay=<ms>` | `10` | FontRanges stage delay (0-500) |
| `?gpuwait=<ms>` | `1000` | One-time GPU DMA wait |
| `?nopld=1` | off | Skip Payload Manager autoload after jailbreak |
| `?plddelay=<ms>` | `500` | Delay before the pldmgr navigation (0–60000) |
| `?readypoll=0` / `1` | HTTP: on, HTTPS: off | Probe `127.0.0.1:9021` with `fetch(no-cors)` and hand off as soon as elfldr answers; HTTPS falls back to the fixed delay (mixed content) |
| `?probe9021=1` | off | Diagnostic: probe elfldr after the chain and log the result (pair with `?nopld=1` to stay) |
| `?unmin=1` | off | Load readable `src/native/boot.fast.js` instead of the minified bundle |
| `?full=1` | off | Load `src/native/boot.original.js` (debug chain) |

All parameters are optional; defaults are tuned for normal use. If the chain fails, fully power-cycle the PS5 before trying again.

## Credits

- **BreadJS**, **Ascend** & **GK1899** — ElNino authors
- **SSN (Jaden Miller)** — gave us userland R/W
- **TFujiwara** — gave NaN subscription for GLM 5.3
- **discodrew** — for using Claude subscription
- **UnknownLabs community** — thanks for the ride and the fun calls
- **n13ldo** — small fixes for 14.00 support
- **sidharthify** — 14.40 offsets/ELF patches and local DNS/HTTPS host helper
- **itsPLK** - ps5-elfldr, ps5-unified-autoloader, ps5-webkit-autoloader
- **Andrew-dll (Galberik)** - original author of the `userland.js` and `arena.js` native helper files included through upstream ElNino (MIT License; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md))
- **eymenhuda** - speed/timing tuning, monochrome UI, Payload Manager/autoloader integration

## License

GPL-3.0 (inherited from the upstream project). Third-party MIT-licensed portions from Galberik/Andrew-dll are documented in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
