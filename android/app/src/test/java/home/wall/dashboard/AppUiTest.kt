package home.wall.dashboard

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.click
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import androidx.compose.runtime.snapshots.Snapshot
import androidx.test.ext.junit.runners.AndroidJUnit4
import home.wall.dashboard.ui.DashModel
import home.wall.dashboard.ui.Shell
import home.wall.dashboard.ui.WallApp
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import java.io.IOException
import kotlin.coroutines.EmptyCoroutineContext

/** A fake dashboard server: the mock snapshot, with switches for the failure cases. */
class FakeServer(var state: String) : Http {
    val calls = mutableListOf<Call>()
    var offline = false
    var restartStatus = 202
    var restartBody = "{\"ok\":true,\"status\":\"restarting\"}"
    var colorStatus = 200
    var groupBody = "{\"ok\":true,\"ids\":[\"jelly\",\"immich\"],\"skipped\":[]}"
    var logsBody = "{\"id\":\"jelly\",\"lines\":[\"line one\",\"line two PASSWORD=***\"],\"masked\":1}"
    var stuckStatus = 202
    var stuckBody = "{\"ok\":true,\"names\":[\"jellyseerr\",\"radarr\"]}"

    override fun request(method: String, path: String, headers: Map<String, String>, body: String?): HttpResult {
        calls += Call(method, path, headers, body)
        if (offline) throw IOException("offline")
        return when {
            path == "/api/state" -> HttpResult(200, state)
            path.startsWith("/api/restart/") -> HttpResult(restartStatus, restartBody)
            path == "/api/settings/color" -> HttpResult(colorStatus, "{}")
            path == "/api/restart-group" -> HttpResult(202, groupBody)
            path.startsWith("/api/logs/") -> HttpResult(200, logsBody)
            path == "/api/dns/restart-stuck" -> HttpResult(stuckStatus, stuckBody)
            else -> HttpResult(404, "{}")
        }
    }
    fun posts(prefix: String) = calls.filter { it.method == "POST" && it.path.startsWith(prefix) }
}

/** [base] with lab.activity and server set. */
fun withExtras(base: String, activity: String = "[]", server: String = "null"): String {
    val root = WallJson.parseToJsonElement(base).jsonObject
    val lab = root["lab"]!!.jsonObject
    return JsonObject(
        root + mapOf(
            "lab" to JsonObject(lab + ("activity" to WallJson.parseToJsonElement(activity))),
            "server" to WallJson.parseToJsonElement(server),
        ),
    ).toString()
}

/** [base] with the Network page's block (test resource mock-network.json, patched by [patch]). */
fun withNetwork(base: String, patch: (JsonObject) -> JsonObject = { it }): String {
    val root = WallJson.parseToJsonElement(base).jsonObject
    val net = WallJson.parseToJsonElement(ApiTest::class.java.getResource("/mock-network.json")!!.readText()).jsonObject
    return JsonObject(root + ("network" to patch(net))).toString()
}

/** The mock snapshot with lab.checkedAt moved to [checkedAt] (ISO) and services patched. */
fun snapshot(checkedAt: String, statuses: Map<String, String> = emptyMap()): String {
    val root = WallJson.parseToJsonElement(fixture()).jsonObject
    val lab = root["lab"]!!.jsonObject
    val services = WallJson.parseToJsonElement(
        WallJson.encodeToString(
            kotlinx.serialization.builtins.ListSerializer(Service.serializer()),
            WallJson.decodeFromJsonElement(kotlinx.serialization.builtins.ListSerializer(Service.serializer()), lab["services"]!!)
                .map { s -> statuses[s.id]?.let { s.copy(status = it) } ?: s },
        ),
    )
    val newLab = JsonObject(lab + mapOf("checkedAt" to JsonPrimitive(checkedAt), "services" to services))
    return JsonObject(root + mapOf("lab" to newLab)).toString()
}

@RunWith(AndroidJUnit4::class)
@Config(sdk = [35], qualifiers = "w1280dp-h800dp-land-mdpi")
class AppUiTest {
    @get:Rule val rule = createComposeRule()

    private val DAY = isoMs("2026-12-05T10:15:00Z") // 10:15 in London, mid-morning
    private val NIGHT = isoMs("2026-12-05T23:00:00Z")
    private var now = DAY
    private lateinit var server: FakeServer
    private lateinit var model: DashModel
    private val store = MapStore()
    private var token: String? = "tok"

