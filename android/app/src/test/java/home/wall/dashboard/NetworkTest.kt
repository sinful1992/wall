package home.wall.dashboard

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.compose.runtime.snapshots.Snapshot
import home.wall.dashboard.ui.DashModel
import home.wall.dashboard.ui.Shell
import home.wall.dashboard.ui.WallApp
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import java.io.IOException
import kotlin.coroutines.EmptyCoroutineContext

/** The Network page's logic (same texts as frontend logic.js) and its screen. */
class NetLogicTest {
    @Test fun bytes() {
        assertEquals("–", formatBytes(null))
        assertEquals("–", formatBytes(-1.0))
        assertEquals("–", formatBytes(Double.NaN))
        assertEquals("0 B", formatBytes(0.0))
        assertEquals("999 B", formatBytes(999.0))
        assertEquals("1.0 KB", formatBytes(1000.0))
        assertEquals("1.5 GB", formatBytes(1454824804.0))
        assertEquals("780 MB", formatBytes(779649544.0))
        assertEquals("5000 TB", formatBytes(5e15))
    }

    @Test fun counts() {
        assertEquals("49,971", formatCount(49971.0))
        assertEquals("0", formatCount(0.0))
        assertEquals("1,000,000", formatCount(1e6))
        assertEquals("-1,234", formatCount(-1234.0))
        assertEquals("–", formatCount(null))
    }

    @Test fun ages() {
        assertNull(shortAge(null))
        assertNull(shortAge(-1.0))
        assertEquals("40 s", shortAge(40.0))
        assertEquals("3 min", shortAge(180.0))
        assertEquals("2 h", shortAge(7200.0))
        assertEquals("4 d", shortAge(4 * 86400.0))
    }

    private fun net(patch: (JsonObject) -> JsonObject = { it }): Network =
        WallJson.decodeFromString(DashState.serializer(), withNetwork(snapshot("2026-12-05T10:14:50Z"), patch)).network!!

    private val NOW = isoMs("2026-12-05T10:15:00Z")

    @Test fun mockView() {
        val v = networkView(net(), NOW)!!
        assertEquals("Names resolve normally", v.verdict.text)
        assertEquals(listOf("asking", "9 ms", "21 ms", "reached"), v.path.map { it.caption })
        assertEquals(listOf(null, true, true, true), v.path.map { it.lineOk })
        assertEquals("48,213", v.pihole!!.queries)
        assertEquals("21.8%", v.pihole!!.percentText)
        assertEquals("9 devices", v.pihole!!.clients)
        assertEquals("Blocking ads", v.pihole!!.status)
        assertEquals("Last handshake 1 min ago", v.vpn!!.detail)
        assertEquals("4 of 5 online", v.devicesSummary)
        assertEquals("seen 3 h ago", v.devices!!.last().status)
        assertEquals("this server", v.devices!!.first().status)
        assertEquals("2 containers are stuck on a dead DNS address", v.containers!!.text)
        assertEquals("Restart 2", v.containers!!.button)
        assertNull(networkView(null, NOW))
    }

    @Test fun brokenView() {
        val v = networkView(
            net {
                val path = it["path"]!!.jsonArray.toMutableList()
                path[2] = JsonObject(path[2].jsonObject + mapOf("ok" to JsonPrimitive(false), "ms" to JsonNull, "detail" to JsonPrimitive("not answering")))
                path[3] = JsonObject(path[3].jsonObject + ("ok" to JsonNull))
                JsonObject(
                    it + mapOf(
                        "verdict" to JsonObject(mapOf("ok" to JsonPrimitive(false), "text" to JsonPrimitive("DNS proxy isn't answering"))),
                        "path" to JsonArray(path),
                        "pihole" to JsonObject(mapOf("queries" to JsonPrimitive(1), "clients" to JsonPrimitive(1), "blocking" to JsonPrimitive(false))),
                        "vpn" to JsonObject(mapOf("up" to JsonPrimitive(false))),
                        "devices" to JsonArray(emptyList()),
                        "containers" to JsonObject(mapOf("checked" to JsonPrimitive(3), "stuck" to JsonArray(listOf(JsonPrimitive("vaultwarden"))), "restartable" to JsonArray(emptyList()))),
                    ),
                )
            },
            NOW,
        )!!
        assertEquals(listOf("asking", "9 ms", "not answering", "unknown"), v.path.map { it.caption })
        assertEquals(listOf(null, true, false, false), v.path.map { it.lineOk })
        assertEquals("Blocking is off", v.pihole!!.status)
        assertTrue(v.pihole!!.warn)
        assertEquals("1 device", v.pihole!!.clients)
        assertEquals("–", v.pihole!!.percentText)
        assertEquals("Never connected since the tunnel started", v.vpn!!.detail)
        assertEquals("0 of 0 online", v.devicesSummary)
        // stuck but on the no-list: shown, no button, named as not touched
        assertEquals("1 container is stuck on a dead DNS address", v.containers!!.text)
        assertNull(v.containers!!.button)
        assertEquals(listOf("vaultwarden"), v.containers!!.skipped)
    }

