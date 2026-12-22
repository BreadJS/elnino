# ElNino

A PS5 WebKit jailbreak chain for firmware **14.23** and **14.22**, by **BreadJS** & **Ascend**.

Open the page in the PS5 browser and the chain runs automatically — all output
shows live in the on-screen **Logs** panel. It runs on any plain static/HTTPS
host (network telemetry is off by default); just make sure `elfldr.elf` is
served at the site root.

## Start FTP after the chain

FTP handoff helper by **[OGScriptKid](https://x.com/ogscriptkid)**.

ElNino's `elfldr.elf` opens an ELF loader on TCP 9021. To start the ordinary
FTP server, use a computer on the same local network as the PS5:

1. Download **`ftpsrv-ps5.elf`** from
   [ftpsrv v0.23](https://github.com/ps5-payload-dev/ftpsrv/releases/tag/v0.23).
   Do not use `ftpsrv-ps5-install.elf`. The helper verifies the downloaded
   file's SHA-256 before sending it.
2. Run `python3 tools/start_ftp.py --ps5-ip <PS5_LAN_IP> --payload ftpsrv-ps5.elf`.
   You can start the helper before opening ElNino; it waits up to 90 seconds
   for the loader. Wait for the page's jailbreak completion and the helper's
   `FTP ready` message.
3. Connect an FTP client to `<PS5_LAN_IP>` on port **2121** with anonymous
   login. Keep the console and port on a trusted local network.

The helper does not install or persist the FTP server. It leaves an existing
FTP service alone and reports a timeout if the loader or FTP greeting never
appears. It has only been checked offline; a live ElNino run is still needed
to confirm the complete handoff.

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
| 14.23    | 🟢 Supported |
| 14.22    | 🟢 Supported |
| 14.20    | 🔴 Not yet — coming very soon |
| 14.10    | 🔴 Not yet — coming very soon |
| 14.00    | 🔴 Not yet — coming very soon |

## Credits

- **BreadJS** & **Ascend** — authors
- **SSN (Jaden Miller)** — gave us userland R/W
- **TFujiwara** — gave NaN subscription for GLM 5.3
- **discodrew** — for using Claude subscription
- **UnknownLabs community** — thanks for the ride and the fun calls
