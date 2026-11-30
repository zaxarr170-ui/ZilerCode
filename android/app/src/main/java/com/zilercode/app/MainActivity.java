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
