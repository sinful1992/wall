package home.wall.dashboard

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.runtime.snapshots.Snapshot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import home.wall.dashboard.ui.DashModel
import home.wall.dashboard.ui.Editing
import home.wall.dashboard.ui.Chip
import home.wall.dashboard.ui.Shell
import home.wall.dashboard.ui.WallApp
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import org.junit.Assert.assertEquals
import androidx.compose.ui.test.performClick
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.coroutines.EmptyCoroutineContext

/** 1280×800 dp pictures of every screen (the Tab A8), saved as a CI artifact to look at. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w1280dp-h800dp-land-mdpi")
class ScreensTest {
    @get:Rule val rule = createComposeRule()

    private fun shot(name: String, at: String, state: String = snapshot("2026-12-05T10:14:50Z"), setup: (DashModel) -> Unit = {}) {
        var now = isoMs(at)
        val server = FakeServer(state)
        val model = DashModel({ server }, MapStore(), { "tok" }, { now }, EmptyCoroutineContext)
        rule.mainClock.autoAdvance = false
        rule.setContent { WallApp(model, Shell({ "http://192.0.2.10:8226" }, { true }, "test", { _, _ -> }, {}, {})) }
        rule.mainClock.advanceTimeBy(100)
        rule.runOnIdle { setup(model) }
        Snapshot.sendApplyNotifications()
        repeat(8) { now += 250; rule.mainClock.advanceTimeBy(250) }
        rule.onRoot().captureRoboImage("build/outputs/roborazzi/$name.png")
    }

    @Test fun calendar() = shot("calendar", "2026-12-05T10:15:00Z")

    @Test fun lab() = shot("lab", "2026-12-05T10:15:00Z") { it.go(1) }

    @Test fun labConfirm() = shot("lab-restarting", "2026-12-05T10:15:00Z", snapshot("2026-12-05T10:14:50Z", mapOf("graf" to "down", "pihole" to "restarting"))) { it.go(1) }

    @Test fun calendarWithNotes() = shot("calendar-notes", "2026-12-05T10:15:00Z", withNotes(snapshot("2026-12-05T10:14:50Z")))

    @Test fun calendarAllTodayNoted() = shot(
        "calendar-notes-full", "2026-12-05T10:15:00Z",
        patchEvents(snapshot("2026-12-05T10:14:50Z"), (0..4).associate { "mock-$it" to mapOf("notes" to "Note for $it\nsecond line") }),
    )

    @Test fun eventSheetLongNote() = shot("event-sheet", "2026-12-05T10:15:00Z", withNotes(snapshot("2026-12-05T10:14:50Z"))) { m ->
        m.openEvent(m.data!!.events.first { it.id == "mock-2" })
    }

    @Test fun eventSheetAllDayRange() = shot("event-sheet-allday", "2026-12-05T10:15:00Z", withNotes(snapshot("2026-12-05T10:14:50Z"))) { m ->
        m.openEvent(m.data!!.events.first { it.id == "mock-12" })
    }

    @Test fun eventSheetNoNotes() = shot("event-sheet-plain", "2026-12-05T10:15:00Z", withNotes(snapshot("2026-12-05T10:14:50Z"))) { m ->
        m.openEvent(m.data!!.events.first { it.id == "mock-11" })
    }

    @Test fun eventSheetHugeNote() = shot(
        "event-sheet-huge", "2026-12-05T10:15:00Z",
        patchEvents(snapshot("2026-12-05T10:14:50Z"), mapOf("mock-1" to mapOf("title" to "A very long appointment title that keeps going well past one line of the sheet header", "notes" to (1..60).joinToString("\n") { "Line $it of a very long note pasted from an email, with enough words to wrap on the wall tablet." } + "…"))),
    ) { m ->
        m.openEvent(m.data!!.events.first { it.id == "mock-1" })
    }.also {
        // a huge note scrolls inside the sheet: the sheet stays on the screen, Close stays reachable
        val sheet = rule.onNodeWithTag("event-sheet").fetchSemanticsNode().boundsInRoot
        assertTrue("sheet $sheet", sheet.top >= 0f && sheet.bottom <= 800f)
        rule.onNodeWithTag("event-sheet-close").performClick()
    }

    @Test fun night() = shot("night", "2026-12-05T23:00:00Z")

    @Test fun colourSheet() = shot("colour-sheet", "2026-12-05T10:15:00Z") { it.editing = Editing("person", Chip("mum", "Mum", "#3A5BC7")) }

    @Test fun offline() = shot("boot-offline", "2026-12-05T10:15:00Z", "not json")

    @Test fun nowPlaying() = shot("now-playing", "2026-12-05T10:15:00Z", withJellyfin(withNetwork(snapshot("2026-12-05T10:14:50Z")))) { it.openNowPlaying() }

    @Test fun nowPlayingThree() = shot("now-playing-3", "2026-12-05T10:15:00Z", withJellyfin(snapshot("2026-12-05T10:14:50Z"), patch = keepStreams(3))) { it.openNowPlaying() }

    @Test fun calendarWithNowPlayingPill() = shot("calendar-jellyfin", "2026-12-05T10:15:00Z", withJellyfin(snapshot("2026-12-05T10:14:50Z")))

    @Test fun calendarWithLongTitlePill() = shot(
        "calendar-jellyfin-long", "2026-12-05T10:15:00Z",
        withJellyfin(snapshot("2026-12-05T10:14:50Z")) { j ->
            val s = j["streams"]!!.jsonArray.toMutableList()
            s[0] = JsonObject(s[0].jsonObject + ("title" to JsonPrimitive("A Very Long Film Title That Goes On And On Past The Pill")))
            JsonObject(j + ("streams" to JsonArray(s)))
        },
    )

    @Test fun nowPlayingFinished() = shot("now-playing-finished", "2026-12-05T10:15:00Z", withJellyfin(snapshot("2026-12-05T10:14:50Z"), patch = keepStreams(0))) {
        it.jf = home.wall.dashboard.JfTakeover(open = true, by = "auto", endedAt = isoMs("2026-12-05T10:14:40Z"))
    }

    @Test fun network() = shot("network", "2026-12-05T10:15:00Z", withNetwork(snapshot("2026-12-05T10:14:50Z"))) { it.go(2) }

    @Test fun networkBroken() = shot(
        "network-broken", "2026-12-05T10:15:00Z",
        withNetwork(snapshot("2026-12-05T10:14:50Z")) {
            val path = it["path"]!!.jsonArray.toMutableList()
            path[2] = JsonObject(path[2].jsonObject + mapOf("ok" to JsonPrimitive(false), "ms" to JsonNull, "detail" to JsonPrimitive("not answering")))
            path[3] = JsonObject(path[3].jsonObject + ("ok" to JsonNull))
            JsonObject(
                it + mapOf(
                    "verdict" to JsonObject(mapOf("ok" to JsonPrimitive(false), "text" to JsonPrimitive("DNS proxy isn't answering"))),
                    "path" to JsonArray(path),
                    "vpn" to JsonObject(mapOf("up" to JsonPrimitive(false), "handshakeAgeS" to JsonPrimitive(4000))),
                ),
            )
        },
    ) { it.go(2) }

    @Test fun networkConfirmAndFit() {
        shot("network-confirm", "2026-12-05T10:15:00Z", withNetwork(snapshot("2026-12-05T10:14:50Z"))) { it.go(2) }
        rule.onNodeWithTag("restart-stuck").performClick()
        rule.mainClock.advanceTimeBy(500)
        rule.onRoot().captureRoboImage("build/outputs/roborazzi/network-confirm.png")
        for (tag in listOf("pihole-card", "vpn-card", "devices-card", "dns-path")) {
            assertTrue("$tag ends at ${bottomOf(tag)}", bottomOf(tag) <= 800f)
        }
        val card = bottomOf("devices-card")
        assertTrue("last device ends at ${bottomOf("device", 4)}, card at $card", bottomOf("device", 4) <= card)
    }

    @Test fun labHeaderFitsTheNetworkPill() {
        shot("lab-network-pill", "2026-12-05T10:15:00Z", withExtras(withNetwork(snapshot("2026-12-05T10:14:50Z")), activity = """[{"at":"2026-12-05T10:00:00Z","id":"jelly","name":"Jellyfin","action":"restart","by":"tablet","result":"ok"}]""")) { it.go(1) }
        val pill = rule.onNodeWithTag("network-pill").fetchSemanticsNode()
        assertTrue("network pill ends at ${pill.positionInRoot.x + pill.size.width}", pill.positionInRoot.x + pill.size.width <= 1280f)
        val healthy = rule.onNodeWithTag("healthy").fetchSemanticsNode()
        assertTrue("healthy count is squeezed: ${healthy.size.width}", healthy.size.width > 100)
    }

    // Layout checks run here, with native graphics: the real fonts decide what fits.

    /** Unclipped bottom edge (boundsInRoot would clip a card to its scrolling list). */
    private fun bottomOf(tag: String, i: Int = 0) =
        rule.onAllNodesWithTag(tag, useUnmergedTree = true).fetchSemanticsNodes()[i].let { it.positionInRoot.y + it.size.height }

    @Test fun labShowsTwoIssuesWholeWithNoFade() {
        shot("lab-two-issues", "2026-12-05T10:15:00Z") { it.go(1) }
        // Immich slow + nas-01 disk: both cards end inside the list's viewport
        val clip = rule.onNodeWithTag("issues", useUnmergedTree = true).fetchSemanticsNode().boundsInRoot.bottom
        assertTrue("issue card ends at ${bottomOf("issue")}, list at $clip", bottomOf("issue") <= clip + 0.5f)
        assertTrue("warning card ends at ${bottomOf("warning")}, list at $clip", bottomOf("warning") <= clip + 0.5f)
        assertEquals(0, rule.onAllNodesWithTag("issues-more", useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    @Test fun labWithManyIssuesFadesTheBottomAndKeepsHosts() {
        shot("lab-many-issues", "2026-12-05T10:15:00Z", snapshot("2026-12-05T10:14:50Z", mapOf("graf" to "down", "pihole" to "down", "jelly" to "down", "ha" to "down"))) { it.go(1) }
        rule.onNodeWithTag("issues-more", useUnmergedTree = true).assertExists()
        // the three host rows stay whole under the scrolling list
        val card = rule.onNodeWithTag("attention").fetchSemanticsNode().let { it.positionInRoot.y + it.size.height }
        assertEquals(3, rule.onAllNodesWithTag("host", useUnmergedTree = true).fetchSemanticsNodes().size)
        assertTrue("last host ends at ${bottomOf("host", 2)}, card at $card", bottomOf("host", 2) <= card)
    }
}
