package home.wall.dashboard

import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

// The Jellyfin page's texts, as frontend/src/lib/logic.js jellyfinView() works them out.

/** Between polls a playing stream's position moves on at most this long (offline: it stops). */
const val JF_EXTRAPOLATE_MAX_S = 120.0

/** At most this many streams fit on the screen; the rest are counted in the header. */
const val JF_MAX_SHOWN = 4

/** 125 -> "2:05", 3725 -> "1:02:05". */
fun clockText(s: Double?): String {
    if (s == null || !s.isFinite() || s < 0) return ""
    val t = floor(s).toLong()
    val h = t / 3600
    val m = (t % 3600) / 60
    val sec = (t % 60).toString().padStart(2, '0')
    return if (h > 0) "$h:${m.toString().padStart(2, '0')}:$sec" else "$m:$sec"
}

/** "3 h ago" style, for recently added and today's plays. */
fun sinceText(iso: String?, now: Long): String {
    val at = isoMsOrNull(iso) ?: return ""
    val m = max(0L, ((now - at) / 60000.0).roundToLong())
    if (m < 1) return "just now"
    if (m < 60) return "$m min ago"
    val h = (m / 60.0).roundToLong()
    if (h < 24) return "$h h ago"
    val d = (h / 24.0).roundToLong()
    return if (d == 1L) "yesterday" else "$d days ago"
}

data class JfMethod(val label: String, val ink: String, val bg: String)

private val METHODS = mapOf(
    "direct" to JfMethod("Direct play", "#1A7A52", "#E8F5EF"),
    "remux" to JfMethod("Direct stream", "#1A7A52", "#E8F5EF"),
    "audio" to JfMethod("Audio converted", "#2A46A0", "#E9EDFA"),
    "transcode" to JfMethod("Transcoding", "#8A5A0B", "#FBF0E0"),
)

data class JfStreamView(
    val s: JfStream,
    val pct: Double?,
    val time: String,
    val left: String,
    val method: JfMethod?,
    val how: String,
    val who: String,
    val quality: String,
)

data class JfTodayView(val text: String, val week: String, val devices: List<JfDevicePlays>, val recent: List<Pair<JfPlay, String>>)

data class JfView(
    val headline: String,
    val tone: String,
    val sub: String,
    val streams: List<JfStreamView>,
    val idle: List<JfIdle>,
    val today: JfTodayView?,
    val recent: List<Pair<JfItem, String>>,
    val library: List<String>?,
    val tasks: List<String>,
    val server: String,
)

private fun count(n: Double): String = formatCount(n)
private fun plural(n: Double, one: String, many: String) = "${count(n)} ${if (n == 1.0) one else many}"
private fun plural(n: Int, one: String, many: String) = plural(n.toDouble(), one, many)
private fun mbpsText(x: Double) = "${num(x)} Mbps"

/**
 * What the Jellyfin page shows. [receivedAt] is when this tablet got the data (its clock may not
 * match the server's): a playing stream's position moves on from then, for at most 2 minutes.
 */
