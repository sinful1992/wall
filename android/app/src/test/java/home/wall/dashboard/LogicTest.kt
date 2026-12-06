package home.wall.dashboard

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** frontend/test/logic.test.js, case for case. */
class LogicTest {
    private val TZ = "Europe/London"
    private fun at(iso: String) = isoMs(iso)

    // ---- dates and clock
    @Test fun dayKeyAddDaysClockMinutes() {
        assertEquals("2026-12-04", dayKey(at("2026-12-04T23:30:00Z"), TZ))
        assertEquals("2026-07-05", dayKey(at("2026-07-04T23:30:00Z"), TZ))
        assertEquals("2027-01-01", addDays("2026-12-31", 1))
        assertEquals("18:42", clock(at("2026-07-01T17:42:00Z"), TZ))
        assertEquals("00:05", clock(at("2026-12-01T00:05:00Z"), TZ))
        assertEquals(1350, minutesOfDay(at("2026-12-01T22:30:00Z"), TZ))
    }

    @Test fun dayLabelWords() {
        assertEquals(DayLabel("Friday", "Fri", "4 December", "4 Dec"), dayLabel("2026-12-04"))
    }

    @Test fun nightWindow() {
        val night = NightConfig("22:30", "06:30")
        assertFalse(inNightWindow(at("2026-12-01T22:29:00Z"), TZ, night))
        assertTrue(inNightWindow(at("2026-12-01T22:30:00Z"), TZ, night))
        assertTrue(inNightWindow(at("2026-12-02T03:00:00Z"), TZ, night))
        assertFalse(inNightWindow(at("2026-12-02T06:30:00Z"), TZ, night))
        assertTrue(inNightWindow(at("2026-12-02T13:00:00Z"), TZ, NightConfig("12:00", "14:00")))
        assertFalse(inNightWindow(at("2026-12-02T15:00:00Z"), TZ, NightConfig("12:00", "14:00")))
        assertFalse(inNightWindow(at("2026-12-02T15:00:00Z"), TZ, NightConfig("10:00", "10:00")))
    }

    @Test fun isNightScheduleWakeIdle() {
        val night = NightConfig("22:30", "06:30", 0)
        val t = at("2026-12-01T23:00:00Z")
        assertTrue(isNight(t, TZ, night, t - 600_000, null))
        assertFalse(isNight(t, TZ, night, t - 1000, t - 1000))
        assertTrue(isNight(t, TZ, night, t - 130_000, t - 130_000))
        val day = at("2026-12-01T12:00:00Z")
        assertFalse(isNight(day, TZ, night, 0, null))
        val idle = night.copy(idleMinutes = 10)
        assertTrue(isNight(day, TZ, idle, day - 11 * 60_000, null))
        assertFalse(isNight(day, TZ, idle, day - 60_000, null))
    }

    // ---- events
    private val events = listOf(
        Event("1", "mum", "Dentist", allDay = false, start = "2026-12-04T10:00:00Z", end = "2026-12-04T10:45:00Z"),
        Event("2", null, "Pizza", allDay = false, start = "2026-12-04T19:30:00Z", end = "2026-12-04T22:00:00Z"),
        Event("3", "dad", "Trip", allDay = true, startDate = "2026-12-04", endDate = "2026-12-06"),
        Event("4", "sam", "Overnight", allDay = false, start = "2026-12-04T22:00:00Z", end = "2026-12-05T09:00:00Z"),
        Event("5", "sam", "Ends at midnight", allDay = false, start = "2026-12-04T23:00:00Z", end = "2026-12-05T00:00:00Z"),
        Event("6", "sam", "Zero length", allDay = false, start = "2026-12-05T08:00:00Z", end = "2026-12-05T08:00:00Z"),
    )

    @Test fun eventsOnOverlapFilter() {
        assertEquals(listOf("1", "2", "3", "4", "5"), eventsOn(events, "2026-12-04", TZ).map { it.id })
        assertEquals(listOf("3", "4", "6"), eventsOn(events, "2026-12-05", TZ).map { it.id })
        assertEquals(emptyList<Event>(), eventsOn(events, "2026-12-06", TZ))
        assertEquals(listOf("1", "2"), eventsOn(events, "2026-12-04", TZ, "mum").map { it.id })
    }

    @Test fun eventsOnSurvivesBadTimes() {
        val bad = listOf(Event("x", null, "No start", allDay = false), Event("y", null, "Bad", allDay = false, start = "nope", end = "nope"))
        assertEquals(emptyList<Event>(), eventsOn(bad, "2026-12-04", TZ))
        assertEquals(emptyList<Event>(), eventsOn(listOf(Event("z", null, "No dates", allDay = true)), "2026-12-04", TZ))
    }

    @Test fun timeLabels() {
        assertEquals("10:00", timeLabel(events[0], "2026-12-04", TZ))
        assertEquals("All day", timeLabel(events[2], "2026-12-05", TZ))
        assertEquals("All day", timeLabel(events[3], "2026-12-05", TZ))
    }