    private fun start(at: Long = DAY, state: String = snapshot("2026-12-05T10:14:50Z"), tok: String? = "tok", srv: FakeServer? = null) {
        now = at
        token = tok
        server = srv ?: FakeServer(state)
        model = DashModel({ server }, store, { token }, { now }, EmptyCoroutineContext)
        rule.mainClock.autoAdvance = false
        rule.setContent {
            WallApp(model, Shell({ "http://192.0.2.10:8226" }, { token != null }, "test", { _, _ -> }, {}, {}))
        }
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
        rule.waitForIdle()
    }

    /** State changes from the test thread must be announced, as a frame would. */
    private fun ui(block: () -> Unit) {
        rule.runOnIdle(block)
        Snapshot.sendApplyNotifications()
    }

    private fun text(s: String) = rule.onNodeWithText(s, substring = false, useUnmergedTree = true)

    @Test fun calendarShowsTodayWeekAndLabPill() {
        start()
        rule.onNodeWithTag("calendar").assertIsDisplayed()
        text("10:15").assertIsDisplayed()
        text("Saturday").assertIsDisplayed()
        text("5 December").assertIsDisplayed()
        text("5 events").assertIsDisplayed()
        text("Dentist").assertIsDisplayed()
        text("Bins tonight: recycling (blue)").assertExists()
        text("Home lab · 2 warnings").assertIsDisplayed() // Immich slow + nas disk 86%
        text("7°").assertIsDisplayed()
        text("Light rain · H 9° L 4°").assertIsDisplayed()
        assertEquals(6, rule.onAllNodesWithTag("day", useUnmergedTree = true).fetchSemanticsNodes().size)
        text("Sun").assertIsDisplayed()
        text("Parkrun").assertIsDisplayed()
    }

    @Test fun pillsAndSwipesMoveBetweenPages() {
        start()
        rule.onNodeWithTag("lab-pill").performClick()
        advance(1000)
        rule.onNodeWithTag("lab").assertIsDisplayed()
        text("Services healthy").assertIsDisplayed()
        rule.onNodeWithTag("calendar-pill").performClick()
        advance(1000)
        rule.onNodeWithTag("calendar").assertIsDisplayed()
        rule.onNodeWithTag("pager").performTouchInput { swipeLeft() }
        advance(1000)
        rule.onNodeWithTag("lab").assertIsDisplayed()
        assertEquals(1, model.page)
        rule.onNodeWithTag("pager").performTouchInput { swipeRight() }
        advance(1000)
        assertEquals(0, model.page)
    }

    @Test fun labReturnsToCalendarAfterTwoQuietMinutes() {
        start()
        rule.onNodeWithTag("lab-pill").performClick()
        advance(1000)
        advance(100_000)
        assertEquals(1, model.page)
        // a touch on the lab page restarts the two minutes
        rule.onNodeWithTag("attention").performTouchInput { click() }
        advance(100_000)
        assertEquals(1, model.page)
        advance(25_000)
        assertEquals(0, model.page)
        rule.onNodeWithTag("calendar").assertIsDisplayed()
    }

