package home.wall.dashboard

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** The /api/state snapshot, as backend/src/app.js builds it. Unknown fields are ignored. */
@Serializable
data class DashState(
    val mock: Boolean = false,
    val generatedAt: String? = null,
    val config: DashConfig,
    val weather: Weather? = null,
    val events: List<Event> = emptyList(),
    val notes: List<Note> = emptyList(),
    val lab: Lab,
    val errors: List<String> = emptyList(),
    val server: ServerInfo? = null,
    val network: Network? = null,
    val jellyfin: Jellyfin? = null,
)

/** Server version and whether a newer server release exists (display only; never pulled by the app). */
@Serializable
data class ServerInfo(
    val version: String? = null,
    val image: String? = null,
    val latest: String? = null,
    val updateAvailable: Boolean = false,
)

@Serializable
data class DashConfig(
    val timezone: String = "UTC",
    val pollSeconds: Int = 30,
    val labReturnSeconds: Int = 120,
    val night: NightConfig = NightConfig(),
    val everyone: Everyone = Everyone(),
    val people: List<Person> = emptyList(),
    val hosts: List<HostChip> = emptyList(),
    val groups: List<String> = emptyList(),
)

@Serializable
data class NightConfig(val start: String = "22:30", val end: String = "06:30", val idleMinutes: Int = 0)

@Serializable
data class Everyone(val name: String = "Everyone", val color: String = "#5E5A53")

@Serializable
data class Person(val id: String? = null, val name: String, val initial: String = "", val color: String)

@Serializable
data class HostChip(val id: String, val name: String, val color: String = "#5E5A53")

@Serializable
data class Weather(val temp: Double, val condition: String = "", val icon: String = "cloud", val high: Double? = null, val low: Double? = null)

@Serializable
data class Event(
    val id: String,
    val person: String? = null,
    val title: String = "",
    val where: String = "",
    val allDay: Boolean = false,
    val start: String? = null,
    val end: String? = null,
    val startDate: String? = null,
    val endDate: String? = null,
    /** Notes written in the calendar event, cleaned by the server; absent when there are none. */
    val notes: String? = null,
)

@Serializable
data class Note(val date: String, val label: String = "", val text: String = "")

@Serializable
data class Lab(
    val checkedAt: String? = null,
    val uptime30d: Double? = null,
    val services: List<Service> = emptyList(),
    val hosts: List<Host> = emptyList(),
    val activity: List<Activity> = emptyList(),
)

/** One restart in the lab's recent activity, newest first. */
@Serializable
data class Activity(
    val at: String? = null,
    val id: String = "",
    val name: String = "",
    val action: String = "restart",
    val by: String = "",
    val result: String = "pending",
)

@Serializable
data class Service(
    val id: String,
    val name: String,
    val group: String = "",
    val host: String = "",
    val status: String = "up",
    val ms: Double? = null,
    val detail: String = "",
    val since: String? = null,
    val restartable: Boolean = false,
)

@Serializable
data class Host(
    val id: String,
    val name: String,
    val kind: String = "",
    val color: String = "#5E5A53",
    val online: Boolean = true,
    val stats: List<Stat> = emptyList(),
)

@Serializable
data class Stat(val label: String, val value: String, val pct: Double? = null, val warn: Boolean = false)

/** /api/state's network block; null when the server has the Network page off. */
@Serializable
data class Network(
    val checkedAt: String? = null,
    val verdict: Verdict = Verdict(),
    val path: List<Station> = emptyList(),
    val pihole: Pihole? = null,
    val vpn: Vpn? = null,
    val devices: List<Device>? = null,
    val containers: Containers? = null,
    val stale: List<String> = emptyList(),
)

@Serializable
data class Verdict(val ok: Boolean? = null, val text: String = "DNS not checked yet")

@Serializable
data class Station(val id: String, val name: String, val ok: Boolean? = null, val ms: Double? = null, val detail: String? = null, val link: Boolean? = null)

@Serializable
data class Pihole(
    val queries: Double? = null,
    val blocked: Double? = null,
    val percent: Double? = null,
    val clients: Double? = null,
    val blocking: Boolean? = null,
    val topBlocked: String? = null,
)

@Serializable
data class Vpn(val up: Boolean = false, val handshakeAgeS: Double? = null, val rx: Double? = null, val tx: Double? = null)

@Serializable
data class Device(val name: String, val os: String = "", val online: Boolean = false, val self: Boolean = false, val lastSeen: String? = null)

@Serializable
data class Containers(
    val checkedAt: String? = null,
    val checked: Int = 0,
    val unreadable: Int = 0,
    val blind: String? = null,
    val stuck: List<String> = emptyList(),
    val restartable: List<String> = emptyList(),
    val restarting: List<String> = emptyList(),
)

/** /api/state's jellyfin block; null when the server has the Jellyfin page off. */
@Serializable
data class Jellyfin(
    val up: Boolean? = null,
    val checkedAt: String? = null,
    val server: JfServer? = null,
    val streams: List<JfStream> = emptyList(),
    val more: Int = 0,
    val playing: Int = 0,
    val transcoding: Int = 0,
    val idle: List<JfIdle> = emptyList(),
    val counts: JfCounts? = null,
    val recent: List<JfItem>? = null,
    val today: JfToday? = null,
    val tasks: List<JfTask>? = null,
)

@Serializable
data class JfServer(val name: String? = null, val version: String? = null, val restartPending: Boolean = false)

@Serializable
data class JfTranscode(val videoDirect: Boolean = false, val audioDirect: Boolean = false, val to: String? = null, val hw: String? = null, val fps: Double? = null, val mbps: Double? = null)

@Serializable
data class JfStream(
    val id: String,
    val user: String = "Someone",
    val device: String = "Unknown device",
    val client: String? = null,
    val type: String = "Item",
    val kind: String = "video",
    val title: String = "Unknown",
    val subtitle: String? = null,
    val poster: String? = null,
    val positionS: Double? = null,
    val runtimeS: Double? = null,
    val paused: Boolean = false,
    val method: String? = null,
    val reasons: List<String> = emptyList(),
    val transcode: JfTranscode? = null,
    val video: String? = null,
    val audio: String? = null,
    val subtitles: String? = null,
    val mbps: Double? = null,
)

@Serializable
data class JfIdle(val device: String, val user: String? = null, val client: String? = null)

@Serializable
data class JfCounts(val movies: Double = 0.0, val series: Double = 0.0, val episodes: Double = 0.0, val albums: Double = 0.0, val songs: Double = 0.0)

@Serializable
data class JfItem(val id: String, val type: String = "Item", val kind: String = "video", val title: String = "Unknown", val subtitle: String? = null, val poster: String? = null, val addedAt: String? = null)

@Serializable
data class JfWeek(val videos: Int = 0, val songs: Int = 0)

@Serializable
data class JfPlay(val at: String, val user: String? = null, val title: String, val device: String? = null, val kind: String = "video")

@Serializable
data class JfDevicePlays(val device: String, val plays: Int)

@Serializable
data class JfToday(val videos: Int = 0, val songs: Int = 0, val week: JfWeek = JfWeek(), val devices: List<JfDevicePlays> = emptyList(), val recent: List<JfPlay> = emptyList())

@Serializable
data class JfTask(val name: String, val percent: Double? = null)

val WallJson = Json {
    ignoreUnknownKeys = true
    coerceInputValues = true
}

/** 9.0 -> "9", 99.98 -> "99.98": numbers print the way the web page printed them. */
fun num(x: Double): String = if (x == Math.floor(x) && !x.isInfinite()) x.toLong().toString() else x.toString()
