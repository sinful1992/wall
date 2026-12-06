package home.wall.dashboard

import androidx.activity.ComponentActivity
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeUp
import androidx.test.ext.junit.runners.AndroidJUnit4
import home.wall.dashboard.ui.DashModel
import home.wall.dashboard.ui.EVENT_SHEET_IDLE_MS
import home.wall.dashboard.ui.Shell
import home.wall.dashboard.ui.WallApp
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.coroutines.EmptyCoroutineContext

const val SHORT_NOTE = "Bring the new insurance card"
val LONG_NOTE = listOf(
    "",
    "   Swimming gala heats this week.",
    "Bring goggles, a towel and £3.00 per child for the vending machine.",
    "",
    "Pick-up is from the side door, not the main entrance.",
    "Parking: the leisure centre car park is free for 2 hours.",
    "Timetable: https://example.org/gala/heats-2026",
    "Contact Sarah on the WhatsApp group if running late.",
).joinToString("\n")

/** [base] with fields of some events replaced: id -> field -> value (a JsonNull-free patch). */
fun patchEvents(base: String, patches: Map<String, Map<String, String>>): String {
    val root = WallJson.parseToJsonElement(base).jsonObject
    val events = root["events"]!!.jsonArray.map { e ->
        val id = e.jsonObject["id"]!!.jsonPrimitive.content
        val p = patches[id] ?: return@map e
        JsonObject(e.jsonObject + p.mapValues { JsonPrimitive(it.value) as JsonElement })
    }
    return JsonObject(root + ("events" to JsonArray(events))).toString()
}

/** The mock day with notes: Dentist (1 line, today), Swimming (long, today), Dad in London (3 days, all day), Mia's party. */
fun withNotes(base: String): String = patchEvents(
    base,
    mapOf(
        "mock-1" to mapOf("notes" to SHORT_NOTE),
        "mock-2" to mapOf("notes" to LONG_NOTE),
        "mock-12" to mapOf("notes" to "Hotel: Premier Inn County Hall\nTrain back Thursday 18:30", "endDate" to "2026-12-12"),
        "mock-6" to mapOf("notes" to "Present: Lego set (wrapped, in the hall cupboard)"),
        "mock-5" to mapOf("notes" to "   \n  \n"), // whitespace only: counts as no notes
    ),
)

class NotesLogicTest {
    private val TZ = "Europe/London"
    private fun ev(vararg f: Pair<String, String?>): Event {
        val m = f.toMap()
        return Event(
            id = "x", title = "T", allDay = m["allDay"] == "true", start = m["start"], end = m["end"],
            startDate = m["startDate"], endDate = m["endDate"], notes = m["notes"],
        )
    }

    @Test fun previewIsFirstNonBlankLineTrimmed() {
        assertNull(notePreview(null))
        assertNull(notePreview(""))
        assertNull(notePreview("  \n\t\n "))
        assertEquals("Swimming gala heats this week.", notePreview(LONG_NOTE))
        assertEquals("a", notePreview("a"))
        assertEquals("https://x.org", notePreview("\r\n https://x.org \r\nmore"))
        assertTrue(hasNotes(ev("notes" to "x")))
        assertTrue(!hasNotes(ev("notes" to " \n ")))
        assertTrue(!hasNotes(ev()))
    }

    @Test fun eventWhenSameDayTimed() {
        assertEquals("Saturday 5 December · 10:00–10:45", eventWhen(ev("start" to "2026-12-05T10:00:00Z", "end" to "2026-12-05T10:45:00Z"), TZ))
        // British summer time shifts the wall clock
        assertEquals("Wednesday 1 July · 10:00–11:00", eventWhen(ev("start" to "2026-07-01T09:00:00Z", "end" to "2026-07-01T10:00:00Z"), TZ))
    }

    @Test fun eventWhenNoOrBadEndShowsStartOnly() {
        assertEquals("Saturday 5 December · 10:00", eventWhen(ev("start" to "2026-12-05T10:00:00Z"), TZ))
        assertEquals("Saturday 5 December · 10:00", eventWhen(ev("start" to "2026-12-05T10:00:00Z", "end" to "2026-12-05T10:00:00Z"), TZ))
        assertEquals("Saturday 5 December · 10:00", eventWhen(ev("start" to "2026-12-05T10:00:00Z", "end" to "2026-12-05T09:00:00Z"), TZ))
        assertEquals("Saturday 5 December · 10:00", eventWhen(ev("start" to "2026-12-05T10:00:00Z", "end" to "garbage"), TZ))
    }