    @Test fun brokenLinkIsAmberEvenWithBothEndsOk() {
        val v = networkView(
            net { n ->
                val path = n["path"]!!.jsonArray.toMutableList()
                path[2] = JsonObject(path[2].jsonObject + ("link" to JsonPrimitive(false)))
                JsonObject(n + ("path" to JsonArray(path)))
            },
            NOW,
        )!!
        assertEquals(listOf(null, true, false, true), v.path.map { it.lineOk })
    }

    @Test fun blindAndRestarting() {
        val blind = networkView(net { JsonObject(it + ("containers" to JsonObject(mapOf("checked" to JsonPrimitive(0), "blind" to JsonPrimitive("docker ps failed"))))) }, NOW)!!
        assertEquals("Container DNS check is blind: docker ps failed", blind.containers!!.text)
        assertTrue(blind.containers!!.warn)
        val busy = networkView(net { n -> JsonObject(n + ("containers" to JsonObject(n["containers"]!!.jsonObject + ("restarting" to JsonArray(listOf(JsonPrimitive("radarr"))))))) }, NOW)!!
        assertEquals("Restarting 1 container…", busy.containers!!.text)
        assertNull(busy.containers!!.button)
    }

    @Test fun labWarnsAboutDns() {
        val d = WallJson.decodeFromString(DashState.serializer(), withNetwork(snapshot("2026-12-05T10:14:50Z")))
        assertTrue(otherWarnings(d).any { it.id == "net-stuck" && it.title == "2 containers stuck on dead DNS" })
        val plain = WallJson.decodeFromString(DashState.serializer(), snapshot("2026-12-05T10:14:50Z"))
        assertTrue(otherWarnings(plain).none { it.id.startsWith("net-") })
    }

    @Test fun restartStuckApi() {
        fun http(status: Int, body: String, fail: Boolean = false) = object : Http {
            override fun request(method: String, path: String, headers: Map<String, String>, body2: String?): HttpResult {
                if (fail) throw IOException("down")
                assertEquals("POST", method)
                assertEquals("/api/dns/restart-stuck", path)
                assertEquals("tok", headers["x-device-token"])
                return HttpResult(status, body)
            }
        }
        val ok = requestRestartStuck(http(202, """{"ok":true,"names":["a","b"]}"""), "tok")
        assertEquals(listOf("a", "b"), ok.names)
        assertEquals("Restarting 2 containers: a, b", stuckToast(ok))
        assertEquals("Nothing to restart: no container is stuck now.", stuckToast(requestRestartStuck(http(200, """{"ok":true,"names":[]}"""), "tok")))
        assertEquals("Device token missing or wrong: check it in Setup.", stuckToast(requestRestartStuck(http(401, """{"error":"x"}"""), "tok")))
        assertEquals("Restart failed: restarted a moment ago, wait for the next check", stuckToast(requestRestartStuck(http(429, """{"error":"restarted a moment ago, wait for the next check"}"""), "tok")))
        assertEquals("Restart failed: the home server is not reachable", stuckToast(requestRestartStuck(http(0, "", fail = true), "tok")))
        assertEquals(emptyList<String>(), requestRestartStuck(http(202, "not json"), "tok").names)
    }
}

@RunWith(AndroidJUnit4::class)
@Config(sdk = [35], qualifiers = "w1280dp-h800dp-land-mdpi")
class NetworkUiTest {
    @get:Rule val rule = createComposeRule()
    private var now = isoMs("2026-12-05T10:15:00Z")
    private lateinit var server: FakeServer
    private lateinit var model: DashModel

    private fun start(state: String = withNetwork(snapshot("2026-12-05T10:14:50Z")), tok: String? = "tok") {
        server = FakeServer(state)
        model = DashModel({ server }, MapStore(), { tok }, { now }, EmptyCoroutineContext)
        rule.mainClock.autoAdvance = false
        rule.setContent { WallApp(model, Shell({ "http://192.0.2.10:8226" }, { tok != null }, "test", { _, _ -> }, {}, {})) }
        advance(100)
    }

    private fun advance(ms: Long) {
        var left = ms
        while (left > 0) {
            val step = minOf(left, 250L)
            now += step
            rule.mainClock.advanceTimeBy(step)
            left -= step
        }
    }

