package home.wall.dashboard

import android.content.pm.PackageInstaller
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

class ExtrasTest {
    private fun replying(status: Int, body: String, calls: MutableList<Call>? = null) =
        Http { m, p, h, b -> calls?.add(Call(m, p, h, b)); HttpResult(status, body) }

    @Test fun groupRestartSendsGroupAndToken() {
        val calls = mutableListOf<Call>()
        val r = requestGroupRestart(replying(202, """{"ok":true,"group":"Media","ids":["jelly","immich"],"skipped":[]}""", calls), "Smart home", "tok")
        assertTrue(r.ok)
        assertEquals(listOf("jelly", "immich"), r.ids)
        assertEquals("POST", calls[0].method)
        assertEquals("/api/restart-group", calls[0].path)
        assertEquals("tok", calls[0].headers["x-device-token"])
        assertEquals("application/json", calls[0].headers["content-type"])
        assertEquals("""{"group":"Smart home"}""", calls[0].body)
        // a quote in a group name stays valid JSON
        requestGroupRestart(replying(202, "{}", calls), "A \"b\"", null)
        assertEquals("""{"group":"A \"b\""}""", calls[1].body)
        assertEquals("", calls[1].headers["x-device-token"])
    }

    @Test fun groupRestartFailures() {
        val r401 = requestGroupRestart(replying(401, """{"error":"device token missing or wrong"}"""), "Media", null)
        assertEquals("Device token missing or wrong: check it in Setup.", groupToast("Media", r401))
        val r404 = requestGroupRestart(replying(404, """{"error":"unknown group"}"""), "X", "t")
        assertEquals("Restart failed: unknown group", groupToast("X", r404))
        val off = requestGroupRestart(Http { _, _, _, _ -> throw IOException("x") }, "Media", "t")
        assertEquals("Restart failed: the home server is not reachable", groupToast("Media", off))
        val html = requestGroupRestart(replying(500, "<html>"), "Media", "t")
        assertEquals("Restart failed: HTTP 500", groupToast("Media", html))
        // a 2xx reply that is not JSON still counts as asked
        assertTrue(requestGroupRestart(replying(202, "ok"), "Media", "t").ok)
    }

    @Test fun groupToasts() {
        assertEquals("Nothing in Media needs a restart.", groupToast("Media", GroupResult(true)))
        assertEquals("Restarting 2 in Media.", groupToast("Media", GroupResult(true, listOf("a", "b"))))
        assertEquals(
            "Restarting 1 in Media; skipped b (rate limited).",
            groupToast("Media", GroupResult(true, listOf("a"), listOf(Skipped("b", "rate limited")))),
        )
        assertEquals("Nothing restarted: b (rate limited)", groupToast("Media", GroupResult(true, skipped = listOf(Skipped("b", "rate limited")))))
    }

    @Test fun logsRequest() {
        val calls = mutableListOf<Call>()
        val r = requestLogs(replying(200, """{"id":"jelly","lines":["a","b KEY=***"],"masked":1}""", calls), "jelly fin", "tok", 50)
        assertTrue(r.ok)
        assertEquals(listOf("a", "b KEY=***"), r.lines)
        assertEquals(1, r.masked)
        assertEquals("GET", calls[0].method)
        assertEquals("/api/logs/jelly%20fin?lines=50", calls[0].path)
        assertEquals("tok", calls[0].headers["x-device-token"])
        requestLogs(replying(200, "{}", calls), "a", "t", 5000)
        assertEquals("/api/logs/a?lines=200", calls[1].path)
        requestLogs(replying(200, "{}", calls), "a", "t", 0)
        assertEquals("/api/logs/a?lines=1", calls[2].path)
    }

    @Test fun logsFailures() {
        assertEquals("device token missing or wrong", requestLogs(replying(401, "{}"), "a", null).error)
        assertEquals("not a restartable service", requestLogs(replying(404, """{"error":"not a restartable service"}"""), "a", "t").error)
        assertEquals("the home server is not reachable", requestLogs(Http { _, _, _, _ -> throw IOException() }, "a", "t").error)
        val bad = requestLogs(replying(200, "nope"), "a", "t")
        assertFalse(bad.ok)
        assertEquals("the log reply is not readable", bad.error)
    }

