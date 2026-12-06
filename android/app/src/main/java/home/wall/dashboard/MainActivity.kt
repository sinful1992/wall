package home.wall.dashboard

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import home.wall.dashboard.ui.DashModel
import home.wall.dashboard.ui.Shell
import home.wall.dashboard.ui.Updater
import home.wall.dashboard.ui.WallApp
import kotlinx.coroutines.Dispatchers

class PrefsStore(context: Context) : Store {
    private val sp = context.getSharedPreferences("wall", Context.MODE_PRIVATE)
    override fun get(key: String): String? = sp.getString(key, null)
    override fun set(key: String, value: String) {
        sp.edit().putString(key, value).apply()
    }
}

class MainActivity : ComponentActivity() {
    private lateinit var store: PrefsStore

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = PrefsStore(this)
        // a wall display: the screen stays on while the app is in front
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        hideBars()

        setContent {
            var server by remember { mutableStateOf(store.get("server") ?: BuildConfig.DEFAULT_SERVER) }
            var token by remember { mutableStateOf(store.get("token")) }
            val model = remember {
                DashModel(
                    http = { UrlHttp(server) },
                    store = store,
                    token = { token },
                    clock = System::currentTimeMillis,
                    io = Dispatchers.IO,
                )
            }
            val updater = remember(server) {
                Updater(
                    http = { UrlHttp(server) },
                    opener = { UrlOpener(server) },
                    installedCode = BuildConfig.VERSION_CODE.toLong(),
                    dir = cacheDir,
                    installer = AndroidInstaller(applicationContext),
                    store = store,
                    clock = System::currentTimeMillis,
                    io = Dispatchers.IO,
                )
            }
            DisposableEffect(updater) {
                // the install outcome arrives on a broadcast thread; state changes go to the main thread
                InstallEvents.listener = { ok, msg -> runOnUiThread { updater.finished(ok, msg) } }
                onDispose { InstallEvents.listener = null }
            }
            WallApp(
                model,
                Shell(
                    server = { server },
                    hasToken = { !token.isNullOrEmpty() },
                    version = "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})",
                    save = { s, t ->
                        store.set("server", s)
                        server = s
                        if (t != null) {
                            store.set("token", t)
                            token = t
                        }
                    },
                    androidSettings = { open(Intent(Settings.ACTION_SETTINGS)) },
                    homeSettings = { open(Intent(Settings.ACTION_HOME_SETTINGS)) },
                    posters = remember { UrlPosters({ server }) },
                ),
                pollKey = server,
                updater = updater,
            )
        }
    }

    private fun open(intent: Intent) {
        runCatching { startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            .onFailure { runCatching { startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } }
    }

    private fun hideBars() {
        WindowCompat.getInsetsController(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideBars()
    }
}
