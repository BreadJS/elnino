# ElNino ESP32 Host (Access Point mode)

Minimal ESP32 Arduino sketch that turns the ESP32 into a **Wi-Fi beacon (SoftAP)**.
The console connects directly to the ESP32 — no router or existing Wi-Fi network required.

## What it does

- Broadcasts a WPA2 Wi-Fi network (`ElNino` / `elnino12345`, configurable in the sketch)
- Assigns a fixed AP IP (`192.168.1.1`) and serves the ElNino payload over HTTP port 80
- Uses the console DNS allowlist from `ps5-webkit-autoloader-esp32`: `manuals.playstation.net`, `ena.net.playstation.net`, `www.msftconnecttest.com` (and `ecode.np.cs.playstation.net`) resolve to the ESP32's own AP IP (`192.168.1.1`); all other names get `NXDOMAIN`. This lets the console's User's Guide / connectivity checks reach the hosted ElNino payload when requested
- HTTP (80) + HTTPS (443) serve the ElNino files from LittleFS using the same handler pattern as `ps5-webkit-autoloader-esp32/esp32-arduino.ino` (embedded self-signed cert in `server_certs.h`)
- `/document/.../ps5...` redirects to `http://192.168.1.1/` (portal entry), like the template
- Serves all files from LittleFS (`index.html`, `styles.css`, `project-logo.png`, `elfldr.elf`, `src/*`)
- Prints the localhost host page + port at the end of boot

## Prepare the data folder (one-time)

Copy the web files into a `data/` folder next to the sketch:

```text
arduino/ElNino_ESP32_Host/
├── ElNino_ESP32_Host.ino
├── README.md
└── data/
    ├── index.html
    ├── styles.css
    ├── project-logo.png
    ├── elfldr.elf
    └── src/            (copy the whole src/ folder, preserving structure)
```

From the repo root (PowerShell):

```powershell
$dst = "arduino\ElNino_ESP32_Host\data"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Copy-Item "index.html","styles.css","project-logo.png","elfldr.elf" -Destination $dst
Copy-Item "src" -Destination $dst -Recurse -Force
```

## Flash

