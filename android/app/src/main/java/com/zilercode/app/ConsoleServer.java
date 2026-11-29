package com.zilercode.app;

import android.content.Context;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Минимальный встроенный OpenAI-совместимый сервер ZilerCode.
 *
 * Отдаёт веб-UI из assets/www и проксирует /v1/* в Zen (бесплатные модели)
 * либо в локальный opencode serve, если он уже поднят на :4098.
 */
public class ConsoleServer {
    private static final String TAG = "ZCConsole";
    private static final int PORT = 8794;
    private static final String ZEN_BASE = "https://opencode.ai/zen/v1";
    private static final String LOCAL_BASE = "http://127.0.0.1:4098/v1";

    private final Context ctx;
    private final OpencodeRuntime opencode;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private ServerSocket server;
    private volatile boolean running = false;
    private volatile String modelsCache = "";
    private volatile long modelsCacheAt = 0L;

    public ConsoleServer(Context ctx) {
        this.ctx = ctx.getApplicationContext();
        this.opencode = new OpencodeRuntime(this.ctx);
    }

    public void start() {
        if (running) return;
        try {
            opencode.start();
            server = new ServerSocket();
            server.setReuseAddress(true);
            server.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), PORT), 32);
            running = true;
            pool.execute(this::acceptLoop);
            Log.i(TAG, "console ready @ http://127.0.0.1:" + PORT + "/");
        } catch (Exception e) {
            Log.e(TAG, "cannot start console", e);
        }
    }

    public void stop() {
        running = false;
        opencode.stop();
        try {
            if (server != null) server.close();
        } catch (IOException ignored) {
        }
        pool.shutdownNow();
    }

    private void acceptLoop() {
        while (running) {
            try {
                Socket client = server.accept();
                pool.execute(() -> handle(client));
            } catch (IOException e) {
                if (running) Log.w(TAG, "accept: " + e.getMessage());
            }
        }
    }

    /* ---------- HTTP ---------- */

    private static final class Request {
        String method;
        String path;
        String query;
        byte[] body;
        String authorization;
        String contentType;
    }

    private void handle(Socket socket) {
        try (socket) {
            socket.setSoTimeout(300000);
            InputStream in = socket.getInputStream();
            OutputStream out = socket.getOutputStream();

            String line = readLine(in);
            if (line == null || line.isEmpty()) return;
            String[] parts = line.split(" ");
            if (parts.length < 2) return;

            Request req = new Request();
            req.method = parts[0].toUpperCase(Locale.ROOT);
            String target = parts[1];
            int q = target.indexOf('?');
            req.path = q < 0 ? target : target.substring(0, q);
            req.query = q < 0 ? "" : target.substring(q + 1);
            int length = 0;

            for (;;) {
                String h = readLine(in);
                if (h == null || h.isEmpty()) break;
                int colon = h.indexOf(':');
                if (colon < 0) continue;
                String name = h.substring(0, colon).trim().toLowerCase(Locale.ROOT);
                String value = h.substring(colon + 1).trim();
                if (name.equals("content-length")) {
                    try {
                        length = Integer.parseInt(value);
                    } catch (NumberFormatException ignored) {
                    }
                } else if (name.equals("authorization")) {
                    req.authorization = value;
                } else if (name.equals("content-type")) {
                    req.contentType = value;
                }
            }

            req.body = length > 0 ? readFully(in, length) : new byte[0];

            if (req.method.equals("OPTIONS")) {
                sendEmpty(out, 204, cors());
                return;
            }

            route(req, out);
        } catch (Exception e) {
            Log.w(TAG, "handle: " + e.getMessage());
        }
    }

    private void route(Request req, OutputStream out) throws IOException {
        String p = req.path;

        if (p.equals("/health")) {
            sendJson(out, 200, "{\"ok\":true,\"service\":\"zilercode-android\",\"provider\":\"zen\",\"port\":" + PORT
                    + ",\"opencode\":" + JSONObject.quote(opencode.status()) + "}");
            return;
        }

        if (p.equals("/v1/models") || p.startsWith("/v1/models/")) {
            String models = getModels();
            sendBytes(out, 200, "application/json; charset=utf-8", models.getBytes(StandardCharsets.UTF_8));
            return;
        }

        if (p.equals("/v1/chat/completions") && req.method.equals("POST")) {
            proxyChat(req, out);
            return;
        }

        if (p.startsWith("/v1/")) {
            sendJson(out, 404, "{\"error\":{\"message\":\"Unknown endpoint: " + p + "\"}}");
            return;
        }

        serveAsset(p, out);
    }

    /* ---------- Прокси моделей ---------- */

    private String getModels() {
        long now = System.currentTimeMillis();
        if (modelsCache != null && !modelsCache.isEmpty() && now - modelsCacheAt < 300000) {
            return modelsCache;
        }

        for (String base : new String[]{LOCAL_BASE, ZEN_BASE}) {
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(base + "/models").openConnection();
                c.setRequestMethod("GET");
                c.setConnectTimeout(8000);
                c.setReadTimeout(15000);
                c.setRequestProperty("User-Agent", "opencode/1.19.6");
                c.setRequestProperty("Authorization", "Bearer public");
                c.setRequestProperty("Accept", "application/json");
                int code = c.getResponseCode();
                if (code == 200) {
                    String body = new String(readFully(c.getInputStream(), 1 << 20), StandardCharsets.UTF_8);
                    modelsCache = body;
                    modelsCacheAt = now;
                    c.disconnect();
                    return body;
                }
                c.disconnect();
            } catch (Exception e) {
                Log.w(TAG, "models from " + base + ": " + e.getMessage());
            }
        }

        return "{\"object\":\"list\",\"data\":["
                + "{\"id\":\"big-pickle\",\"object\":\"model\",\"owned_by\":\"opencode\"},"
                + "{\"id\":\"nemotron-3-5-super-vl-free\",\"object\":\"model\",\"owned_by\":\"zen\"},"
                + "{\"id\":\"deepseek-v4-1-flash-free\",\"object\":\"model\",\"owned_by\":\"zen\"},"
                + "{\"id\":\"seaglass-alpha-free\",\"object\":\"model\",\"owned_by\":\"zen\"}"
                + "]}";
    }

    /* ---------- Прокси чата (SSE стримится вживую) ---------- */

    private void proxyViaOpencode(Request req, OutputStream out) throws IOException {
        out.write("HTTP/1.1 200 OK\r\n".getBytes(StandardCharsets.US_ASCII));
        out.write("Content-Type: text/event-stream; charset=utf-8\r\n".getBytes(StandardCharsets.US_ASCII));
        out.write(cors());
        out.write("Cache-Control: no-cache\r\n".getBytes(StandardCharsets.US_ASCII));
        out.write("Transfer-Encoding: chunked\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
        out.flush();

        try {
            JSONObject body = new JSONObject(new String(req.body, StandardCharsets.UTF_8));
            String model = body.optString("model", "big-pickle");
            JSONArray messages = body.optJSONArray("messages");
            if (messages == null) throw new Exception("messages missing");
            opencode.chat(model, messages, (kind, delta) -> sendSse(out, kind, delta));
        } catch (Exception e) {
            Log.e(TAG, "opencode chat failed", e);
            sendSse(out, "error", String.valueOf(e.getMessage()));
        }

        out.write("0\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
        out.flush();
    }

    private void sendSse(OutputStream out, String kind, String delta) {
        try {
            JSONObject chunk = new JSONObject();
            chunk.put("id", "chatcmpl-" + System.currentTimeMillis());
            chunk.put("object", "chat.completion.chunk");
            JSONObject choice = new JSONObject();
            choice.put("index", 0);
            JSONObject d = new JSONObject();
            if ("reasoning".equals(kind)) d.put("reasoning_content", delta);
            else if ("error".equals(kind)) d.put("content", "\n\n[ошибка: " + delta + "]");
            else d.put("content", delta);
            choice.put("delta", d);
            choice.put("finish_reason", JSONObject.NULL);
            JSONArray choices = new JSONArray();
            choices.put(choice);
            chunk.put("choices", choices);

            String line = "data: " + chunk.toString() + "\n\n";
            byte[] b = line.getBytes(StandardCharsets.UTF_8);
            out.write((Integer.toHexString(b.length) + "\r\n").getBytes(StandardCharsets.US_ASCII));
            out.write(b);
            out.write("\r\n".getBytes(StandardCharsets.US_ASCII));
            out.flush();
        } catch (Exception e) {
            Log.w(TAG, "sse: " + e.getMessage());
        }
    }

    private void proxyChat(Request req, OutputStream out) throws IOException {
        // Встроенный opencode — основной транспорт, он проходит лимиты анонимного Zen.
        if (opencode != null && opencode.ready()) {
            proxyViaOpencode(req, out);
            return;
        }

        // fallback: уже поднятый opencode serve или прямой Zen.
        // если консоль Termux запущена. Иначе идём напрямую в Zen.
        String[] bases = new String[]{LOCAL_BASE, ZEN_BASE};
        Exception last = null;

        for (String base : bases) {
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(base + "/chat/completions").openConnection();
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setDoInput(true);
                c.setConnectTimeout(base.equals(LOCAL_BASE) ? 1500 : 15000);
                c.setReadTimeout(300000);
                c.setRequestProperty("Content-Type", req.contentType != null ? req.contentType : "application/json");
                c.setRequestProperty("Accept", "text/event-stream, application/json");
                c.setRequestProperty("User-Agent", "opencode/1.19.6");
                String auth = req.authorization;
                if (auth == null || auth.trim().isEmpty() || auth.equalsIgnoreCase("Bearer public")) {
                    auth = "Bearer public";
                }
                c.setRequestProperty("Authorization", auth);

                try (OutputStream os = c.getOutputStream()) {
                    os.write(req.body);
                    os.flush();
                }

                int code = c.getResponseCode();
                if (code >= 400) {
                    InputStream err = c.getErrorStream();
                    byte[] eb = err != null ? readFully(err, 1 << 20) : new byte[0];
                    last = new IOException("HTTP " + code + " " + new String(eb, StandardCharsets.UTF_8));
                    c.disconnect();
                    continue;
                }

                String type = c.getContentType();
                out.write(("HTTP/1.1 200 OK\r\n").getBytes(StandardCharsets.US_ASCII));
                out.write(("Content-Type: " + (type != null ? type : "application/json") + "\r\n").getBytes(StandardCharsets.US_ASCII));
                out.write(cors());
                out.write("Transfer-Encoding: chunked\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII));

                InputStream is = c.getInputStream();
                byte[] buf = new byte[4096];
                int n;
                while ((n = is.read(buf)) > 0) {
                    out.write((Integer.toHexString(n) + "\r\n").getBytes(StandardCharsets.US_ASCII));
                    out.write(buf, 0, n);
                    out.write("\r\n".getBytes(StandardCharsets.US_ASCII));
                    out.flush();
                }
                out.write("0\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                out.flush();
                is.close();
                c.disconnect();
                return;
            } catch (Exception e) {
                last = e;
                if (c != null) c.disconnect();
                Log.w(TAG, "chat via " + base + ": " + e.getMessage());
            }
        }

        String msg = last != null ? last.getMessage() : "no backend";
        sendJson(out, 502, "{\"error\":{\"message\":" + jsonEscape(String.valueOf(msg)) + "}}");
    }

    /* ---------- Статика ---------- */

    private void serveAsset(String path, OutputStream out) throws IOException {
        String rel = path.equals("/") ? "/index.html" : path;
        if (rel.contains("..")) {
            sendJson(out, 403, "{\"error\":\"forbidden\"}");
            return;
        }
        String asset = "www" + rel;
        try (InputStream is = ctx.getAssets().open(asset)) {
            byte[] data = readFully(is, 8 << 20);
            sendBytes(out, 200, contentType(asset), data);
        } catch (IOException e) {
            sendJson(out, 404, "{\"error\":\"not found: " + path + "\"}");
        }
    }

    private static String contentType(String name) {
        String n = name.toLowerCase(Locale.ROOT);
        if (n.endsWith(".html")) return "text/html; charset=utf-8";
        if (n.endsWith(".js")) return "application/javascript; charset=utf-8";
        if (n.endsWith(".css")) return "text/css; charset=utf-8";
        if (n.endsWith(".json") || n.endsWith(".webmanifest")) return "application/json; charset=utf-8";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".svg")) return "image/svg+xml";
        if (n.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    /* ---------- Утилиты ---------- */

    private static byte[] cors() {
        return ("Access-Control-Allow-Origin: *\r\n" +
                "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n" +
                "Access-Control-Allow-Headers: Content-Type, Authorization, X-Conversation-Id\r\n")
                .getBytes(StandardCharsets.US_ASCII);
    }

    private static void sendJson(OutputStream out, int code, String body) throws IOException {
        sendBytes(out, code, "application/json; charset=utf-8", body.getBytes(StandardCharsets.UTF_8));
    }

    private static void sendBytes(OutputStream out, int code, String type, byte[] body) throws IOException {
        String reason = code == 200 ? "OK" : code == 204 ? "No Content" : code == 403 ? "Forbidden" : code == 404 ? "Not Found" : "Error";
        out.write(("HTTP/1.1 " + code + " " + reason + "\r\n").getBytes(StandardCharsets.US_ASCII));
        out.write(("Content-Type: " + type + "\r\n").getBytes(StandardCharsets.US_ASCII));
        out.write(cors());
        out.write(("Content-Length: " + body.length + "\r\n").getBytes(StandardCharsets.US_ASCII));
        out.write("Connection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
        out.write(body);
        out.flush();
    }

    private static void sendEmpty(OutputStream out, int code, byte[] headers) throws IOException {
        out.write(("HTTP/1.1 " + code + " No Content\r\n").getBytes(StandardCharsets.US_ASCII));
        out.write(headers);
        out.write("Content-Length: 0\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
        out.flush();
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) != -1) {
            if (c == '\n') break;
            if (c != '\r') b.write(c);
            if (b.size() > 16384) break;
        }
        return c == -1 && b.size() == 0 ? null : b.toString(StandardCharsets.UTF_8.name());
    }

    private static byte[] readFully(InputStream in, int limit) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) != -1 && b.size() < limit) {
            b.write(buf, 0, n);
        }
        return b.toByteArray();
    }

    private static String jsonEscape(String s) {
        return s.replace("\\", "\\\\")
                .replace("\"", "\\\"")
                .replace("\n", "\\n")
                .replace("\r", "\\r");
    }
}
