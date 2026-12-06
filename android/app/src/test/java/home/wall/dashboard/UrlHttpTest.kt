package home.wall.dashboard

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.util.Collections
import kotlin.concurrent.thread

/**
 * The real HttpURLConnection client against a tiny local HTTP/1.1 server shaped like
 * backend/src/server.js (one request per connection, Connection: close).
 */
class UrlHttpTest {
    private val socket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    private val seen: MutableList<String> = Collections.synchronizedList(mutableListOf())
    private val port = socket.localPort

    init {
        thread(isDaemon = true) {
            while (!socket.isClosed) {
                val c = runCatching { socket.accept() }.getOrNull() ?: break
                c.use { conn ->
                    val input = conn.getInputStream().bufferedReader(Charsets.ISO_8859_1)
                    val (method, path) = input.readLine().split(" ")
                    val headers = mutableMapOf<String, String>()
                    while (true) {
                        val line = input.readLine() ?: break
                        if (line.isEmpty()) break
                        val i = line.indexOf(':')
                        headers[line.substring(0, i).lowercase()] = line.substring(i + 1).trim()
                    }
                    val len = headers["content-length"]?.toInt() ?: 0
                    val body = CharArray(len).also { var n = 0; while (n < len) n += input.read(it, n, len - n) }.concatToString()
                    seen += "$method $path host=${headers["host"]} token=${headers["x-device-token"]} body=$body"
                    val (status, reply) = when {
                        path == "/api/state" -> 200 to "{\"ok\":true}"
                        path.startsWith("/api/restart/") && headers["x-device-token"] != "tok" -> 401 to "{\"error\":\"device token missing or wrong\"}"
                        path.startsWith("/api/restart/") -> 202 to "{\"ok\":true}"
                        else -> 404 to "{\"error\":\"not found\"}"
                    }
                    val bytes = reply.toByteArray()
                    val out = conn.getOutputStream()
                    out.write("HTTP/1.1 $status X\r\ncontent-type: application/json\r\ncontent-length: ${bytes.size}\r\nconnection: close\r\n\r\n".toByteArray())
                    out.write(bytes)
                    out.flush()
                }
            }
        }
    }

    @After fun stop() {
        runCatching { socket.close() }
    }

    @Test fun getPostAndErrorBodies() {
        val http = UrlHttp("http://127.0.0.1:$port/")
        assertEquals(HttpResult(200, "{\"ok\":true}"), http.request("GET", "/api/state", emptyMap(), null))
        assertTrue(seen[0], seen[0].contains("host=127.0.0.1:$port"))
        assertEquals(RestartResult(true), requestRestart(http, "jellyfin", "tok"))
        assertEquals(RestartResult(false, 401, "device token missing or wrong"), requestRestart(http, "jellyfin", null))
        assertEquals(404, http.request("POST", "/api/nope", mapOf("content-type" to "application/json"), "{\"a\":1}").status)
        assertTrue(seen.last(), seen.last().endsWith("body={\"a\":1}"))
    }

    @Test(expected = IOException::class) fun unreachableThrows() {
        // port 1 (tcpmux) never has a listener; a just-closed random port can be taken by a parallel test
        UrlHttp("http://127.0.0.1:1", timeoutMs = 1000).request("GET", "/api/state", emptyMap(), null)
    }
}
