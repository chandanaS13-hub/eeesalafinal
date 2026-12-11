package ai.aura.assistant;

import android.Manifest;
import android.content.Intent;
import android.content.ClipData;
import android.speech.tts.TextToSpeech;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.activity.ComponentActivity;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.WebViewAssetLoader;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLConnection;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

public class MainActivity extends ComponentActivity {
    private static final String APP_ORIGIN_HOST = "appassets.androidplatform.net";
    private static final int PERMISSION_REQUEST = 701;
    private static final int FILE_REQUEST = 702;
    private static final int SPEECH_PERMISSION_REQUEST = 703;
    // The native HTTP bridge may only talk to devices on the local network (the robot).
    private static final Pattern LAN_HOST = Pattern.compile(
        "^(10\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}|192\\.168\\.\\d{1,3}\\.\\d{1,3}"
        + "|172\\.(1[6-9]|2\\d|3[01])\\.\\d{1,3}\\.\\d{1,3}|169\\.254\\.\\d{1,3}\\.\\d{1,3}"
        + "|[a-z0-9-]+\\.local)$");

    private WebView webView;
    private WebViewAssetLoader assetLoader;
    private PermissionRequest pendingWebPermission;
    private ValueCallback<Uri[]> fileCallback;
    private SpeechRecognizer speechRecognizer;
    private TextToSpeech tts;
    private String pendingSpeechLang = "en-US";
    private final ExecutorService network = Executors.newFixedThreadPool(2);

    @Override protected void onCreate(Bundle savedInstanceState) {
        EdgeToEdge.enable(this);
        super.onCreate(savedInstanceState);

        assetLoader = new WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
            .build();

        tts = new TextToSpeech(this, status -> { });
        webView = new WebView(this);
        webView.setBackgroundColor(0xFFF8FAFC);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xFFF8FAFC);
        root.addView(webView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);

