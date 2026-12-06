package home.wall.dashboard

import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import home.wall.dashboard.ui.DashModel
import home.wall.dashboard.ui.Shell
import home.wall.dashboard.ui.WallApp
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.coroutines.EmptyCoroutineContext

/** [base] with the Jellyfin block (test resource mock-jellyfin.json from the MOCK server, patched by [patch]). */
fun withJellyfin(base: String, checkedAt: String = "2026-12-05T10:14:50Z", patch: (JsonObject) -> JsonObject = { it }): String {
    val root = WallJson.parseToJsonElement(base).jsonObject
    val jf = WallJson.parseToJsonElement(ApiTest::class.java.getResource("/mock-jellyfin.json")!!.readText()).jsonObject
    return JsonObject(root + ("jellyfin" to patch(JsonObject(jf + ("checkedAt" to JsonPrimitive(checkedAt)))))).toString()
}

/** Only the first [n] streams of the mock; playing counts the unpaused ones. */
fun keepStreams(n: Int): (JsonObject) -> JsonObject = { j ->
    val s = j["streams"]!!.jsonArray.take(n)
    val playing = s.count { it.jsonObject["paused"]?.toString() != "true" }
    JsonObject(j + mapOf("streams" to JsonArray(s), "playing" to JsonPrimitive(playing), "transcoding" to JsonPrimitive(0)))
}

/** The Now playing takeover's logic, the same cases as frontend/test/logic.test.js. */
class JfTakeoverTest {
    private val t0 = isoMs("2026-12-05T20:00:00Z")
    private fun s(title: String, device: String = "TV", paused: Boolean = false, kind: String = "video") = JfStream(id = title, device = device, title = title, paused = paused, kind = kind)
    private fun jf(vararg streams: JfStream, up: Boolean? = true) = Jellyfin(up = up, streams = streams.toList())
    private fun step(st: JfTakeover, j: Jellyfin?, at: Long, lastTouch: Long = t0, night: Boolean = false, nightWindow: Boolean = false) =
        takeoverStep(st, j, at, lastTouch, night, 120_000, nightWindow)

    @Test fun opensItselfOnlyAfterAMinuteWithoutTouches() {
        var st = step(JfTakeover(), jf(s("A")), t0 + 30_000)
        assertFalse(st.open)
        st = step(st, jf(s("A")), t0 + 60_000)
        assertEquals(JfTakeover(true, "auto", mapOf("TV|A" to t0 + 60_000), emptyMap(), null), st)
        // paused-only never opens it
        assertFalse(step(JfTakeover(), jf(s("P", paused = true)), t0 + 600_000).open)
    }

    @Test fun endedShowsFinishedForAMinuteThenCloses() {
        var st = step(JfTakeover(), jf(s("A")), t0 + 60_000)
        st = step(st, jf(), t0 + 70_000)
        assertTrue(st.open)
        assertEquals(t0 + 70_000, st.endedAt)
        assertEquals(30L, takeoverEndsIn(st, jf(), t0 + 100_000))
        assertEquals(60L, takeoverEndsIn(st, jf(), t0 + 70_000))
        assertEquals(1L, takeoverEndsIn(st, jf(), t0 + 129_500)) // rounds up, never shows 0 while open
        assertNull(takeoverEndsIn(st, jf(s("B")), t0 + 100_000))
        val kept = step(st, jf(s("B")), t0 + 100_000)
        assertTrue(kept.open)
        assertNull(kept.endedAt)
        st = step(st, jf(), t0 + 129_999)
        assertTrue(st.open)
        st = step(st, jf(), t0 + 130_000)
        assertFalse(st.open)
        assertNull(st.by)
        assertNull(takeoverEndsIn(st, jf(), t0 + 130_000))
    }