    @Test fun personOfAndTint() {
        val config = DashConfig(people = listOf(Person("g", "G", "G", "#3A5BC7")), everyone = Everyone("Family", "#5E5A53"))
        assertEquals("G", personOf(config, "g").initial)
        assertEquals(Person(null, "Family", "All", "#5E5A53"), personOf(config, null))
        assertEquals(Person(null, "Family", "All", "#5E5A53"), personOf(config, "unknown"))
        assertEquals("#E6E6E6", tint("#000000"))
        assertEquals("#3A5BC7", tint("#3A5BC7", 0.0))
    }

    @Test fun fitListDropsFinishedThenMore() {
        assertEquals(Fit(listOf(1, 2), 0), fitList(listOf(1, 2), 3))
        assertEquals(Fit(listOf(2, 3, 4), 0), fitList(listOf(1, 2, 3, 4), 3) { it < 3 })
        assertEquals(Fit(listOf(2, 3), 3), fitList(listOf(1, 2, 3, 4, 5, 6), 3) { it < 2 })
        assertEquals(Fit(listOf(1, 2), 2), fitList(listOf(1, 2, 3, 4), 3))
    }

    private fun timed(title: String, start: String) = Event(title, null, title, allDay = false, start = start, end = start)

    @Test fun nextEventTodayTomorrowLaterNone() {
        val now = at("2026-12-04T23:30:00Z")
        assertEquals(Next("Parkrun", "09:00"), nextEvent(listOf(timed("Parkrun", "2026-12-05T09:00:00Z"), Event("x", null, "x", allDay = true)), now, TZ))
        assertEquals("23:45", nextEvent(listOf(timed("Late", "2026-12-04T23:45:00Z")), now, TZ)!!.`when`)
        assertEquals(Next("Yoga", "Tue 18:30"), nextEvent(listOf(timed("Yoga", "2026-12-08T18:30:00Z")), now, TZ))
        assertNull(nextEvent(listOf(timed("Old", "2026-12-04T10:00:00Z")), now, TZ))
    }

    // ---- lab
    private fun svc(id: String, status: String, ms: Double? = 61.0, detail: String = "", since: String? = null, group: String = "G", host: String = "h1") =
        Service(id, id, group, host, status, ms, detail, since, true)

    private fun state(services: List<Service>, hosts: List<Host> = emptyList(), errors: List<String> = emptyList()) =
        DashState(config = DashConfig(), lab = Lab(services = services, hosts = hosts), errors = errors)

    @Test fun formatMsAndServiceMeta() {
        assertEquals("", formatMs(null))
        assertEquals("61 ms", formatMs(61.2))
        assertEquals("2.4 s", formatMs(2400.0))
        assertEquals(Meta("61 ms", Ink.secondary, Ink.healthy), serviceMeta(svc("a", "up")))
        serviceMeta(svc("a", "slow", ms = 2400.0)).let { assertEquals("2.4 s", it.text); assertEquals(Ink.warning, it.dot) }
        assertEquals("Starting", serviceMeta(svc("a", "slow", ms = null, detail = "Starting")).text)
        assertEquals("Not responding", serviceMeta(svc("a", "down", detail = "Not responding")).text)
        assertEquals("Down", serviceMeta(svc("a", "down")).text)
        serviceMeta(svc("a", "restarting")).let { assertEquals("Restarting…", it.text); assertEquals(Ink.restarting, it.dot) }
    }

    @Test fun labSummaryGroupStatusIsIssue() {
        labSummary(listOf(svc("a", "up"), svc("b", "up"))).let {
            assertEquals(2, it.healthy); assertEquals(2, it.total); assertEquals("All up", it.pill); assertEquals(Ink.healthy, it.dot)
        }
        assertEquals("1 warning", labSummary(listOf(svc("a", "up"), svc("b", "slow"))).pill)
        assertEquals("2 warnings", labSummary(listOf(svc("a", "down"), svc("b", "slow"))).pill)
        assertEquals(GroupStatus("All good", Ink.healthyText), groupStatus(listOf(svc("a", "up"))))
        assertEquals("1 down · 1 slow · 1 restarting", groupStatus(listOf(svc("a", "down"), svc("b", "slow"), svc("c", "restarting"))).text)
        assertEquals(Ink.restartingText, groupStatus(listOf(svc("c", "restarting"))).ink)
        assertFalse(isIssue(svc("a", "up")))
    }

    @Test fun groupsViewOrderAndHostFilter() {
        val list = listOf(svc("a", "up", group = "Media"), svc("b", "up", group = "Network", host = "h2"), svc("c", "up", group = "Extra"))
        assertEquals(listOf("Network", "Media", "Extra"), groupsView(list, listOf("Network", "Media")).map { it.name })
        assertEquals(listOf("Network"), groupsView(list, listOf("Network", "Media"), "h2").map { it.name })
    }

