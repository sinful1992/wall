package home.wall.dashboard.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import home.wall.dashboard.DashState
import home.wall.dashboard.JfTakeover
import home.wall.dashboard.takeoverClose
import home.wall.dashboard.takeoverEndsIn
import home.wall.dashboard.takeoverOpen
import home.wall.dashboard.takeoverStep
import home.wall.dashboard.Http
import home.wall.dashboard.Store
import home.wall.dashboard.inNightWindow
import home.wall.dashboard.isNight
import home.wall.dashboard.loadState
import home.wall.dashboard.pageIds
import home.wall.dashboard.requestColor
import home.wall.dashboard.requestRestart
import home.wall.dashboard.restartToast
import home.wall.dashboard.groupToast
import home.wall.dashboard.requestGroupRestart
import home.wall.dashboard.requestLogs
import home.wall.dashboard.requestRestartStuck
import home.wall.dashboard.stuckToast
import kotlinx.coroutines.withContext
import kotlin.coroutines.CoroutineContext

data class Editing(val kind: String, val chip: Chip)

/** The log sheet: which service, and its lines once loaded (error when they could not be read). */
data class LogView(val id: String, val name: String, val loading: Boolean = true, val lines: List<String> = emptyList(), val masked: Int = 0, val error: String? = null)

/**
 * Screen state and actions of App.svelte. All times come from [clock] so tests can drive them.
 * Network calls run on [io]; the state fields are Compose state, read and written on the main thread.
 */
