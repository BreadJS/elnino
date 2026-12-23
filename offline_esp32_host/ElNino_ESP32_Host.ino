#include <Arduino.h>
#include <WiFi.h>
#include <WiFiUdp.h>
#include <WebServer.h>
#include <LittleFS.h>
#include "esp_wifi.h"
#include "esp_https_server.h"
#include "esp_arduino_version.h"
#include "esp_idf_version.h"
#include "server_certs.h"

// -----------------------------------------------------------------------------
// ElNino ESP32 host (Access Point / Wi-Fi beacon)
// Based on ps5-webkit-autoloader-esp32/esp32-arduino.ino (HTTP+HTTPS serving).
// Serves the ElNino payload from LittleFS. DNS allowlist points the console's
// User's Guide / connectivity hostnames to this AP so the payload loads when
// requested. No payload files are modified.
// -----------------------------------------------------------------------------

static const char *AP_SSID = "ElNino";
static const char *AP_PASSWORD = "elnino12345";
static const char *PORTAL_REDIRECT_URL = "http://192.168.1.1/";

static const IPAddress AP_IP(192, 168, 1, 1);
static const IPAddress AP_GATEWAY(192, 168, 1, 1);
static const IPAddress AP_SUBNET(255, 255, 255, 0);

constexpr uint16_t DNS_PORT = 53;
constexpr uint16_t HTTP_PORT = 80;
constexpr uint16_t HTTPS_PORT = 443;
constexpr uint32_t SERIAL_BAUD = 115200;

// DNS allowlist (template pattern): only these names resolve to AP_IP.
bool portalDnsAllowed(const String &domain)
{
    String bare = domain;
    if (bare.startsWith("www.")) bare = bare.substring(4);
    return bare == "manuals.playstation.net" ||
           bare == "ena.net.playstation.net" ||
           bare == "msftconnecttest.com" ||
           bare == "ecode.np.cs.playstation.net";
}

WiFiUDP dnsUdp;
WebServer webServer(HTTP_PORT);
httpd_handle_t httpsServer = NULL;

static const char *NO_CACHE_VALUE =
    "no-store, no-cache, must-revalidate, max-age=0";

// --- Minimal self-contained DNS responder (no patched core DNSServer needed) ---
static bool parseDnsQuestion(const uint8_t *buf, size_t len, String &domain,
                             uint16_t &qtype, uint16_t &qclass, size_t &questionEnd)
{
    if (len < 12) return false;
    size_t pos = 12;
    domain = "";
    while (pos < len) {
        const uint8_t labelLen = buf[pos++];
        if (labelLen == 0) break;
        if ((labelLen & 0xC0) || pos + labelLen > len) return false;
        if (domain.length() > 0) domain += '.';
        for (size_t i = 0; i < labelLen; ++i) domain += (char)tolower((unsigned char)buf[pos + i]);
        pos += labelLen;
    }
    if (pos + 4 > len) return false;
    qtype = ((uint16_t)buf[pos] << 8) | buf[pos + 1];
    qclass = ((uint16_t)buf[pos + 2] << 8) | buf[pos + 3];
    questionEnd = pos + 4;
    return true;
}

