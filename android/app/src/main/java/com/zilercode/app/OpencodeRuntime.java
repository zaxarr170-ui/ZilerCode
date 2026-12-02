package com.zilercode.app;

import android.content.Context;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Свой мини-Termux внутри APK: запускает встроенный musl-бинарник opencode,
 * поднимает локальный HTTP/CONNECT-прокси (Bun не умеет сетью Android напрямую)
 * и переводит вызовы в формат OpenAI chat/completions.
 */
public class OpencodeRuntime {
    private static final String TAG = "ZCOpencode";
    private static final int BASE_PORT = 4098;
    private static final int BASE_PROXY_PORT = 8080;

    public interface DeltaSink {
        void emit(String kind, String delta);
    }

    private final Context ctx;
    private final File home;
    private final File libDir;
    private Process process;
    private ServerSocket proxy;
    private volatile int port = BASE_PORT;
    private volatile int proxyPort = BASE_PROXY_PORT;
    private volatile boolean running = false;
    private volatile boolean proxyRunning = false;
    private final AtomicReference<String> lastError = new AtomicReference<>("not started");
    private final List<String> logLines = Collections.synchronizedList(new ArrayList<>());

    public OpencodeRuntime(Context ctx) {
        this.ctx = ctx.getApplicationContext();
        this.home = new File(ctx.getFilesDir(), "opencode-home");
        this.libDir = new File(ctx.getApplicationInfo().nativeLibraryDir);
    }

    public synchronized void start() {
        if (running) return;
        try {
            prepareHome();
            writeCaBundle();
            startProxy();
            port = pickFreePort(BASE_PORT);
            startBinary();
            running = true;
            lastError.set("starting");
            log("info", "opencode runtime launched from " + libDir);
        } catch (Exception e) {
            lastError.set(String.valueOf(e.getMessage()));
            log("error", "cannot launch opencode: " + e.getMessage());
            Log.e(TAG, "cannot launch opencode", e);
        }
    }

    private void log(String level, String msg) {
        String line = "[" + level + "] " + msg;
        synchronized (logLines) {
            logLines.add(line);
            while (logLines.size() > 200) logLines.remove(0);
        }
        if ("error".equals(level)) Log.w(TAG, line);
        else Log.i(TAG, line);
    }

    public String logs() {
        JSONArray arr = new JSONArray();
        synchronized (logLines) {
            for (String line : logLines) arr.put(line);
        }
        return arr.toString();
    }

    public synchronized void stop() {
        running = false;
        proxyRunning = false;
        try {
            if (proxy != null) proxy.close();
        } catch (Exception ignored) {
        }
        if (process != null) {
            try {
                if (android.os.Build.VERSION.SDK_INT >= 26) process.destroyForcibly();
                else process.destroy();
            } catch (Throwable ignored) {
            }
        }
    }

    public String base() {
        return "http://127.0.0.1:" + port;
    }

    public String status() {
        return running ? (ready() ? "running @" + port : "starting @" + port)
                : ("error: " + lastError.get());
    }