    @Test fun activityLines() {
        val a = Activity("2026-12-05T14:02:11Z", "sonarr", "Sonarr", "restart", "tablet", "ok")
        assertEquals("14:02 · Sonarr restarted from the tablet", activityLine(a, "Europe/London"))
        assertEquals("14:02 · Sonarr restart failed from the web page", activityLine(a.copy(by = "web", result = "failed"), "Europe/London"))
        assertEquals("14:02 · Sonarr restarting with its group", activityLine(a.copy(by = "group", result = "pending"), "Europe/London"))
        assertEquals("--:-- · sonarr restarting", activityLine(Activity(at = "junk", id = "sonarr", by = "cron", result = "???"), "Europe/London"))
        assertEquals("--:-- · sonarr restarted", activityLine(Activity(at = null, id = "sonarr", result = "ok"), "Europe/London"))
    }

    @Test fun stateWithActivityAndServerParses() {
        val root = WallJson.parseToJsonElement(fixture()).jsonObjectOrThrow()
        val lab = root["lab"]!!.jsonObjectOrThrow()
        val json = kotlinx.serialization.json.JsonObject(
            root + mapOf(
                "lab" to kotlinx.serialization.json.JsonObject(lab + ("activity" to WallJson.parseToJsonElement("""[{"at":"2026-12-05T14:02:11Z","id":"jelly","name":"Jellyfin","action":"restart","by":"tablet","result":"ok","extra":1}]"""))),
                "server" to WallJson.parseToJsonElement("""{"version":"0.2.0","image":"sha-6bbed24","latest":null,"updateAvailable":false}"""),
            ),
        ).toString()
        val s = WallJson.decodeFromString(DashState.serializer(), json)
        assertEquals("Jellyfin", s.lab.activity[0].name)
        assertEquals("0.2.0", s.server?.version)
        assertEquals(null, s.server?.latest)
        // older servers send neither
        val old = WallJson.decodeFromString(DashState.serializer(), fixture())
        assertTrue(old.lab.activity.isEmpty())
        assertEquals(null, old.server)
    }

    @Test fun restartCandidatesPickDownAndSlowRestartable() {
        val items = listOf(
            Service("a", "A", status = "down", restartable = true),
            Service("b", "B", status = "slow", restartable = true),
            Service("c", "C", status = "down", restartable = false),
            Service("d", "D", status = "restarting", restartable = true),
            Service("e", "E", status = "up", restartable = true),
        )
        assertEquals(listOf("a", "b"), restartCandidates(Group("G", items, groupStatus(items))).map { it.id })
    }

    @Test fun installMessages() {
        assertEquals(true to "Updated", installMessage(PackageInstaller.STATUS_SUCCESS, null))
        assertEquals(false to "Update cancelled", installMessage(PackageInstaller.STATUS_FAILURE_ABORTED, null))
        assertTrue(installMessage(PackageInstaller.STATUS_FAILURE_CONFLICT, null).second.contains("different key"))
        assertTrue(installMessage(PackageInstaller.STATUS_FAILURE_INCOMPATIBLE, null).second.contains("different key"))
        assertTrue(installMessage(PackageInstaller.STATUS_FAILURE_STORAGE, null).second.contains("storage"))
        assertTrue(installMessage(PackageInstaller.STATUS_FAILURE_INVALID, null).second.contains("not a valid"))
        assertTrue(installMessage(PackageInstaller.STATUS_FAILURE_BLOCKED, null).second.contains("blocked"))
        assertEquals(false to "Update not installed", installMessage(PackageInstaller.STATUS_FAILURE, " "))
        assertEquals(false to "Update not installed: " + "x".repeat(120), installMessage(PackageInstaller.STATUS_FAILURE, "x".repeat(500)))
    }
}

private fun kotlinx.serialization.json.JsonElement.jsonObjectOrThrow() = this as kotlinx.serialization.json.JsonObject
