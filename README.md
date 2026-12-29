# ElNino

A PS5 WebKit jailbreak chain for firmware **14.42**, **14.40**, **14.23**, **14.22**, **14.20**, **14.10** and **14.00**, by **BreadJS**, **Ascend** & **GK1899**.

Open the page in the PS5 browser and the chain runs automatically — all output
shows live in the on-screen **Logs** panel. It runs on any plain static/HTTPS
host (network telemetry is off by default); just make sure `elfldr.elf` is
served at the site root.

## How to use

1. On your PS5, go to **Settings → Network → Set Up Internet Connection**, edit
   your connection, and set the **Primary DNS** to **`45.56.67.85`**. Leave the
   **Secondary DNS** empty.
2. Open the **User's Guide** from Settings — with the DNS set, this opens the
   browser.
3. In that browser, go to **`https://breadjs.github.io/elnino/`**. The chain
   starts on its own — watch the Logs panel.

## Supported firmware

| Firmware | Status |
| :------: | :----- |
| 14.42    | 🟢 Supported |
| 14.40    | 🟢 Supported |
| 14.23    | 🟢 Supported |
| 14.22    | 🟢 Supported |
| 14.20    | 🟢 Supported |
| 14.10    | 🟢 Supported |
| 14.00    | 🟢 Supported |

## Credits

- **BreadJS**, **Ascend** & **GK1899** — authors
- **SSN (Jaden Miller)** — gave us userland R/W
- **TFujiwara** — gave NaN subscription for GLM 5.3
- **discodrew** — for using Claude subscription
- **UnknownLabs community** — thanks for the ride and the fun calls

## PR Credits

- **n13ldo** — small fixes for 14.00 support
- **siddhi ^^** — 14.40 and 14.42 support

## Offline build (ThisIsAkill fork)

This fork can run a fully local/offline jailbreak (no internet needed):

- `index.html` loads `src/main.js` locally instead of falling back to GitHub Pages.
- `src/main.js` fetches Payload Manager from the local Pi-hole host:
  `http://192.168.1.98/payloads/pldmgr_v0.6.6.bin`.
- On the local Pi-hole host (`piboi`, `192.168.1.98`):
  - Pi-hole local DNS: `192.168.1.98 manuals.playstation.net`
  - HTTPS static site from `/var/www/html/document/en/ps5/` via Pi-hole FTL on port 443
    (and plain HTTP on port 80 through Caddy).
  - `elnino-proxy.service` runs mitmdump on port `8889` with the local ElNino addon.

## Stability updates (adapted from upstream issues / PRs)

- `src/native/boot.fast.js`, `boot.original.js`, `boot.js`: resolve `libkernel_web`
  imports using fixed GOT anchors instead of a numeric exclusion window (fixes
  random `NO_MPROTECT_ENTRY` / upstream issue #49, PR #100).
- `boot.original.js` / `boot.js`: added missing 14.40/14.42 `GOT_OFFSET`,
  setjmp/longjmp slots, mprotect slot and callback-graph write (upstream #112,
  PR #96) so `?full=1` / `?debug=1` also work on 14.42.
- `boot.fast.js`: relaxed multi-pass fd-table scan fallback for 14.40/14.42
  `P12FD_ENTRY_MISS` (adapted from upstream PR #96; fixed its pass-2 range
  comparison).
- `src/main.js`, `src/core.js`, `src/boot.js`: report bootstrap errors even
  before `logger` exists, auto-scroll the real log container, 30 s script load
  timeout with two retries on transient load errors, and `?pldmgr=<url>` override
  for the Payload Manager URL.
- `tools/host.js`: valid NODATA answers for non-A DNS queries, single-close UDP
  forwarding, and stream error/close handling (upstream #103, PR #107).

## Speed improvements (adapted from eymenhuda's tested fork defaults)

The chain no longer spends tens of seconds in fixed sleeps/busy-waits:

- Kernel `p12_setup_wait()` nanosleep default: **50–100 ms → 1 ms**
  (`?wait=<ms>`, with a **1 ms** safety floor after each GPU copy via
  `?copywait=<ms>`).
- `p12fdSpin()` busy-wait cap: **100–150 ms → 2 ms** (`?spin=<ms>`; 0 caused
  `P12FD_PIPE_SLOT_FAIL` in testing).
- FontRanges redirect yield: **80 ms → 10 ms** (`?fryield=<ms>`).
- FontRanges stage delays: **100 ms → 10 ms** (`?frdelay=<ms>`).
- Chain scripts load in parallel while still executing in dependency order
  (`script.async = false`).
- Payload Manager handoff delay: **3000 ms → 500 ms** (`?plddelay=<ms>`).

Defaults match the proven v1.0.6/v1.0.7-safe values from eymenhuda's fork;
faster values are opt-in through the URL parameters above.

## Run logging on piboi

The hosted page enables the existing beacon telemetry by default (`?probe=0` to
disable). Every run is stored on piboi under `/home/thisisakill/elnino-logs/`:

- `YYYY-MM-DD.log` — all runs for that day
- `runs/run-<rid>.log` — one file per page load/run

piboi runs `elnino-beacon-log.service` (listener on `127.0.0.1:8099`) and the
`elnino-web` Caddy container on HTTPS port 443, which serves the page via FTL
(8081) and routes `/beacon/*` to the logger.
