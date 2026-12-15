package com.quoterbackflip.nighttv.ui

import android.annotation.SuppressLint
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.quoterbackflip.nighttv.live.KickTitleUpdater

/**
 * Kick-Anmeldung in einem eingebetteten Browserfenster. Die Weiterleitung auf
 * http://localhost/nighttv-callback wird abgefangen – es wird nie wirklich localhost geladen.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun KickLoginDialog(loginUrl: String, onRedirect: (String) -> Unit, onDismiss: () -> Unit) {
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(color = Color(0xFF0D121C), modifier = Modifier.fillMaxSize()) {
            Column {
                TextButton(onClick = onDismiss, modifier = Modifier.padding(4.dp)) { Text("Abbrechen") }
                Text("Bei Kick anmelden und den Zugriff erlauben.", fontSize = 12.sp, color = Color(0xFF94A3B8), modifier = Modifier.padding(horizontal = 12.dp))
                AndroidView(
                    modifier = Modifier.fillMaxWidth().fillMaxSize(),
                    factory = { ctx ->
                        WebView(ctx).apply {
                            settings.javaScriptEnabled = true
                            settings.domStorageEnabled = true
                            settings.databaseEnabled = true
                            settings.loadWithOverviewMode = true
                            settings.useWideViewPort = true
                            // Kick/Cloudflare blockt oft eingebettete Browser („; wv“ in der Kennung) – darum normale Chrome-Kennung.
                            settings.userAgentString = settings.userAgentString.replace("; wv", "").replace(Regex("Version/\\S+ "), "")
                            android.webkit.CookieManager.getInstance().setAcceptCookie(true)
                            android.webkit.CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
                            webViewClient = object : WebViewClient() {
                                private fun intercept(url: String): Boolean {
                                    if (!url.startsWith(KickTitleUpdater.REDIRECT_URI)) return false
                                    onRedirect(url)
                                    return true
                                }
                                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = intercept(request.url.toString())
                                override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
                                    if (intercept(url)) view.stopLoading() else super.onPageStarted(view, url, favicon)
                                }
                            }
                            loadUrl(loginUrl)
                        }
                    }
                )
            }
        }
    }
}
