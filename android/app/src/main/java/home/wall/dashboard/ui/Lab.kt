package home.wall.dashboard.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import home.wall.dashboard.DashState
import home.wall.dashboard.Group
import home.wall.dashboard.Ink
import home.wall.dashboard.Service
import home.wall.dashboard.agoText
import home.wall.dashboard.dayKey
import home.wall.dashboard.eventsOn
import home.wall.dashboard.groupsView
import home.wall.dashboard.isIssue
import home.wall.dashboard.issueDetail
import home.wall.dashboard.issueTitle
import home.wall.dashboard.labStatus
import home.wall.dashboard.layoutGroups
import home.wall.dashboard.num
import home.wall.dashboard.otherWarnings
import home.wall.dashboard.restartCandidates
import home.wall.dashboard.serviceMeta
import kotlinx.coroutines.delay

/** Confirm key prefix for a whole-group restart. */
const val GROUP_KEY = "group:"

/** Cell positions for the 3-column grid with tall (2-row) cards, like CSS grid-auto-flow: dense. */
data class Cell(val row: Int, val col: Int, val span: Int)

fun placeGrid(spans: List<Int>, cols: Int = 3, minRows: Int = 2): Pair<List<Cell>, Int> {
    val taken = mutableSetOf<Pair<Int, Int>>()
    val out = mutableListOf<Cell>()
    for (span in spans) {
        var r = 0
        var placed: Cell? = null
        while (placed == null) {
            for (c in 0 until cols) {
                if ((0 until span).all { (r + it to c) !in taken }) {
                    placed = Cell(r, c, span)
                    break
                }
            }
            if (placed == null) r++
        }
        val p = placed!!
        for (k in 0 until span) taken += (p.row + k to p.col)
        out += p
    }
    val rows = maxOf(minRows, (out.maxOfOrNull { it.row + it.span } ?: 0))
    return out to rows
}