static void processDnsRequest()
{
    const int len = dnsUdp.parsePacket();
    if (len <= 0) return;

    uint8_t buf[512];
    const int readLen = dnsUdp.read(buf, min(len, (int)sizeof(buf)));
    if (readLen < 12) return;

    String domain;
    uint16_t qtype = 0;
    uint16_t qclass = 0;
    size_t questionEnd = 0;
    if (!parseDnsQuestion(buf, (size_t)readLen, domain, qtype, qclass, questionEnd)) return;

    const bool allowed = qclass == 1 && portalDnsAllowed(domain);
    const bool answerA = allowed && (qtype == 1 || qtype == 255); // A or ANY

    uint8_t resp[512];
    size_t r = 0;
    resp[r++] = buf[0]; resp[r++] = buf[1]; // ID
    resp[r++] = 0x81;                         // QR=1, RD=1
    resp[r++] = allowed ? 0x80 : 0x83;       // RA=1, RCODE=NOERROR or NXDOMAIN
    resp[r++] = 0; resp[r++] = 1;             // QDCOUNT=1
    resp[r++] = 0; resp[r++] = (answerA ? 1 : 0); // ANCOUNT
    resp[r++] = 0; resp[r++] = 0;             // NSCOUNT=0
    resp[r++] = 0; resp[r++] = 0;             // ARCOUNT=0 (drop EDNS OPT)

    if (questionEnd > sizeof(resp) - 16) return;
    memcpy(resp + r, buf + 12, questionEnd - 12);
    r += questionEnd - 12;

    if (answerA) {
        const uint8_t answer[16] = {
            0xC0, 0x0C,             // pointer to question name
            0x00, 0x01,             // TYPE A
            0x00, 0x01,             // CLASS IN
            0x00, 0x00, 0x00, 30,   // TTL 30s
            0x00, 0x04,             // RDLENGTH 4
            AP_IP[0], AP_IP[1], AP_IP[2], AP_IP[3]
        };
        if (r + sizeof(answer) > sizeof(resp)) return;
        memcpy(resp + r, answer, sizeof(answer));
        r += sizeof(answer);
    }

    dnsUdp.beginPacket(dnsUdp.remoteIP(), dnsUdp.remotePort());
    dnsUdp.write(resp, r);
    dnsUdp.endPacket();
}

// --- Shared helpers (template pattern) ---
static void setHttpsNoCacheHeaders(httpd_req_t *req)
{
    httpd_resp_set_hdr(req, "Cache-Control", NO_CACHE_VALUE);
    httpd_resp_set_hdr(req, "Pragma", "no-cache");
    httpd_resp_set_hdr(req, "Expires", "0");
}

static void setHttpNoCacheHeaders()
{
    webServer.sendHeader("Cache-Control", NO_CACHE_VALUE);
    webServer.sendHeader("Pragma", "no-cache");
    webServer.sendHeader("Expires", "0");
}

static void logHeap(const char *context)
{
    Serial.printf("[HEAP] %s: free=%u, min=%u\n", context, ESP.getFreeHeap(), ESP.getMinFreeHeap());
}

static String getMimeType(const String &path)
{
    if (path.endsWith(".html") || path.endsWith(".htm")) return "text/html; charset=utf-8";
    if (path.endsWith(".css")) return "text/css";
    if (path.endsWith(".js") || path.endsWith(".mjs")) return "application/javascript";
    if (path.endsWith(".json")) return "application/json";
    if (path.endsWith(".png")) return "image/png";
    if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
    if (path.endsWith(".gif")) return "image/gif";
    if (path.endsWith(".svg")) return "image/svg+xml";
    if (path.endsWith(".ico")) return "image/x-icon";
    if (path.endsWith(".appcache") || path.endsWith(".manifest") || path.endsWith(".cache"))
        return "text/cache-manifest";
    if (path.endsWith(".woff")) return "font/woff";
    if (path.endsWith(".woff2")) return "font/woff2";
    if (path.endsWith(".elf") || path.endsWith(".bin")) return "application/octet-stream";
    return "application/octet-stream";
}

static String normalizePath(const char *uri)
{
    String path = uri ? uri : "/";
    int q = path.indexOf('?');
    if (q >= 0) path = path.substring(0, q);
    if (path.length() == 0) path = "/";
    return path;
}

static bool isRegularFile(File &file)
{
    return file && !file.isDirectory();
}

static bool resolveFile(String &path, File &file, bool &gzip)
{
    gzip = false;
    if (path.endsWith("/")) {
        path += "index.html";
    } else {
        file = LittleFS.open(path, "r");
        if (!isRegularFile(file)) {
            if (file) file.close();
            String indexPath = path + "/index.html";
            if (LittleFS.exists(indexPath)) path = indexPath;
        }
    }

    const bool manifest = getMimeType(path) == "text/cache-manifest";
    String gzPath = path + ".gz";
    File gzFile;
    if (!manifest) gzFile = LittleFS.open(gzPath, "r");
    if (isRegularFile(gzFile)) {
        if (file) file.close();
        file = gzFile;
        gzip = true;
        return true;
    }
    if (gzFile) gzFile.close();
    if (!isRegularFile(file)) file = LittleFS.open(path, "r");
    if (isRegularFile(file)) return true;
    if (file) file.close();
    return false;
}