    @Test fun layoutGroupsTallOrMore() {
        fun items(n: Int, bad: List<Int> = emptyList()) = (0 until n).map { svc("s$it", if (it in bad) "down" else "up") }
        fun g(name: String, list: List<Service>) = Group(name, list, groupStatus(list))
        val (a, b) = layoutGroups(listOf(g("A", items(5)), g("B", items(2))))
        assertEquals(2, a.span); assertEquals(0, a.more); assertEquals(5, a.shown.size)
        assertEquals(1, b.span); assertEquals(0, b.more)
        val full = (0 until 6).map { i -> g("G$i", if (i == 0) items(6, listOf(5)) else items(1)) }
        val g0 = layoutGroups(full)[0]
        assertEquals(1, g0.span)
        assertEquals(listOf("s5", "s0", "s1"), g0.shown.map { it.id })
        assertEquals(3, g0.more)
        val huge = layoutGroups(listOf(g("H", items(12))))[0]
        assertEquals(2, huge.span); assertEquals(4, huge.more)
        assertEquals(1, layoutGroups((0 until 7).map { g("x$it", items(5)) })[0].span)
    }

    @Test fun issueTitleAndDetail() {
        assertEquals("Immich is slow", issueTitle(svc("Immich", "slow")))
        assertEquals("X is starting", issueTitle(svc("X", "slow", detail = "Starting")))
        assertEquals("X is down", issueTitle(svc("X", "down")))
        assertEquals("X is restarting", issueTitle(svc("X", "restarting")))
        assertEquals("Responding in 2.4 s · since 22:31", issueDetail(svc("X", "slow", ms = 2400.0, since = "2026-12-04T22:31:00Z"), TZ))
        assertEquals("Not responding", issueDetail(svc("X", "down", detail = "Not responding"), TZ))
        assertEquals("Starting", issueDetail(svc("X", "slow", ms = null, detail = "Starting"), TZ))
    }

    @Test fun otherWarningsAndLabStatus() {
        val data = state(
            listOf(svc("a", "up")),
            listOf(
                Host("nas", "nas", online = true, stats = listOf(Stat("Disk", "86%", warn = true), Stat("Temp", "82°", warn = true))),
                Host("pi", "pi", online = false),
                Host("srv", "srv", online = true, stats = listOf(Stat("CPU", "91%", warn = true), Stat("Fan", "99%", warn = true))),
                Host("ok", "ok", online = true, stats = listOf(Stat("RAM", "20%", warn = false))),
            ),
            listOf("calendar", "unknown"),
        )
        val w = otherWarnings(data)
        assertEquals(listOf("nas: disk nearly full, running hot", "pi not reporting", "srv: CPU busy, Fan high", "Calendar feed not updating"), w.map { it.title })
        assertEquals("Disk 86% · Temp 82°", w[0].detail)
        labStatus(data).let { assertEquals(1, it.healthy); assertEquals(4, it.issues); assertEquals("4 warnings", it.pill); assertEquals(Ink.warning, it.dot) }
        assertEquals("All up", labStatus(state(listOf(svc("a", "up")))).pill)
        assertEquals("1 warning", labStatus(state(listOf(svc("a", "slow")))).pill)
    }

    @Test fun nightWarnings() {
        assertEquals("Home lab: Immich slow", nightWarning(state(listOf(svc("Immich", "slow")))))
        assertEquals("Home lab: X down", nightWarning(state(listOf(svc("X", "down")))))
        assertEquals("Home lab: X restarting", nightWarning(state(listOf(svc("X", "restarting")))))
        assertEquals("Home lab: Weather not updating", nightWarning(state(emptyList(), errors = listOf("weather"))))
        assertNull(nightWarning(state(emptyList())))
    }

    @Test fun agoTexts() {
        val now = at("2026-12-04T12:00:00Z")
        assertEquals("Not checked yet", agoText(null, now))
        assertEquals("Checked 20 s ago", agoText("2026-12-04T11:59:40Z", now))
        assertEquals("Checked 0 s ago", agoText("2026-12-04T12:00:05Z", now))
        assertEquals("Checked 5 min ago", agoText("2026-12-04T11:55:00Z", now))
        assertEquals("Checked 3 h ago", agoText("2026-12-04T09:00:00Z", now))
        assertEquals("Not checked yet", agoText("garbage", now))
    }

    // ---- interaction
    @Test fun swipeTargets() {
        assertEquals(0, swipeTarget(0, -100f, 1280f, 1000))
        assertEquals(1, swipeTarget(0, -300f, 1280f, 1000))
        assertEquals(1, swipeTarget(0, -60f, 1280f, 50)) // flick
        assertEquals(0, swipeTarget(1, 300f, 1280f, 1000))
        assertEquals(0, swipeTarget(0, 400f, 1280f, 1000))
        assertEquals(1, swipeTarget(1, -400f, 1280f, 0))
    }

    @Test fun paletteIsTwelveDistinct() {
        assertEquals(12, PALETTE.size)
        assertEquals(12, PALETTE.toSet().size)
    }

    @Test fun numberPrinting() {
        assertEquals("9", num(9.0))
        assertEquals("99.98", num(99.98))
        assertEquals("-2", num(-2.0))
    }

    @Test fun hhmmAndBadZone() {
        assertEquals(390, hhmmToMinutes("06:30"))
        // an unknown zone falls back to UTC instead of crashing the wall (no house zone as a default)
        assertEquals("2026-07-04", dayKey(at("2026-07-04T23:30:00Z"), "Mars/Olympus"))
    }
}