    @Test fun eventWhenAcrossMidnight() {
        assertEquals("Saturday 5 December · 22:00–00:00", eventWhen(ev("start" to "2026-12-05T22:00:00Z", "end" to "2026-12-06T00:00:00Z"), TZ))
        assertEquals("Sat 5 Dec 22:00 – Sun 6 Dec 02:00", eventWhen(ev("start" to "2026-12-05T22:00:00Z", "end" to "2026-12-06T02:00:00Z"), TZ))
    }

    @Test fun eventWhenAllDay() {
        assertEquals("Wednesday 9 December · All day", eventWhen(ev("allDay" to "true", "startDate" to "2026-12-09", "endDate" to "2026-12-10"), TZ))
        assertEquals("Wed 9 Dec – Fri 11 Dec · All day", eventWhen(ev("allDay" to "true", "startDate" to "2026-12-09", "endDate" to "2026-12-12"), TZ))
        // no end, or an end not after the start: one day
        assertEquals("Wednesday 9 December · All day", eventWhen(ev("allDay" to "true", "startDate" to "2026-12-09"), TZ))
        assertEquals("Wednesday 9 December · All day", eventWhen(ev("allDay" to "true", "startDate" to "2026-12-09", "endDate" to "2026-12-09"), TZ))
        assertEquals("Thu 31 Dec – Fri 1 Jan · All day", eventWhen(ev("allDay" to "true", "startDate" to "2026-12-31", "endDate" to "2027-01-02"), TZ))
        assertEquals("All day", eventWhen(ev("allDay" to "true"), TZ))
    }

    @Test fun fitWeightedMatchesFitListForPlainRows() {
        val items = (1..9).toList()
        for (max in 2..9) for (n in 0..9) {
            val l = items.take(n)
            assertEquals("max $max n $n", fitList(l, max) { it <= 2 }, fitWeighted(l, max.toDouble(), { 1.0 }) { it <= 2 })
        }
    }

    @Test fun fitWeightedTallRows() {
        val tall = setOf(2, 3)
        val w = { i: Int -> if (i in tall) 1.3 else 1.0 }
        // 1 + 1.3 + 1.3 + 1 + 1 = 5.6 > 5: the past first row goes, 4.6 fits
        assertEquals(Fit(listOf(2, 3, 4, 5), 0), fitWeighted(listOf(1, 2, 3, 4, 5), 5.0, w) { it == 1 })
        // nothing past: keep one row's room for "+N more"
        assertEquals(Fit(listOf(1, 2, 3), 2), fitWeighted(listOf(1, 2, 3, 4, 5), 5.0, w))
        // all tall: 3 × 1.3 = 3.9 <= 4
        assertEquals(Fit(listOf(1, 2, 3), 2), fitWeighted(listOf(1, 2, 3, 4, 5), 5.0, { 1.3 }))
        assertEquals(Fit(emptyList<Int>(), 0), fitWeighted(emptyList<Int>(), 5.0, w))
        // all past and still too many: past rows go until it fits
        assertEquals(Fit((4..8).toList(), 0), fitWeighted((1..8).toList(), 5.0, { 1.0 }) { true })
    }