// --- HTTPS handlers (template pattern) ---
static esp_err_t httpsFixedUrlHandler(httpd_req_t *req)
{
    setHttpsNoCacheHeaders(req);
    String uri = req->uri;
    if (uri == "/generate_204" || uri == "/gen_204") {
        httpd_resp_set_status(req, "204 No Content");
        return httpd_resp_send(req, nullptr, 0);
    }
    if (uri == "/hotspot-detect.html") httpd_resp_set_type(req, "text/html");
    else httpd_resp_set_type(req, "text/plain");

    if (uri == "/connecttest.txt") return httpd_resp_send(req, "Microsoft Connect Test", HTTPD_RESP_USE_STRLEN);
    if (uri == "/ncsi.txt") return httpd_resp_send(req, "Microsoft NCSI", HTTPD_RESP_USE_STRLEN);
    return httpd_resp_send(req, "Success", HTTPD_RESP_USE_STRLEN);
}

static esp_err_t httpsNetworkTestHandler(httpd_req_t *req)
{
    char buffer[1024];
    int remaining = req->content_len;
    while (remaining > 0) {
        int len = httpd_req_recv(req, buffer, min(remaining, (int)sizeof(buffer)));
        if (len <= 0) {
            if (len == HTTPD_SOCK_ERR_TIMEOUT) continue;
            return ESP_FAIL;
        }
        remaining -= len;
    }
    setHttpsNoCacheHeaders(req);
    httpd_resp_set_type(req, "text/plain");
    return httpd_resp_send(req, "OK", HTTPD_RESP_USE_STRLEN);
}

esp_err_t httpsFileHandler(httpd_req_t *req)
{
    logHeap("HTTPS file begin");
    Serial.printf("[HTTPS] method=%d uri=%s\n", req->method, req->uri);

    String path = normalizePath(req->uri);
    File file;
    bool gzip = false;
    if (!resolveFile(path, file, gzip)) {
        Serial.printf("[HTTPS] 404: %s\n", path.c_str());
        if (path.startsWith("/document/") && path.indexOf("/ps5") >= 0) {
            Serial.printf("[HTTPS] Redirect: %s -> %s\n", path.c_str(), PORTAL_REDIRECT_URL);
            httpd_resp_set_status(req, "302 Found");
            httpd_resp_set_hdr(req, "Location", PORTAL_REDIRECT_URL);
            httpd_resp_set_hdr(req, "Connection", "close");
            httpd_resp_send(req, nullptr, 0);
            return ESP_FAIL;
        }
        httpd_resp_set_status(req, "404 Not Found");
        httpd_resp_set_type(req, "text/plain");
        return httpd_resp_send(req, "404 Not Found", HTTPD_RESP_USE_STRLEN);
    }

    setHttpsNoCacheHeaders(req);
    if (gzip) httpd_resp_set_hdr(req, "Content-Encoding", "gzip");
    httpd_resp_set_type(req, getMimeType(path).c_str());

    char buffer[1024];
    while (file.available()) {
        size_t len = file.readBytes(buffer, sizeof(buffer));
        if (httpd_resp_send_chunk(req, buffer, len) != ESP_OK) {
            file.close();
            return ESP_FAIL;
        }
    }
    file.close();
    httpd_resp_send_chunk(req, NULL, 0);
    logHeap("HTTPS file end");
    return ESP_OK;
}

