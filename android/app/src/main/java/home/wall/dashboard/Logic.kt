package home.wall.dashboard

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.TextStyle
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

/**
 * Pure helpers for the screens, ported case for case from frontend/src/lib/logic.js.
 * Times are epoch milliseconds; day keys are "YYYY-MM-DD" in the dashboard's time zone.
 */
object Ink {
    const val healthy = "#1E9E6A"
    const val healthyText = "#1A7A52"
    const val warning = "#D98A0B"
    const val warningText = "#8A5A0B"
    const val restarting = "#3A5BC7"
    const val restartingText = "#2A46A0"
    const val secondary = "#5E5A53"
}

const val DAY_MS = 86_400_000L

/** Chip colours to pick from: distinct in hue and lightness, all readable with white initials. */
val PALETTE = listOf(
    "#3A5BC7", "#C0641A", "#13867A", "#7F4FC9", "#C2366F", "#2F7D32",
    "#9A7412", "#1F6E8C", "#8C4A2F", "#5E5A53", "#5B6B2A", "#1C1B19",
)

fun zone(tz: String): ZoneId = runCatching { ZoneId.of(tz) }.getOrDefault(ZoneId.of("UTC"))

private fun local(ms: Long, tz: String) = Instant.ofEpochMilli(ms).atZone(zone(tz))

fun isoMs(iso: String): Long = Instant.parse(iso).toEpochMilli()

fun isoMsOrNull(iso: String?): Long? = iso?.let { runCatching { isoMs(it) }.getOrNull() }

fun dayKey(ms: Long, tz: String): String = local(ms, tz).toLocalDate().toString()

fun addDays(key: String, n: Int): String = LocalDate.parse(key).plusDays(n.toLong()).toString()

fun clock(ms: Long, tz: String): String {
    val t = local(ms, tz)
    return "%02d:%02d".format(t.hour, t.minute)
}

fun minutesOfDay(ms: Long, tz: String): Int = local(ms, tz).let { it.hour * 60 + it.minute }

data class DayLabel(val weekday: String, val short: String, val date: String, val shortDate: String)

fun dayLabel(key: String): DayLabel {
    val d = LocalDate.parse(key)
    val weekday = d.dayOfWeek.getDisplayName(TextStyle.FULL, Locale.UK)
    val month = d.month.getDisplayName(TextStyle.FULL, Locale.UK)
    return DayLabel(weekday, weekday.take(3), "${d.dayOfMonth} $month", "${d.dayOfMonth} ${month.take(3)}")
}

fun hhmmToMinutes(hhmm: String): Int {
    val (h, m) = hhmm.split(":").map { it.trim().toInt() }
    return h * 60 + m
}

/** Inside the night window? Handles windows that cross midnight (22:30–06:30). */
fun inNightWindow(ms: Long, tz: String, night: NightConfig): Boolean {
    val now = minutesOfDay(ms, tz)
    val start = hhmmToMinutes(night.start)
    val end = hhmmToMinutes(night.end)
    if (start == end) return false
    return if (start < end) now in start until end else now >= start || now < end
}

/** Night shows during the window (unless woken recently) or after idleMinutes without a touch. */
fun isNight(now: Long, tz: String, night: NightConfig, lastTouch: Long, wokeAt: Long?, wakeMs: Long = 2 * 60_000L): Boolean {
    val awake = wokeAt != null && now - wokeAt < wakeMs && now - lastTouch < wakeMs
    if (inNightWindow(now, tz, night)) return !awake
    return night.idleMinutes > 0 && now - lastTouch >= night.idleMinutes * 60_000L
}

/** Events on a given local day; person filter keeps that person's and everyone's events. */
fun eventsOn(events: List<Event>, key: String, tz: String, person: String = "all"): List<Event> = events.filter { e ->
    if (person != "all" && e.person != person && e.person != null) return@filter false
    if (e.allDay) return@filter (e.startDate ?: "") <= key && key < (e.endDate ?: "")
    val start = isoMsOrNull(e.start) ?: return@filter false
    val end = isoMsOrNull(e.end) ?: start
    val s = dayKey(start, tz)
    val en = dayKey(max(end - 1, start), tz)
    s <= key && key <= en
}

fun timeLabel(e: Event, key: String, tz: String): String {
    if (e.allDay) return "All day"
    val s = isoMsOrNull(e.start) ?: return "All day"
    return if (dayKey(s, tz) == key) clock(s, tz) else "All day"
}

