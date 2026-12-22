package dev.southerntw.pidrassil

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.IOException
import kotlin.concurrent.thread

/**
 * The app's one screen: a WebView on the keeper's page. It starts on the setup screen (the desktop app's, see
 * setup-shim.js), which connects with the saved keeper or asks for one. What the page cannot do in a WebView is here:
 * the back button (the page's pidrassilBack, public/layout.js), picking images, the microphone for Dictation, opening
 * a chat from a notification, and starting the watcher.
 */
class MainActivity : ComponentActivity() {
    companion object {
        const val ACTION_OPEN_CHAT = "dev.southerntw.pidrassil.OPEN_CHAT"
        const val ACTION_CHANGE_KEEPER = "dev.southerntw.pidrassil.CHANGE_KEEPER"
        const val EXTRA_HASH = "hash"
        /** The app is on screen: the page shows what changes, so the watcher does not notify. */
        @Volatile var inFront = false

        /** Where the bundled setup screen is served; only this origin may talk to the app. */
        private const val ASSETS = "https://appassets.androidplatform.net"
        private const val SETUP = "$ASSETS/assets/setup.html"
    }

    private lateinit var web: WebView
    private lateinit var frame: FrameLayout
    private lateinit var store: Store
    /** A chat to open once the keeper's page is up (a notification was tapped before it was). */
    private var pendingHash: String? = null
    private var fileCallback: ValueCallback<Array<Uri>>? = null

