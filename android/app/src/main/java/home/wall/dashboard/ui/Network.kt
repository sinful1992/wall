package home.wall.dashboard.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import home.wall.dashboard.DashState
import home.wall.dashboard.NetView
import home.wall.dashboard.StationView
import home.wall.dashboard.agoText
import home.wall.dashboard.networkView
import kotlinx.coroutines.delay

private val Amber = hex("#D98A0B")
private val Green = hex("#1E9E6A")
private val Unknown = hex("#C9C4BA")

/**
 * The Network page (design note docs/network-page.md): one sentence on whether names
 * resolve, the DNS path drawn as a route, then Pi-hole, VPN tunnel and remote-access cards.
 */
@Composable
fun NetworkScreen(
    data: DashState,
    now: Long,
    canRestart: Boolean,
    busy: Boolean,
    pages: Int,
    onLab: () -> Unit,
    onRestartStuck: () -> Unit,
) {
    val v = networkView(data.network, now) ?: return
    var confirm by remember { mutableStateOf(false) }
    LaunchedEffect(confirm) {
        if (confirm) {
            delay(10_000)
            confirm = false
        }
    }
    Column(
        Modifier
            .fillMaxSize()
            .testTag("network")
            .padding(start = 32.dp, end = 32.dp, top = 28.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                T(
                    v.verdict.text,
                    text(60, 600, family = Display, lineHeight = 1.em, letterSpacing = (-1.5).sp, color = when (v.verdict.ok) {
                        false -> W.warnText
                        true -> W.ink
                        null -> W.ink2
                    }),
                    Modifier.testTag("verdict"),
                )
                T(agoText(data.network?.checkedAt, now), text(18, color = W.ink2))
            }
            Pill(onLab, "net-lab-pill") {
                Icon("chevron-left", 18, W.ink, 2f)
                T("Home lab", text(15, 600))
            }
        }

        RouteCard(v, canRestart, busy, confirm, onAsk = { confirm = true }, onCancel = { confirm = false }, onGo = {
            confirm = false
            onRestartStuck()
        })

        Row(Modifier.weight(1f).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            PiholeCard(v, Modifier.weight(1.15f).fillMaxHeight())
            VpnCard(v, Modifier.weight(1f).fillMaxHeight())
            DevicesCard(v, Modifier.weight(1f).fillMaxHeight())
        }

        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { Dots(2, pages) }
    }
}

@Composable
private fun RouteCard(v: NetView, canRestart: Boolean, busy: Boolean, confirm: Boolean, onAsk: () -> Unit, onCancel: () -> Unit, onGo: () -> Unit) {
    Column(
        Modifier.fillMaxWidth().card(24).testTag("dns-path").padding(start = 28.dp, end = 28.dp, top = 26.dp, bottom = 18.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Box(Modifier.fillMaxWidth()) {
            // the route line behind the dots: from each station's centre to the next one's
            val n = v.path.size
            Canvas(Modifier.fillMaxWidth().height(52.dp)) {
                if (n < 2) return@Canvas
                val col = size.width / n
                val y = 26.dp.toPx()
                for (i in 1 until n) {
                    val x0 = col * (i - 1) + col / 2
                    val x1 = col * i + col / 2
                    val ok = v.path[i].lineOk
                    drawLine(
                        color = when (ok) {
                            true -> Green
                            false -> Amber
                            null -> Unknown
                        },
                        start = Offset(x0, y),
                        end = Offset(x1, y),
                        strokeWidth = 8.dp.toPx(),
                        cap = StrokeCap.Round,
                        pathEffect = if (ok == null) PathEffect.dashPathEffect(floatArrayOf(10.dp.toPx(), 8.dp.toPx())) else null,
                    )
                }
            }
            Row(Modifier.fillMaxWidth()) {
                for (s in v.path) Station(s, Modifier.weight(1f))
            }
        }
        val c = v.containers
        if (c == null) {
            T(
                "Container DNS check has no recent result",
                text(15, color = W.ink2),
                Modifier.fillMaxWidth().heightIn(min = 64.dp).clip(RoundedCornerShape(16.dp)).background(W.bg).padding(horizontal = 18.dp, vertical = 21.dp).testTag("containers"),
            )
        } else {
            Row(
                Modifier.fillMaxWidth().heightIn(min = 64.dp).clip(RoundedCornerShape(16.dp))
                    .background(if (c.warn) W.warnBg else W.goodBg)
                    .testTag("containers")
                    .padding(start = 18.dp, end = 12.dp, top = 8.dp, bottom = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    T(c.text, text(17, 600, color = if (c.warn) W.warnText else W.goodText), maxLines = 2)
                    if (c.detail.isNotEmpty()) T(c.detail, text(14, color = W.issueDetail))
                }
                if (c.button != null && canRestart) {
                    if (confirm) {
                        Btn(onCancel, Modifier.testTag("restart-stuck-cancel"), color = W.card) { T("Cancel", text(15, 600)) }
                        Btn({ if (!busy) onGo() }, Modifier.testTag("restart-stuck-yes"), color = W.danger) {
                            T("Yes, restart ${c.restartable.size}", text(15, 600, color = W.card))
                        }
                    } else {
                        Btn({ if (!busy) onAsk() }, Modifier.testTag("restart-stuck"), color = if (busy) W.muted else W.ink) {
                            T(c.button, text(15, 600, color = W.card), Modifier.padding(horizontal = 8.dp))
                        }
                    }
                }
            }
            if (confirm && c.button != null) {
                val skipped = if (c.skipped.isNotEmpty()) " Not touched: ${c.skipped.joinToString(", ")}." else ""
                T(
                    "Restarts ${c.restartable.joinToString(", ")}. Each is offline for a few seconds.$skipped",
                    text(14, color = W.ink2),
                    Modifier.padding(horizontal = 18.dp).testTag("restart-stuck-names"),
                    maxLines = 2,
                )
            }
        }
    }
}

@Composable
private fun Station(s: StationView, modifier: Modifier) {
    Column(
        modifier.testTag("station-${s.id}").semantics { contentDescription = "${s.name}: ${s.caption}" },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(
            Modifier.size(52.dp).clip(CircleShape).background(W.card).padding(6.dp).clip(CircleShape).background(hex(s.dot)),
            contentAlignment = Alignment.Center,
        ) {
            if (s.ok == false) Icon("close", 18, W.card, 2.6f)
        }
        T(s.name, text(22, 600), maxLines = 1)
        T(
            s.caption,
            if (s.ok == false) text(15, 600, color = W.warnText) else text(19, family = Display, color = W.ink2),
            Modifier.heightIn(min = 24.dp),
        )
    }
}

@Composable
private fun NetCard(tag: String, warn: Boolean, modifier: Modifier, content: @Composable ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(24.dp)
    Column(
        modifier
            .card(24)
            .then(if (warn) Modifier.border(3.dp, Amber, shape) else Modifier)
            .testTag(tag)
            .padding(horizontal = 24.dp, vertical = 22.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
        content = content,
    )
}

@Composable
private fun CardHead(title: String, right: String?, rightWarn: Boolean = false) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
        T(title, text(22, 700), Modifier.weight(1f))
        if (right != null) T(right, text(14, 600, color = if (rightWarn) W.warnText else W.goodText))
    }
}