fun personOf(config: DashConfig, id: String?): Person =
    config.people.find { it.id == id && id != null } ?: Person(null, config.everyone.name, "All", config.everyone.color)

/** Light tint of a person colour for the Today rows (mixes with white). */
fun tint(hex: String, amount: Double = 0.9): String {
    val n = hex.removePrefix("#").toInt(16)
    fun mix(c: Int) = Math.round(c + (255 - c) * amount).toInt()
    val r = mix((n shr 16) and 255)
    val g = mix((n shr 8) and 255)
    val b = mix(n and 255)
    return "#%02X%02X%02X".format(r, g, b)
}

data class Fit<T>(val shown: List<T>, val more: Int)

/**
 * Keep a list within `max` rows: when it overflows, drop finished events from the top first,
 * then cut and report how many upcoming ones are hidden ("+N more").
 */
fun <T> fitList(items: List<T>, max: Int, isPast: (T) -> Boolean = { false }): Fit<T> {
    if (items.size <= max) return Fit(items, 0)
    val list = items.toMutableList()
    while (list.size > max && isPast(list[0])) list.removeAt(0)
    if (list.size <= max) return Fit(list, 0)
    return Fit(list.take(max - 1), list.size - (max - 1))
}

/**
 * [fitList] for rows of different heights: [weight] is a row's height in plain rows (a row with a notes
 * line is taller). Past rows go first; when it still does not fit, one row's room is kept for "+N more".
 */
fun <T> fitWeighted(items: List<T>, max: Double, weight: (T) -> Double, isPast: (T) -> Boolean = { false }): Fit<T> {
    val list = items.toMutableList()
    fun total() = list.sumOf(weight)
    if (total() <= max) return Fit(list, 0)
    while (total() > max && list.isNotEmpty() && isPast(list[0])) list.removeAt(0)
    if (total() <= max) return Fit(list, 0)
    val shown = mutableListOf<T>()
    var used = 0.0
    for (item in list) {
        val w = weight(item)
        if (used + w > max - 1.0) break
        shown += item
        used += w
    }
    return Fit(shown, list.size - shown.size)
}

/** First non-blank line of an event's notes, trimmed; null when there are none. */
fun notePreview(notes: String?): String? =
    notes?.lineSequence()?.map { it.trim() }?.firstOrNull { it.isNotEmpty() }

fun hasNotes(e: Event): Boolean = notePreview(e.notes) != null

/**
 * When an event is, for its detail sheet: "Tuesday 8 December · 09:00–10:30", "Tuesday 8 December · All day",
 * "Tue 8 Dec – Thu 10 Dec · All day" or "Tue 8 Dec 22:00 – Wed 9 Dec 02:00".
 */
fun eventWhen(e: Event, tz: String): String {
    fun long(key: String) = dayLabel(key).let { "${it.weekday} ${it.date}" }
    fun short(key: String) = dayLabel(key).let { "${it.short} ${it.shortDate}" }
    val s = isoMsOrNull(e.start)
    if (e.allDay || s == null) {
        val first = e.startDate ?: s?.let { dayKey(it, tz) } ?: return "All day"
        val last = e.endDate?.takeIf { it > first }?.let { addDays(it, -1) } ?: first
        return if (last <= first) "${long(first)} · All day" else "${short(first)} – ${short(last)} · All day"
    }
    val en = isoMsOrNull(e.end)?.takeIf { it > s } ?: return "${long(dayKey(s, tz))} · ${clock(s, tz)}"
    val sKey = dayKey(s, tz)
    val eKey = dayKey(en, tz)
    val endsAtMidnight = eKey == addDays(sKey, 1) && clock(en, tz) == "00:00"
    return if (eKey == sKey || endsAtMidnight) {
        "${long(sKey)} · ${clock(s, tz)}–${clock(en, tz)}"
    } else {
        "${short(sKey)} ${clock(s, tz)} – ${short(eKey)} ${clock(en, tz)}"
    }
}

fun formatMs(ms: Double?): String {
    if (ms == null) return ""
    return if (ms >= 1000) "%.1f s".format(Locale.US, ms / 1000) else "${Math.round(ms)} ms"
}

fun isIssue(s: Service): Boolean = s.status != "up"

data class Meta(val text: String, val ink: String, val dot: String)