    /** A page change from the test thread: Compose only sees it after the apply notification. */
    private fun goTo(p: Int) {
        rule.runOnIdle { model.go(p) }
        Snapshot.sendApplyNotifications()
        advance(1000)
    }

    private fun text(s: String) = rule.onNodeWithText(s, substring = false, useUnmergedTree = true)

    @Test fun swipeTwiceReachesNetworkAndStopsThere() {
        start()
        assertEquals(3, model.pages)
        repeat(3) {
            rule.onNodeWithTag("pager").performTouchInput { swipeLeft() }
            advance(1000)
        }
        assertEquals(2, model.page)
        rule.onNodeWithTag("network").assertIsDisplayed()
        text("Names resolve normally").assertIsDisplayed()
        text("48,213").assertIsDisplayed()
        text("4 of 5 online").assertIsDisplayed()
        rule.onNodeWithTag("net-lab-pill").performClick()
        advance(1000)
        assertEquals(1, model.page)
        rule.onNodeWithTag("network-pill").performClick()
        advance(1000)
        assertEquals(2, model.page)
    }

    @Test fun restartAffectedAsksFirstThenPosts() {
        start()
        goTo(2)
        rule.onNodeWithTag("restart-stuck").performClick()
        advance(300)
        text("Restarts jellyseerr, radarr. Each is offline for a few seconds.").assertIsDisplayed()
        assertEquals(0, server.posts("/api/dns/").size)
        rule.onNodeWithTag("restart-stuck-cancel").performClick()
        advance(300)
        rule.onNodeWithTag("restart-stuck-names").assertDoesNotExist()
        rule.onNodeWithTag("restart-stuck").performClick()
        advance(300)
        rule.onNodeWithTag("restart-stuck-yes").performClick()
        advance(500)
        assertEquals(1, server.posts("/api/dns/restart-stuck").size)
        assertEquals("tok", server.posts("/api/dns/restart-stuck")[0].headers["x-device-token"])
        rule.onNodeWithTag("toast").assertIsDisplayed()
        text("Restarting 2 containers: jellyseerr, radarr").assertIsDisplayed()
    }

    @Test fun confirmTimesOut() {
        start()
        goTo(2)
        rule.onNodeWithTag("restart-stuck").performClick()
        advance(11_000)
        rule.onNodeWithTag("restart-stuck-names").assertDoesNotExist()
    }

    @Test fun wrongTokenSaysSo() {
        start()
        server.stuckStatus = 401
        server.stuckBody = """{"error":"device token missing or wrong"}"""
        goTo(2)
        rule.onNodeWithTag("restart-stuck").performClick()
        advance(300)
        rule.onNodeWithTag("restart-stuck-yes").performClick()
        advance(500)
        text("Device token missing or wrong: check it in Setup.").assertIsDisplayed()
    }

    @Test fun noTokenNoButton() {
        start(tok = null)
        goTo(2)
        text("2 containers are stuck on a dead DNS address").assertIsDisplayed()
        rule.onNodeWithTag("restart-stuck").assertDoesNotExist()
    }

    @Test fun withoutNetworkBlockOnlyTwoPagesAndNoPill() {
        start(snapshot("2026-12-05T10:14:50Z"))
        assertEquals(2, model.pages)
        model.go(2)
        assertEquals(1, model.page) // clamped
        advance(1000)
        rule.onNodeWithTag("network-pill").assertDoesNotExist()
        rule.onNodeWithTag("network").assertDoesNotExist()
    }

    @Test fun networkPageGoingAwayMovesBackToLab() {
        start()
        goTo(2)
        server.state = snapshot("2026-12-05T10:14:50Z")
        advance(31_000) // next poll
        assertEquals(1, model.page)
        rule.onNodeWithTag("lab").assertIsDisplayed()
    }

    @Test fun networkReturnsToCalendarAfterQuiet() {
        start()
        goTo(2)
        advance(125_000)
        assertEquals(0, model.page)
    }

    @Test fun emptyCardsExplainThemselves() {
        start(withNetwork(snapshot("2026-12-05T10:14:50Z")) { JsonObject(it + mapOf("pihole" to JsonNull, "vpn" to JsonNull, "devices" to JsonNull, "containers" to JsonNull)) })
        goTo(2)
        text("No numbers from Pi-hole in the last 5 min.").assertIsDisplayed()
        text("No word from the VPN in the last 5 min.").assertIsDisplayed()
        text("No device list from Tailscale in the last 5 min.").assertIsDisplayed()
        text("Container DNS check has no recent result").assertIsDisplayed()
        assertEquals(0, rule.onAllNodesWithTag("restart-stuck").fetchSemanticsNodes().size)
    }
}