    @Test fun allPausedClosesAfterTenMinutes() {
        var st = step(JfTakeover(), jf(s("A")), t0 + 60_000)
        st = step(st, jf(s("A", paused = true)), t0 + 61_000)
        assertNull(takeoverEndsIn(st, jf(s("A", paused = true)), t0 + 62_000)) // paused is not "Finished"
        st = step(st, jf(s("A", paused = true)), t0 + 61_000 + 9 * 60_000)
        assertTrue(st.open)
        st = step(st, jf(s("A", paused = true)), t0 + 61_000 + 10 * 60_000)
        assertFalse(st.open)
    }

    @Test fun backKeepsTheSameTitlesAway() {
        var st = step(JfTakeover(), jf(s("A")), t0 + 60_000)
        st = takeoverClose(st, jf(s("A")), t0 + 61_000)
        assertFalse(st.open)
        assertEquals(mapOf("TV|A" to t0 + 61_000), st.dismissed)
        st = step(st, jf(s("A")), t0 + 600_000)
        assertFalse(st.open)
        st = step(st, jf(s("A"), s("B", "Bedroom")), t0 + 700_000)
        assertTrue(st.open)
    }

    @Test fun backSurvivesTheNextUpGap() {
        var st = step(JfTakeover(), jf(s("Severance")), t0 + 60_000)
        st = takeoverClose(st, jf(s("Severance")), t0 + 61_000)
        st = step(st, jf(), t0 + 120_000) // between episodes
        st = step(st, jf(s("Severance")), t0 + 180_000) // next episode, nobody touched the wall
        assertFalse(st.open)
        st = step(st, jf(), t0 + 200_000)
        st = step(st, jf(), t0 + 180_000 + TAKEOVER_FORGET_MS)
        assertEquals(emptyMap<String, Long>(), st.dismissed)
        st = step(st, jf(s("Severance")), t0 + 181_000 + TAKEOVER_FORGET_MS)
        assertTrue(st.open)
    }

    @Test fun shownTitleSurvivesAGap() {
        var st = step(JfTakeover(), jf(s("Show")), t0 + 60_000)
        st = step(st, jf(), t0 + 70_000)
        st = step(st, jf(), t0 + 130_000)
        assertFalse(st.open)
        st = step(st, jf(s("Show")), t0 + 200_000)
        assertFalse(st.open)
    }

    @Test fun musicIsOneKeyPerScreen() {
        fun song(t: String) = s(t, "Kitchen", kind = "audio")
        assertEquals(takeoverKey(song("One")), takeoverKey(song("Two")))
        var st = step(JfTakeover(), jf(song("One")), t0 + 60_000)
        st = takeoverClose(st, jf(song("One")), t0 + 61_000)
        st = step(st, jf(song("Two")), t0 + 300_000)
        assertFalse(st.open)
    }

    @Test fun longOutageClosesIt() {
        var st = step(JfTakeover(), jf(s("A")), t0 + 60_000)
        val down = jf(up = false)
        st = step(st, down, t0 + 70_000)
        assertTrue(st.open)
        assertEquals(t0 + 70_000, st.downAt)
        st = step(st, down, t0 + 129_999)
        assertTrue(st.open)
        st = step(st, down, t0 + 130_000)
        assertFalse(st.open)
        var held = step(JfTakeover(), jf(s("A")), t0 + 60_000)
        held = step(held, down, t0 + 70_000, lastTouch = t0 + 100_000)
        held = step(held, down, t0 + 140_000, lastTouch = t0 + 100_000)
        assertTrue(held.open)
        held = step(held, jf(s("A")), t0 + 150_000, lastTouch = t0 + 100_000)
        assertNull(held.downAt)
    }

    @Test fun neverOpensItselfInTheNightHours() {
        assertFalse(step(JfTakeover(), jf(s("A")), t0 + 70_000, nightWindow = true).open)
    }

    @Test fun nightTitleDoesNotOpenInTheMorning() {
        var st = step(JfTakeover(), jf(s("A")), t0 + 70_000, night = true)
        st = step(st, jf(s("A")), t0 + 600_000)
        assertFalse(st.open)
        st = step(st, jf(s("A"), s("B")), t0 + 610_000)
        assertTrue(st.open)
    }