bool setupHttpsServer()
{
    httpd_ssl_config_t config = HTTPD_SSL_CONFIG_DEFAULT();
    config.transport_mode = HTTPD_SSL_TRANSPORT_SECURE;
    config.port_secure = HTTPS_PORT;
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
    // Arduino-ESP32 3.x / IDF 5.x: server cert fields.
    config.servercert = server_crt;
    config.servercert_len = server_crt_len;
#else
    // Arduino-ESP32 2.x / IDF 4.4: server cert fields.
    config.cacert_pem = server_crt;
    config.cacert_len = server_crt_len;
#endif
    config.prvtkey_pem = server_key;
    config.prvtkey_len = server_key_len;
    config.httpd.uri_match_fn = httpd_uri_match_wildcard;
    config.httpd.max_uri_handlers = 12;

    Serial.printf("cert len: %u, key len: %u\n", (unsigned)server_crt_len, (unsigned)server_key_len);
    Serial.println("Starting httpd_ssl_start...");

    esp_err_t err = httpd_ssl_start(&httpsServer, &config);
    if (err != ESP_OK) {
        Serial.printf("HTTPS start failed: %s\n", esp_err_to_name(err));
        return false;
    }
    Serial.println("HTTPS socket started");

    httpd_uri_t netstart_uri = { .uri = "/netstart/icst", .method = HTTP_GET, .handler = httpsFixedUrlHandler, .user_ctx = NULL };
    httpd_uri_t generate_uri = { .uri = "/generate_204", .method = HTTP_GET, .handler = httpsFixedUrlHandler, .user_ctx = NULL };
    httpd_uri_t gen_uri = { .uri = "/gen_204", .method = HTTP_GET, .handler = httpsFixedUrlHandler, .user_ctx = NULL };
    httpd_uri_t hotspot_uri = { .uri = "/hotspot-detect.html", .method = HTTP_GET, .handler = httpsFixedUrlHandler, .user_ctx = NULL };
    httpd_uri_t connecttest_uri = { .uri = "/connecttest.txt", .method = HTTP_GET, .handler = httpsFixedUrlHandler, .user_ctx = NULL };
    httpd_uri_t redirect_uri = { .uri = "/redirect", .method = HTTP_GET, .handler = httpsFixedUrlHandler, .user_ctx = NULL };
    httpd_uri_t ncsi_uri = { .uri = "/ncsi.txt", .method = HTTP_GET, .handler = httpsFixedUrlHandler, .user_ctx = NULL };
    httpd_uri_t post_uri = { .uri = "/networktest/*", .method = HTTP_POST, .handler = httpsNetworkTestHandler, .user_ctx = NULL };
    httpd_uri_t networktest_get_uri = { .uri = "/networktest/*", .method = HTTP_GET, .handler = httpsNetworkTestHandler, .user_ctx = NULL };
    httpd_uri_t file_uri = { .uri = "/*", .method = HTTP_GET, .handler = httpsFileHandler, .user_ctx = NULL };

    const httpd_uri_t *handlers[] = {
        &netstart_uri, &generate_uri, &gen_uri, &hotspot_uri, &connecttest_uri,
        &redirect_uri, &ncsi_uri, &post_uri, &networktest_get_uri, &file_uri
    };

    for (size_t i = 0; i < sizeof(handlers) / sizeof(handlers[0]); i++) {
        err = httpd_register_uri_handler(httpsServer, handlers[i]);
        if (err != ESP_OK) {
            Serial.printf("HTTPS route registration failed: %s\n", handlers[i]->uri);
            httpd_ssl_stop(httpsServer);
            httpsServer = NULL;
            return false;
        }
    }
    Serial.println("HTTPS: OK");
    return true;
}

// --- HTTP handlers (template pattern) ---
void httpFileHandler()
{
    logHeap("HTTP file begin");
    String path = normalizePath(webServer.uri().c_str());

    if (path.startsWith("/networktest/")) {
        setHttpNoCacheHeaders();
        webServer.send(200, "text/plain", "OK");
        return;
    }

    File file;
    bool gzip = false;
    if (!resolveFile(path, file, gzip)) {
        Serial.printf("[HTTP] 404: %s\n", path.c_str());
        if (path.startsWith("/document/") && (path.indexOf("/ps5") >= 0 || path.indexOf("/ps4") >= 0)) {
            webServer.sendHeader("Location", PORTAL_REDIRECT_URL, true);
            webServer.send(302, "text/plain", "");
        } else {
            webServer.send(404, "text/plain", "404 Not Found");
        }
        return;
    }

    String contentType = getMimeType(path);
    setHttpNoCacheHeaders();
    if (gzip) webServer.sendHeader("Content-Encoding", "gzip");
    webServer.streamFile(file, contentType);
    file.close();
    logHeap("HTTP file end");
}

