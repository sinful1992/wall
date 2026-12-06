package home.wall.dashboard

import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/** One HTTP exchange. Throws IOException when the server cannot be reached. */
fun interface Http {
    fun request(method: String, path: String, headers: Map<String, String>, body: String?): HttpResult
}

data class HttpResult(val status: Int, val body: String) {
    val ok get() = status in 200..299
}

/** Small key-value store (SharedPreferences on the tablet). Either call may throw. */
interface Store {
    fun get(key: String): String?
    fun set(key: String, value: String)
}

/** Plain HttpURLConnection client for the dashboard server; no extra libraries. */
class UrlHttp(private val base: String, private val timeoutMs: Int = 8_000) : Http {
    override fun request(method: String, path: String, headers: Map<String, String>, body: String?): HttpResult {
        val conn = URL(base.trimEnd('/') + path).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = timeoutMs
            conn.readTimeout = timeoutMs
            conn.useCaches = false
            conn.setRequestProperty("cache-control", "no-store")
            headers.forEach { (k, v) -> conn.setRequestProperty(k, v) }
            if (body != null) {
                conn.doOutput = true
                conn.outputStream.use { it.write(body.toByteArray()) }
            }
            val status = conn.responseCode
            val stream = if (status >= 400) conn.errorStream else conn.inputStream
            val text = stream?.bufferedReader()?.use { it.readText() } ?: ""
            return HttpResult(status, text)
        } finally {
            conn.disconnect()
        }
    }
}

data class Loaded(val state: DashState?, val stale: Boolean)

/** Fetch state; on failure fall back to the last good copy so the wall never goes blank. */
fun loadState(http: Http, store: Store): Loaded {
    try {
        val res = http.request("GET", "/api/state", emptyMap(), null)
        if (!res.ok) throw IOException("HTTP ${res.status}")
        val state = WallJson.decodeFromString(DashState.serializer(), res.body)
        try {
            store.set("wd-state", res.body)
        } catch (_: Exception) {
            // storage full or blocked
        }
        return Loaded(state, false)
    } catch (_: Exception) {
        val cached = try {
            store.get("wd-state")?.let { WallJson.decodeFromString(DashState.serializer(), it) }
        } catch (_: Exception) {
            null
        }
        return Loaded(cached, true)
    }
}

/** encodeURIComponent: spaces become %20, not '+'. */
fun encodePart(s: String): String = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

data class RestartResult(val ok: Boolean, val status: Int = 0, val error: String? = null)

fun requestRestart(http: Http, id: String, token: String?): RestartResult {
    val res = try {
        http.request("POST", "/api/restart/${encodePart(id)}", mapOf("x-device-token" to (token ?: "")), null)
    } catch (_: Exception) {
        return RestartResult(false, 0, "the home server is not reachable")
    }
    if (res.ok) return RestartResult(true)
    val error = try {
        WallJson.parseToJsonElement(res.body).jsonObject["error"]?.jsonPrimitive?.contentOrNull
    } catch (_: Exception) {
        null
    }
    return RestartResult(false, res.status, error ?: "HTTP ${res.status}")
}

data class ColorResult(val ok: Boolean, val message: String? = null)

/** Save a chip colour. Never throws: ok, or a message ready for a toast. */
fun requestColor(http: Http, kind: String, id: String, color: String, token: String?): ColorResult {
    return try {
        val body = WallJson.encodeToString(ColorBody.serializer(), ColorBody(kind, id, color))
        val res = http.request(
            "POST",
            "/api/settings/color",
            mapOf("x-device-token" to (token ?: ""), "content-type" to "application/json"),
            body,
        )
        when {
            res.ok -> ColorResult(true)
            res.status == 401 -> ColorResult(false, "Colour not saved: device token missing or wrong.")
            else -> ColorResult(false, "Colour not saved (server said ${res.status}).")
        }
    } catch (_: Exception) {
        ColorResult(false, "Colour not saved: the home server is not reachable.")
    }
}

@kotlinx.serialization.Serializable
data class ColorBody(val kind: String, val id: String, val color: String)

private fun errorOf(res: HttpResult): String = try {
    WallJson.parseToJsonElement(res.body).jsonObject["error"]?.jsonPrimitive?.contentOrNull
} catch (_: Exception) {
    null
} ?: "HTTP ${res.status}"

@kotlinx.serialization.Serializable
data class GroupBody(val group: String)

@kotlinx.serialization.Serializable
data class Skipped(val id: String = "", val reason: String = "")