    public boolean ready() {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(base() + "/session").openConnection();
            c.setRequestMethod("GET");
            c.setConnectTimeout(1500);
            c.setReadTimeout(1500);
            int code = c.getResponseCode();
            c.disconnect();
            if (code == 200) {
                lastError.set("ok");
                return true;
            }
            lastError.set("HTTP " + code);
        } catch (Exception e) {
            lastError.set(String.valueOf(e.getMessage()));
        }
        return false;
    }

    /* ---------- Запуск ---------- */

    private void prepareHome() {
        new File(home, "config").mkdirs();
        new File(home, "data").mkdirs();
        new File(home, "cache").mkdirs();
        new File(home, "tmp").mkdirs();
    }

    private void writeCaBundle() {
        try {
            File out = new File(home, "cacerts.pem");
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            File dir = new File("/system/etc/security/cacerts");
            File[] certs = dir.listFiles();
            if (certs != null) {
                for (File f : certs) {
                    if (!f.isFile()) continue;
                    byte[] data = readFully(new java.io.FileInputStream(f), 1 << 20);
                    b.write(data);
                    if (data.length > 0 && data[data.length - 1] != '\n') b.write('\n');
                }
            }
            try (FileOutputStream fos = new FileOutputStream(out)) {
                fos.write(b.toByteArray());
            }
        } catch (Exception e) {
            Log.w(TAG, "CA bundle: " + e.getMessage());
        }
    }

    private int pickFreePort(int from) throws Exception {
        java.io.IOException last = null;
        for (int candidate = from; candidate < from + 10; candidate++) {
            ServerSocket s = new ServerSocket();
            try {
                s.setReuseAddress(true);
                s.bind(new java.net.InetSocketAddress(InetAddress.getByName("127.0.0.1"), candidate));
                s.close();
                return candidate;
            } catch (java.io.IOException e) {
                last = e;
                try { s.close(); } catch (java.io.IOException ignored) { }
            }
        }
        throw last != null ? last : new Exception("no free opencode port");
    }

    private void startProxy() throws Exception {
        java.io.IOException last = null;
        // Порты 4098 и 8080 могут быть заняты другой консолью (например, MargyCode).
        for (int candidate = BASE_PROXY_PORT; candidate < BASE_PROXY_PORT + 10; candidate++) {
            ServerSocket s = new ServerSocket();
            try {
                s.setReuseAddress(true);
                s.bind(new java.net.InetSocketAddress(InetAddress.getByName("127.0.0.1"), candidate), 32);
                proxy = s;
                proxyPort = candidate;
                last = null;
                break;
            } catch (java.io.IOException e) {
                last = e;
                try { s.close(); } catch (java.io.IOException ignored) { }
            }
        }
        if (proxy == null) throw last != null ? last : new Exception("no free proxy port");
        proxyRunning = true;
        new Thread(this::proxyLoop, "zc-proxy").start();
    }

    private void proxyLoop() {
        while (proxyRunning) {
            try {
                Socket s = proxy.accept();
                new Thread(() -> handleProxy(s), "zc-proxy-client").start();
            } catch (Exception e) {
                if (proxyRunning) Log.w(TAG, "proxy accept: " + e.getMessage());
            }
        }
    }

    private void startBinary() throws Exception {
        File bin = new File(libDir, "libopencode.so");
        if (!bin.exists()) throw new Exception("libopencode.so not found in " + libDir);
        if (!bin.canExecute() && !bin.setExecutable(true)) throw new Exception("cannot exec " + bin);

        String[] cmd = {bin.getAbsolutePath(), "serve", "--hostname", "127.0.0.1", "--port", String.valueOf(port)};
        String[] env = {
                "HOME=" + home.getAbsolutePath(),
                "XDG_CONFIG_HOME=" + new File(home, "config").getAbsolutePath(),
                "XDG_DATA_HOME=" + new File(home, "data").getAbsolutePath(),
                "XDG_CACHE_HOME=" + new File(home, "cache").getAbsolutePath(),
                "TMPDIR=" + new File(home, "tmp").getAbsolutePath(),
                "TEMP=" + new File(home, "tmp").getAbsolutePath(),
                "TMP=" + new File(home, "tmp").getAbsolutePath(),
                "TERM=xterm-256color",
                "LANG=en_US.UTF-8",
                "HTTP_PROXY=http://127.0.0.1:" + proxyPort,
                "http_proxy=http://127.0.0.1:" + proxyPort,
                "HTTPS_PROXY=http://127.0.0.1:" + proxyPort,
                "https_proxy=http://127.0.0.1:" + proxyPort,
                "NO_PROXY=localhost,127.0.0.1",
                "no_proxy=localhost,127.0.0.1",
                "LD_LIBRARY_PATH=" + libDir.getAbsolutePath(),
                "SSL_CERT_FILE=" + new File(home, "cacerts.pem").getAbsolutePath(),
                "NODE_EXTRA_CA_CERTS=" + new File(home, "cacerts.pem").getAbsolutePath(),
                "CURL_CA_BUNDLE=" + new File(home, "cacerts.pem").getAbsolutePath(),
                "OPENCODE_DISABLE_TUI_AUDIO=1",
                "OPENCODE_EXPERIMENTAL_DISABLE_FILEWATCHER=true",
                "OPENCODE_DISABLE_AUTOUPDATE=1"
        };
        process = Runtime.getRuntime().exec(cmd, env, libDir);
        new Thread(() -> drain(process.getInputStream(), false), "zc-oc-out").start();
        new Thread(() -> drain(process.getErrorStream(), true), "zc-oc-err").start();
    }

    private void drain(InputStream in, boolean err) {
        try (BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            String line;
            while ((line = r.readLine()) != null) {
                log(err ? "stderr" : "stdout", line);
            }
        } catch (Exception ignored) {
        }
    }

    /* ---------- Локальный HTTP/CONNECT прокси ---------- */

    private void handleProxy(Socket client) {
        // CONNECT-туннель живёт в фоновых потоках после возврата из этого метода.
        // Закрытый здесь сокет даёт ECONNRESET, поэтому для туннеля его не трогаем.
        boolean tunnel = false;
        try {
            client.setSoTimeout(300000);
            InputStream in = client.getInputStream();
            OutputStream out = client.getOutputStream();
            String line = readLine(in);
            if (line == null) return;
            String[] p = line.split(" ");
            if (p.length < 2) return;

            // Пропускаем заголовки
            int length = 0;
            for (;;) {
                String h = readLine(in);
                if (h == null || h.isEmpty()) break;
                int c = h.indexOf(':');
                if (c < 0) continue;
                if (h.substring(0, c).trim().equalsIgnoreCase("Content-Length")) {
                    try {
                        length = Integer.parseInt(h.substring(c + 1).trim());
                    } catch (NumberFormatException ignored) {
                    }
                }
            }
            byte[] body = length > 0 ? readExact(in, length) : new byte[0];

            if (p[0].equalsIgnoreCase("CONNECT")) {
                String[] hp = p[1].split(":", 2);
                int port = hp.length > 1 ? Integer.parseInt(hp[1]) : 443;
                Socket up = new Socket(InetAddress.getByName(hp[0]), port);
                out.write("HTTP/1.1 200 Connection Established\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                out.flush();
                tunnel = true;
                pipe(client, up);
                return;
            }

            String target = p[1];
            if (!target.startsWith("http://") && !target.startsWith("https://")) {
                target = "https://opencode.ai" + target;
            }
            HttpURLConnection c = (HttpURLConnection) new URL(target).openConnection();
            c.setRequestMethod(p[0]);
            c.setDoInput(true);
            if (body.length > 0 || p[0].equals("POST")) {
                c.setDoOutput(true);
                try (OutputStream os = c.getOutputStream()) {
                    os.write(body);
                    os.flush();
                }
            }
            int code = c.getResponseCode();
            InputStream resp;
            if (code >= 400) resp = c.getErrorStream() != null ? c.getErrorStream() : c.getInputStream();
            else resp = c.getInputStream();
            out.write(("HTTP/1.1 " + code + " Proxy\r\n").getBytes(StandardCharsets.US_ASCII));
            out.write("Connection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
            byte[] buf = new byte[8192];
            int n;
            while ((n = resp.read(buf)) > 0) {
                out.write(buf, 0, n);
                out.flush();
            }
            c.disconnect();
        } catch (Exception e) {
            Log.w(TAG, "proxy: " + e.getMessage());
        } finally {
            if (!tunnel) {
                try {
                    client.close();
                } catch (Exception ignored) {
                }
            }
        }
    }

    private void pipe(final Socket a, final Socket b) {
        Runnable ab = copy(a, b);
        Runnable ba = copy(b, a);
        new Thread(ab, "zc-proxy-a").start();
        new Thread(ba, "zc-proxy-b").start();
    }

    private Runnable copy(final Socket from, final Socket to) {
        return () -> {
            try {
                InputStream in = from.getInputStream();
                OutputStream out = to.getOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            } catch (Exception ignored) {
            } finally {
                try {
                    to.close();
                } catch (Exception ignored) {
                }
            }
        };
    }

    /* ---------- OpenAI -> opencode ---------- */

    public void chat(String model, JSONArray messages, String reasoningEffort, DeltaSink sink) throws Exception {
        if (!ready()) throw new Exception("opencode not ready: " + lastError.get());

        JSONObject session = new JSONObject(request("POST", "/session", "{\"title\":\"zilercode\"}"));
        String sid = session.getString("id");
        String prompt = toPrompt(messages);

        JSONObject payload = new JSONObject();
        JSONObject m = new JSONObject();
        m.put("providerID", "opencode");
        m.put("modelID", model);
        payload.put("model", m);
        JSONArray parts = new JSONArray();
        JSONObject part = new JSONObject();
        part.put("type", "text");
        part.put("text", prompt.isEmpty() ? "." : prompt);
        parts.put(part);
        payload.put("parts", parts);
        payload.put("agent", "build");
        if (reasoningEffort != null && !reasoningEffort.trim().isEmpty()) {
            payload.put("reasoningEffort", reasoningEffort.trim());
        }

        ArrayBlockingQueue<Object[]> q = new ArrayBlockingQueue<>(2048);
        AtomicReference<Exception> eventError = new AtomicReference<>();
        CountDownLatch eventsReady = new CountDownLatch(1);
        AtomicReference<HttpURLConnection> eventsConn = new AtomicReference<>();
        Thread events = new Thread(() -> readEvents(sid, q, eventError, eventsReady, eventsConn), "zc-events");
        events.setDaemon(true);
        events.start();
        // Ждём подписку на события, иначе начало ответа теряется.
        eventsReady.await(3, TimeUnit.SECONDS);

        AtomicReference<String> result = new AtomicReference<>();
        AtomicReference<Exception> askError = new AtomicReference<>();
        Thread worker = new Thread(() -> {
            try {
                result.set(request("POST", "/session/" + sid + "/message", payload.toString(), 600000));
            } catch (Exception e) {
                askError.set(e);
            }
        }, "zc-ask");
        worker.setDaemon(true);
        worker.start();

        HashMap<String, String> emitted = new HashMap<>();
        emitted.put("reasoning", "");
        emitted.put("text", "");
        try {
            long deadline = System.currentTimeMillis() + 660000;
            while ((worker.isAlive() || !q.isEmpty()) && System.currentTimeMillis() < deadline) {
                Object[] e = q.poll(200, java.util.concurrent.TimeUnit.MILLISECONDS);
                if (e == null) continue;
                String kind = (String) e[0];
                String delta = (String) e[1];
                if (kind.isEmpty() || delta.isEmpty()) continue;
                try {
                    sink.emit(kind, delta);
                } catch (RuntimeException gone) {
                    // Клиент отключился («Стоп»): останавливаем генерацию на стороне opencode.
                    abortSession(sid);
                    throw gone;
                }
                if (emitted.containsKey(kind)) emitted.put(kind, emitted.get(kind) + delta);
            }
            worker.join(1000);
        } finally {
            events.interrupt();
            HttpURLConnection ec = eventsConn.get();
            if (ec != null) ec.disconnect();
        }

        if (worker.isAlive()) {
            abortSession(sid);
            deleteSession(sid);
            throw new Exception("Таймаут: модель не ответила за 10 минут");
        }
        deleteSession(sid);

        if (askError.get() != null) throw askError.get();
        if (eventError.get() != null) Log.w(TAG, "events: " + eventError.get().getMessage());

        if (result.get() != null) {
            JSONObject obj = new JSONObject(result.get());
            Map<String, String> full = partsText(obj);
            for (String kind : new String[]{"reasoning", "text"}) {
                String all = full.get(kind);
                String got = emitted.get(kind);
                // Дописываем только недостающий хвост. Раньше условие было перевёрнуто:
                // хвост терялся, а при расхождении весь текст выводился второй раз.
                if (all != null && !all.isEmpty() && all.startsWith(got) && all.length() > got.length()) {
                    sink.emit(kind, all.substring(got.length()));
                }
            }
        }
        sink.emit("done", "");
    }

    private void readEvents(String sid, ArrayBlockingQueue<Object[]> q, AtomicReference<Exception> error,
                            CountDownLatch ready, AtomicReference<HttpURLConnection> connRef) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(base() + "/event").openConnection();
            connRef.set(c);
            c.setRequestMethod("GET");
            c.setRequestProperty("Accept", "text/event-stream");
            c.setConnectTimeout(10000);
            c.setReadTimeout(660000);
            try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
                ready.countDown();
                HashMap<String, String> types = new HashMap<>();
                HashMap<String, String> pending = new HashMap<>();
                String line;
                while ((line = r.readLine()) != null && !Thread.currentThread().isInterrupted()) {
                    if (!line.startsWith("data:")) continue;
                    JSONObject ev;
                    try {
                        ev = new JSONObject(line.substring(5).trim());
                    } catch (Exception ignore) {
                        continue;
                    }
                    JSONObject props = ev.optJSONObject("properties");
                    if (props == null || !sid.equals(props.optString("sessionID"))) continue;
                    String type = ev.optString("type");
                    if (type.toLowerCase(Locale.ROOT).contains("compact")) {
                        offer(q, "compact", "Контекст сжат, продолжаю без потери нити.");
                        continue;
                    }
                    if ("message.part.updated".equals(type)) {
                        JSONObject part = props.optJSONObject("part");
                        if (part == null) continue;
                        String id = part.optString("id");
                        String kind = normalize(part.optString("type"));
                        if (!id.isEmpty() && !kind.isEmpty()) {
                            types.put(id, kind);
                            String pend = pending.remove(id);
                            if (pend != null && !pend.isEmpty()) offer(q, kind, pend);
                        }
                    } else if ("message.part.delta".equals(type) && "text".equals(props.optString("field"))) {
                        String id = props.optString("partID");
                        String delta = props.optString("delta");
                        if (delta.isEmpty()) continue;
                        String kind = types.get(id);
                        if (kind == null) pending.put(id, pending.getOrDefault(id, "") + delta);
                        else offer(q, kind, delta);
                    } else if ("session.idle".equals(type)) {
                        break;
                    }
                }
                for (Map.Entry<String, String> e : pending.entrySet()) {
                    String kind = types.getOrDefault(e.getKey(), "text");
                    if (!e.getValue().isEmpty()) offer(q, kind, e.getValue());
                }
            }
        } catch (Exception e) {
            error.set(e);
        } finally {
            ready.countDown();
            if (c != null) c.disconnect();
        }
    }

    private void abortSession(String sid) {
        try { request("POST", "/session/" + sid + "/abort", "{}", 5000); } catch (Exception ignored) { }
    }

    private void deleteSession(String sid) {
        try { request("DELETE", "/session/" + sid, null, 5000); } catch (Exception ignored) { }
    }

    private void offer(ArrayBlockingQueue<Object[]> q, String kind, String delta) {
        try {
            q.offer(new Object[]{kind, delta}, 5, java.util.concurrent.TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private static String normalize(String type) {
        if ("reasoning".equals(type) || "thinking".equals(type)) return "reasoning";
        if ("text".equals(type)) return "text";
        return "";
    }

    private static Map<String, String> partsText(JSONObject obj) {
        HashMap<String, String> out = new HashMap<>();
        out.put("text", "");
        out.put("reasoning", "");
        JSONArray parts = obj.optJSONArray("parts");
        if (parts == null) {
            JSONObject info = obj.optJSONObject("info");
            if (info != null) parts = info.optJSONArray("parts");
        }
        if (parts == null) return out;
        for (int i = 0; i < parts.length(); i++) {
            JSONObject p = parts.optJSONObject(i);
            if (p == null) continue;
            String kind = normalize(p.optString("type"));
            if (!kind.isEmpty()) out.put(kind, out.get(kind) + p.optString("text"));
        }
        return out;
    }

    /** content бывает строкой или массивом частей (текст + картинки). Раньше массив уходил в промпт сырым JSON с base64. */
    private static String contentText(JSONObject m) {
        JSONArray arr = m.optJSONArray("content");
        if (arr == null) return m.optString("content", "");
        StringBuilder sb = new StringBuilder();
        int images = 0;
        for (int i = 0; i < arr.length(); i++) {
            JSONObject part = arr.optJSONObject(i);
            if (part == null) continue;
            String type = part.optString("type");
            if ("text".equals(type)) {
                if (sb.length() > 0) sb.append("\n");
                sb.append(part.optString("text"));
            } else if ("image_url".equals(type)) {
                images++;
            }
        }
        if (images > 0) {
            if (sb.length() > 0) sb.append("\n");
            sb.append("[К сообщению приложено изображений: ").append(images)
              .append(". Встроенный транспорт пока не передаёт картинки модели.]");
        }
        return sb.toString();
    }

    private static String toPrompt(JSONArray messages) {
        StringBuilder systems = new StringBuilder();
        StringBuilder lines = new StringBuilder();
        for (int i = 0; i < messages.length(); i++) {
            JSONObject m = messages.optJSONObject(i);
            if (m == null) continue;
            String role = m.optString("role");
            String text = contentText(m);
            if (text.isEmpty()) continue;
            if ("system".equals(role)) {
                if (systems.length() > 0) systems.append("\n\n");
                systems.append(text);
            } else if ("user".equals(role)) {
                if (lines.length() > 0) lines.append("\n\n");
                lines.append(text);
            } else {
                if (lines.length() > 0) lines.append("\n\n");
                lines.append(role).append(": ").append(text);
            }
        }
        if (systems.length() > 0) return systems + "\n\n" + lines;
        return lines.toString();
    }

    private String request(String method, String path, String body) throws Exception {
        return request(method, path, body, 30000);
    }

    private String request(String method, String path, String body, int timeout) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(base() + path).openConnection();
        c.setRequestMethod(method);
        c.setConnectTimeout(10000);
        c.setReadTimeout(timeout);
        c.setRequestProperty("Content-Type", "application/json");
        c.setRequestProperty("Accept", "application/json");
        if (body != null) {
            c.setDoOutput(true);
            try (OutputStream os = c.getOutputStream()) {
                os.write(body.getBytes(StandardCharsets.UTF_8));
                os.flush();
            }
        }
        int code = c.getResponseCode();
        InputStream in = code >= 400 ? (c.getErrorStream() != null ? c.getErrorStream() : c.getInputStream()) : c.getInputStream();
        String out = new String(readFully(in, 8 << 20), StandardCharsets.UTF_8);
        c.disconnect();
        if (code >= 400) throw new Exception("HTTP " + code + ": " + out);
        return out;
    }

    /* ---------- Утилиты ---------- */

    private static String readLine(InputStream in) throws Exception {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) != -1) {
            if (c == '\n') break;
            if (c != '\r') b.write(c);
            if (b.size() > 16384) break;
        }
        return c == -1 && b.size() == 0 ? null : b.toString("UTF-8");
    }

    private static byte[] readExact(InputStream in, int length) throws Exception {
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

    private static byte[] readFully(InputStream in, int limit) throws Exception {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) != -1 && b.size() < limit) b.write(buf, 0, n);
        return b.toByteArray();
    }
}
