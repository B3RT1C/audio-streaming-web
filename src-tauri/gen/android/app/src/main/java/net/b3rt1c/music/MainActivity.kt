package net.b3rt1c.music

import android.Manifest
import android.app.PictureInPictureParams
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.util.Rational
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

class MainActivity : TauriActivity() {
    private var webView: WebView? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
    }

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        this.webView = webView
        WidgetBridge.webView = webView
        webView.settings.mediaPlaybackRequiresUserGesture = false
        if (Build.VERSION.SDK_INT >= 26) {
            webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        }
        webView.addJavascriptInterface(PlaybackBridge(this), "MusicaAndroid")
        ensureNotificationPermission()
    }

    override fun onPause() {
        super.onPause()
        if (PlaybackService.holding) {
            // The song plays in PlaybackService. This only keeps the page clock moving.
            webView?.onResume()
            webView?.resumeTimers()
        }
    }

    override fun onStop() {
        super.onStop()
        if (PlaybackService.holding) {
            webView?.onResume()
            webView?.resumeTimers()
        }
    }

    override fun onDestroy() {
        if (WidgetBridge.webView === webView) {
            WidgetBridge.webView = null
        }
        super.onDestroy()
    }

    fun enterPip() {
        if (Build.VERSION.SDK_INT < 26 || isInPictureInPictureMode) {
            return
        }
        val params = PictureInPictureParams.Builder()
            .setAspectRatio(Rational(16, 9))
            .build()
        enterPictureInPictureMode(params)
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        WidgetBridge.pip(isInPictureInPictureMode)
    }

    fun ensureNotificationPermission() {
        if (Build.VERSION.SDK_INT < 33) {
            return
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
            return
        }
        ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 41)
    }
}
