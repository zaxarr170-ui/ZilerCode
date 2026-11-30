package com.zilercode.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.provider.DocumentsContract;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.ValueCallback;
import org.json.JSONObject;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;

public class MainActivity extends AppCompatActivity {
    private WebView webView;
    private ConsoleServer console;
    private ActivityResultLauncher<Uri> folderPicker;
    private ActivityResultLauncher<String[]> imagePicker;
    private ValueCallback<Uri[]> filePathCallback;
    private String folderUri = "";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        folderUri = getSharedPreferences("zilercode", MODE_PRIVATE).getString("folder_uri", "");

        folderPicker = registerForActivityResult(
                new ActivityResultContracts.OpenDocumentTree(),
                uri -> {
                    if (uri == null) return;
                    try {
                        int flags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
                        getContentResolver().takePersistableUriPermission(uri, flags);
                        folderUri = uri.toString();
                        getSharedPreferences("zilercode", MODE_PRIVATE).edit().putString("folder_uri", folderUri).apply();
                        if (console != null) console.setFolderUri(folderUri);
                        notifyFolder(folderUri);
                    } catch (Exception e) {
                        notifyFolder("");
                    }
                });

        // WebView <input type="file" accept="image/*"> без этого не открывает галерею.
        imagePicker = registerForActivityResult(
                new ActivityResultContracts.OpenDocument(),
                uri -> {
                    if (filePathCallback == null) return;
                    if (uri == null) {
                        filePathCallback.onReceiveValue(null);
                    } else {
                        try {
                            getContentResolver().takePersistableUriPermission(
                                    uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        } catch (Exception ignored) {
                        }
                        filePathCallback.onReceiveValue(new Uri[]{uri});
                    }
                    filePathCallback = null;
                });

        // Встроенная консоль поднимается вместе с приложением.
        console = new ConsoleServer(this);
        console.setFolderUri(folderUri);
        console.start();

        webView = findViewById(R.id.webview);
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);

        webView.addJavascriptInterface(new JsBridge(), "ZilerNative");
        webView.setWebViewClient(new WebViewClient());
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                filePathCallback = callback;
                try {
                    imagePicker.launch(new String[]{"image/*"});
                } catch (Exception e) {
                    filePathCallback.onReceiveValue(null);
                    filePathCallback = null;
                }
                return true;
            }
        });
        // Грузим UI из встроенного сервера, чтобы window.location.origin
        // автоматически указывал на встроенный API.
        webView.loadUrl("http://127.0.0.1:" + console.port() + "/");
    }

    private void notifyFolder(String uri) {
        if (webView == null) return;
        String safe = uri.replace("\\", "\\\\").replace("\"", "\\\"");
        webView.post(() -> webView.evaluateJavascript(
                "window.ZilerFolderChanged && window.ZilerFolderChanged(\"" + safe + "\")", null));
    }

    public class JsBridge {
        @JavascriptInterface
        public void pickFolder() {
            runOnUiThread(() -> {
                try {
                    folderPicker.launch(null);
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public String getFolder() {
            return folderUri;
        }

        @JavascriptInterface
        public void openUrl(String url) {
            runOnUiThread(() -> {
                try {
                    if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) return;
                    Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(i);
                } catch (Exception ignored) {
                }
            });
        }

        /** Ограниченное управление телефоном: только whitelist и только после подтверждения в UI. */
        @JavascriptInterface
        public String phoneAction(String action, String value) {
            final String[] result = {"ok"};
            CountDownLatch done = new CountDownLatch(1);
            runOnUiThread(() -> {
                try {
                    Intent i = null;
                    if ("open_url".equals(action)) {
                        if (value == null || !(value.startsWith("http://") || value.startsWith("https://"))) {
                            throw new Exception("только http/https");
                        }
                        i = new Intent(Intent.ACTION_VIEW, Uri.parse(value));
                    } else if ("open_app".equals(action)) {
                        String[] allowed = {"cat.narezany.margycode", "com.zilercode.app",
                                "com.google.android.youtube", "com.android.chrome",
                                "com.google.android.gm", "com.whatsapp", "com.instagram.android"};
                        boolean ok = false;
                        for (String p : allowed) if (p.equals(value)) ok = true;
                        if (!ok) throw new Exception("приложение не в whitelist");
                        i = getPackageManager().getLaunchIntentForPackage(value);
                        if (i == null) throw new Exception("приложение не установлено");
                    } else if ("dial".equals(action)) {
                        if (value == null || !value.matches("[+0-9()\\- ]{3,20}")) throw new Exception("некорректный номер");
                        i = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + value));
                    } else if ("sms".equals(action)) {
                        if (value == null || value.indexOf('|') < 0) throw new Exception("нужен формат: номер|текст");
                        String[] parts = value.split("\\|", 2);
                        if (!parts[0].matches("[+0-9()\\- ]{3,20}")) throw new Exception("некорректный номер");
                        i = new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + parts[0]));
                        i.putExtra("sms_body", parts[1]);
                    } else {
                        throw new Exception("неизвестное действие");
                    }
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(i);
                } catch (Exception e) {
                    result[0] = "ошибка: " + e.getMessage();
                } finally {
                    done.countDown();
                }
            });
            try { done.await(5, TimeUnit.SECONDS); } catch (InterruptedException ignored) { }
            return result[0];
        }
    }

    @Override
    protected void onDestroy() {
        if (console != null) console.stop();
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
