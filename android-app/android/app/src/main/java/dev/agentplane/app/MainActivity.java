package dev.agentplane.app;

import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.WebSettings;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

/**
 * agent-plane for Android: a Capacitor shell around the web UI served by your Mac.
 * The first-run page (assets/public/index.html) asks for the pairing link once, then the app opens
 * your Mac's address directly. Cookies (the pairing session and Cloudflare Access) are kept so the
 * device stays signed in.
 */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WebView web = getBridge().getWebView();
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(web, true);
        WebSettings s = web.getSettings();
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(true);
    }

    @Override
    public void onPause() {
        super.onPause();
        CookieManager.getInstance().flush(); // persist sign-in across app restarts
    }
}