    @Test fun openedByHandStaysUntilQuietWithNothingPlaying() {
        var st = takeoverOpen(JfTakeover(), jf(), t0)
        assertTrue(st.open)
        assertEquals("user", st.by)
        st = step(st, jf(), t0 + 60_000, lastTouch = t0)
        assertTrue(st.open)
        assertNull(takeoverEndsIn(st, jf(), t0 + 60_000)) // no countdown when opened by hand
        st = step(st, jf(), t0 + 119_000, lastTouch = t0 + 10_000)
        assertTrue(st.open)
        st = step(st, jf(), t0 + 180_000, lastTouch = t0 + 10_000)
        assertFalse(st.open)
        var p = takeoverOpen(JfTakeover(), jf(s("A")), t0)
        p = step(p, jf(s("A")), t0 + 3_600_000)
        assertTrue(p.open)
    }

    @Test fun openedByHandUntouchedThenEndedDoesNotCloseAtOnce() {
        var st = takeoverOpen(JfTakeover(), jf(s("A")), t0)
        st = step(st, jf(s("A")), t0 + 600_000)
        st = step(st, jf(), t0 + 601_000)
        assertTrue(st.open)
        st = step(st, jf(), t0 + 601_000 + 119_000)
        assertTrue(st.open)
        st = step(st, jf(), t0 + 601_000 + 120_000)
        assertFalse(st.open)
    }

    @Test fun nightDownAndNoBlock() {
        val st = step(JfTakeover(), jf(s("A")), t0 + 60_000)
        assertFalse(step(st, jf(s("A")), t0 + 61_000, night = true).open)
        assertFalse(step(JfTakeover(), jf(s("A")), t0 + 600_000, night = true).open)
        val down = step(st, jf(up = false), t0 + 61_000)
        assertSame(down, step(down, jf(up = false), t0 + 62_000))
        assertSame(down, step(down, jf(up = null), t0 + 62_000))
        assertEquals(JfTakeover(), step(st, null, t0 + 61_000))
    }

    @Test fun sameTitleOnAnotherScreenIsNew() {
        var st = step(JfTakeover(), jf(s("A")), t0 + 60_000)
        st = takeoverClose(st, jf(s("A")), t0 + 61_000)
        st = step(st, jf(s("A"), s("A", "Bedroom")), t0 + 120_000)
        assertTrue(st.open)
    }

    @Test fun touchesHoldItBack() {
        var st = step(JfTakeover(), jf(s("A")), t0 + 100_000, lastTouch = t0 + 50_000)
        assertFalse(st.open)
        st = step(st, jf(s("A")), t0 + 110_000, lastTouch = t0 + 50_000)
        assertTrue(st.open)
    }

    @Test fun pill() {
        assertNull(nowPlayingPill(null))
        assertEquals(NowPlayingPill(true, "A · TV", "+3"), nowPlayingPill(Jellyfin(up = true, streams = listOf(s("A"), s("B")), more = 2)))
        assertEquals(NowPlayingPill(true, "B · TV", ""), nowPlayingPill(Jellyfin(up = true, streams = listOf(s("A", paused = true), s("B")))))
        assertEquals(NowPlayingPill(false, "Jellyfin · 4 today", ""), nowPlayingPill(Jellyfin(up = true, streams = listOf(s("A", paused = true)), today = JfToday(videos = 4))))
        assertEquals(NowPlayingPill(false, "Jellyfin", ""), nowPlayingPill(Jellyfin(up = false, streams = listOf(s("A")))))
    }

    @Test fun viewCapsStreamsAndCountsTheRest() {
        val six = Jellyfin(up = true, streams = (1..6).map { s("T$it") }, playing = 6, more = 1)
        val v = jellyfinView(six, t0, t0)!!
        assertEquals(JF_MAX_SHOWN, v.streams.size)
        assertEquals("6 playing now", v.headline)
        assertEquals("+3 more not shown", v.sub)
        val paused = Jellyfin(up = true, streams = (1..5).map { s("T$it", paused = true) }, playing = 0)
        assertEquals("5 paused", jellyfinView(paused, t0, t0)!!.headline)
    }

