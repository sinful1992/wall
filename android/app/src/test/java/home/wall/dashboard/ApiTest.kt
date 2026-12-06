package home.wall.dashboard

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

class MapStore(init: Map<String, String> = emptyMap()) : Store {
    val m = init.toMutableMap()
    override fun get(key: String) = m[key]
    override fun set(key: String, value: String) {
        m[key] = value
    }
}

object ThrowingStore : Store {
    override fun get(key: String): String = throw IllegalStateException("blocked")
    override fun set(key: String, value: String) = throw IllegalStateException("blocked")
}

fun fixture(): String = ApiTest::class.java.getResource("/mock-state.json")!!.readText()

data class Call(val method: String, val path: String, val headers: Map<String, String>, val body: String?)

class ApiTest {
    private val offline = Http { _, _, _, _ -> throw IOException("offline") }
    private fun replying(status: Int, body: String = "", calls: MutableList<Call>? = null) =
        Http { m, p, h, b -> calls?.add(Call(m, p, h, b)); HttpResult(status, body) }

    @Test fun parsesTheRealMockSnapshot() {
        val s = WallJson.decodeFromString(DashState.serializer(), fixture())
        assertTrue(s.mock)
        assertEquals("Europe/London", s.config.timezone)
        assertEquals(12, s.lab.services.size)
        assertTrue(s.events.isNotEmpty())
        assertEquals(4, s.config.people.size)
    }

    @Test fun loadStateCachesFallsBackAndSurvivesBadStorage() {
        val s = MapStore()
        val good = fixture()
        val first = loadState(replying(200, good), s)
        assertFalse(first.stale)
        assertEquals(12, first.state!!.lab.services.size)
        assertEquals(good, s.m["wd-state"])

        val down = loadState(offline, s)
        assertTrue(down.stale)
        assertEquals(first.state, down.state)

        assertEquals(Loaded(first.state, true), loadState(replying(502, "<html>"), s))
        assertEquals(Loaded(null, true), loadState(offline, MapStore()))
        assertEquals(Loaded(null, true), loadState(offline, MapStore(mapOf("wd-state" to "{bad"))))
        assertEquals(false, loadState(replying(200, good), ThrowingStore).stale)
        assertEquals(Loaded(null, true), loadState(offline, ThrowingStore))
        // a 200 that is not a snapshot keeps the last good copy
        assertEquals(Loaded(first.state, true), loadState(replying(200, "{\"hello\":1}"), s))
    }

    @Test fun requestRestartPathsHeadersAndErrors() {
        val calls = mutableListOf<Call>()
        assertEquals(RestartResult(true), requestRestart(replying(202, "{}", calls), "a b", "tok"))
        assertEquals(Call("POST", "/api/restart/a%20b", mapOf("x-device-token" to "tok"), null), calls[0])
        assertEquals(RestartResult(false, 409, "already restarting"), requestRestart(replying(409, "{\"error\":\"already restarting\"}"), "a", null))
        assertEquals("HTTP 500", requestRestart(replying(500, "{}"), "a", null).error)
        assertEquals("HTTP 502", requestRestart(replying(502, "<html>"), "a", null).error)
        assertEquals(RestartResult(false, 0, "the home server is not reachable"), requestRestart(offline, "a", "t"))
        val c2 = mutableListOf<Call>()
        requestRestart(replying(401, "{}", c2), "a/b?c", null)
        assertEquals("/api/restart/a%2Fb%3Fc", c2[0].path)
        assertEquals("", c2[0].headers["x-device-token"])
    }

    @Test fun requestColorMessages() {
        val calls = mutableListOf<Call>()
        val r = requestColor(replying(401, "", calls), "person", "g", "#000000", null)
        assertTrue(r.message!!.contains("device token missing or wrong"))
        assertEquals("", calls[0].headers["x-device-token"])
        assertEquals("application/json", calls[0].headers["content-type"])
        assertEquals("{\"kind\":\"person\",\"id\":\"g\",\"color\":\"#000000\"}", calls[0].body)
        assertEquals(ColorResult(true), requestColor(replying(200), "host", "nas", "#3A5BC7", "t"))
        assertEquals("Colour not saved (server said 500).", requestColor(replying(500), "host", "nas", "#3A5BC7", "t").message)
        assertTrue(requestColor(offline, "host", "nas", "#3A5BC7", "t").message!!.contains("not reachable"))
    }

    @Test fun restartToastWording() {
        assertEquals("Device token missing or wrong: check it in Setup.", restartToast(RestartResult(false, 401, "x")))
        assertEquals("Restart failed: too many restarts, wait a minute", restartToast(RestartResult(false, 429, "too many restarts, wait a minute")))
    }

    @Test fun encodePartLikeEncodeURIComponent() {
        assertEquals("a%20b", encodePart("a b"))
        assertEquals("jellyfin", encodePart("jellyfin"))
    }
}