@Composable
fun LabScreen(
    data: DashState,
    now: Long,
    host: String,
    pending: Map<String, Long>,
    canRestart: Boolean,
    onHost: (String) -> Unit,
    onCalendar: () -> Unit,
    onRestart: (String) -> Unit,
    onEdit: (Chip) -> Unit,
    onRestartGroup: (String) -> Unit = {},
    onLogs: (Service) -> Unit = {},
    onActivity: () -> Unit = {},
    pages: Int = 2,
    onNetwork: (() -> Unit)? = null,
) {
    var confirm by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(confirm) {
        if (confirm != null) {
            delay(8000)
            confirm = null
        }
    }
    val ask = { id: String -> confirm = id }
    val cancel = { confirm = null }
    val go = { id: String ->
        confirm = null
        // a group's confirm key is "group:<name>"; a service's is its id
        if (id.startsWith(GROUP_KEY)) onRestartGroup(id.removePrefix(GROUP_KEY)) else onRestart(id)
    }

    val tz = data.config.timezone
    val lab = labStatus(data)
    val services = data.lab.services.map { if (pending.containsKey(it.id) && it.status != "restarting") it.copy(status = "restarting") else it }
    val issues = services.filter(::isIssue)
    val others = otherWarnings(data)
    val groups = layoutGroups(groupsView(services, data.config.groups, host))
    val hosts = data.lab.hosts.filter { host == "all" || it.id == host }
    val todayCount = eventsOn(data.events, dayKey(now, tz), tz).size
    val chips = listOf(Chip("all", "All hosts", "#5E5A53", fixed = true)) + data.config.hosts.map { Chip(it.id, it.name, it.color) }

    Column(
        Modifier
            .fillMaxSize()
            .testTag("lab")
            .padding(start = 32.dp, end = 32.dp, top = 28.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
            Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                BasicText(
                    buildAnnotatedString {
                        append("${lab.healthy}")
                        withStyle(SpanStyle(color = W.muted)) { append("/${lab.total}") }
                    },
                    Modifier.alignByBaseline().testTag("healthy"),
                    style = text(84, 600, family = Display, lineHeight = 0.9.em, letterSpacing = (-2).sp),
                    maxLines = 1,
                )
                Column(Modifier.alignByBaseline(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    T("Services healthy", text(22, 600))
                    T(agoText(data.lab.checkedAt, now), text(18, color = W.ink2))
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(24.dp), verticalAlignment = Alignment.CenterVertically) {
                data.lab.uptime30d?.let { up ->
                    Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        T("${num(up)}%", text(30, 600, family = Display, lineHeight = 1.em))
                        T("Uptime · last 30 days", text(14, color = W.ink2))
                    }
                }
                if (data.lab.activity.isNotEmpty()) {
                    Pill(onActivity, "activity-pill") {
                        Icon("restart", 18, W.ink, 2f)
                        T("Restarts · ${data.lab.activity.size}", text(15, 600))
                    }
                }
                Pill(onCalendar, "calendar-pill") {
                    Icon("chevron-left", 18, W.ink, 2f)
                    T("Calendar · $todayCount today", text(15, 600))
                }
                if (onNetwork != null) {
                    Pill(onNetwork, "network-pill") {
                        T("Network", text(15, 600))
                        Icon("chevron-right", 18, W.ink, 2f)
                    }
                }
            }
        }

        Row(Modifier.weight(1f).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
            Column(
                Modifier
                    .width(380.dp)
                    .fillMaxHeight()
                    .card(24)
                    .testTag("attention")
                    .padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                val count = issues.size + others.size
                Row {
                    T("Needs attention", text(24, 700), Modifier.weight(1f).alignByBaseline())
                    T(if (count == 0) "Nothing" else "$count issue${if (count == 1) "" else "s"}", text(14, color = W.ink2), Modifier.alignByBaseline())
                }
                val scroll = rememberScrollState()
                Box(Modifier.weight(1f, fill = false)) {
                Column(
                    Modifier.testTag("issues").verticalScroll(scroll),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    for (s in issues) IssueCard(s, tz, canRestart, confirm == s.id, ask, cancel, go)
                    for (o in others) {
                        IssueBox("warning") {
                            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                                Badge("warning", hex(Ink.warning))
                                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                    T(o.title, text(17, 600), maxLines = 2)
                                    T(o.detail, text(13, color = W.issueDetail), maxLines = 2)
                                }
                            }
                        }
                    }
                    if (count == 0) {
                        T(
                            "Everything is running normally.",
                            text(15, 600, color = W.goodText),
                            Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(W.goodBg).padding(16.dp),
                        )
                    }
                }
                // more issues than fit: fade the bottom edge so the list reads as scrollable
                if (scroll.canScrollForward) {
                    Box(
                        Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(36.dp).testTag("issues-more")
                            .background(Brush.verticalGradient(listOf(W.card.copy(alpha = 0f), W.card))),
                    )
                }
                }
                T("HOSTS", text(13, 600, color = W.ink2, letterSpacing = 0.6.sp))
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for (h in hosts) {
                    Row(
                        Modifier.fillMaxWidth().testTag("host").clip(RoundedCornerShape(16.dp)).background(W.bg).padding(horizontal = 14.dp, vertical = 8.dp),
                        horizontalArrangement = Arrangement.spacedBy(14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            T(h.name, text(16, 600))
                            T(h.kind, text(14, color = W.ink2))
                        }
                        for (st in h.stats) {
                            Column(Modifier.width(44.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                T(st.value, text(16, 600, family = Display, color = if (st.warn) W.hot else W.ink))
                                T(st.label, text(11, color = W.ink2))
                            }
                        }
                    }
                }
                }
            }

            GroupGrid(groups, Modifier.weight(1f).fillMaxHeight(), canRestart, confirm, ask, cancel, go, onLogs)
        }

        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) {
                Chips(chips, legend = false, canEdit = canRestart, onEdit = onEdit, selected = host, onSelect = onHost, tagPrefix = "host-")
            }
            Dots(1, pages)
        }
    }
}

@Composable
private fun Badge(icon: String, color: androidx.compose.ui.graphics.Color) {
    Box(Modifier.size(40.dp).clip(CircleShape).background(color), contentAlignment = Alignment.Center) {
        Icon(icon, 20, W.card, 2f)
    }
}

@Composable
private fun IssueBox(tag: String, content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(W.warnBg).testTag(tag).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) { content() }
}

@Composable
private fun IssueCard(
    s: Service,
    tz: String,
    canRestart: Boolean,
    confirming: Boolean,
    ask: (String) -> Unit,
    cancel: () -> Unit,
    go: (String) -> Unit,
) {
    IssueBox("issue") {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Badge(if (s.status == "restarting") "restart" else "warning", hex(if (s.status == "restarting") Ink.restarting else Ink.warning))
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                T(issueTitle(s), text(17, 600))
                T(issueDetail(s, tz), text(13, color = W.issueDetail))
            }
        }
        val shape = RoundedCornerShape(14.dp)
        when {
            s.status == "restarting" -> Box(
                Modifier.fillMaxWidth().height(48.dp).clip(shape).background(W.card),
                contentAlignment = Alignment.Center,
            ) { T("Restarting…", text(15, 600, color = W.restartingText)) }
            s.restartable && canRestart && confirming -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Btn(cancel, Modifier.weight(1f), color = W.card) { T("Cancel", text(15, 600)) }
                Btn({ go(s.id) }, Modifier.weight(1.4f), color = W.danger) { T("Yes, restart", text(15, 600, color = W.card)) }
            }
            s.restartable && canRestart -> Btn({ ask(s.id) }, Modifier.fillMaxWidth()) { T("Restart ${s.name}", text(15, 600, color = W.card)) }
        }
    }
}