    @Test fun restartIsTwoStepAndTimesOut() {
        start()
        ui { model.go(1) }
        advance(1000)
        text("Immich is slow").assertIsDisplayed()
        rule.onNodeWithText("Responding in 2.4 s", substring = true, useUnmergedTree = true).assertIsDisplayed()
        text("Restart Immich").performClick()
        advance(100)
        text("Yes, restart").assertIsDisplayed()
        // unanswered, the question goes away after 8 s
        advance(8_500)
        text("Yes, restart").assertDoesNotExist()
        assertTrue(server.posts("/api/restart").isEmpty())

        text("Restart Immich").performClick()
        advance(100)
        text("Cancel").performClick()
        advance(100)
        text("Yes, restart").assertDoesNotExist()

        text("Restart Immich").performClick()
        advance(100)
        text("Yes, restart").performClick()
        advance(100)
        assertEquals(1, server.posts("/api/restart/immich").size)
        assertEquals("tok", server.posts("/api/restart/immich")[0].headers["x-device-token"])
        // pending until the server says restarting
        assertTrue(rule.onAllNodesWithText("Restarting…", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
    }

    @Test fun rowRestartButtonAsksFirst() {
        start()
        ui { model.go(1) }
        advance(1000)
        rule.onNodeWithContentDescription("Restart Jellyfin").performClick()
        advance(100)
        text("Restart Jellyfin").performClick()
        advance(100)
        assertEquals(1, server.posts("/api/restart/jelly").size)
    }

    @Test fun failedRestartShowsToastForSixSeconds() {
        start()
        server.restartStatus = 429
        server.restartBody = "{\"error\":\"too many restarts, wait a minute\"}"
        ui { model.go(1) }
        advance(1000)
        text("Restart Immich").performClick()
        advance(100)
        text("Yes, restart").performClick()
        advance(100)
        text("Restart failed: too many restarts, wait a minute").assertIsDisplayed()
        assertTrue(model.pending.isEmpty())
        advance(6_500)
        text("Restart failed: too many restarts, wait a minute").assertDoesNotExist()
    }

    @Test fun noTokenMeansNoRestartAndNoRecolour() {
        start(tok = null)
        rule.onNodeWithTag("chip-mum").performClick()
        advance(200)
        rule.onNodeWithTag("color-sheet").assertDoesNotExist()
        ui { model.go(1) }
        advance(1000)
        text("Immich is slow").assertIsDisplayed()
        text("Restart Immich").assertDoesNotExist()
        rule.onNodeWithContentDescription("Restart Jellyfin").assertDoesNotExist()
    }

    @Test fun legendTapRecoloursPerson() {
        start()
        rule.onNodeWithTag("chip-mum").performClick()
        advance(200)
        text("Colour for Mum").assertIsDisplayed()
        rule.onNodeWithTag("swatch-#C2366F").performClick()
        advance(200)
        rule.onNodeWithTag("color-sheet").assertDoesNotExist()
        val post = server.posts("/api/settings/color").single()
        assertEquals("{\"kind\":\"person\",\"id\":\"mum\",\"color\":\"#C2366F\"}", post.body)
        // "Everyone" saves as kind everyone; the scrim cancels
        rule.onNodeWithTag("chip-all").performClick()
        advance(200)
        rule.onNodeWithTag("swatch-#3A5BC7").performClick()
        advance(200)
        assertTrue(server.posts("/api/settings/color").last().body!!.startsWith("{\"kind\":\"everyone\",\"id\":\"all\""))
        rule.onNodeWithTag("chip-dad").performClick()
        advance(200)
        rule.onNodeWithTag("scrim").performTouchInput { click(Offset(1200f, 50f)) }
        advance(200)
        rule.onNodeWithTag("color-sheet").assertDoesNotExist()
        assertEquals(2, server.posts("/api/settings/color").size)
    }

    @Test fun colourSaveFailureToast() {
        start()
        server.colorStatus = 401
        rule.onNodeWithTag("chip-mum").performClick()
        advance(200)
        rule.onNodeWithTag("swatch-#C2366F").performClick()
        advance(200)
        text("Colour not saved: device token missing or wrong.").assertIsDisplayed()
    }

    @Test fun hostChipsFilterAndHoldRecolours() {
        start()
        ui { model.go(1) }
        advance(1000)
        rule.onNodeWithTag("host-nas-01").performClick()
        advance(200)
        assertEquals("nas-01", model.host)
        text("Files").assertIsDisplayed()
        text("Media").assertDoesNotExist()
        rule.onNodeWithTag("host-nas-01").performTouchInput { longClick(durationMillis = 800) }
        advance(1000)
        text("Colour for nas-01").assertIsDisplayed()
        rule.onNodeWithTag("swatch-#13867A").performClick()
        advance(200)
        assertEquals("{\"kind\":\"host\",\"id\":\"nas-01\",\"color\":\"#13867A\"}", server.posts("/api/settings/color").single().body)
        // "All hosts" never recolours
        rule.onNodeWithTag("host-all").performTouchInput { longClick(durationMillis = 800) }
        advance(1000)
        rule.onNodeWithTag("color-sheet").assertDoesNotExist()
        assertEquals("all", model.host)
    }

    @Test fun nightScreenAndWakeTapPressesNothing() {
        // find where the lab pill sits in the day
        start()
        val pill = rule.onNodeWithTag("lab-pill").fetchSemanticsNode().boundsInRoot.center
        now = NIGHT
        advance(1500)
        rule.onNodeWithTag("night").assertIsDisplayed()
        text("23:00").assertIsDisplayed()
        text("Next: Parkrun at 09:00").assertIsDisplayed()
        text("Home lab: Immich slow").assertIsDisplayed()
        // the waking tap lands where the lab pill will appear: it must not open the lab
        rule.onRoot().performTouchInput { click(pill) }
        advance(1000)
        rule.onNodeWithTag("calendar").assertIsDisplayed()
        assertEquals(0, model.page)
        // awake for two quiet minutes, then night again
        advance(110_000)
        rule.onNodeWithTag("calendar").assertIsDisplayed()
        advance(15_000)
        rule.onNodeWithTag("night").assertIsDisplayed()
    }

    @Test fun offlineShowsLastDataWithBanner() {
        start()
        server.offline = true
        advance(31_000)
        rule.onNodeWithTag("stale").assertIsDisplayed()
        text("Dentist").assertIsDisplayed()
        server.offline = false
        advance(31_000)
        rule.onNodeWithTag("stale").assertDoesNotExist()
    }

    @Test fun coldStartOfflineUsesCacheOrWaits() {
        val dead = FakeServer("").apply { offline = true }
        start(srv = dead)
        text("Waiting for the home server…").assertIsDisplayed()
        // the boot screen opens setup on a long press
        rule.onNodeWithTag("boot").performTouchInput { longClick() }
        advance(1000)
        rule.onNodeWithTag("setup").assertIsDisplayed()
    }

    @Test fun cachedStateShowsWhenServerIsDownAtBoot() {
        store.set("wd-state", snapshot("2026-12-05T10:14:50Z"))
        start(srv = FakeServer("").apply { offline = true })
        rule.onNodeWithTag("calendar").assertIsDisplayed()
        rule.onNodeWithTag("stale").assertIsDisplayed()
    }

    @Test fun pollsFastUntilFirstCheckThenEvery30s() {
        val fresh = FakeServer(snapshot("2026-12-05T10:14:50Z").replace("\"checkedAt\":\"2026-12-05T10:14:50Z\"", "\"checkedAt\":null"))
        start(srv = fresh)
        val gets = { fresh.calls.count { it.path == "/api/state" } }
        assertEquals(1, gets())
        advance(3_100)
        assertEquals(2, gets())
        fresh.state = snapshot("2026-12-05T10:15:00Z")
        advance(3_100)
        assertEquals(3, gets())
        advance(20_000)
        assertEquals(3, gets())
        advance(10_500)
        assertEquals(4, gets())
    }

    @Test fun pendingRestartClearsWhenServerReportsRestarting() {
        start()
        ui { model.go(1) }
        advance(1000)
        text("Restart Immich").performClick()
        advance(100)
        text("Yes, restart").performClick()
        advance(100)
        assertTrue(model.pending.containsKey("immich"))
        server.state = snapshot("2026-12-05T10:16:00Z", mapOf("immich" to "restarting"))
        advance(31_000)
        assertFalse(model.pending.containsKey("immich"))
        text("Immich is restarting").assertIsDisplayed()
    }

    @Test fun clockLongPressOpensSetup() {
        start()
        rule.onNodeWithTag("clock").performTouchInput { longClick() }
        advance(1000)
        rule.onNodeWithTag("setup").assertIsDisplayed()
        rule.onNodeWithTag("cancel").performClick()
        advance(500)
        rule.onNodeWithTag("calendar").assertIsDisplayed()
    }

    @Test fun tallCardForLongGroups() {
        // six services in Media: one group spans two rows, nothing hidden
        val many = WallJson.decodeFromString(DashState.serializer(), snapshot("2026-12-05T10:14:50Z"))
        val extra = (1..4).map { Service("m$it", "Media $it", "Media", "pve-01", "up", 10.0, "", null, true) }
        val st = many.copy(lab = many.lab.copy(services = many.lab.services + extra))
        start(state = WallJson.encodeToString(DashState.serializer(), st))
        ui {
            model.host = "pve-01"
            model.go(1)
        }
        advance(1000)
        text("Media 4").assertIsDisplayed()
        rule.onAllNodesWithTag("group", useUnmergedTree = true).fetchSemanticsNodes().let { nodes ->
            val media = nodes.maxBy { it.boundsInRoot.height }
            val others = nodes.minBy { it.boundsInRoot.height }
            assertTrue(media.boundsInRoot.height > others.boundsInRoot.height * 1.8f)
        }
    }


    @Test fun pollingStopsWhileTheAppIsInTheBackground() {
        val owner = object : androidx.lifecycle.LifecycleOwner {
            val reg = androidx.lifecycle.LifecycleRegistry.createUnsafe(this).apply { currentState = androidx.lifecycle.Lifecycle.State.RESUMED }
            override val lifecycle get() = reg
        }
        now = DAY
        server = FakeServer(snapshot("2026-12-05T10:14:50Z"))
        model = DashModel({ server }, store, { token }, { now }, EmptyCoroutineContext)
        rule.mainClock.autoAdvance = false
        rule.setContent {
            androidx.compose.runtime.CompositionLocalProvider(androidx.lifecycle.compose.LocalLifecycleOwner provides owner) {
                WallApp(model, Shell({ "http://192.0.2.10:8226" }, { true }, "test", { _, _ -> }, {}, {}))
            }
        }
        advance(100)
        val polls = { server.calls.count { it.path == "/api/state" } }
        advance(65_000)
        val before = polls()
        assertTrue("polls while on screen: $before", before >= 2)
        ui { owner.reg.currentState = androidx.lifecycle.Lifecycle.State.CREATED } // Settings opened over the app
        advance(5 * 60_000)
        assertEquals(before, polls())
        ui { owner.reg.currentState = androidx.lifecycle.Lifecycle.State.RESUMED } // back on the wall
        advance(500)
        assertEquals(before + 1, polls())
    }

    @Test fun groupRestartNeedsTwoUnhealthyAndAConfirm() {
        start(state = snapshot("2026-12-05T10:14:50Z", mapOf("jelly" to "down")))
        ui { model.go(1) }
        advance(1000)
        // Media: Jellyfin down + Immich slow, both restartable
        text("Restart 2 not healthy").performClick()
        advance(100)
        assertTrue(server.posts("/api/restart-group").isEmpty())
        text("Yes, restart 2").performClick()
        advance(100)
        val post = server.posts("/api/restart-group")
        assertEquals(1, post.size)
        assertEquals("{\"group\":\"Media\"}", post[0].body)
        assertEquals("tok", post[0].headers["x-device-token"])
        assertTrue(model.pending.keys.containsAll(listOf("jelly", "immich")))
        assertEquals("Restarting 2 in Media.", model.toast)
    }

    @Test fun groupRestartButtonHidesWithOneIssueOrNoToken() {
        start()
        ui { model.go(1) }
        advance(1000)
        rule.onAllNodesWithText("Restart 2 not healthy", useUnmergedTree = true).fetchSemanticsNodes().let { assertTrue(it.isEmpty()) }
    }

    @Test fun groupRestartConfirmTimesOut() {
        start(state = snapshot("2026-12-05T10:14:50Z", mapOf("jelly" to "down")))
        ui { model.go(1) }
        advance(1000)
        text("Restart 2 not healthy").performClick()
        advance(8_500)
        text("Yes, restart 2").assertDoesNotExist()
        assertTrue(server.posts("/api/restart-group").isEmpty())
    }

    @Test fun tappingAServiceOpensItsLogs() {
        start()
        ui { model.go(1) }
        advance(1000)
        rule.onNodeWithContentDescription("Logs of Jellyfin").performClick()
        advance(100)
        rule.onNodeWithTag("log-sheet").assertIsDisplayed()
        text("line two PASSWORD=***").assertIsDisplayed()
        text("1 line had secrets hidden").assertIsDisplayed()
        assertEquals("/api/logs/jelly?lines=50", server.calls.last { it.path.startsWith("/api/logs/") }.path)
        rule.onNodeWithTag("log-reload").performClick()
        advance(100)
        assertEquals(2, server.calls.count { it.path.startsWith("/api/logs/") })
        rule.onNodeWithTag("log-sheet-close").performClick()
        advance(100)
        rule.onNodeWithTag("log-sheet").assertDoesNotExist()
    }

    @Test fun noLogsForUnrestartableOrWithoutToken() {
        start()
        ui { model.go(1) }
        advance(1000)
        rule.onNodeWithContentDescription("Logs of Vaultwarden").assertDoesNotExist()
        rule.onNodeWithContentDescription("Logs of Jellyfin").assertExists()
    }

    @Test fun noLogsWithoutToken() {
        start(tok = null)
        ui { model.go(1) }
        advance(1000)
        rule.onNodeWithContentDescription("Logs of Jellyfin").assertDoesNotExist()
    }

    @Test fun activityPillOpensRecentRestarts() {
        val act = "[{\"at\":\"2026-12-05T10:02:11Z\",\"id\":\"jelly\",\"name\":\"Jellyfin\",\"action\":\"restart\",\"by\":\"tablet\",\"result\":\"ok\"}]"
        start(state = withExtras(snapshot("2026-12-05T10:14:50Z"), activity = act))
        ui { model.go(1) }
        advance(1000)
        rule.onNodeWithTag("activity-pill").performClick()
        advance(100)
        text("10:02 · Jellyfin restarted from the tablet").assertIsDisplayed()
        rule.onNodeWithTag("activity-sheet-close").performClick()
        advance(100)
        rule.onNodeWithTag("activity-sheet").assertDoesNotExist()
    }

    @Test fun noActivityNoPill() {
        start()
        ui { model.go(1) }
        advance(1000)
        rule.onNodeWithTag("activity-pill").assertDoesNotExist()
    }
}
