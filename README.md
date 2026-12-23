# ElNino

A PS5 WebKit jailbreak chain for firmware **14.23**, **14.22**, **14.10** and **14.00**, by **BreadJS**, **Ascend** & **GK1899**.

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

## Load Payload Manager button

After a successful run the page shows a **Load Package Manager** button. Clicking it asks the bundled `elfldr` on `127.0.0.1:9021` (on the PS5, `127.0.0.1` is the console itself) to download and execute [Payload Manager](https://github.com/itsPLK/ps5-payload-manager) v0.6.6 from its GitHub release:

```
GET http://127.0.0.1:9021/?uri=<encoded PAYLOAD_MANAGER_URL>
```

No local server is needed. The click handler first tries a direct `fetch` to the loopback loader; if the browser blocks that request (for example mixed content on an HTTPS host), it opens the same loader URL in a new tab (`window.open`) and falls back to navigating the current tab if pop-ups are blocked. `elfldr` downloads the ELF from GitHub and spawns it; Payload Manager's dashboard is then at `http://127.0.0.1:8084/`.

The PS5 must be able to reach GitHub (it already fetches this page from GitHub Pages). To host the payload somewhere else, set `window.PAYLOAD_MANAGER_URL` before the chain boots or edit `PAYLOAD_MANAGER_URL` in `src/main.js`.

## Supported firmware

| Firmware | Status |
| :------: | :----- |
| 14.23    | 🟢 Supported |
| 14.22    | 🟢 Supported |
| 14.20    | 🔴 Not yet — coming very soon |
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
- **spookey007** — Load Package Manager button after a successful run (elfldr URL loading + post-jailbreak panel)