    @Test fun oldServerWithoutNotesStillParses() {
        val s = WallJson.decodeFromString(DashState.serializer(), fixture())
        assertTrue(s.events.isNotEmpty())
        assertTrue(s.events.all { it.notes == null })
        val n = WallJson.decodeFromString(DashState.serializer(), withNotes(fixture()))
        assertEquals(SHORT_NOTE, n.events.first { it.id == "mock-1" }.notes)
    }
}

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE) // real text heights, so the fit checks measure what the tablet draws
@Config(sdk = [35], qualifiers = "w1280dp-h800dp-land-mdpi")
class NotesUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private var now = isoMs("2026-12-05T10:15:00Z")
    private lateinit var model: DashModel

    private fun start(state: String = withNotes(snapshot("2026-12-05T10:14:50Z"))) {
        val server = FakeServer(state)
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
        rule.waitForIdle()
    }

    private fun count(tag: String) = rule.onAllNodesWithTag(tag, useUnmergedTree = true).fetchSemanticsNodes().size
    private fun row(title: String) =
        rule.onNode(hasTestTag("event-row") and hasAnyAncestor(hasTestTag("today")).and(androidx.compose.ui.test.hasAnyDescendant(hasText(title))), useUnmergedTree = true)
    private fun dayRow(title: String) =
        rule.onAllNodes(hasTestTag("event-row") and hasAnyAncestor(hasTestTag("day")).and(androidx.compose.ui.test.hasAnyDescendant(hasText(title))), useUnmergedTree = true)[0]

    @Test fun todayRowsShowFirstLineOnlyWhenThereAreNotes() {
        start()
        assertEquals(2, count("event-note")) // Dentist + Swimming; Football and Pizza have none
        rule.onNodeWithText(SHORT_NOTE, useUnmergedTree = true).assertIsDisplayed()
        rule.onNodeWithText("Swimming gala heats this week.", useUnmergedTree = true).assertIsDisplayed()
        // the rest of the long note waits for the sheet
        assertEquals(0, rule.onAllNodesWithText("Bring goggles", substring = true, useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    @Test fun dayCellsShowOnlyAGlyph() {
        start()
        // Mia's party + Dad in London on each of its 3 days; Parkrun's whitespace note is no note
        assertEquals(4, count("event-note-glyph"))
        assertEquals(0, rule.onAllNodesWithText("Hotel", substring = true, useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    @Test fun noNotesAnywhereLooksAsBefore() {
        start(snapshot("2026-12-05T10:14:50Z"))
        assertEquals(0, count("event-note"))
        assertEquals(0, count("event-note-glyph"))
        assertTrue(count("event-row") >= 5)
    }

    @Test fun tapTodayRowOpensSheetWithFullNotesAndCloseCloses() {
        start()
        row("Swimming").performClick()
        advance(300)
        rule.onNodeWithTag("event-sheet").assertIsDisplayed()
        rule.onNodeWithTag("event-sheet-when", useUnmergedTree = true).assertIsDisplayed()
        rule.onNodeWithText("Saturday 5 December · 15:30–16:30", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("Bring goggles", substring = true, useUnmergedTree = true).assertExists()
        rule.onNodeWithText("https://example.org/gala/heats-2026", substring = true, useUnmergedTree = true).assertExists()
        assertNull(model.editing) // a tap on an event never opens the colour sheet
        rule.onNodeWithTag("event-sheet-close").performClick()
        advance(300)
        assertEquals(0, count("event-sheet"))
        assertNull(model.eventOpen)
    }

    @Test fun tapDayEventWithoutNotesOpensSheetWithoutNotesSection() {
        start()
        dayRow("Yoga").performClick()
        advance(300)
        rule.onNodeWithTag("event-sheet").assertIsDisplayed()
        assertEquals(0, count("event-sheet-notes"))
        assertEquals("mock-11", model.eventOpen?.id)
    }

    @Test fun tapAllDayDayEventShowsRange() {
        start()
        dayRow("Dad in London").performClick()
        advance(300)
        rule.onNodeWithText("Wed 9 Dec – Fri 11 Dec · All day", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("Train back Thursday 18:30", substring = true, useUnmergedTree = true).assertExists()
    }

    @Test fun scrimAndBackClose() {
        start()
        row("Dentist").performClick()
        advance(300)
        assertNotNull(model.eventOpen)
        rule.onNodeWithTag("event-scrim").performTouchInput { click(androidx.compose.ui.geometry.Offset(20f, 20f)) }
        advance(300)
        assertNull(model.eventOpen)
        assertEquals(0, model.page) // the tap on the scrim did not move pages

        row("Dentist").performClick()
        advance(300)
        assertNotNull(model.eventOpen)
        rule.runOnIdle { rule.activity.onBackPressedDispatcher.onBackPressed() }
        advance(300)
        assertNull(model.eventOpen)
        assertEquals(0, model.page)
    }

    @Test fun closesAfterThirtyQuietSecondsAndTouchesKeepItOpen() {
        start()
        row("Swimming").performClick()
        advance(300)
        advance(20_000)
        assertNotNull(model.eventOpen)
        // scrolling the notes is a touch: the 30 s start again
        rule.onNodeWithTag("event-sheet-notes", useUnmergedTree = true).performTouchInput { swipeUp() }
        advance(20_000)
        assertNotNull(model.eventOpen)
        advance(EVENT_SHEET_IDLE_MS - 20_000 + 1500)
        assertNull(model.eventOpen)
        assertEquals(0, count("event-sheet"))
    }

    @Test fun nightClosesIt() {
        now = isoMs("2026-12-05T22:29:40Z")
        start()
        rule.onNodeWithTag("calendar").assertIsDisplayed()
        rule.runOnIdle { model.openEvent(model.data!!.events.first()) }
        Snapshot.sendApplyNotifications()
        advance(1500)
        assertNotNull(model.eventOpen)
        // 22:30 comes before the 30 quiet seconds are up: night page, sheet gone and not drawn over it
        advance(20_000)
        assertTrue(model.night)
        assertNull(model.eventOpen)
        assertEquals(0, count("event-sheet"))
    }

    @Test fun manyNotedRowsStillFitTheTodayCard() {
        val all = (0..4).associate { "mock-$it" to mapOf("notes" to "Note for $it\nsecond line") }
        start(patchEvents(snapshot("2026-12-05T10:14:50Z"), all))
        fun bottom(n: androidx.compose.ui.semantics.SemanticsNode) = n.positionInRoot.y + n.size.height
        val card = rule.onNodeWithTag("today").fetchSemanticsNode()
        val rows = rule.onAllNodes(hasTestTag("event-row") and hasAnyAncestor(hasTestTag("today")), useUnmergedTree = true).fetchSemanticsNodes()
        // School run is over and goes; the four left, all with notes, fit above the bins note
        assertEquals(4, rows.size)
        val note = rule.onNodeWithTag("note", useUnmergedTree = true).fetchSemanticsNode()
        assertTrue("last row ends at ${bottom(rows.last())}, day note starts at ${note.positionInRoot.y}", bottom(rows.last()) <= note.positionInRoot.y)
        assertTrue("day note ends at ${bottom(note)}, card at ${bottom(card)}", bottom(note) <= bottom(card))
        assertEquals(0, rule.onAllNodesWithText("+1 more", useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    @Test fun notedRowsNothingOverShowMoreAndStillFit() {
        val all = (0..4).associate { "mock-$it" to mapOf("notes" to "Note for $it", "end" to "2026-12-05T23:00:00.000Z") }
        start(patchEvents(snapshot("2026-12-05T10:14:50Z"), all))
        fun bottom(n: androidx.compose.ui.semantics.SemanticsNode) = n.positionInRoot.y + n.size.height
        val rows = rule.onAllNodes(hasTestTag("event-row") and hasAnyAncestor(hasTestTag("today")), useUnmergedTree = true).fetchSemanticsNodes()
        assertEquals(3, rows.size) // nothing over yet: 3 noted rows + "+2 more" above the bins note
        rule.onNodeWithText("+2 more", useUnmergedTree = true).assertExists()
        val more = rule.onNodeWithText("+2 more", useUnmergedTree = true).fetchSemanticsNode()
        val note = rule.onNodeWithTag("note", useUnmergedTree = true).fetchSemanticsNode()
        assertTrue(bottom(rows.last()) <= more.positionInRoot.y)
        assertTrue("more ends ${bottom(more)}, note at ${note.positionInRoot.y}", bottom(more) <= note.positionInRoot.y)
    }

    @Test fun aSwipeOnTheScrimNeverLeavesTheSheetOverAnotherPage() {
        start()
        row("Dentist").performClick()
        advance(300)
        rule.onNodeWithTag("event-scrim").performTouchInput { swipeLeft() }
        advance(1500)
        assertTrue("sheet open on page ${model.page}", model.eventOpen == null || model.page == 0)
        if (model.page != 0) assertEquals(0, count("event-sheet"))
        // and any page change closes it
        rule.runOnIdle { model.openEvent(model.data!!.events.first()) }
        Snapshot.sendApplyNotifications()
        rule.runOnIdle { model.go(1) }
        advance(1000)
        assertNull(model.eventOpen)
        assertEquals(0, count("event-sheet"))
    }

    @Test fun dayRowsAreFingerSized() {
        start()
        val rows = rule.onAllNodes(hasTestTag("event-row") and hasAnyAncestor(hasTestTag("day")), useUnmergedTree = true).fetchSemanticsNodes()
        assertTrue(rows.isNotEmpty())
        for (r in rows) assertTrue("day row ${r.size.height} px", r.size.height >= 28)
    }
}
