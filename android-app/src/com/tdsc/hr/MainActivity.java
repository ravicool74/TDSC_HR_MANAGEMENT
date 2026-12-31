package com.tdsc.hr;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Locale;

/** Shows the hosted TDSC HR site full screen, with the phone's camera, location, file picker and Downloads. */
public class MainActivity extends Activity {
    private static final String HOME = "https://tdsc-punch-app-gx6l.onrender.com/";
    private static final String HOST = Uri.parse(HOME).getHost();

    private static final int ASK_CAMERA = 1;
    private static final int ASK_LOCATION = 2;
    private static final int ASK_STORAGE = 3;
    private static final int PICK_FILE = 4;

    /** The site saves files through a blob link, which a WebView cannot download, so hand the bytes to the app. */
    private static final String SAVE_HOOK =
        "(()=>{const d=window.tdscHost&&window.tdscHost.downloads;if(!d||d.inApp)return;d.inApp=true;"
        + "d.save=({filename,data})=>new Promise((ok,no)=>{const r=new FileReader();"
        + "r.onload=()=>{TdscApp.saveFile(filename,String(r.result).split(',')[1]||'');ok()};"
        + "r.onerror=()=>no(r.error);r.readAsDataURL(data instanceof Blob?data:new Blob([data]))})})()";

    private WebView web;
    private LinearLayout cover;
    private ProgressBar spinner;
    private TextView message;
    private Button retry;
    private boolean failed;