    private val pickImages = registerForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
        fileCallback?.onReceiveValue(uris.toTypedArray())
        fileCallback = null
    }
    /** The keeper's page asked for the microphone (Dictation): it gets it once Android's permission is there. */
    private var micRequest: PermissionRequest? = null
    private val askMic = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        micRequest?.let { if (granted) it.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) else it.deny() }
        micRequest = null
    }
    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) { askBattery() }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)
        Notifier.channels(this)

        // draw under the system bars, which show the frame's colour: the page's background (paintBars)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        @Suppress("DEPRECATION")
        window.statusBarColor = Color.TRANSPARENT
        // before Android 8 the navigation buttons are always white, so their bar stays dark
        @Suppress("DEPRECATION")
        if (Build.VERSION.SDK_INT >= 26) window.navigationBarColor = Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= 29) window.isNavigationBarContrastEnforced = false
        web = WebView(this)
        // a WebView draws under its own padding, so the padding goes on a frame around it: the page then ends at the
        // bars and the keyboard, and shrinks when the keyboard opens
        frame = FrameLayout(this)
        paintBars(ContextCompat.getColor(this, R.color.bg))
        frame.addView(web, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        ViewCompat.setOnApplyWindowInsetsListener(frame) { v, insets ->
            val b = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            v.setPadding(b.left, b.top, b.right, b.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(frame)

        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            // the page says "the pidrassil app sends its own" notifications when it sees this
            userAgentString = "$userAgentString pidrassil-android/${BuildConfig.VERSION_NAME}"
        }
        val assets = WebViewAssetLoader.Builder().addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this)).build()
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                assets.shouldInterceptRequest(request.url)

            // the keeper and the setup screen stay here; any other link opens in the browser
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                if (url.startsWith(ASSETS) || store.keeper?.let { url.startsWith(it.origin + "/") } == true) return false
                runCatching { startActivity(Intent(Intent.ACTION_VIEW, request.url)) }
                return true
            }

            // the keeper's page did not load: back to the setup screen, which tries again and says what went wrong
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame && !request.url.toString().startsWith(ASSETS)) view.loadUrl(SETUP)
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                pickImages.launch(params.acceptTypes.firstOrNull { it.isNotBlank() } ?: "image/*")
                return true
            }

            // the microphone, and nothing else, for the keeper's own page
            override fun onPermissionRequest(request: PermissionRequest) {
                val keeper = store.keeper?.origin
                if (keeper == null || request.origin.toString().trimEnd('/') != keeper.trimEnd('/') || !request.resources.contentEquals(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))) return request.deny()
                if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) return request.grant(request.resources)
                micRequest?.deny()
                micRequest = request
                askMic.launch(Manifest.permission.RECORD_AUDIO)
            }
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            // any page may say its background colour (public/theme.js, setup-shim.js); a colour is all this takes
            WebViewCompat.addWebMessageListener(web, "pidrassilTheme", setOf("*")) { _, message, _, isMainFrame, _ ->
                val c = message.data.orEmpty()
                if (isMainFrame && Regex("^#[0-9a-fA-F]{6}$").matches(c)) paintBars(Color.parseColor(c))
            }
            WebViewCompat.addWebMessageListener(web, "pidrassilApp", setOf(ASSETS)) { _, message, _, _, reply ->
                val m = JSONObject(message.data ?: "{}")
                command(m.optString("cmd"), m.optJSONObject("args") ?: JSONObject()) { value, error ->
                    reply.postMessage(JSONObject().put("id", m.optInt("id")).put("value", value ?: JSONObject.NULL).put("error", error ?: JSONObject.NULL).toString())
                }
            }
        }

        onBackPressedDispatcher.addCallback(this) {
            if (!web.url.orEmpty().startsWith(ASSETS)) {
                web.evaluateJavascript("(window.pidrassilBack && pidrassilBack()) === true") { r -> if (r != "true") moveTaskToBack(true) }
            } else moveTaskToBack(true)
        }

        if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) open(intent)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        open(intent)
    }

    override fun onResume() {
        super.onResume()
        inFront = true
        // opening the app turns the watcher back on
        if (store.keeper != null && !store.watching) store.watching = true
        WatcherService.start(this)
    }

    override fun onPause() {
        inFront = false
        super.onPause()
    }

    /** The page's background behind the system bars, with their icons dark on a light one and light on a dark one. */
    private fun paintBars(color: Int) {
        frame.setBackgroundColor(color)
        web.setBackgroundColor(color)
        val light = (0.299 * Color.red(color) + 0.587 * Color.green(color) + 0.114 * Color.blue(color)) > 140
        WindowCompat.getInsetsController(window, window.decorView).run {
            isAppearanceLightStatusBars = light
            isAppearanceLightNavigationBars = light && Build.VERSION.SDK_INT >= 26
        }
    }

    /** What an intent asks for: a chat (a tapped notification), the setup screen (the Change keeper shortcut), or the app. */
    private fun open(intent: Intent?) {
        val keeper = store.keeper
        when {
            intent?.action == ACTION_CHANGE_KEEPER -> web.loadUrl("$SETUP?edit=1")
            intent?.action == ACTION_OPEN_CHAT && keeper != null -> {
                val hash = intent.getStringExtra(EXTRA_HASH) ?: return
                // on the keeper's page already: it opens the chat in its hash; otherwise load it there
                if (web.url.orEmpty().startsWith(keeper.origin + "/")) web.evaluateJavascript("location.hash = ${JSONObject.quote(hash)}", null)
                else { pendingHash = hash; web.loadUrl(SETUP) }
            }
            web.url == null -> web.loadUrl(SETUP)
        }
    }

    /** The setup screen's two commands, as the desktop app has them (desktop/src-tauri/src/main.rs). */
    private fun command(cmd: String, args: JSONObject, done: (Any?, String?) -> Unit) {
        when (cmd) {
            "saved_url" -> done(store.keeper?.pageUrl() ?: "", null)
            "connect" -> thread {
                val result = try {
                    val keeper = Keeper.parse(args.optString("url"))
                    KeeperApi(keeper).check()
                    Result.success(keeper)
                } catch (e: IllegalArgumentException) { Result.failure(e) } catch (e: IOException) { Result.failure(e) }
                runOnUiThread {
                    result.onSuccess { keeper ->
                        store.keeper = keeper
                        store.watching = true
                        web.loadUrl(keeper.pageUrl(pendingHash))
                        pendingHash = null
                        done(null, null)
                        WatcherService.start(this)
                        askNotificationsOnce()
                    }.onFailure { done(null, it.message ?: "Could not connect.") }
                }
            }
            else -> done(null, "The app does not know $cmd")
        }
    }

    private fun askNotificationsOnce() {
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else askBattery()
    }

    /** Once: ask to leave the app out of battery optimisation, so the watcher keeps working with the screen off. */
    @SuppressLint("BatteryLife")
    private fun askBattery() {
        if (store.askedBattery) return
        store.askedBattery = true
        val pm = getSystemService(PowerManager::class.java)
        if (pm.isIgnoringBatteryOptimizations(packageName)) return
        runCatching { startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName"))) }
    }
}