        // Keep the page out from under the status bar / navigation bar / keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(root, (view, insets) -> {
            Insets bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            view.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
            return WindowInsetsCompat.CONSUMED;
        });

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setLoadsImagesAutomatically(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.addJavascriptInterface(new AuraBridge(), "AuraNative");

        webView.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return assetLoader.shouldInterceptRequest(request.getUrl());
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(() -> handleWebPermission(request));
            }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                                       FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                try {
                    Intent pick = params.createIntent();
                    if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    startActivityForResult(pick, FILE_REQUEST);
                } catch (Exception e) {
                    fileCallback = null;
                    callback.onReceiveValue(null);
                    return false;
                }
                return true;
            }
        });

        webView.loadUrl("https://" + APP_ORIGIN_HOST + "/assets/index.html");

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                if (webView == null) { finish(); return; }
                // The page closes its menu / goes back to Home; if it has nothing to do, leave the app.
                webView.evaluateJavascript(
                    "window.auraHandleBack ? window.auraHandleBack() : false",
                    value -> { if (!"true".equals(value)) finish(); });
            }
        });
    }

    // ---------------------------------------------------------------- JS bridge

    /** Methods here are callable from the page as window.AuraNative.*  */
    private class AuraBridge {
        @JavascriptInterface public void speak(String text, String lang) {
            runOnUiThread(() -> {
                if (tts == null) return;
                tts.setLanguage(Locale.forLanguageTag(lang));
                tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "aura");
            });
        }

        @JavascriptInterface public boolean isSpeaking() { return tts != null && tts.isSpeaking(); }
        @JavascriptInterface public void stopSpeaking() { if (tts != null) tts.stop(); }
        @JavascriptInterface public void keepAwake(boolean on) { runOnUiThread(() -> webView.setKeepScreenOn(on)); }

        @JavascriptInterface public boolean isSpeechAvailable() {
            return SpeechRecognizer.isRecognitionAvailable(MainActivity.this);
        }

        @JavascriptInterface public void startListening(String lang) {
            runOnUiThread(() -> beginListening(lang));
        }

        @JavascriptInterface public void stopListening() {
            runOnUiThread(MainActivity.this::stopRecognizer);
        }

        /** HTTP to the robot on the local network. Result goes to window.auraNativeHttp(id, status, body). */
        @JavascriptInterface public void httpRequest(String id, String method, String url, String body, int timeoutMs) {
            network.execute(() -> doHttp(id, method, url, body, Math.max(500, Math.min(timeoutMs, 10000))));
        }
    }

    private void js(String script) {
        if (webView != null) webView.evaluateJavascript(script, null);
    }

    private void jsSpeech(String method, String arg) {
        js("window.auraNativeSpeech&&window.auraNativeSpeech." + method + "(" + JSONObject.quote(arg) + ")");
    }

    // ---------------------------------------------------------------- speech

    private void beginListening(String lang) {
        if (!SpeechRecognizer.isRecognitionAvailable(this)) { jsSpeech("onError", "unavailable"); return; }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            pendingSpeechLang = lang;
            ActivityCompat.requestPermissions(this,
                new String[]{Manifest.permission.RECORD_AUDIO}, SPEECH_PERMISSION_REQUEST);
            return;
        }
        stopRecognizer();
        speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this);
        speechRecognizer.setRecognitionListener(new RecognitionListener() {
            @Override public void onReadyForSpeech(Bundle params) { jsSpeech("onReady", ""); }
            @Override public void onBeginningOfSpeech() { }
            @Override public void onRmsChanged(float rmsdB) { }
            @Override public void onBufferReceived(byte[] buffer) { }
            @Override public void onEndOfSpeech() { }
            @Override public void onPartialResults(Bundle partialResults) {
                ArrayList<String> part = partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                if (part != null && !part.isEmpty()) jsSpeech("onPartial", part.get(0));
            }
            @Override public void onEvent(int eventType, Bundle params) { }
            @Override public void onError(int error) { jsSpeech("onError", speechErrorName(error)); }
            @Override public void onResults(Bundle results) {
                ArrayList<String> matches = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                if (matches == null || matches.isEmpty()) jsSpeech("onError", "no-speech");
                else jsSpeech("onResult", matches.get(0));
            }
        });
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
        intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        speechRecognizer.startListening(intent);
    }

    private void stopRecognizer() {
        if (speechRecognizer != null) {
            try { speechRecognizer.cancel(); } catch (Exception ignored) { }
            try { speechRecognizer.destroy(); } catch (Exception ignored) { }
            speechRecognizer = null;
        }
    }

    private static String speechErrorName(int error) {
        switch (error) {
            case SpeechRecognizer.ERROR_NO_MATCH:
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT: return "no-speech";
            case SpeechRecognizer.ERROR_NETWORK:
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
            case SpeechRecognizer.ERROR_SERVER: return "network";
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS: return "not-allowed";
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY: return "busy";
            case SpeechRecognizer.ERROR_AUDIO: return "audio";
            default: return "other";
        }
    }

    // ---------------------------------------------------------------- robot HTTP (bypasses WebView CORS)

    private void doHttp(String id, String method, String url, String body, int timeoutMs) {
        int status = 0;
        String text;
        try {
            Uri uri = Uri.parse(url);
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
            if (!"http".equals(uri.getScheme()) || !LAN_HOST.matcher(host).matches()) {
                throw new IOException("Only local-network robot addresses are allowed");
            }
            HttpURLConnection conn = (HttpURLConnection) openLanConnection(new URL(url));
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            boolean post = "POST".equalsIgnoreCase(method);
            conn.setRequestMethod(post ? "POST" : "GET");
            if (post) {
                byte[] payload = (body == null ? "" : body).getBytes(StandardCharsets.UTF_8);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setFixedLengthStreamingMode(payload.length);
                try (OutputStream out = conn.getOutputStream()) { out.write(payload); }
            }
            status = conn.getResponseCode();
            InputStream in = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            text = in == null ? "" : readCapped(in, 65536);
            conn.disconnect();
        } catch (Exception e) {
            status = 0;
            text = e.getMessage() == null ? "network error" : e.getMessage();
        }
        final int finalStatus = status;
        final String finalText = text;
        runOnUiThread(() -> js("window.auraNativeHttp&&window.auraNativeHttp("
            + JSONObject.quote(id) + "," + finalStatus + "," + JSONObject.quote(finalText) + ")"));
    }

    /**
     * A phone joined to the robot's Wi-Fi (which has no internet) often keeps sending app traffic over
     * mobile data. Opening the connection through the Wi-Fi network forces it to the robot.
     */
    @SuppressWarnings("deprecation")
    private URLConnection openLanConnection(URL url) throws IOException {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            if (cm != null) {
                for (Network net : cm.getAllNetworks()) {
                    NetworkCapabilities caps = cm.getNetworkCapabilities(net);
                    if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                        return net.openConnection(url);
                    }
                }
            }
        } catch (Exception ignored) { }
        return url.openConnection();
    }

    private static String readCapped(InputStream in, int max) throws IOException {
        try (InputStream stream = in) {
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] chunk = new byte[4096];
            int read;
            while ((read = stream.read(chunk)) != -1 && buffer.size() < max) buffer.write(chunk, 0, read);
            return buffer.toString("UTF-8");
        }
    }

    // ---------------------------------------------------------------- WebView camera / mic permissions

    private void handleWebPermission(PermissionRequest request) {
        // Only our own packaged page may use the camera or microphone.
        if (request.getOrigin() == null || !APP_ORIGIN_HOST.equals(request.getOrigin().getHost())) {
            request.deny();
            return;
        }
        String[] resources = request.getResources();
        boolean needsCamera = false, needsMic = false;
        for (String r : resources) {
            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) needsCamera = true;
            if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) needsMic = true;
        }
        boolean cameraOk = !needsCamera
            || ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
        boolean micOk = !needsMic
            || ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        if (cameraOk && micOk) {
            request.grant(resources);
        } else {
            if (pendingWebPermission != null) pendingWebPermission.deny();
            pendingWebPermission = request;
            ArrayList<String> perms = new ArrayList<>();
            if (needsCamera && !cameraOk) perms.add(Manifest.permission.CAMERA);
            if (needsMic && !micOk) perms.add(Manifest.permission.RECORD_AUDIO);
            ActivityCompat.requestPermissions(this, perms.toArray(new String[0]), PERMISSION_REQUEST);
        }
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        boolean granted = results.length > 0;
        for (int result : results) if (result != PackageManager.PERMISSION_GRANTED) granted = false;

        if (requestCode == PERMISSION_REQUEST && pendingWebPermission != null) {
            if (granted) pendingWebPermission.grant(pendingWebPermission.getResources());
            else pendingWebPermission.deny();
            pendingWebPermission = null;
        } else if (requestCode == SPEECH_PERMISSION_REQUEST) {
            if (granted) beginListening(pendingSpeechLang);
            else jsSpeech("onError", "not-allowed");
        }
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == FILE_REQUEST && fileCallback != null) {
            // parseResult handles single and multiple selections.
            Uri[] uris = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            ClipData clip = resultCode == RESULT_OK && data != null ? data.getClipData() : null;
            if (clip != null) {
                uris = new Uri[clip.getItemCount()];
                for (int i = 0; i < uris.length; i++) uris[i] = clip.getItemAt(i).getUri();
            }
            fileCallback.onReceiveValue(uris);
            fileCallback = null;
        }
    }

    @Override protected void onStop() {
        stopRecognizer();
        super.onStop();
    }

    @Override protected void onDestroy() {
        stopRecognizer();
        network.shutdownNow();
        if (tts != null) tts.shutdown();
        if (webView != null) { webView.stopLoading(); webView.destroy(); webView = null; }
        super.onDestroy();
    }
}
