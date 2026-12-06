package home.wall.dashboard

import kotlinx.serialization.Serializable
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/** GET /api/app/version: the app file the server offers right now. */
@Serializable
data class AppVersion(
    val versionCode: Long,
    val versionName: String = "",
    val sha256: String,
    val size: Long,
    val url: String = "/app.apk",
)

/** Android refuses a versionCode above this, so an offer above it could never install. */
const val MAX_VERSION_CODE = 2_100_000_000L

/** Largest app file the tablet will take. The app is ~2 MB; this only stops a runaway download. */
const val MAX_APK_BYTES = 100L * 1024 * 1024

private val SHA256 = Regex("^[0-9a-f]{64}$")

/** The url must be a path on the same server: never a host the version reply chooses. */
fun safeApkPath(url: String): Boolean = url.startsWith("/") && !url.startsWith("//") && !url.contains('\\') && !url.contains("..") && url.none { it.isWhitespace() || it.code < 0x20 }

sealed interface VersionCheck {
    data class Newer(val v: AppVersion) : VersionCheck
    data object Current : VersionCheck
    data class Failed(val message: String) : VersionCheck
}

/** Ask the server for its app file and compare it with the installed [installedCode]. Never throws. */
fun checkVersion(http: Http, installedCode: Long): VersionCheck {
    val res = try {
        http.request("GET", "/api/app/version", emptyMap(), null)
    } catch (_: Exception) {
        return VersionCheck.Failed("the home server is not reachable")
    }
    if (res.status == 404) return VersionCheck.Current
    if (!res.ok) return VersionCheck.Failed("server said ${res.status}")
    val v = try {
        WallJson.decodeFromString(AppVersion.serializer(), res.body)
    } catch (_: Exception) {
        return VersionCheck.Failed("the server's version reply is not readable")
    }
    if (v.versionCode !in 1..MAX_VERSION_CODE || !SHA256.matches(v.sha256) || v.size !in 1..MAX_APK_BYTES || !safeApkPath(v.url)) return VersionCheck.Failed("the server's version reply is not valid")
    return if (v.versionCode > installedCode) VersionCheck.Newer(v) else VersionCheck.Current
}

sealed interface Download {
    data class Ok(val file: File) : Download
    data class Failed(val message: String) : Download
}

/** Opens a GET on the server; returns status and body stream. Swappable in tests. */
fun interface Opener {
    fun open(path: String): Pair<Int, InputStream?>
}

class UrlOpener(private val base: String, private val timeoutMs: Int = 20_000) : Opener {
    override fun open(path: String): Pair<Int, InputStream?> {
        val conn = URL(base.trimEnd('/') + path).openConnection() as HttpURLConnection
        conn.connectTimeout = timeoutMs
        conn.readTimeout = timeoutMs
        conn.useCaches = false
        conn.instanceFollowRedirects = false
        val status = conn.responseCode
        return status to (if (status == 200) conn.inputStream else null)
    }
}

/**
 * Download [v] into [dir]/update.apk: written to a .part file, checked for exact size and sha256,
 * then renamed. Anything else leaves no update.apk behind. Never throws.
 */
fun downloadUpdate(opener: Opener, v: AppVersion, dir: File): Download {
    val part = File(dir, "update.apk.part")
    val dest = File(dir, "update.apk")
    dest.delete()
    part.delete()
    try {
        if (!safeApkPath(v.url) || v.size !in 1..MAX_APK_BYTES) return Download.Failed("Update not valid")
        val (status, stream) = opener.open(v.url)
        if (status != 200 || stream == null) {
            stream?.close()
            return Download.Failed("Update download failed (server said $status)")
        }
        val md = MessageDigest.getInstance("SHA-256")
        var total = 0L
        stream.use { input ->
            part.outputStream().use { out ->
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    total += n
                    if (total > v.size) break
                    md.update(buf, 0, n)
                    out.write(buf, 0, n)
                }
            }
        }
        if (total != v.size) {
            part.delete()
            return Download.Failed("Update download incomplete")
        }
        val hex = md.digest().joinToString("") { "%02x".format(it) }
        if (hex != v.sha256) {
            part.delete()
            return Download.Failed("Update file is damaged (checksum)")
        }
        if (!part.renameTo(dest)) {
            part.delete()
            return Download.Failed("Update could not be saved")
        }
        return Download.Ok(dest)
    } catch (_: IOException) {
        part.delete()
        return Download.Failed("Update download failed: the home server is not reachable")
    } catch (_: Exception) {
        part.delete()
        return Download.Failed("Update download failed")
    }
}