@Composable
private fun PiholeCard(v: NetView, modifier: Modifier) {
    val p = v.pihole
    NetCard("pihole-card", p?.warn == true, modifier) {
        CardHead("Pi-hole", p?.status, p?.warn == true)
        if (p == null) {
            T("No numbers from Pi-hole in the last 5 min.", text(15, color = W.ink2), maxLines = 2)
            return@NetCard
        }
        Row(Modifier.fillMaxWidth().padding(top = 4.dp)) {
            Column(Modifier.weight(1f)) {
                T(p.queries, text(44, 600, family = Display, lineHeight = 1.em, letterSpacing = (-1).sp))
                T("lookups today", text(14, color = W.ink2))
            }
            Column(horizontalAlignment = Alignment.End) {
                T(p.percentText, text(44, 600, family = Display, lineHeight = 1.em, letterSpacing = (-1).sp))
                T("blocked", text(14, color = W.ink2))
            }
        }
        val pct = (p.blockedPct ?: 0.0).toFloat() / 100f
        Canvas(Modifier.fillMaxWidth().height(14.dp).semantics { contentDescription = "${p.percentText} blocked" }) {
            val r = CornerRadius(7.dp.toPx())
            drawRoundRect(hex("#E8F5EF"), cornerRadius = r)
            if (pct > 0f) drawRoundRect(W.ink, size = Size(size.width * pct, size.height), cornerRadius = r)
        }
        T(p.blockedText, text(14, color = W.ink2))
        Box(Modifier.weight(1f))
        p.top?.let { KeyValue("Most blocked", it) }
        p.clients?.let { KeyValue("Asking", it) }
    }
}

@Composable
private fun KeyValue(k: String, value: String) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        T(k, text(15, color = W.ink2), Modifier.width(104.dp))
        T(value, text(15, 600))
    }
}

@Composable
private fun VpnCard(v: NetView, modifier: Modifier) {
    val vpn = v.vpn
    NetCard("vpn-card", vpn != null && !vpn.up, modifier) {
        CardHead("VPN tunnel", null)
        if (vpn == null) {
            T("No word from the VPN in the last 5 min.", text(15, color = W.ink2), maxLines = 2)
            return@NetCard
        }
        Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Dot(if (vpn.up) Green else Amber, 18)
            T(if (vpn.up) "Up" else "Down", text(32, 600, family = Display), Modifier.testTag("vpn-state"))
        }
        T(vpn.detail, text(16), maxLines = 2)
        Box(Modifier.weight(1f))
        Row(horizontalArrangement = Arrangement.spacedBy(28.dp)) {
            Column {
                T(vpn.down, text(32, 600, family = Display))
                T("downloaded", text(14, color = W.ink2))
            }
            Column {
                T(vpn.upload, text(32, 600, family = Display))
                T("uploaded", text(14, color = W.ink2))
            }
        }
        T("Traffic since the tunnel last started", text(14, color = W.ink2))
    }
}

@Composable
private fun DevicesCard(v: NetView, modifier: Modifier) {
    val list = v.devices
    NetCard("devices-card", false, modifier) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
            T("Remote access", text(22, 700), Modifier.weight(1f))
            if (!list.isNullOrEmpty()) T(v.devicesSummary, text(14, color = W.ink2))
        }
        when {
            list == null -> T("No device list from Tailscale in the last 5 min.", text(15, color = W.ink2), maxLines = 2)
            list.isEmpty() -> T("No devices have joined Tailscale yet.", text(15, color = W.ink2), maxLines = 2)
            else -> Column(Modifier.verticalScroll(rememberScrollState())) {
                for (d in list) {
                    Row(Modifier.fillMaxWidth().height(34.dp).testTag("device"), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                        Dot(if (d.online) Green else Unknown, 12)
                        T(d.name, text(16, 600), Modifier.weight(1f))
                        T(d.status, text(14, color = if (d.online) W.goodText else W.ink2))
                    }
                }
            }
        }
    }
}