void setupWebServer()
{
    webServer.on("/generate_204", HTTP_GET, [](){ setHttpNoCacheHeaders(); webServer.send(204); });
    webServer.on("/gen_204", HTTP_GET, [](){ setHttpNoCacheHeaders(); webServer.send(204); });
    webServer.on("/hotspot-detect.html", HTTP_GET, [](){ setHttpNoCacheHeaders(); webServer.send(200, "text/html", "Success"); });
    webServer.on("/connecttest.txt", HTTP_GET, [](){ setHttpNoCacheHeaders(); webServer.send(200, "text/plain", "Microsoft Connect Test"); });
    webServer.on("/ncsi.txt", HTTP_GET, [](){ setHttpNoCacheHeaders(); webServer.send(200, "text/plain", "Microsoft NCSI"); });
    webServer.on("/redirect", HTTP_GET, [](){ setHttpNoCacheHeaders(); webServer.send(200, "text/plain", "Success"); });
    webServer.on("/netstart/icst", HTTP_GET, [](){ setHttpNoCacheHeaders(); webServer.send(200, "text/plain", "Success"); });
    webServer.onNotFound(httpFileHandler);
    webServer.begin();
    Serial.println("HTTP: OK");
}

void setup()
{
    Serial.begin(SERIAL_BAUD);
    delay(200);

    Serial.printf("Arduino ESP32: %d.%d.%d\n", ESP_ARDUINO_VERSION_MAJOR, ESP_ARDUINO_VERSION_MINOR, ESP_ARDUINO_VERSION_PATCH);
    Serial.print("IDF version: ");
    Serial.println(IDF_VER);
    Serial.printf("Flash size: %d MB\n", ESP.getFlashChipSize() / 1024 / 1024);
    Serial.println();
    Serial.println("Booting ElNino ESP32 host (AP mode)...");

    const bool storageReady = LittleFS.begin(false);
    Serial.println(storageReady ? "LittleFS mounted" : "LittleFS mount failed");
    if (!storageReady) {
        Serial.println("Upload the data/ filesystem image (index.html, styles.css, project-logo.png, elfldr.elf, src/).");
    } else if (!LittleFS.exists("/index.html")) {
        Serial.println("WARNING: /index.html not found in LittleFS.");
    }

    WiFi.persistent(false);
    WiFi.mode(WIFI_OFF);
    delay(200);
    WiFi.mode(WIFI_AP);
    WiFi.setSleep(false);
    WiFi.softAPConfig(AP_IP, AP_GATEWAY, AP_SUBNET);

    if (!WiFi.softAP(AP_SSID, AP_PASSWORD)) {
        Serial.println("ERROR: softAP failed");
        while (true) delay(1000);
    }
    Serial.print("AP IP: ");
    Serial.println(WiFi.softAPIP());
    Serial.printf("SSID: %s\n", WiFi.softAPSSID().c_str());

    dnsUdp.begin(DNS_PORT);
    Serial.println("DNS: OK (allowlist -> AP IP)");

    setupWebServer();
    const bool httpsReady = setupHttpsServer();

    Serial.println("========================================");
    Serial.println("  ElNino ESP32 host ready (AP mode)");
    Serial.println("========================================");
    Serial.print("Wi-Fi SSID    : "); Serial.println(AP_SSID);
    Serial.print("Wi-Fi Password: "); Serial.println(AP_PASSWORD);
    Serial.print("AP IP         : "); Serial.println(WiFi.softAPIP());
    Serial.print("DNS allowlist : manuals/ena/msftconnecttest/ecode -> AP IP\n");
    Serial.print("HTTP port     : "); Serial.println(HTTP_PORT);
    Serial.print("HTTPS port    : "); Serial.println(HTTPS_PORT);
    Serial.print("HTTPS         : "); Serial.println(httpsReady ? "OK" : "FAILED");
    Serial.print("Console page  : http://"); Serial.print(WiFi.softAPIP()); Serial.print(":"); Serial.print(HTTP_PORT); Serial.println("/");
    Serial.println("----------------------------------------");
    Serial.print("Host localhost page: http://localhost:"); Serial.print(HTTP_PORT); Serial.println("/");
    Serial.println("========================================");
}

void loop()
{
    processDnsRequest();
    webServer.handleClient();
    delay(2);
}