fun jellyfinView(j: Jellyfin?, now: Long, receivedAt: Long?, maxShown: Int = JF_MAX_SHOWN): JfView? {
    j ?: return null
    val since = if (receivedAt == null) 0.0 else min(JF_EXTRAPOLATE_MAX_S, max(0.0, (now - receivedAt) / 1000.0))
    val all = j.streams
    val hidden = max(0, all.size - maxShown) + j.more
    val streams = all.take(maxShown).map { s ->
        var pos = s.positionS
        if (pos != null && !s.paused) pos += since
        if (pos != null && s.runtimeS != null) pos = min(pos, s.runtimeS)
        val pct = if (pos != null && s.runtimeS != null && s.runtimeS > 0) (pos / s.runtimeS * 100).coerceIn(0.0, 100.0) else null
        val how = mutableListOf<String>()
        if (s.method == "transcode" || s.method == "audio") {
            if (s.reasons.isNotEmpty()) how += s.reasons.joinToString(", ")
            s.transcode?.to?.let { how += "to $it" }
            s.transcode?.hw?.let { how += "${it.uppercase()} hardware" }
            s.transcode?.fps?.let { if (it > 0) how += "${num(it)} fps" }
        }
        val quality = listOfNotNull(s.video, s.audio, s.mbps?.let { mbpsText(it) }, s.subtitles?.let { "Subs: $it" }).joinToString(" · ")
        JfStreamView(
            s, pct,
            time = when {
                pos != null && s.runtimeS != null && s.runtimeS > 0 -> "${clockText(pos)} of ${clockText(s.runtimeS)}"
                pos != null -> clockText(pos)
                else -> ""
            },
            left = if (pos != null && s.runtimeS != null && s.runtimeS > 0 && !s.paused) "${max(1L, ((s.runtimeS - pos) / 60).roundToLong())} min left" else "",
            method = METHODS[s.method],
            how = how.joinToString(" · "),
            who = listOf(s.device, s.user).filter { it.isNotEmpty() }.joinToString(" · "),
            quality = quality,
        )
    }
    var tone = "ok"
    val headline = when {
        j.up == false -> { tone = "warn"; "Jellyfin isn't answering" }
        j.up == null -> { tone = "muted"; "Checking Jellyfin…" }
        streams.isEmpty() -> "Nothing playing"
        j.playing == 0 -> if (all.size == 1) "Paused" else "${all.size} paused"
        else -> "${j.playing} playing now"
    }
    val parts = mutableListOf<String>()
    if (j.transcoding > 0) parts += "${count(j.transcoding.toDouble())} transcoding"
    val paused = all.count { it.paused }
    if (paused > 0 && j.playing > 0) parts += "$paused paused"
    if (hidden > 0) parts += "+$hidden more not shown"
    val today = j.today?.let { t ->
        JfTodayView(
            text = if (t.videos > 0 || t.songs > 0) {
                listOfNotNull(if (t.videos > 0) plural(t.videos, "video", "videos") else null, if (t.songs > 0) plural(t.songs, "song", "songs") else null).joinToString(" and ") + " today"
            } else "Nothing watched yet today",
            week = "${plural(t.week.videos, "video", "videos")} and ${plural(t.week.songs, "song", "songs")} in the last 7 days",
            devices = t.devices,
            recent = t.recent.map { it to sinceText(it.at, now) },
        )
    }
    val c = j.counts
    return JfView(
        headline = headline,
        tone = tone,
        sub = parts.joinToString(" · "),
        streams = streams,
        idle = j.idle,
        today = today,
        recent = (j.recent ?: emptyList()).map { it to (if (it.addedAt != null) sinceText(it.addedAt, now) else "") },
        library = c?.let { listOf(plural(it.movies, "film", "films"), plural(it.series, "show", "shows"), plural(it.episodes, "episode", "episodes"), plural(it.albums, "album", "albums")) },
        tasks = (j.tasks ?: emptyList()).map { x -> if (x.percent != null) "${x.name} ${x.percent.roundToLong()}%" else x.name },
        server = j.server?.let { listOfNotNull(it.version?.let { v -> "Jellyfin $v" }, if (it.restartPending) "restart pending" else null).joinToString(" · ") } ?: "",
    )
}

/** Where each page sits in the pager: Network only when the server has it on. Jellyfin is a takeover, not a page. */
fun pageIds(data: DashState?): List<String> = buildList {
    add("calendar")
    add("lab")
    if (data?.network != null) add("network")
}

/*
 * "Now playing" takes over the wall (no 4th page to swipe to), as logic.js takeoverStep.
 * It shows itself when something starts playing and nobody is using the wall, steps back when
 * playback ends, never interrupts a hand on the screen, and stays dark at night.
 */
const val TAKEOVER_IDLE_MS = 60_000L // nobody touched the wall for this long
const val TAKEOVER_END_MS = 60_000L // "Finished" shows this long before the calendar returns
const val TAKEOVER_PAUSED_MS = 10 * 60_000L // everything paused this long: back to the calendar

const val TAKEOVER_FORGET_MS = 10 * 60_000L // a title gone this long is forgotten (not the Next Up gap between episodes)

/**
 * [by] is "auto" (opened itself) or "user" (pill). [shown]/[dismissed] map a takeoverKey() to when
 * it was last seen playing; [downAt] is when Jellyfin stopped answering.
 */
data class JfTakeover(
    val open: Boolean = false,
    val by: String? = null,
    val shown: Map<String, Long> = emptyMap(),
    val dismissed: Map<String, Long> = emptyMap(),
    val endedAt: Long? = null,
    val downAt: Long? = null,
)

/**
 * One title on one screen: the next episode of the same show is the same key (no re-takeover after
 * Back). Music is one key per screen, so Back on music lasts past the next song.
 */
fun takeoverKey(s: JfStream) = if (s.kind == "audio") "${s.device}|audio" else "${s.device}|${s.title}"

private fun Map<String, Long>.seen(keys: List<String>, now: Long): Map<String, Long> = this + keys.associateWith { now }