@kotlinx.serialization.Serializable
data class GroupReply(val ids: List<String> = emptyList(), val skipped: List<Skipped> = emptyList())

data class GroupResult(val ok: Boolean, val ids: List<String> = emptyList(), val skipped: List<Skipped> = emptyList(), val status: Int = 0, val error: String? = null)

/** POST /api/restart-group: restarts the group's down or slow restartable services. Never throws. */
fun requestGroupRestart(http: Http, group: String, token: String?): GroupResult {
    val res = try {
        http.request(
            "POST",
            "/api/restart-group",
            mapOf("x-device-token" to (token ?: ""), "content-type" to "application/json"),
            WallJson.encodeToString(GroupBody.serializer(), GroupBody(group)),
        )
    } catch (_: Exception) {
        return GroupResult(false, status = 0, error = "the home server is not reachable")
    }
    if (!res.ok) return GroupResult(false, status = res.status, error = errorOf(res))
    val reply = try {
        WallJson.decodeFromString(GroupReply.serializer(), res.body)
    } catch (_: Exception) {
        GroupReply()
    }
    return GroupResult(true, reply.ids, reply.skipped, res.status)
}

/** Toast after a group restart, in words. */
fun groupToast(group: String, r: GroupResult): String = when {
    !r.ok && r.status == 401 -> "Device token missing or wrong: check it in Setup."
    !r.ok -> "Restart failed: ${r.error}"
    r.ids.isEmpty() && r.skipped.isEmpty() -> "Nothing in $group needs a restart."
    r.ids.isEmpty() -> "Nothing restarted: ${r.skipped.joinToString(", ") { "${it.id} (${it.reason})" }}"
    r.skipped.isEmpty() -> "Restarting ${r.ids.size} in $group."
    else -> "Restarting ${r.ids.size} in $group; skipped ${r.skipped.joinToString(", ") { "${it.id} (${it.reason})" }}."
}

@kotlinx.serialization.Serializable
data class LogsReply(val id: String = "", val lines: List<String> = emptyList(), val masked: Int = 0)

data class LogsResult(val ok: Boolean, val lines: List<String> = emptyList(), val masked: Int = 0, val error: String? = null)

/** GET /api/logs/:id: the last lines of a restartable service's log, secrets masked by the server. Never throws. */
fun requestLogs(http: Http, id: String, token: String?, lines: Int = 50): LogsResult {
    val res = try {
        http.request("GET", "/api/logs/${encodePart(id)}?lines=${lines.coerceIn(1, 200)}", mapOf("x-device-token" to (token ?: "")), null)
    } catch (_: Exception) {
        return LogsResult(false, error = "the home server is not reachable")
    }
    if (res.status == 401) return LogsResult(false, error = "device token missing or wrong")
    if (!res.ok) return LogsResult(false, error = errorOf(res))
    return try {
        val r = WallJson.decodeFromString(LogsReply.serializer(), res.body)
        LogsResult(true, r.lines, r.masked)
    } catch (_: Exception) {
        LogsResult(false, error = "the log reply is not readable")
    }
}

/** Error message the restart toast shows, as App.svelte words it. */
fun restartToast(r: RestartResult): String =
    if (r.status == 401) "Device token missing or wrong: check it in Setup." else "Restart failed: ${r.error}"

@kotlinx.serialization.Serializable
data class StuckReply(val names: List<String> = emptyList())

data class StuckResult(val ok: Boolean, val names: List<String> = emptyList(), val status: Int = 0, val error: String? = null)

/** POST /api/dns/restart-stuck: the server restarts what its own latest DNS check flagged. Never throws. */
fun requestRestartStuck(http: Http, token: String?): StuckResult {
    val res = try {
        http.request("POST", "/api/dns/restart-stuck", mapOf("x-device-token" to (token ?: "")), null)
    } catch (_: Exception) {
        return StuckResult(false, error = "the home server is not reachable")
    }
    if (!res.ok) return StuckResult(false, status = res.status, error = errorOf(res))
    val names = try {
        WallJson.decodeFromString(StuckReply.serializer(), res.body).names
    } catch (_: Exception) {
        emptyList()
    }
    return StuckResult(true, names, res.status)
}

fun stuckToast(r: StuckResult): String = when {
    r.ok && r.names.isEmpty() -> "Nothing to restart: no container is stuck now."
    r.ok -> "Restarting ${r.names.size} container${if (r.names.size == 1) "" else "s"}: ${r.names.joinToString(", ")}"
    r.status == 401 -> "Device token missing or wrong: check it in Setup."
    else -> "Restart failed: ${r.error}"
}
