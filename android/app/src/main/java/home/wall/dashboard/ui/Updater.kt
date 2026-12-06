package home.wall.dashboard.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import home.wall.dashboard.AppVersion
import home.wall.dashboard.Download
import home.wall.dashboard.Http
import home.wall.dashboard.Installer
import home.wall.dashboard.Opener
import home.wall.dashboard.Store
import home.wall.dashboard.VersionCheck
import home.wall.dashboard.checkVersion
import home.wall.dashboard.downloadUpdate
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.coroutines.CoroutineContext

/** How often the app asks the server for a newer app on its own. */
const val UPDATE_EVERY_MS = 6L * 60 * 60 * 1000

/**
 * The app updating itself: check the server, offer the update, download + verify, hand it to Android.
 * State is Compose state, read and written on the main thread; network and disk run on [io].
 *
 * Silent installs (Android 12+, Wall installed the running copy) start by themselves on the night
 * screen ([autoInstall]), once per version: a version whose install failed is only retried by a tap.
 */
class Updater(
    private val http: () -> Http,
    private val opener: () -> Opener,
    val installedCode: Long,
    private val dir: File,
    private val installer: Installer,
    private val store: Store,
    private val clock: () -> Long,
    private val io: CoroutineContext,
) {
    var offer by mutableStateOf<AppVersion?>(null)
    var busy by mutableStateOf(false)
    var message by mutableStateOf("")
    var lastCheck by mutableStateOf(0L)
    private var busySince = 0L

    /** An install whose outcome never came back (confirm screen dismissed oddly) frees the updater after 10 min. */
    private fun stuck() = busy && clock() - busySince > 10 * 60_000L

    /** Ask the server. [manual] (Setup button) also reports "up to date" and failures. */
    suspend fun check(manual: Boolean = false) {
        if (stuck()) busy = false
        if (busy) return
        lastCheck = clock()
        when (val r = withContext(io) { checkVersion(http(), installedCode) }) {
            is VersionCheck.Newer -> {
                offer = r.v
                if (manual) message = "Update ${label(r.v)} ready"
            }
            VersionCheck.Current -> {
                offer = null
                if (manual) message = "This is the latest app"
            }
            is VersionCheck.Failed -> if (manual) message = "Update check failed: ${r.message}"
        }
    }

    /**
     * A silent install (Android 12+, Wall installed itself) restarts the app, so it waits for a [quiet]
     * moment (the night screen). Once per version: a failed version is only retried by a tap.
     */
    suspend fun autoInstall(quiet: Boolean) {
        val v = offer ?: return
        if (!quiet || busy || failedCode() == v.versionCode) return
        if (!installer.silent() || !installer.canInstall()) return
        install()
    }

    /** Android lets the app reopen itself after an update. */
    fun canReopen(): Boolean = runCatching { installer.canReopen() }.getOrDefault(true)

    fun askReopen() = installer.askReopen()

    /** Download, verify and install the offered update. Safe to call twice: the second call does nothing. */
    suspend fun install() {
        val v = offer ?: return
        if (stuck()) busy = false
        if (busy) return
        if (!installer.canInstall()) {
            message = "Allow \"Install unknown apps\" for Wall, then tap Install again"
            installer.askPermission()
            return
        }
        busy = true
        busySince = clock()
        message = "Downloading update ${label(v)}…"
        val d = withContext(io) { downloadUpdate(opener(), v, dir) }
        if (d is Download.Failed) {
            busy = false
            message = d.message
            markFailed(v.versionCode)
            return
        }
        message = "Installing update ${label(v)}…"
        val started = withContext(io) { runCatching { installer.install((d as Download.Ok).file) } }
        if (started.isFailure) {
            busy = false
            message = "Update not installed: Android refused the file"
            markFailed(v.versionCode)
        }
    }

    /** PackageInstaller's outcome (from InstallEvents). On success Android restarts the app. */
    fun finished(ok: Boolean, msg: String) {
        busy = false
        message = msg
        if (!ok) offer?.let { markFailed(it.versionCode) }
        File(dir, "update.apk").delete()
    }

    fun due(now: Long): Boolean = lastCheck == 0L || now - lastCheck >= UPDATE_EVERY_MS

    private fun label(v: AppVersion) = v.versionName.ifEmpty { v.versionCode.toString() }

    private fun failedCode(): Long? = runCatching { store.get("update-failed")?.toLong() }.getOrNull()

    private fun markFailed(code: Long) {
        runCatching { store.set("update-failed", code.toString()) }
    }
}