/**
 * Next takeover state, as logic.js takeoverStep. A title stays in shown/dismissed until it has not
 * been seen for TAKEOVER_FORGET_MS. [night] is the night screen; [nightWindow] the night hours even
 * while a tap keeps the screen awake: no auto-open then, and titles playing at night count as shown.
 * While Jellyfin is not answering nothing else changes, but an open takeover closes after
 * TAKEOVER_END_MS of outage once nobody has touched the wall for as long. No jellyfin block resets it.
 */
fun takeoverStep(
    st: JfTakeover,
    j: Jellyfin?,
    now: Long,
    lastTouch: Long,
    night: Boolean,
    returnMs: Long = 120_000,
    nightWindow: Boolean = false,
): JfTakeover {
    j ?: return JfTakeover()
    if (j.up != true) {
        val downAt = st.downAt ?: now
        if (st.open && now - downAt >= TAKEOVER_END_MS && now - lastTouch >= TAKEOVER_END_MS) {
            return st.copy(open = false, by = null, endedAt = null, downAt = downAt)
        }
        return if (st.downAt == downAt) st else st.copy(downAt = downAt)
    }
    val keys = j.streams.map(::takeoverKey)
    val playing = j.streams.filter { !it.paused }.map(::takeoverKey)
    // keys seen now are refreshed; keys not seen for TAKEOVER_FORGET_MS are forgotten
    fun refresh(m: Map<String, Long>) = m.mapValues { (k, at) -> if (k in keys) now else at }.filterValues { now - it < TAKEOVER_FORGET_MS }
    val dismissed = refresh(st.dismissed)
    var shown = refresh(st.shown)
    var open = st.open
    var by = st.by
    var endedAt = st.endedAt
    if (night) {
        open = false
        by = null
        endedAt = null
    }
    if (night || nightWindow) {
        shown = shown.seen(playing, now)
    } else if (!open && playing.any { it !in shown && it !in dismissed } && now - lastTouch >= TAKEOVER_IDLE_MS) {
        open = true
        by = "auto"
        endedAt = null
    }
    if (open) {
        shown = shown.seen(keys, now)
        if (playing.isNotEmpty()) endedAt = null
        else {
            val ended = endedAt ?: now
            endedAt = ended
            // opened by hand: it stays until the lab timeout has passed both since the end and since the last touch
            val close = if (by == "user") now - max(ended, lastTouch) >= max(returnMs, TAKEOVER_END_MS)
            else now - ended >= (if (j.streams.isNotEmpty()) TAKEOVER_PAUSED_MS else TAKEOVER_END_MS)
            if (close) {
                open = false
                by = null
                endedAt = null
            }
        }
    }
    return JfTakeover(open, by, shown, dismissed, endedAt, null)
}

/** The pill opens Now playing by hand. */
fun takeoverOpen(st: JfTakeover, j: Jellyfin?, now: Long): JfTakeover =
    st.copy(open = true, by = "user", endedAt = null, shown = st.shown.seen((j?.streams ?: emptyList()).map(::takeoverKey), now))

/** Back: closed until a different title starts (or this one has been gone for TAKEOVER_FORGET_MS). */
fun takeoverClose(st: JfTakeover, j: Jellyfin?, now: Long): JfTakeover =
    st.copy(open = false, by = null, endedAt = null, dismissed = st.dismissed.seen((j?.streams ?: emptyList()).map(::takeoverKey), now))

/** Seconds until an auto takeover with nothing playing goes back to the calendar, else null. */
fun takeoverEndsIn(st: JfTakeover, j: Jellyfin?, now: Long): Long? {
    val ended = st.endedAt
    if (!st.open || st.by != "auto" || ended == null || (j?.streams ?: emptyList()).isNotEmpty()) return null
    return min(TAKEOVER_END_MS / 1000, max(0L, ceilDiv(TAKEOVER_END_MS - (now - ended), 1000L)))
}

private fun ceilDiv(a: Long, b: Long): Long = -Math.floorDiv(-a, b)

data class NowPlayingPill(val live: Boolean, val text: String, val extra: String)

/** The calendar header pill: what plays now, or the day's count when nothing does. */
fun nowPlayingPill(j: Jellyfin?): NowPlayingPill? {
    j ?: return null
    val playing = if (j.up == true) j.streams.filter { !it.paused } else emptyList()
    if (playing.isNotEmpty()) {
        val s = playing[0]
        val others = playing.size - 1 + j.more
        return NowPlayingPill(true, "${s.title} · ${s.device}", if (others > 0) "+$others" else "")
    }
    val n = j.today?.videos ?: 0
    return NowPlayingPill(false, if (n > 0) "Jellyfin · $n today" else "Jellyfin", "")
}