fun serviceMeta(s: Service): Meta = when (s.status) {
    "restarting" -> Meta("Restarting…", Ink.restartingText, Ink.restarting)
    "down" -> Meta(s.detail.ifEmpty { "Down" }, Ink.warningText, Ink.warning)
    "slow" -> Meta(formatMs(s.ms).ifEmpty { s.detail }, Ink.warningText, Ink.warning)
    else -> Meta(formatMs(s.ms), Ink.secondary, Ink.healthy)
}

data class Summary(val healthy: Int, val total: Int, val issues: Int, val pill: String, val dot: String)

private fun pill(issues: Int) = if (issues == 0) "All up" else "$issues warning${if (issues == 1) "" else "s"}"

fun labSummary(services: List<Service>): Summary {
    val healthy = services.count { it.status == "up" }
    val issues = services.size - healthy
    return Summary(healthy, services.size, issues, pill(issues), if (issues == 0) Ink.healthy else Ink.warning)
}

data class GroupStatus(val text: String, val ink: String)

fun groupStatus(items: List<Service>): GroupStatus {
    val slow = items.count { it.status == "slow" }
    val down = items.count { it.status == "down" }
    val restarting = items.count { it.status == "restarting" }
    val bits = listOfNotNull(
        if (down > 0) "$down down" else null,
        if (slow > 0) "$slow slow" else null,
        if (restarting > 0) "$restarting restarting" else null,
    )
    if (bits.isEmpty()) return GroupStatus("All good", Ink.healthyText)
    return GroupStatus(bits.joinToString(" · "), if (down > 0 || slow > 0) Ink.warningText else Ink.restartingText)
}

data class Group(
    val name: String,
    val items: List<Service>,
    val status: GroupStatus,
    val span: Int = 1,
    val shown: List<Service> = items,
    val more: Int = 0,
)

/** Service groups in config order, filtered by host; empty groups disappear. */
fun groupsView(services: List<Service>, groups: List<String>, host: String = "all"): List<Group> {
    val pick = services.filter { host == "all" || it.host == host }
    val names = groups + pick.map { it.group }.filter { it !in groups }.distinct()
    return names.map { name ->
        val items = pick.filter { it.group == name }
        Group(name, items, groupStatus(items))
    }.filter { it.items.isNotEmpty() }
}

/**
 * Fit service groups into the 3×2 grid. A group with more rows than a card holds takes a free
 * second cell (tall card) when there is one; otherwise it shows its problems first and "+N more".
 */
fun layoutGroups(groups: List<Group>, cells: Int = 6, rows: Int = 4): List<Group> {
    var free = max(0, cells - groups.size)
    return groups.map { g ->
        var span = 1
        if (g.items.size > rows && free > 0) {
            span = 2
            free--
        }
        val cap = if (span == 2) rows * 2 + 1 else rows
        val ordered = g.items.filter(::isIssue) + g.items.filterNot(::isIssue)
        val fit = fitList(if (g.items.size > cap) ordered else g.items, cap)
        g.copy(span = span, shown = fit.shown, more = fit.more)
    }
}

fun issueTitle(s: Service): String = when (s.status) {
    "restarting" -> "${s.name} is restarting"
    "slow" -> if (s.detail == "Starting") "${s.name} is starting" else "${s.name} is slow"
    else -> "${s.name} is down"
}

fun issueDetail(s: Service, tz: String): String {
    val what = if (s.status == "slow" && s.ms != null) "Responding in ${formatMs(s.ms)}" else s.detail
    val since = isoMsOrNull(s.since)?.let { "since ${clock(it, tz)}" } ?: ""
    return listOf(what, since).filter { it.isNotEmpty() }.joinToString(" · ")
}

fun agoText(iso: String?, now: Long): String {
    val at = isoMsOrNull(iso) ?: return "Not checked yet"
    val s = max(0L, ((now - at) / 1000.0).roundToLong())
    if (s < 60) return "Checked $s s ago"
    val m = (s / 60.0).roundToLong()
    return if (m < 60) "Checked $m min ago" else "Checked ${(m / 60.0).roundToLong()} h ago"
}

/** Swipe decision: change page when dragged past 20% of the width or flicked fast. */
fun swipeTarget(page: Int, dx: Float, width: Float, ms: Long, pages: Int = 2): Int {
    val flick = abs(dx) > 40 && abs(dx) / max(ms, 1L) > 0.5
    if (abs(dx) < width * 0.2f && !flick) return page
    return min(pages - 1, max(0, page + if (dx < 0) 1 else -1))
}