1. Open `ElNino_ESP32_Host.ino` in Arduino IDE (ESP32 board support installed).
2. Optionally change `AP_SSID` / `AP_PASSWORD` in the sketch (password must be 8-63 chars for WPA2). If you change `AP_IP`, regenerate the certificate (see [Generate the HTTPS certificate](#generate-the-https-certificate-optional)).
3. Select your ESP32 board, correct **Flash Size**, and a **Partition Scheme** with enough LittleFS space (see [Recommended partition scheme](#recommended-partition-scheme)).
4. Upload the filesystem image (LittleFS upload — see [Installing the LittleFS uploader](#installing-the-littlefs-uploader-arduino-ide-231-windows)).
5. Upload the sketch.
6. Open Serial Monitor at 115200 baud.

> **Important:** Sketch upload and LittleFS upload must use the **same** Flash Size + Partition Scheme. If you change the partition scheme, re-upload **both** the sketch (writes the partition table) and the LittleFS image. Close Serial Monitor before any upload.

## Recommended partition scheme

The full payload (`index.html`, `styles.css`, `project-logo.png`, `elfldr.elf`, full `src/`) is **~2.99 MB**. The three large files are `src/native/boot.js`, `boot.fast.js`, `boot.original.js` (~678 KB each). `src/main.js` loads `boot.fast.js` by default; `boot.js` is unused; `boot.original.js` is only used with `?slow=1`.

| Board flash | Partition Scheme | Notes |
|---|---|---|
| **4 MB** (common DevKitC / WROOM-32) | **No OTA (2MB APP / 2MB SPIFFS)** | Largest data partition on 4 MB, but **must trim** unused boot files (see below). |
| **8 MB** | Any scheme with a **>= 3 MB** data partition (e.g. "8M with spiffs (3MB APP / 5MB SPIFFS)") | Fits full payload, no trimming. |
| **16 MB** | Any scheme with a **>= 3 MB** data partition | Plenty of space. |

> The Arduino menu may label the data partition "SPIFFS" — that's fine. Only the size matters; the sketch mounts it as **LittleFS** (`LittleFS.begin()`). Avoid "Default 4MB (1.2MB APP / 1.5MB SPIFFS)" and "Huge APP / Minimal SPIFFS" — the data partition is too small.

For a **4 MB board**, trim the unused boot files so `data/` fits in 2 MB (~1.66 MB after trimming; keeps `boot.fast.js`):

```powershell
$dst = "arduino\ElNino_ESP32_Host\data"
Remove-Item "$dst\src\native\boot.js","$dst\src\native\boot.original.js" -Force -ErrorAction SilentlyContinue
```

## Installing the LittleFS uploader (Arduino IDE 2.3.1, Windows)

Arduino IDE 2.x does **not** use the old IDE 1.x `tools/ESP32FS` jar plugin. It uses a `.vsix` plugin:

1. Close Arduino IDE.
2. Download `arduino-littlefs-upload-<version>.vsix` from:
   `https://github.com/earlephilhower/arduino-littlefs-upload/releases`
3. Create `C:\Users\<your-username>\.arduinoIDE\plugins\` if needed.
4. Copy the downloaded `.vsix` into that folder (do **not** unzip).
5. Restart Arduino IDE.
6. With the sketch open and board/port/partition scheme selected, close Serial Monitor, press `Ctrl+Shift+P`, and run **"Upload LittleFS to Pico/ESP8266/ESP32"**.

**Alternative:** PlatformIO with `board_build.filesystem = littlefs` and "Upload Filesystem Image" avoids the IDE plugin entirely.

## Generate the HTTPS certificate (optional)

`server.crt`, `server.key`, and `server_certs.h` are already included — you only need this if you change `AP_IP` or want a fresh self-signed cert.

Requirements: **OpenSSL** (bundled with Git for Windows at `C:\Program Files\Git\usr\bin\openssl.exe`) and **Python 3**.

Run from the repo root (PowerShell). Set `$ip` to match `AP_IP` in the sketch:

```powershell
$dir = "arduino\ElNino_ESP32_Host"
$openssl = "C:\Program Files\Git\usr\bin\openssl.exe"
$ip = "192.168.1.1"
$san = "DNS:manuals.playstation.net,DNS:ena.net.playstation.net,DNS:www.msftconnecttest.com,DNS:msftconnecttest.com,DNS:ecode.np.cs.playstation.net,IP:$ip"

& $openssl ecparam -name prime256v1 -genkey -noout -out "$dir\server.key"
& $openssl req -new -x509 -sha256 -days 3650 -key "$dir\server.key" -out "$dir\server.crt" -subj "/CN=manuals.playstation.net" -addext "subjectAltName=$san"
python "$dir\embed_cert.py" "$dir\server.crt" "$dir\server.key" "$dir\server_certs.h"
```

Verify the SAN (must include your `AP_IP`):

```powershell
& $openssl x509 -in "$dir\server.crt" -noout -subject -ext subjectAltName
```

Then **re-upload the sketch** so the new `server_certs.h` is compiled in.

> This is a **self-signed** certificate — it is not trusted by the console, so HTTPS may still show a secure-connection warning. An ESP32 cannot issue a Sony/CA-trusted cert. The HTTP path (`http://192.168.1.1:80/`) works without a cert.

## Troubleshooting

### `Corrupted dir pair at {0x0, 0x1}` / `mount failed, (-84)` / `Failed to initialize LittleFS`

```text
E (228) esp_littlefs: .../lfs.c:1383:error: Corrupted dir pair at {0x0, 0x1}
E (232) esp_littlefs: mount failed,  (-84)
E (235) esp_littlefs: Failed to initialize LittleFS
ERROR: LittleFS mount failed.
```

**Meaning:** The LittleFS partition exists, but contains **no valid LittleFS filesystem image** (blank/erased partition, or wrong image written). The sketch calls `LittleFS.begin(false)`, so it reports the error and halts instead of auto-formatting.

**Fix:**
1. Make sure files are in `data/` **next to the `.ino`** (`arduino/ElNino_ESP32_Host/data/`).
2. Select a partition scheme that includes a data partition large enough for the payload.
3. Upload a **LittleFS** (not SPIFFS) image using the `.vsix` uploader / PlatformIO with the same partition scheme as the sketch.
4. Re-upload the sketch and open Serial Monitor — you should see `LittleFS mounted.`

Common causes: wrong `data/` folder location, SPIFFS image uploaded instead of LittleFS, partition scheme mismatch, no data partition, or uploading the sketch without uploading the FS image.

### `partition 3 invalid - offset ... exceeds flash chip size` / `Failed to verify partition table`

```text
E (56) flash_parts: partition 3 invalid - offset 0x340000 size 0x330000 exceeds flash chip size 0x400000
E (57) boot: Failed to verify partition table
E (60) boot: load partition table error!
```

**Meaning:** A **bootloader** error — the ESP32 fails before the sketch runs. The partition table on the chip defines a partition that extends **past the physical flash**. Here `0x400000` = 4 MB chip, but partition 3 starts at `0x340000` (3.25 MB) with size `0x330000` (3.19 MB), ending at ~6.44 MB. This happens when you upload a partition scheme sized for **8 MB+** flash onto a **4 MB** board.

**Fix:**
1. Tools -> **Flash Size** -> **4MB** (match the physical chip).
2. Tools -> **Partition Scheme** -> **No OTA (2MB APP / 2MB SPIFFS)** (or "Default 4MB with spiffs").
3. Tools -> **Erase All Flash Before Sketch Upload** -> **Enabled** (clears the stale oversized partition table).
4. Re-upload the **sketch** (this writes the correct `partitions.bin` at `0x8000`).
5. Trim `data/` (see [Recommended partition scheme](#recommended-partition-scheme)) and **re-upload the LittleFS image** for the same scheme.

### Plugin command not shown / upload fails

- **No "Upload LittleFS" command** = `.vsix` not in `C:\Users\<user>\.arduinoIDE\plugins\`, or IDE not restarted.
- **Port busy / upload error** = close Serial Monitor and any other program using the COM port.
- **Image too big** = choose a partition scheme with a larger data partition, or trim `data/`.

## Connect

1. On the console, connect to Wi-Fi network `ElNino` with password `elnino12345`.
2. Open **Settings → Guide & Tips ... → User's Guide** (or request the payload host). The DNS allowlist resolves the console's hostnames to `192.168.1.1` (the ESP32), so the ElNino payload is served when requested.

## DNS allowlist (only DNS changed from the template)

`portalDnsAllowed()` in the sketch mirrors the DNS part of `ps5-webkit-autoloader-esp32`:

```cpp
return bare == "manuals.playstation.net" ||
       bare == "ena.net.playstation.net" ||
       bare == "msftconnecttest.com" ||
       bare == "ecode.np.cs.playstation.net";
```

Allowed names get an `A` record pointing to `AP_IP` (`192.168.1.1`, the ESP32 itself); non-allowed names get `NXDOMAIN`. It is implemented with a small `WiFiUDP` DNS responder in the sketch, so **no patched core `DNSServer` library is needed**. The payload files and HTTP serving are unchanged.

**HTTPS note:** Port 443 uses the embedded self-signed cert (`server_certs.h`, `CN=manuals.playstation.net`, SAN includes `192.168.1.1`), using the same cert/handler structure as the template. Console HTTPS behavior depends on whether it accepts the cert; see [Generate the HTTPS certificate](#generate-the-https-certificate-optional) to regenerate for a different `AP_IP`.

## End-of-boot output (host page)

```text
Wi-Fi SSID    : ElNino
Wi-Fi Password: elnino12345
AP IP         : 192.168.1.1
DNS allowlist : manuals.playstation.net, ena.net.playstation.net, www.msftconnecttest.com -> AP IP (others NXDOMAIN)
HTTP port     : 80
HTTPS port    : 443
Console page  : http://192.168.1.1:80/
Spoofed host  : http://ecode.np.cs.playstation.net:80/
----------------------------------------
Host localhost page: http://localhost:80/
```

> `localhost` refers to the ESP32 itself. The console reaches it via `192.168.1.1:80` (or HTTPS 443 redirect).
