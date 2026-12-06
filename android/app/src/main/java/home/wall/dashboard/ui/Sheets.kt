package home.wall.dashboard.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import home.wall.dashboard.Activity
import home.wall.dashboard.AppVersion
import home.wall.dashboard.activityLine

/** A centred card over a scrim; tapping the scrim or Close closes it. Drawn above both pages. */
@Composable
fun Sheet(title: String, tag: String, onClose: () -> Unit, width: Int = 900, content: @Composable ColumnScope.() -> Unit) {
    Box(Modifier.fillMaxSize().testTag("$tag-root"), contentAlignment = Alignment.Center) {
        Box(
            Modifier
                .matchParentSize()
                .background(W.scrim)
                .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClick = onClose),
        )
        Column(
            Modifier
                .padding(vertical = 40.dp)
                .width(width.dp)
                .shadow(12.dp, RoundedCornerShape(24.dp))
                .clip(RoundedCornerShape(24.dp))
                .background(W.card)
                .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {}
                .testTag(tag)
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                T(title, text(20, 700), Modifier.weight(1f))
                Btn(onClose, Modifier.testTag("$tag-close"), shape = RoundedCornerShape(22.dp), color = W.bg, height = 44) { T("Close", text(15, 600)) }
            }
            content()
        }
    }
}

/** Last log lines of a service, monospace, newest at the bottom (scrolled there on open). */
@Composable
fun LogSheet(v: LogView, onReload: () -> Unit, onClose: () -> Unit) {
    Sheet("${v.name} · last log lines", "log-sheet", onClose) {
        val scroll = rememberScrollState()
        LaunchedEffect(v.lines.size) { scroll.scrollTo(scroll.maxValue) }
        Box(
            Modifier.fillMaxWidth().heightIn(min = 120.dp, max = 520.dp).clip(RoundedCornerShape(14.dp)).background(W.bg).padding(14.dp),
        ) {
            when {
                v.loading -> T("Loading…", text(15, color = W.ink2))
                v.error != null -> T("Logs not available: ${v.error}", text(15, color = W.danger), maxLines = 3)
                v.lines.isEmpty() -> T("No log lines.", text(15, color = W.ink2))
                else -> Column(Modifier.verticalScroll(scroll).testTag("log-lines")) {
                    for (line in v.lines) T(line, text(12).copy(fontFamily = FontFamily.Monospace), maxLines = 3)
                }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            T(
                if (v.masked > 0) "${v.masked} line${if (v.masked == 1) "" else "s"} had secrets hidden" else " ",
                text(13, color = W.ink2),
                Modifier.weight(1f),
            )
            Btn(onReload, Modifier.testTag("log-reload"), color = W.bg, height = 44) { T("Reload", text(15, 600)) }
        }
    }
}

/** Recent restarts, newest first, as the server keeps them. */
@Composable
fun ActivitySheet(items: List<Activity>, tz: String, onClose: () -> Unit) {
    Sheet("Recent restarts", "activity-sheet", onClose, width = 640) {
        if (items.isEmpty()) T("No restarts yet.", text(15, color = W.ink2))
        Column(Modifier.heightIn(max = 520.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (a in items) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.testTag("activity")) {
                    Dot(
                        when (a.result) {
                            "ok" -> W.goodText
                            "failed" -> W.danger
                            else -> W.restartingText
                        },
                    )
                    T(activityLine(a, tz), text(15), maxLines = 2)
                }
            }
        }
    }
}

/** "Update 0.3.0 ready · Install" (or what the updater is doing), top right on both pages. */
@Composable
fun UpdateBanner(offer: AppVersion?, busy: Boolean, message: String, onInstall: () -> Unit, modifier: Modifier) {
    val label = when {
        busy -> message
        offer != null -> "Update ${offer.versionName.ifEmpty { offer.versionCode.toString() }} ready · Install"
        else -> return
    }
    Row(
        modifier
            .clip(RoundedCornerShape(20.dp))
            .background(W.ink)
            .then(if (!busy) Modifier.clickable(onClick = onInstall) else Modifier)
            .semantics { liveRegion = LiveRegionMode.Polite }
            .testTag("update-banner")
            .padding(horizontal = 18.dp, vertical = 10.dp),
    ) { T(label, text(15, 600, color = W.card)) }
}