    private PermissionRequest cameraRequest;
    private GeolocationPermissions.Callback locationCallback;
    private String locationOrigin;
    private ValueCallback<Uri[]> fileCallback;
    private String waitingName;
    private byte[] waitingBytes;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.WHITE);
        web = new WebView(this);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        root.addView(buildCover(), new FrameLayout.LayoutParams(-1, -1));
        root.setOnApplyWindowInsetsListener(this::keepClearOfBars);
        setContentView(root);
        setUpWeb();
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);
        }
        load();
    }

    /** New Android versions draw the app under the status bar, menu bar and keyboard. */
    private WindowInsets keepClearOfBars(View view, WindowInsets insets) {
        if (Build.VERSION.SDK_INT >= 30) {
            Insets i = insets.getInsets(
                WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            view.setPadding(i.left, i.top, i.right, i.bottom);
            return WindowInsets.CONSUMED;
        }
        view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
            insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
        return insets.consumeSystemWindowInsets();
    }

    private View buildCover() {
        int dp = Math.round(getResources().getDisplayMetrics().density);
        cover = new LinearLayout(this);
        cover.setOrientation(LinearLayout.VERTICAL);
        cover.setGravity(Gravity.CENTER);
        cover.setBackgroundColor(Color.WHITE);
        cover.setClickable(true);
        cover.setPadding(32 * dp, 0, 32 * dp, 0);
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.icon_art);
        cover.addView(logo, new LinearLayout.LayoutParams(140 * dp, 140 * dp));
        spinner = new ProgressBar(this);
        cover.addView(spinner, new LinearLayout.LayoutParams(48 * dp, 48 * dp));
        message = new TextView(this);
        message.setTextSize(16);
        message.setTextColor(0xff333333);
        message.setGravity(Gravity.CENTER);
        message.setPadding(0, 16 * dp, 0, 16 * dp);
        cover.addView(message, new LinearLayout.LayoutParams(-1, -2));
        retry = new Button(this);
        retry.setText("Try again");
        retry.setOnClickListener(v -> load());
        cover.addView(retry, new LinearLayout.LayoutParams(-2, -2));
        return cover;
    }

    private void load() {
        failed = false;
        spinner.setVisibility(View.VISIBLE);
        retry.setVisibility(View.GONE);
        message.setText("Opening TDSC HR. The first time in a while can take up to a minute.");
        cover.setVisibility(View.VISIBLE);
        web.loadUrl(HOME);
    }

    private void showFailure() {
        failed = true;
        spinner.setVisibility(View.GONE);
        retry.setVisibility(View.VISIBLE);
        message.setText("Could not reach the TDSC server. Check the internet and try again.");
        cover.setVisibility(View.VISIBLE);
    }

    private void setUpWeb() {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setGeolocationEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.addJavascriptInterface(new Bridge(), "TdscApp");
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Device());
        web.setDownloadListener((url, agent, disposition, type, size) -> download(url, disposition, type));
    }

    private static boolean ours(Uri url) {
        return url != null && "https".equals(url.getScheme()) && HOST.equals(url.getHost());
    }

    private class Pages extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (ours(url)) return false;
            String scheme = String.valueOf(url.getScheme());
            if (scheme.equals("https") || scheme.equals("http") || scheme.equals("tel")
                || scheme.equals("mailto") || scheme.equals("whatsapp")) {
                openOutside(new Intent(Intent.ACTION_VIEW, url));
            }
            return true;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (failed) return;
            cover.setVisibility(View.GONE);
            view.evaluateJavascript(SAVE_HOOK, null);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) showFailure();
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (request.isForMainFrame() && response.getStatusCode() >= 500) showFailure();
        }

        /** Android can stop the page to free memory. Start again instead of closing the app. */
        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            recreate();
            return true;
        }
    }

    private class Device extends WebChromeClient {
        @Override
        public void onPermissionRequest(PermissionRequest request) {
            boolean camera = false;
            for (String r : request.getResources()) camera |= PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r);
            if (!camera || !ours(request.getOrigin())) {
                request.deny();
            } else if (has(Manifest.permission.CAMERA)) {
                request.grant(new String[] {PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            } else {
                if (cameraRequest != null) cameraRequest.deny();
                cameraRequest = request;
                requestPermissions(new String[] {Manifest.permission.CAMERA}, ASK_CAMERA);
            }
        }

        @Override
        public void onPermissionRequestCanceled(PermissionRequest request) {
            if (request == cameraRequest) cameraRequest = null;
        }

        @Override
        public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
            if (!ours(Uri.parse(origin))) {
                callback.invoke(origin, false, false);
            } else if (has(Manifest.permission.ACCESS_FINE_LOCATION)) {
                callback.invoke(origin, true, false);
            } else {
                locationOrigin = origin;
                locationCallback = callback;
                requestPermissions(new String[] {
                    Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, ASK_LOCATION);
            }
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = callback;
            try {
                startActivityForResult(params.createIntent(), PICK_FILE);
                return true;
            } catch (ActivityNotFoundException e) {
                fileCallback = null;
                return false;
            }
        }
    }

    private boolean has(String permission) {
        return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        if (code == ASK_CAMERA && cameraRequest != null) {
            PermissionRequest request = cameraRequest;
            cameraRequest = null;
            if (has(Manifest.permission.CAMERA)) {
                request.grant(new String[] {PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            } else {
                request.deny();
                explain(Manifest.permission.CAMERA, "Punching in needs the camera. Open settings, then Permissions, and allow Camera.");
            }
        } else if (code == ASK_LOCATION && locationCallback != null) {
            boolean allowed = has(Manifest.permission.ACCESS_FINE_LOCATION);
            locationCallback.invoke(locationOrigin, allowed, false);
            locationCallback = null;
            if (!allowed) {
                explain(Manifest.permission.ACCESS_FINE_LOCATION,
                    "Punching in needs your exact location. Open settings, then Permissions, allow Location and turn on Use precise location.");
            }
        } else if (code == ASK_STORAGE && waitingBytes != null) {
            String name = waitingName;
            byte[] bytes = waitingBytes;
            waitingName = null;
            waitingBytes = null;
            if (has(Manifest.permission.WRITE_EXTERNAL_STORAGE)) save(name, bytes);
            else say("The file was not saved. Allow Storage for TDSC HR and try again.");
        }
    }

    /** Android stops asking after a refusal, so point to the settings page once it will not ask again. */
    private void explain(String permission, String text) {
        if (shouldShowRequestPermissionRationale(permission) || isFinishing()) return;
        new AlertDialog.Builder(this)
            .setMessage(text)
            .setPositiveButton("Open settings", (d, w) -> openOutside(
                new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getPackageName(), null))))
            .setNegativeButton("Not now", null)
            .show();
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (code != PICK_FILE || fileCallback == null) return;
        fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
        fileCallback = null;
    }

    private void openOutside(Intent intent) {
        try {
            startActivity(intent);
        } catch (ActivityNotFoundException e) {
            say("No app on this phone can open that.");
        }
    }

    /** Staff documents, such as a PDF, that the site links to directly. */
    private void download(String url, String disposition, String type) {
        if (!ours(Uri.parse(url))) return;
        if (Build.VERSION.SDK_INT < 29 && !has(Manifest.permission.WRITE_EXTERNAL_STORAGE)) {
            requestPermissions(new String[] {Manifest.permission.WRITE_EXTERNAL_STORAGE}, ASK_STORAGE);
            say("Allow Storage, then open the file again.");
            return;
        }
        String name = URLUtil.guessFileName(url, disposition, type);
        DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url))
            .setMimeType(type)
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
        String cookie = CookieManager.getInstance().getCookie(url);
        if (cookie != null) request.addRequestHeader("Cookie", cookie);
        getSystemService(DownloadManager.class).enqueue(request);
        say("Downloading. Open it from the notification.");
    }

    public class Bridge {
        @JavascriptInterface
        public void saveFile(String name, String base64) {
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            String safe = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "-");
            runOnUiThread(() -> save(safe, bytes));
        }
    }

    private void save(String name, byte[] bytes) {
        if (Build.VERSION.SDK_INT < 29 && !has(Manifest.permission.WRITE_EXTERNAL_STORAGE)) {
            waitingName = name;
            waitingBytes = bytes;
            requestPermissions(new String[] {Manifest.permission.WRITE_EXTERNAL_STORAGE}, ASK_STORAGE);
            return;
        }
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                values.put(MediaStore.MediaColumns.MIME_TYPE, mimeOf(name));
                Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) throw new IOException("no place to save");
                try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                    out.write(bytes);
                }
            } else {
                File folder = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                folder.mkdirs();
                try (OutputStream out = new FileOutputStream(new File(folder, name))) {
                    out.write(bytes);
                }
            }
            say("Saved in Downloads: " + name);
        } catch (IOException | RuntimeException e) {
            say("The file could not be saved. Check that the phone has free space.");
        }
    }

    private static String mimeOf(String name) {
        String ext = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        return type == null ? "application/octet-stream" : type;
    }

    private void say(String text) {
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }

    private void goBack() {
        if (cover.getVisibility() != View.VISIBLE && web.canGoBack()) web.goBack();
        else moveTaskToBack(true);
    }

    @Override
    public void onBackPressed() {
        goBack();
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onDestroy() {
        ((ViewGroup) web.getParent()).removeView(web);
        web.destroy();
        super.onDestroy();
    }
}