data class Warning(val id: String, val title: String, val detail: String)

private val STAT_WORDS = mapOf("Disk" to "disk nearly full", "Temp" to "running hot", "CPU" to "CPU busy", "RAM" to "memory nearly full")
private val FEEDS = mapOf(
    "calendar" to "Calendar feed not updating",
    "weather" to "Weather not updating",
    "hosts" to "Host stats not updating",
    "network" to "Network checks failing",
    "health" to "Health checks failing",
)

/** Non-service warnings: hosts over 80% / offline, and data feeds that stopped updating. */
fun otherWarnings(data: DashState): List<Warning> {
    val out = mutableListOf<Warning>()
    for (h in data.lab.hosts) {
        if (!h.online) {
            out += Warning("host-${h.id}", "${h.name} not reporting", "No stats in the last 5 min")
        } else {
            val hot = h.stats.filter { it.warn }
            if (hot.isNotEmpty()) {
                out += Warning(
                    "host-${h.id}",
                    "${h.name}: ${hot.joinToString(", ") { STAT_WORDS[it.label] ?: "${it.label} high" }}",
                    hot.joinToString(" · ") { "${it.label} ${it.value}" },
                )
            }
        }
    }
    for (e in data.errors) FEEDS[e]?.let { out += Warning("feed-$e", it, "Showing the last good data") }
    val net = data.network
    if (net?.verdict?.ok == false) out += Warning("net-dns", net.verdict.text, "House DNS: see the Network page")
    val stuck = net?.containers?.stuck?.size ?: 0
    if (stuck > 0) out += Warning("net-stuck", "$stuck container${if (stuck == 1) "" else "s"} stuck on dead DNS", "Restart them from the Network page")
    return out
}

/** Pill + header numbers for the whole lab: service issues plus other warnings. */
fun labStatus(data: DashState): Summary {
    val s = labSummary(data.lab.services)
    val issues = s.issues + otherWarnings(data).size
    return s.copy(issues = issues, pill = pill(issues), dot = if (issues == 0) Ink.healthy else Ink.warning)
}

data class Next(val title: String, val `when`: String)

/** First timed event still to start, for the night screen. */
fun nextEvent(events: List<Event>, now: Long, tz: String): Next? {
    val e = events
        .filter { !it.allDay && (isoMsOrNull(it.start) ?: Long.MIN_VALUE) > now }
        .minByOrNull { isoMs(it.start!!) } ?: return null
    val s = isoMs(e.start!!)
    val sameDay = dayKey(s, tz) == dayKey(now, tz)
    val tomorrow = dayKey(s, tz) == addDays(dayKey(now, tz), 1)
    val whenText = if (sameDay || tomorrow || s - now < 18 * 3_600_000L) clock(s, tz) else "${dayLabel(dayKey(s, tz)).short} ${clock(s, tz)}"
    return Next(e.title, whenText)
}

/** One-line lab warning for the night screen, or null when all is well. */
fun nightWarning(data: DashState): String? {
    val s = data.lab.services.find { it.status != "up" }
    if (s != null) {
        val word = when (s.status) { "slow" -> "slow"; "restarting" -> "restarting"; else -> "down" }
        return "Home lab: ${s.name} $word"
    }
    return otherWarnings(data).firstOrNull()?.let { "Home lab: ${it.title}" }
}

/** Services a group restart would pick: restartable and down or slow (the server decides, this only drives the button). */
fun restartCandidates(g: Group): List<Service> = g.items.filter { it.restartable && (it.status == "down" || it.status == "slow") }

/** "14:02 · Sonarr restarted from the tablet" for the activity list. */
fun activityLine(a: Activity, tz: String): String {
    val at = isoMsOrNull(a.at)?.let { clock(it, tz) } ?: "--:--"
    val who = when (a.by) {
        "tablet" -> "from the tablet"
        "web" -> "from the web page"
        "group" -> "with its group"
        else -> ""
    }
    val what = when (a.result) {
        "ok" -> "restarted"
        "failed" -> "restart failed"
        else -> "restarting"
    }
    return listOf("$at · ${a.name.ifEmpty { a.id }} $what", who).filter { it.isNotEmpty() }.joinToString(" ")
}