    @Test fun pagesNeverIncludeJellyfin() {
        val d = WallJson.decodeFromString(DashState.serializer(), withJellyfin(withNetwork(snapshot("2026-12-05T10:14:50Z"))))
        assertEquals(listOf("calendar", "lab", "network"), pageIds(d))
        val d2 = WallJson.decodeFromString(DashState.serializer(), withJellyfin(snapshot("2026-12-05T10:14:50Z")))
        assertEquals(listOf("calendar", "lab"), pageIds(d2))
    }
}

/** The takeover on the wall, driven with a fake clock. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE) // real text sizes, so the layout checks measure what the tablet shows
@Config(sdk = [35], qualifiers = "w1280dp-h800dp-land-mdpi")
class NowPlayingUiTest {
    @get:Rule val rule = createComposeRule()
    private var now = isoMs("2026-12-05T10:15:00Z")
    private lateinit var server: FakeServer
    private lateinit var model: DashModel

    private fun start(state: String = withJellyfin(withNetwork(snapshot("2026-12-05T10:14:50Z")))) {
        server = FakeServer(state)
        model = DashModel({ server }, MapStore(), { "tok" }, { now }, EmptyCoroutineContext)
        rule.mainClock.autoAdvance = false
        rule.setContent { WallApp(model, Shell({ "http://192.0.2.10:8226" }, { true }, "test", { _, _ -> }, {}, {})) }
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

    private fun text(s: String, substring: Boolean = false) = rule.onNodeWithText(s, substring = substring, useUnmergedTree = true)

    @Test fun pagesStayThreeAndPillShowsWhatPlays() {
        start()
        assertEquals(3, model.pages)
        rule.onNodeWithTag("jf-pill").assertIsDisplayed()
        text("Harbour Lights · Bedroom TV").assertIsDisplayed()
        text("+2").assertIsDisplayed() // three playing, the paused one is not counted
        rule.onNodeWithTag("jellyfin").assertDoesNotExist()
    }

    @Test fun opensItselfAfterAMinuteAndBackKeepsItAway() {
        start()
        advance(30_000)
        rule.onNodeWithTag("jellyfin").assertDoesNotExist()
        advance(31_000)
        rule.onNodeWithTag("jellyfin").assertIsDisplayed()
        text("3 playing now").assertIsDisplayed()
        assertEquals(4, rule.onAllNodesWithTag("jf-stream", useUnmergedTree = true).fetchSemanticsNodes().size)
        text("Transcoding").assertIsDisplayed()
        text("HDR not supported, subtitles burned in · to H.264 + AAC · QSV hardware · 94 fps").assertIsDisplayed()
        text("Bedroom TV · Ella").assertIsDisplayed()
        rule.onNodeWithTag("jf-back-pill").performClick()
        advance(500)
        rule.onNodeWithTag("jellyfin").assertDoesNotExist()
        rule.onNodeWithTag("calendar").assertIsDisplayed()
        advance(120_000) // same titles: stays closed
        rule.onNodeWithTag("jellyfin").assertDoesNotExist()
    }

    @Test fun aHandOnTheWallHoldsItBack() {
        start()
        repeat(4) {
            advance(20_000)
            rule.onNodeWithTag("pager").performTouchInput { down(center); up() }
        }
        rule.onNodeWithTag("jellyfin").assertDoesNotExist()
        advance(61_000)
        rule.onNodeWithTag("jellyfin").assertIsDisplayed()
    }

    @Test fun pillOpensByHandAndSwipesDoNotMoveThePages() {
        start()
        rule.onNodeWithTag("jf-pill").performClick()
        advance(500)
        rule.onNodeWithTag("jellyfin").assertIsDisplayed()
        rule.onNodeWithTag("jellyfin").performTouchInput { swipeLeft() }
        advance(1000)
        assertEquals(0, model.page)
        rule.onNodeWithTag("jellyfin").assertIsDisplayed()
    }

    @Test fun finishedThenBackToTheCalendar() {
        start()
        rule.runOnIdle { model.go(1) }
        Snapshot.sendApplyNotifications()
        advance(61_000)
        rule.onNodeWithTag("jellyfin").assertIsDisplayed()
        server.state = withJellyfin(withNetwork(snapshot("2026-12-05T10:14:50Z")), patch = keepStreams(0))
        advance(31_000) // next poll
        rule.onNodeWithTag("jf-headline").assertIsDisplayed()
        text("Finished").assertIsDisplayed()
        text("Back to the calendar in", substring = true).assertIsDisplayed()
        rule.onNodeWithTag("jf-empty").assertIsDisplayed()
        advance(61_000)
        rule.onNodeWithTag("jellyfin").assertDoesNotExist()
        assertEquals(0, model.page)
        rule.onNodeWithTag("calendar").assertIsDisplayed()
    }

    @Test fun noJellyfinBlockNoPillNoTakeover() {
        start(withNetwork(snapshot("2026-12-05T10:14:50Z")))
        rule.onNodeWithTag("jf-pill").assertDoesNotExist()
        rule.runOnIdle { model.openNowPlaying() }
        Snapshot.sendApplyNotifications()
        advance(1000)
        rule.onNodeWithTag("jellyfin").assertDoesNotExist()
    }

    @Test fun neverAtNight() {
        now = isoMs("2026-12-05T23:00:00Z")
        start()
        advance(120_000)
        rule.onNodeWithTag("jellyfin").assertDoesNotExist()
        assertFalse(model.jf.open)
    }

    @Test fun headerFitsWithThePill() {
        start(withJellyfin(withNetwork(snapshot("2026-12-05T10:14:50Z"))) { j ->
            val s = j["streams"]!!.jsonArray.toMutableList()
            s[0] = JsonObject(s[0].jsonObject + ("title" to JsonPrimitive("A Very Long Film Title That Goes On And On Past The Pill")))
            JsonObject(j + ("streams" to JsonArray(s)))
        })
        val root = rule.onRoot().getBoundsInRoot()
        val pill = rule.onNodeWithTag("jf-pill").getBoundsInRoot()
        val lab = rule.onNodeWithTag("lab-pill").getBoundsInRoot()
        val clock = rule.onNodeWithTag("clock").getBoundsInRoot()
        assertTrue("pill at most 330 wide: ${(pill.right - pill.left)}", (pill.right - pill.left) <= 330.dp + 0.5.dp)
        assertTrue("pill before lab pill", pill.right <= lab.left)
        assertTrue("lab pill on screen", lab.right <= root.right)
        assertTrue("clock not squeezed: clock $clock pill $pill lab $lab", (clock.right - clock.left) >= 150.dp)
    }

    private fun streamsFit(n: Int) {
        start(withJellyfin(withNetwork(snapshot("2026-12-05T10:14:50Z")), patch = keepStreams(n)))
        rule.runOnIdle { model.openNowPlaying() }
        Snapshot.sendApplyNotifications()
        advance(1000)
        val col = rule.onNodeWithTag("jf-now").getBoundsInRoot()
        val cards = rule.onAllNodesWithTag("jf-stream", useUnmergedTree = true)
        assertEquals(n, cards.fetchSemanticsNodes().size)
        val last = cards[n - 1].getBoundsInRoot()
        assertTrue("$n streams: last card bottom ${last.bottom} inside column ${col.bottom}", last.bottom <= col.bottom + 0.5.dp)
        val added = rule.onNodeWithTag("jf-added").getBoundsInRoot()
        val root = rule.onRoot().getBoundsInRoot()
        assertTrue("recently added on screen", added.bottom <= root.bottom)
        rule.onNodeWithTag("jf-library").assertIsDisplayed()
    }

    @Test fun fourStreamsFitTheColumn() = streamsFit(4) // dense cards

    @Test fun threeStreamsFitTheColumn() = streamsFit(3) // full cards: the tallest case
}