class DashModel(
    private val http: () -> Http,
    private val store: Store,
    val token: () -> String?,
    val clock: () -> Long,
    private val io: CoroutineContext,
) {
    var data by mutableStateOf<DashState?>(null)
    var stale by mutableStateOf(false)
    var loaded by mutableStateOf(false)
    var now by mutableStateOf(clock())
    var page by mutableStateOf(0)
    var host by mutableStateOf("all")
    var lastTouch by mutableStateOf(clock())
    var wokeAt by mutableStateOf<Long?>(null)
    var labSince by mutableStateOf<Long?>(null)
    /** service id -> when the restart was asked, until the server reports it restarting (or 2 min). */
    var pending by mutableStateOf<Map<String, Long>>(emptyMap())
    var toast by mutableStateOf("")
    var toastAt by mutableStateOf(0L)
    var editing by mutableStateOf<Editing?>(null)
    var logs by mutableStateOf<LogView?>(null)
    var activityOpen by mutableStateOf(false)
    /** The event whose detail sheet is open, and when it opened. */
    var eventOpen by mutableStateOf<home.wall.dashboard.Event?>(null)
        private set
    private var eventAt = 0L
    /** true while "Restart affected" is being sent. */
    var stuckBusy by mutableStateOf(false)
    var swallowUntil = 0L

    val night: Boolean
        get() = data?.let { isNight(now, it.config.timezone, it.config.night, lastTouch, wokeAt) } ?: false

    val canEdit get() = !token().isNullOrEmpty()

    /** When fresh data last arrived on this tablet: the Jellyfin page moves progress on from here. */
    var receivedAt by mutableStateOf<Long?>(null)

    /** The "Now playing" takeover over the pages. */
    var jf by mutableStateOf(JfTakeover())

    /** Shown when the takeover is open, there is a jellyfin block and it is not night. */
    val nowPlayingOpen: Boolean get() = jf.open && data?.jellyfin != null && !night

    /** "Back to the calendar in N s" after playback ended, else null. */
    val nowPlayingEndsIn: Long? get() = takeoverEndsIn(jf, data?.jellyfin, now)

    fun openNowPlaying() {
        jf = takeoverOpen(jf, data?.jellyfin, clock())
    }

    fun closeNowPlaying() {
        jf = takeoverClose(jf, data?.jellyfin, clock())
    }

    /** Calendar and Home lab, plus Network when the server has it on. */
    val pageIds: List<String> get() = pageIds(data)
    val pages: Int get() = pageIds.size

    /** The pager index of a page, or -1 when it is off. */
    fun pageOf(id: String): Int = pageIds.indexOf(id)

    /** Seconds until the next poll: 3 s until the server has checked services once, then pollSeconds. */
    fun pollDelayMs(): Long = 1000L * (data?.let { if (it.lab.checkedAt != null) it.config.pollSeconds.coerceAtLeast(5) else 3 } ?: 3)

    suspend fun poll() {
        val r = withContext(io) { loadState(http(), store) }
        r.state?.let { data = it }
        stale = r.stale
        if (r.state != null && !r.stale) receivedAt = clock()
        loaded = true
        val d = data ?: return
        val t = clock()
        // a pending restart ends once the server reports the service as restarting, or after 2 minutes
        pending = pending.filter { (id, at) ->
            val s = d.lab.services.find { it.id == id }
            s != null && s.status != "restarting" && at >= t - 120_000
        }
    }

    /** Any finger down anywhere. Returns true when this touch woke the night screen. */
    fun touched(): Boolean {
        val t = clock()
        now = t
        val wasNight = night
        lastTouch = t
        if (wasNight) {
            // the tap that wakes the screen must not also press whatever appears under the finger
            wokeAt = t
            swallowUntil = t + 700
        }
        if (page >= 1) labSince = t
        return wasNight
    }

    fun go(p: Int) {
        // the event sheet belongs to the calendar: a page change (a swipe that began on its scrim) closes it
        if (p != 0) eventOpen = null
        page = p.coerceIn(0, pages - 1)
        labSince = if (page >= 1) clock() else null
    }

    fun wake() {
        val t = clock()
        wokeAt = t
        lastTouch = t
        go(0)
    }

    /** One-second tick: clock, and back to the calendar after labReturnSeconds on the lab page. */
    fun tick() {
        now = clock()
        // the event sheet closes after 30 s without a touch, and when night comes
        if (eventOpen != null && (now - maxOf(lastTouch, eventAt) >= EVENT_SHEET_IDLE_MS || night)) eventOpen = null
        val d = data ?: return
        val since = labSince
        if (page >= 1 && since != null && now - since > d.config.labReturnSeconds * 1000L) go(0)
        if (page > pages - 1) go(pages - 1) // the Network page went away
        val nightWindow = inNightWindow(now, d.config.timezone, d.config.night)
        val next = takeoverStep(jf, d.jellyfin, now, lastTouch, night, d.config.labReturnSeconds * 1000L, nightWindow)
        if (jf.open && !next.open) go(0) // playback ended: back to the calendar
        if (next != jf) jf = next
        if (toast.isNotEmpty() && now - toastAt >= 6000) toast = ""
    }

    fun openEvent(e: home.wall.dashboard.Event) {
        eventOpen = e
        eventAt = clock()
    }

    fun closeEvent() {
        eventOpen = null
    }

    fun showToast(msg: String) {
        toast = msg
        toastAt = clock()
    }

    suspend fun restart(id: String) {
        pending = pending + (id to clock())
        val r = withContext(io) { requestRestart(http(), id, token()) }
        if (!r.ok) {
            pending = pending - id
            showToast(restartToast(r))
        } else {
            poll()
        }
    }

    /** Restart the group's down/slow restartable services (the server picks them). */
    suspend fun restartGroup(group: String) {
        val r = withContext(io) { requestGroupRestart(http(), group, token()) }
        if (r.ok) {
            val t = clock()
            pending = pending + r.ids.associateWith { t }
        }
        showToast(groupToast(group, r))
        if (r.ok) poll()
    }

    /** "Restart affected": the server restarts the containers its latest DNS check found stuck. */
    suspend fun restartStuck() {
        if (stuckBusy) return
        stuckBusy = true
        val r = try {
            withContext(io) { requestRestartStuck(http(), token()) }
        } finally {
            stuckBusy = false
        }
        showToast(stuckToast(r))
        poll()
    }

    /** Open the log sheet for a service and load its last lines. */
    suspend fun openLogs(id: String, name: String) {
        logs = LogView(id, name)
        val r = withContext(io) { requestLogs(http(), id, token()) }
        // the sheet may have been closed or switched while loading
        if (logs?.id != id) return
        logs = LogView(id, name, loading = false, lines = r.lines, masked = r.masked, error = if (r.ok) null else r.error)
    }

    suspend fun setColor(kind: String, chip: Chip, color: String) {
        val r = withContext(io) { requestColor(http(), if (chip.id == "all") "everyone" else kind, chip.id, color, token()) }
        if (!r.ok) showToast(r.message ?: "Colour not saved.")
        poll()
    }
}

const val EVENT_SHEET_IDLE_MS = 30_000L
