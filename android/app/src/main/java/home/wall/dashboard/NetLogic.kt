package home.wall.dashboard

import kotlin.math.roundToLong

// The Network page's texts, as frontend/src/lib/logic.js networkView() works them out.

/** 1454824804 -> "1.5 GB"; null -> "–". Decimal units, as phones and routers show them. */
fun formatBytes(n: Double?): String {
    if (n == null || !n.isFinite() || n < 0) return "–"
    val units = listOf("B", "KB", "MB", "GB", "TB")
    var i = 0
    var v = n
    while (v >= 1000 && i < units.size - 1) {
        v /= 1000
        i++
    }
    val shown = when {
        i == 0 -> v.roundToLong().toString()
        v < 10 -> String.format(java.util.Locale.ROOT, "%.1f", v)
        else -> v.roundToLong().toString()
    }
    return "$shown ${units[i]}"
}

/** 49971 -> "49,971" (no locale surprises on the tablet). */
fun formatCount(n: Double?): String {
    if (n == null || !n.isFinite()) return "–"
    val s = n.roundToLong().toString()
    val neg = s.startsWith("-")
    val digits = s.removePrefix("-")
    val grouped = digits.reversed().chunked(3).joinToString(",").reversed()
    return if (neg) "-$grouped" else grouped
}

/** Seconds -> "40 s", "3 min", "2 h", "4 d". */
fun shortAge(s: Double?): String? {
    if (s == null || !s.isFinite() || s < 0) return null
    return when {
        s < 60 -> "${s.roundToLong()} s"
        s < 3600 -> "${(s / 60).roundToLong()} min"
        s < 86400 -> "${(s / 3600).roundToLong()} h"
        else -> "${(s / 86400).roundToLong()} d"
    }
}

data class StationView(val id: String, val name: String, val ok: Boolean?, val dot: String, val caption: String, val lineOk: Boolean?)

data class PiholeView(
    val queries: String,
    val blockedPct: Double?,
    val blockedText: String,
    val percentText: String,
    val top: String?,
    val clients: String?,
    val warn: Boolean,
    val status: String,
)

data class VpnView(val up: Boolean, val detail: String, val down: String, val upload: String)

data class DeviceView(val name: String, val online: Boolean, val self: Boolean, val status: String)

data class ContainersView(
    val stuck: List<String>,
    val restartable: List<String>,
    val restarting: Int,
    val warn: Boolean,
    val text: String,
    val detail: String,
    val button: String?,
    val skipped: List<String>,
)

data class NetView(
    val verdict: Verdict,
    val path: List<StationView>,
    val pihole: PiholeView?,
    val vpn: VpnView?,
    val devices: List<DeviceView>?,
    val devicesSummary: String,
    val containers: ContainersView?,
)

private fun stationInk(ok: Boolean?) = when (ok) {
    true -> Ink.healthy
    false -> Ink.warning
    null -> "#C9C4BA"
}

private fun pathOk(a: Boolean?, b: Boolean?): Boolean? = when {
    a == false || b == false -> false
    a == null || b == null -> null
    else -> true
}

fun networkView(net: Network?, now: Long): NetView? {
    net ?: return null
    val nowS = now / 1000.0
    val path = net.path.mapIndexed { i, s ->
        val caption = when {
            s.ok == false -> s.detail?.takeIf { it.isNotEmpty() } ?: "not answering"
            s.ok == null -> if (i == 0) "" else "unknown"
            s.ms != null -> "${num(s.ms)} ms"
            s.id == "home" -> "asking"
            else -> "reached"
        }
        StationView(s.id, s.name, s.ok, stationInk(s.ok), caption, if (i == 0) null else if (s.link == false) false else pathOk(net.path[i - 1].ok, s.ok))
    }
    val pihole = net.pihole?.let { ph ->
        PiholeView(
            queries = formatCount(ph.queries),
            blockedPct = ph.percent?.coerceIn(0.0, 100.0),
            blockedText = ph.blocked?.let { "${formatCount(it)} blocked" } ?: "",
            percentText = ph.percent?.let { "${num(it)}%" } ?: "–",
            top = ph.topBlocked,
            clients = ph.clients?.let { c -> "${num(c)} device${if (c == 1.0) "" else "s"}" },
            warn = ph.blocking == false,
            status = when (ph.blocking) {
                false -> "Blocking is off"
                true -> "Blocking ads"
                null -> "Blocking unknown"
            },
        )
    }
    val vpn = net.vpn?.let { v ->
        VpnView(
            up = v.up,
            detail = if (v.handshakeAgeS == null) "Never connected since the tunnel started" else "Last handshake ${shortAge(v.handshakeAgeS)} ago",
            down = formatBytes(v.rx),
            upload = formatBytes(v.tx),
        )
    }
    val devices = net.devices?.map { d ->
        val seen = isoMsOrNull(d.lastSeen)?.let { shortAge(nowS - it / 1000.0) }
        DeviceView(
            d.name, d.online, d.self,
            when {
                d.self -> "this server"
                d.online -> "online"
                seen != null -> "seen $seen ago"
                else -> "offline"
            },
        )
    }
    val online = devices?.count { it.online } ?: 0
    val containers = net.containers?.let { c ->
        val restarting = c.restarting.size
        val n = c.stuck.size
        ContainersView(
            stuck = c.stuck,
            restartable = c.restartable,
            restarting = restarting,
            warn = n > 0 || c.blind != null,
            text = when {
                restarting > 0 -> "Restarting $restarting container${if (restarting == 1) "" else "s"}…"
                n > 0 -> "$n container${if (n == 1) " is" else "s are"} stuck on a dead DNS address"
                c.blind != null -> "Container DNS check is blind: ${c.blind}"
                else -> "All ${c.checked} containers can look up names"
            },
            detail = if (n > 0) c.stuck.joinToString(", ") else "",
            button = if (restarting == 0 && c.restartable.isNotEmpty()) "Restart ${c.restartable.size}" else null,
            skipped = c.stuck.filter { it !in c.restartable },
        )
    }
    return NetView(
        verdict = net.verdict,
        path = path,
        pihole = pihole,
        vpn = vpn,
        devices = devices,
        devicesSummary = devices?.let { "$online of ${it.size} online" } ?: "",
        containers = containers,
    )
}