@Composable
private fun GroupGrid(
    groups: List<Group>,
    modifier: Modifier,
    canRestart: Boolean,
    confirm: String?,
    ask: (String) -> Unit,
    cancel: () -> Unit,
    go: (String) -> Unit,
    onLogs: (Service) -> Unit,
) {
    val (cells, rows) = placeGrid(groups.map { it.span })
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        for (c in 0 until 3) {
            Column(Modifier.weight(1f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                var r = 0
                while (r < rows) {
                    val i = cells.indexOfFirst { it.col == c && it.row == r }
                    if (i < 0) {
                        Spacer(Modifier.weight(1f))
                        r++
                    } else {
                        val cell = cells[i]
                        GroupCard(groups[i], Modifier.weight(cell.span.toFloat()), canRestart, confirm, ask, cancel, go, onLogs)
                        r += cell.span
                    }
                }
            }
        }
    }
}

@Composable
private fun GroupCard(
    g: Group,
    modifier: Modifier,
    canRestart: Boolean,
    confirm: String?,
    ask: (String) -> Unit,
    cancel: () -> Unit,
    go: (String) -> Unit,
    onLogs: (Service) -> Unit,
) {
    val candidates = if (canRestart) restartCandidates(g) else emptyList()
    val groupKey = GROUP_KEY + g.name
    Column(
        modifier.fillMaxWidth().card(20).testTag("group").padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(Modifier.fillMaxWidth().padding(bottom = 4.dp)) {
            T(g.name, text(17, 700), Modifier.weight(1f).alignByBaseline())
            T(g.status.text, text(14, color = hex(g.status.ink)), Modifier.alignByBaseline())
        }
        // two or more down/slow restartable services: one button restarts them all (after a confirm)
        if (candidates.size >= 2) {
            if (confirm == groupKey) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Btn(cancel, Modifier.weight(1f), color = W.bg, height = 44) { T("Cancel", text(14, 600)) }
                    Btn({ go(groupKey) }, Modifier.weight(1.6f).testTag("group-restart-yes"), color = W.danger, height = 44) {
                        T("Yes, restart ${candidates.size}", text(14, 600, color = W.card))
                    }
                }
            } else {
                Btn({ ask(groupKey) }, Modifier.fillMaxWidth().testTag("group-restart"), height = 44) {
                    T("Restart ${candidates.size} not healthy", text(14, 600, color = W.card))
                }
            }
        }
        for (s in g.shown) {
            val meta = serviceMeta(s)
            Row(
                Modifier.fillMaxWidth().heightIn(min = 44.dp).testTag("svc-${s.id}"),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (confirm == s.id && s.status != "restarting") {
                    Btn({ go(s.id) }, Modifier.weight(1f), height = 44) { T("Restart ${s.name}", text(14, 600, color = W.card)) }
                    Box(
                        Modifier.size(44.dp).clip(CircleShape).background(W.bg).clickable(role = Role.Button, onClick = cancel)
                            .semantics { contentDescription = "Cancel" },
                        contentAlignment = Alignment.Center,
                    ) { Icon("close", 16, W.ink, 2.2f) }
                } else {
                    // a restartable service's name opens its last log lines
                    val logs = s.restartable && canRestart
                    Row(
                        Modifier.weight(1f).heightIn(min = 44.dp)
                            .then(if (logs) Modifier.clickable(role = Role.Button) { onLogs(s) }.semantics { contentDescription = "Logs of ${s.name}" } else Modifier),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Dot(hex(meta.dot))
                        T(s.name, text(15), Modifier.weight(1f))
                        T(meta.text, text(13, color = hex(meta.ink)))
                    }
                    if (s.restartable && canRestart && s.status != "restarting") {
                        Box(
                            Modifier.size(44.dp).clip(CircleShape).clickable(role = Role.Button) { ask(s.id) }
                                .semantics { contentDescription = "Restart ${s.name}" },
                            contentAlignment = Alignment.Center,
                        ) { Icon("restart", 18, W.roundIcon, 2f) }
                    } else {
                        Spacer(Modifier.width(44.dp))
                    }
                }
            }
        }
        if (g.more > 0) T("+${g.more} more", text(13, color = W.ink2), Modifier.padding(start = 18.dp))
    }
}
