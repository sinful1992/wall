package home.wall.dashboard

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import java.io.File

/** Installing an app file on the tablet. The Android one is below; tests use a fake. */
interface Installer {
    /** Android lets this app install apps ("Install unknown apps" is on for Wall). */
    fun canInstall(): Boolean

    /** Open the Android screen where "Install unknown apps" is switched on for Wall. */
    fun askPermission()

    /** Android will install without asking (Android 12+, and Wall installed the running copy itself). */
    fun silent(): Boolean

    /** Android lets the app reopen itself after an update ("Display over other apps" is on for Wall). */
    fun canReopen(): Boolean = true

    /** Open the Android screen where "Display over other apps" is switched on for Wall. */
    fun askReopen() {}

    /** Hand [file] to Android. The outcome arrives later through [InstallEvents]. Throws on a failure to start. */
    fun install(file: File)
}

/** Install outcomes from [InstallResultReceiver] to whoever listens (the Updater on screen). */
object InstallEvents {
    @Volatile var listener: ((ok: Boolean, message: String) -> Unit)? = null

    fun post(ok: Boolean, message: String) {
        listener?.invoke(ok, message)
    }
}

/** What the install result says, in words for the wall. */
fun installMessage(status: Int, detail: String?): Pair<Boolean, String> = when (status) {
    PackageInstaller.STATUS_SUCCESS -> true to "Updated"
    PackageInstaller.STATUS_FAILURE_ABORTED -> false to "Update cancelled"
    PackageInstaller.STATUS_FAILURE_CONFLICT,
    PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> false to "Update not installed: it is signed with a different key"
    PackageInstaller.STATUS_FAILURE_STORAGE -> false to "Update not installed: tablet storage is full"
    PackageInstaller.STATUS_FAILURE_INVALID -> false to "Update not installed: the file is not a valid app"
    PackageInstaller.STATUS_FAILURE_BLOCKED -> false to "Update not installed: Android blocked it"
    else -> false to ("Update not installed" + (detail?.takeIf { it.isNotBlank() }?.let { ": ${it.take(120)}" } ?: ""))
}

class AndroidInstaller(private val context: Context) : Installer {
    override fun canInstall(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.packageManager.canRequestPackageInstalls()

    override fun askPermission() {
        val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { context.startActivity(intent) }
    }

    override fun canReopen(): Boolean = Settings.canDrawOverlays(context)

    override fun askReopen() {
        val intent = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${context.packageName}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { context.startActivity(intent) }
    }

    override fun silent(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return false
        val source = runCatching { context.packageManager.getInstallSourceInfo(context.packageName).installingPackageName }.getOrNull()
        return source == context.packageName
    }

    override fun install(file: File) {
        val pi = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        params.setAppPackageName(context.packageName)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        }
        val id = pi.createSession(params)
        try {
            pi.openSession(id).use { session ->
                session.openWrite("wall.apk", 0, file.length()).use { out ->
                    file.inputStream().use { it.copyTo(out) }
                    session.fsync(out)
                }
                val flags = PendingIntent.FLAG_UPDATE_CURRENT or
                    (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0)
                val result = PendingIntent.getBroadcast(
                    context,
                    id,
                    Intent(context, InstallResultReceiver::class.java).setPackage(context.packageName),
                    flags,
                )
                session.commit(result.intentSender)
            }
        } catch (e: Exception) {
            runCatching { pi.abandonSession(id) }
            throw e
        }
    }
}

/** PackageInstaller reports here: asks the person when Android needs a confirm, else passes the outcome on. */
class InstallResultReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            @Suppress("DEPRECATION")
            val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
            if (confirm != null) {
                runCatching { context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                    .onFailure { InstallEvents.post(false, "Update needs a confirm Android could not show") }
            }
            return
        }
        val (ok, message) = installMessage(status, intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE))
        InstallEvents.post(ok, message)
    }
}

/** After an update replaces the app, open it again (the wall must not sit on a blank launcher). */
class UpdatedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val open = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { context.startActivity(open) }
    }
}
