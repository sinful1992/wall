package home.wall.dashboard

import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL

/** Bytes of one poster from the dashboard server, or null. The server only serves posters on the page. */
fun interface PosterSource {
    fun fetch(id: String): ByteArray?
}

private val POSTER_ID = Regex("^[0-9a-f]{32}$")
const val POSTER_MAX_BYTES = 2 * 1024 * 1024

/** GET {base}/api/jellyfin/image/{id}; anything but a 200 image under 2 MB is null. */
class UrlPosters(private val base: () -> String, private val timeoutMs: Int = 8_000) : PosterSource {
    override fun fetch(id: String): ByteArray? {
        if (!POSTER_ID.matches(id)) return null
        val conn = URL(base().trimEnd('/') + "/api/jellyfin/image/" + id).openConnection() as HttpURLConnection
        return try {
            conn.connectTimeout = timeoutMs
            conn.readTimeout = timeoutMs
            if (conn.responseCode != 200) return null
            if (conn.contentType?.startsWith("image/") != true) return null
            if (conn.contentLengthLong > POSTER_MAX_BYTES) return null
            conn.inputStream.use { input -> readCapped(input, POSTER_MAX_BYTES) }
        } catch (e: java.io.IOException) {
            null
        } finally {
            conn.disconnect()
        }
    }
}

/** Reads at most [max] bytes; null when there is more (or nothing). */
fun readCapped(input: java.io.InputStream, max: Int): ByteArray? {
    val out = ByteArrayOutputStream()
    val buf = ByteArray(16 * 1024)
    while (true) {
        val n = input.read(buf)
        if (n < 0) break
        if (out.size() + n > max) return null
        out.write(buf, 0, n)
    }
    return out.toByteArray().takeIf { it.isNotEmpty() }
}
