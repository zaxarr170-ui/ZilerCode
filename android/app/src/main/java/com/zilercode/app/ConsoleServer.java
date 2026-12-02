package com.zilercode.app;

import android.content.Context;
import android.net.Uri;
import android.util.Log;

import androidx.documentfile.provider.DocumentFile;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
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
    private static final int BASE_PORT = 8794;
    private static final String ZEN_BASE = "https://opencode.ai/zen/v1";
    private String localBase() { return opencode.base() + "/v1"; }

    private final Context ctx;
    private final OpencodeRuntime opencode;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private ServerSocket server;
    private volatile int port = BASE_PORT;
    private volatile boolean running = false;
    private volatile String modelsCache = "";
    private volatile long modelsCacheAt = 0L;
    private volatile String folderUri = "";

    public ConsoleServer(Context ctx) {
        this.ctx = ctx.getApplicationContext();
        this.opencode = new OpencodeRuntime(this.ctx);
    }

    public void setFolderUri(String uri) {
        this.folderUri = uri == null ? "" : uri;
    }

    public int port() {
        return port;
    }

    public void start() {
        if (running) return;
        try {
            IOException last = null;
            // Если порт занят другой консолью, тихо уходим на следующий свободный.
            for (int candidate = BASE_PORT; candidate < BASE_PORT + 10; candidate++) {
                ServerSocket s = new ServerSocket();
                try {
                    s.setReuseAddress(true);
                    s.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), candidate), 32);
                    server = s;
                    port = candidate;
                    last = null;
                    break;
                } catch (IOException e) {
                    last = e;
                    try { s.close(); } catch (IOException ignored) { }
                }
            }
            if (server == null) throw last != null ? last : new IOException("no free port");
            running = true;
            pool.execute(this::acceptLoop);
            // Тяжёлый запуск opencode — в фоне, чтобы не вешать UI-поток.
            pool.execute(opencode::start);
            Log.i(TAG, "console ready @ http://127.0.0.1:" + port + "/");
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
        String host;
        String origin;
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
                } else if (name.equals("host")) {
                    req.host = value;
                } else if (name.equals("origin")) {
                    req.origin = value;
                }
            }

            if (length < 0 || length > MAX_BODY) {
                sendJson(out, 413, "{\"error\":\"Слишком большой запрос\"}");
                return;
            }
            // Защита от чужих страниц и DNS-rebinding: принимаем только свой хост и свой origin.
            if (!requestAllowed(req)) {
                sendJson(out, 403, "{\"error\":\"forbidden origin\"}");
                return;
            }

            req.body = length > 0 ? readExact(in, length) : new byte[0];

            if (req.method.equals("OPTIONS")) {
                sendEmpty(out, 204, cors());
                return;
            }

            route(req, out);
        } catch (Exception e) {
            Log.w(TAG, "handle: " + e.getMessage());
        }
    }

    private static final int MAX_BODY = 32 << 20;

    private boolean requestAllowed(Request req) {
        if (req.host != null) {
            String h = req.host.toLowerCase(Locale.ROOT);
            if (!(h.equals("127.0.0.1") || h.startsWith("127.0.0.1:") || h.equals("localhost") || h.startsWith("localhost:"))) return false;
        }
        if (req.origin != null && !req.origin.isEmpty() && !req.origin.equals("null")) {
            String o = req.origin.toLowerCase(Locale.ROOT);
            return o.equals("http://127.0.0.1:" + port) || o.equals("http://localhost:" + port);
        }
        return true;
    }

    private void route(Request req, OutputStream out) throws IOException {
        String p = req.path;

        if (p.equals("/health")) {
            sendJson(out, 200, "{\"ok\":true,\"service\":\"zilercode-android\",\"provider\":\"zen\",\"port\":" + port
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

        if (p.equals("/console/status")) {
            sendJson(out, 200, "{\"ok\":true,\"port\":" + port
                    + ",\"opencode\":" + JSONObject.quote(opencode.status())
                    + ",\"ready\":" + opencode.ready()
                    + ",\"version\":\"1.0.0\"}");
            return;
        }

        if (p.equals("/console/log")) {
            sendJson(out, 200, "{\"lines\":" + opencode.logs() + "}");
            return;
        }

        if (p.equals("/ext/models") && req.method.equals("POST")) {
            proxyExternalModels(req, out);
            return;
        }

        if (p.equals("/ext/chat/completions") && req.method.equals("POST")) {
            proxyExternalChat(req, out);
            return;
        }

        if (p.startsWith("/fs/")) {
            handleFs(req, out, p);
            return;
        }

        if (p.startsWith("/v1/")) {
            sendJson(out, 404, "{\"error\":{\"message\":" + JSONObject.quote("Unknown endpoint: " + p) + "}}");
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

        // ВАЖНО: локальный opencode serve отдаёт HTML на /v1/models — это НЕ JSON.
        // Раньше он попадал в ответ и клиент падал с "Unexpected token '<'".
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(ZEN_BASE + "/models").openConnection();
            c.setRequestMethod("GET");
            c.setConnectTimeout(8000);
            c.setReadTimeout(15000);
            c.setRequestProperty("User-Agent", "opencode/1.19.6");
            c.setRequestProperty("Authorization", "Bearer public");
            c.setRequestProperty("Accept", "application/json");
            int code = c.getResponseCode();
            String type = c.getContentType();
            if (code == 200 && type != null && type.toLowerCase(Locale.ROOT).contains("json")) {
                String body = new String(readFully(c.getInputStream(), 1 << 20), StandardCharsets.UTF_8);
                modelsCache = body;
                modelsCacheAt = now;
                c.disconnect();
                return body;
            }
            Log.w(TAG, "models: code=" + code + " type=" + type);
            c.disconnect();
        } catch (Exception e) {
            Log.w(TAG, "models from zen: " + e.getMessage());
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
            String effort = body.optString("reasoningEffort", "");
            if (messages == null) throw new Exception("messages missing");
            opencode.chat(model, messages, effort, (kind, delta) -> sendSse(out, kind, delta));
        } catch (Exception e) {
            Log.e(TAG, "opencode chat failed", e);
            sendSse(out, "error", String.valueOf(e.getMessage()));
            // Явно закрываем поток, иначе клиент примет ошибку модели за обрыв сети.
            sendSse(out, "done", "");
        }

        out.write("0\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
        out.flush();
    }

    private void sendSse(OutputStream out, String kind, String delta) {
        try {
            JSONObject chunk = new JSONObject();
            chunk.put("id", "chatcmpl-" + System.currentTimeMillis());
            chunk.put("object", "chat.completion.chunk");
            if (!"text".equals(kind) && !"reasoning".equals(kind) && !"done".equals(kind)) {
                chunk.put("event", kind);
            }
            JSONObject choice = new JSONObject();
            choice.put("index", 0);
            JSONObject d = new JSONObject();
            if ("reasoning".equals(kind)) d.put("reasoning_content", delta);
            else if ("error".equals(kind)) d.put("content", "\n\n[ошибка: " + delta + "]");
            else d.put("content", delta);
            choice.put("delta", d);
            // Клиент считает ответ готовым только когда сервер явно сказал "stop".
            choice.put("finish_reason", "done".equals(kind) ? "stop" : JSONObject.NULL);
            JSONArray choices = new JSONArray();
            choices.put(choice);
            chunk.put("choices", choices);

            String line = "data: " + chunk.toString() + "\n\n";
            byte[] b = line.getBytes(StandardCharsets.UTF_8);
            out.write((Integer.toHexString(b.length) + "\r\n").getBytes(StandardCharsets.US_ASCII));
            out.write(b);
            out.write("\r\n".getBytes(StandardCharsets.US_ASCII));
            out.flush();
        } catch (IOException e) {
            // Клиент ушёл (нажали «Стоп»): сообщаем вызывающему, чтобы остановить генерацию.
            throw new IllegalStateException("client disconnected", e);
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
        String[] bases = new String[]{localBase(), ZEN_BASE};
        Exception last = null;

        for (String base : bases) {
            HttpURLConnection c = null;
            boolean started = false;
            try {
                c = (HttpURLConnection) new URL(base + "/chat/completions").openConnection();
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setDoInput(true);
                c.setConnectTimeout(base.equals(localBase()) ? 1500 : 15000);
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
                started = true;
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
                // Заголовки уже отправлены — второй ответ в тот же сокет писать нельзя.
                if (started) return;
                Log.w(TAG, "chat via " + base + ": " + e.getMessage());
            }
        }

        String msg = last != null ? last.getMessage() : "no backend";
        sendJson(out, 502, "{\"error\":{\"message\":" + JSONObject.quote(String.valueOf(msg)) + "}}");
    }

    /* ---------- Внешние API-ключи (Gemini / OpenRouter) ---------- */

    private static String providerBase(String provider) {
        if ("gemini".equals(provider)) return "https://generativelanguage.googleapis.com/v1beta/openai";
        if ("openrouter".equals(provider)) return "https://openrouter.ai/api/v1";
        return "";
    }

    private void proxyExternalModels(Request req, OutputStream out) throws IOException {
        try {
            JSONObject b = new JSONObject(new String(req.body, StandardCharsets.UTF_8));
            String base = providerBase(b.optString("provider"));
            String key = b.optString("apiKey", "").trim();
            if (base.isEmpty()) throw new Exception("Неизвестный провайдер");
            if (key.isEmpty()) throw new Exception("API-ключ пустой");
            HttpURLConnection c = (HttpURLConnection) new URL(base + "/models").openConnection();
            c.setRequestMethod("GET");
            c.setConnectTimeout(10000);
            c.setReadTimeout(30000);
            c.setRequestProperty("Authorization", "Bearer " + key);
            c.setRequestProperty("Accept", "application/json");
            int code = c.getResponseCode();
            byte[] data = readFully(code >= 400
                    ? (c.getErrorStream() != null ? c.getErrorStream() : c.getInputStream())
                    : c.getInputStream(), 4 << 20);
            c.disconnect();
            sendBytes(out, code == 200 ? 200 : 502, "application/json; charset=utf-8", data);
        } catch (Exception e) {
            sendJson(out, 400, "{\"error\":{\"message\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}}");
        }
    }

    private void proxyExternalChat(Request req, OutputStream out) throws IOException {
        try {
            JSONObject b = new JSONObject(new String(req.body, StandardCharsets.UTF_8));
            String base = providerBase(b.optString("provider"));
            String key = b.optString("apiKey", "").trim();
            if (base.isEmpty()) throw new Exception("Неизвестный провайдер");
            if (key.isEmpty()) throw new Exception("API-ключ пустой");

            JSONObject payload = new JSONObject();
            payload.put("model", b.optString("model"));
            payload.put("messages", b.optJSONArray("messages"));
            payload.put("stream", false);
            if (b.has("max_tokens")) payload.put("max_tokens", b.optInt("max_tokens"));

            HttpURLConnection c = (HttpURLConnection) new URL(base + "/chat/completions").openConnection();
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setConnectTimeout(10000);
            c.setReadTimeout(300000);
            c.setRequestProperty("Content-Type", "application/json");
            c.setRequestProperty("Accept", "application/json");
            c.setRequestProperty("Authorization", "Bearer " + key);
            try (java.io.OutputStream os = c.getOutputStream()) {
                os.write(payload.toString().getBytes(StandardCharsets.UTF_8));
                os.flush();
            }
            int code = c.getResponseCode();
            byte[] data = readFully(code >= 400
                    ? (c.getErrorStream() != null ? c.getErrorStream() : c.getInputStream())
                    : c.getInputStream(), 8 << 20);
            c.disconnect();
            sendBytes(out, code == 200 ? 200 : 502, "application/json; charset=utf-8", data);
        } catch (Exception e) {
            sendJson(out, 400, "{\"error\":{\"message\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}}");
        }
    }

    /* ---------- Файлы внутри выбранной папки ---------- */

    private void handleFs(Request req, OutputStream out, String path) throws IOException {
        if (folderUri.isEmpty()) {
            sendJson(out, 403, "{\"error\":\"Папка не выбрана\"}");
            return;
        }
        DocumentFile root = DocumentFile.fromTreeUri(ctx, Uri.parse(folderUri));
        if (root == null || !root.canRead()) {
            sendJson(out, 403, "{\"error\":\"Нет доступа к папке\"}");
            return;
        }

        try {
            if (path.equals("/fs/status")) {
                sendJson(out, 200, "{\"ok\":true,\"folder\":" + JSONObject.quote(folderUri) + "}");
                return;
            }

            if (path.equals("/fs/list")) {
                String rel = param(req.query, "path");
                DocumentFile dir = resolve(root, rel);
                if (dir == null || !dir.isDirectory()) throw new Exception("Папка не найдена: " + rel);
                JSONArray arr = new JSONArray();
                for (DocumentFile f : dir.listFiles()) {
                    JSONObject o = new JSONObject();
                    o.put("name", f.getName());
                    o.put("dir", f.isDirectory());
                    o.put("size", f.length());
                    arr.put(o);
                }
                sendJson(out, 200, arr.toString());
                return;
            }

            if (path.equals("/fs/read")) {
                String rel = param(req.query, "path");
                DocumentFile file = resolve(root, rel);
                if (file == null || !file.isFile()) throw new Exception("Файл не найден: " + rel);
                byte[] data = readStrict(ctx.getContentResolver().openInputStream(file.getUri()), 4 << 20);
                JSONObject o = new JSONObject();
                o.put("path", rel);
                o.put("content", new String(data, StandardCharsets.UTF_8));
                sendJson(out, 200, o.toString());
                return;
            }

            JSONObject body = new JSONObject(new String(req.body, StandardCharsets.UTF_8));
            String rel = body.optString("path", "");

            if (path.equals("/fs/write")) {
                String[] parts = splitPath(rel);
                if (parts == null) throw new Exception("Некорректный путь: " + rel);
                DocumentFile parent = resolve(root, parts[0]);
                if (parent == null || !parent.isDirectory()) throw new Exception("Папка не найдена");
                DocumentFile file = parent.findFile(parts[1]);
                if (file == null) file = parent.createFile("application/octet-stream", parts[1]);
                if (file == null) throw new Exception("Не удалось создать файл");
                byte[] data = body.optString("content", "").getBytes(StandardCharsets.UTF_8);
                try (java.io.OutputStream os = ctx.getContentResolver().openOutputStream(file.getUri(), "wt")) {
                    os.write(data);
                }
                sendJson(out, 200, "{\"ok\":true,\"path\":" + JSONObject.quote(rel) + ",\"bytes\":" + data.length + "}");
                return;
            }

            if (path.equals("/fs/mkdir")) {
                String[] parts = splitPath(rel);
                if (parts == null) throw new Exception("Некорректный путь: " + rel);
                DocumentFile parent = resolve(root, parts[0]);
                if (parent == null || !parent.isDirectory()) throw new Exception("Папка не найдена");
                if (parent.findFile(parts[1]) != null) throw new Exception("Уже существует");
                if (parent.createDirectory(parts[1]) == null) throw new Exception("Не удалось создать папку");
                sendJson(out, 200, "{\"ok\":true,\"path\":" + JSONObject.quote(rel) + "}");
                return;
            }

            if (path.equals("/fs/delete")) {
                // Пустой путь = корень выбранной папки. Удалять его нельзя.
                if (splitPath(rel) == null) throw new Exception("Некорректный путь (корень удалять нельзя): " + rel);
                DocumentFile file = resolve(root, rel);
                if (file == null) throw new Exception("Файл не найден: " + rel);
                if (!file.delete()) throw new Exception("Не удалось удалить");
                sendJson(out, 200, "{\"ok\":true,\"path\":" + JSONObject.quote(rel) + "}");
                return;
            }

            sendJson(out, 404, "{\"error\":\"Unknown fs endpoint\"}");
        } catch (Exception e) {
            sendJson(out, 400, "{\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}");
        }
    }

    private static String[] splitPath(String rel) {
        if (rel == null || rel.isEmpty()) return null;
        String clean = rel.replace('\\', '/');
        while (clean.startsWith("/")) clean = clean.substring(1);
        int slash = clean.lastIndexOf('/');
        String dir = slash < 0 ? "" : clean.substring(0, slash);
        String name = slash < 0 ? clean : clean.substring(slash + 1);
        if (name.isEmpty() || name.equals(".") || name.equals("..") || name.contains("/")) return null;
        // Пустой dir означает корень выбранной папки — это допустимо.
        if (!dir.isEmpty()) {
            for (String s : dir.split("/")) {
                if (s.isEmpty() || s.equals(".") || s.equals("..")) return null;
            }
        }
        return new String[]{dir, name};
    }

    private DocumentFile resolve(DocumentFile root, String rel) {
        if (rel == null || rel.isEmpty() || rel.equals("/")) return root;
        String clean = rel.replace('\\', '/');
        while (clean.startsWith("/")) clean = clean.substring(1);
        DocumentFile cur = root;
        for (String s : clean.split("/")) {
            if (s.isEmpty() || s.equals(".") || s.equals("..")) return null;
            DocumentFile next = cur.findFile(s);
            if (next == null) return null;
            cur = next;
        }
        return cur;
    }

    private static String param(String query, String name) {
        if (query == null || query.isEmpty()) return "";
        for (String pair : query.split("&")) {
            int i = pair.indexOf('=');
            if (i < 0) continue;
            if (decode(pair.substring(0, i)).equals(name)) return decode(pair.substring(i + 1));
        }
        return "";
    }

    private static String decode(String s) {
        try {
            return java.net.URLDecoder.decode(s, StandardCharsets.UTF_8.name());
        } catch (Exception e) {
            return s;
        }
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
            sendJson(out, 404, "{\"error\":" + JSONObject.quote("not found: " + path) + "}");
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
        // CORS отключён: UI и API на одном origin, чужим страницам доступ не нужен.
        return new byte[0];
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

    /** Читает ровно length байт — иначе POST-клиент ждёт ответ, а сервер ждёт EOF. */
    private static byte[] readExact(InputStream in, int length) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream(Math.max(length, 0));
        byte[] buf = new byte[8192];
        int left = length;
        while (left > 0) {
            int n = in.read(buf, 0, Math.min(buf.length, left));
            if (n < 0) break;
            b.write(buf, 0, n);
            left -= n;
        }
        return b.toByteArray();
    }

    /** Как readFully, но вместо тихого обрезания бросает ошибку (иначе модель запишет обрезок обратно). */
    private static byte[] readStrict(InputStream in, int limit) throws IOException {
        if (in == null) throw new IOException("Не удалось открыть файл");
        try (InputStream is = in) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) != -1) {
                b.write(buf, 0, n);
                if (b.size() > limit) throw new IOException("Файл больше " + (limit >> 20) + " МБ — читать нельзя, иначе он будет обрезан");
            }
            return b.toByteArray();
        }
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
