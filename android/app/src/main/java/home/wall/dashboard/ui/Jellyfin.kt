package home.wall.dashboard.ui

import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import home.wall.dashboard.DashState
import home.wall.dashboard.JfStreamView
import home.wall.dashboard.JfView
import home.wall.dashboard.PosterSource
import home.wall.dashboard.agoText
import home.wall.dashboard.jellyfinView
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.math.roundToInt

// "Now playing": the Jellyfin takeover over the pages, as frontend/src/lib/Jellyfin.svelte.

private val posterCache = LruCache<String, ImageBitmap>(40)

/** A poster from the dashboard server, decoded off the main thread; null (icon tile) until it arrives or when it fails. */
@Composable
internal fun rememberPoster(id: String?, source: PosterSource?): ImageBitmap? {
    if (id == null || source == null) return null
    // key(): a fresh state per id. produceState alone keeps its state across key changes, so a reused
    // slot (Now playing, Recently added) kept the previous item's bitmap forever.
    val img by key(id, source) {
        produceState(posterCache.get(id), id, source) {
            if (value != null) return@produceState
            value = withContext(Dispatchers.IO) {
                runCatching { source.fetch(id)?.let { b -> BitmapFactory.decodeByteArray(b, 0, b.size)?.asImageBitmap() } }.getOrNull()
            }?.also { posterCache.put(id, it) }
        }
    }
    return img
}

@Composable
private fun PosterTile(id: String?, audio: Boolean, source: PosterSource?, iconSize: Int, radius: Int, modifier: Modifier) {
    val img = rememberPoster(id, source)
    Box(modifier.clip(RoundedCornerShape(radius.dp)).background(W.bg), contentAlignment = Alignment.Center) {
        if (img != null) Image(img, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        else Icon(if (audio) "music" else "film", iconSize, W.roundIcon)
    }
}

private val rise = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)

/**
 * Covers the pages while open. Its own touches never reach the pager underneath, but the wall's
 * touch watcher (an ancestor) still sees them, so the lab timeout and night wake keep working.
 */
@Composable
fun NowPlayingScreen(data: DashState, now: Long, receivedAt: Long?, endsIn: Long?, posters: PosterSource?, onBack: () -> Unit) {
    val v = jellyfinView(data.jellyfin, now, receivedAt) ?: return
    val anim = remember { Animatable(0f) }
    LaunchedEffect(Unit) { anim.animateTo(1f, tween(260, easing = rise)) }
    Column(
        Modifier
            .fillMaxSize()
            .graphicsLayer {
                alpha = anim.value
                translationY = (1f - anim.value) * 24.dp.toPx()
            }
            .background(W.bg)
            // swallow every touch so the pager underneath never moves; not clickable, which would
            // merge all of the screen's texts into one accessibility node
            .pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent().changes.forEach { it.consume() } } }
            .semantics { paneTitle = "Now playing" }
            .testTag("jellyfin")
            .padding(start = 32.dp, end = 32.dp, top = 28.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Header(data, v, now, endsIn, onBack)
        Row(Modifier.weight(1f).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            Column(Modifier.weight(1.55f).fillMaxHeight().clipToBounds().testTag("jf-now")) {
                if (v.streams.isNotEmpty()) Streams(v.streams, posters)
                else Empty(data, v)
            }
            Column(Modifier.weight(1f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Today(v)
                Added(v, posters, Modifier.weight(1f))
            }
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Dot(Color(0xFF1E9E6A), 8)
                T("Now playing on Jellyfin", text(14, color = W.ink2))
            }
            val foot = listOfNotNull(v.library?.joinToString(" · "), v.server.ifEmpty { null }).joinToString(" · ")
            if (foot.isNotEmpty()) {
                Box(Modifier.weight(1f).padding(start = 16.dp), contentAlignment = Alignment.CenterEnd) {
                    T(foot, text(14, color = W.ink2), Modifier.testTag("jf-library"))
                }
            }
        }
    }
}

@Composable
private fun Header(data: DashState, v: JfView, now: Long, endsIn: Long?, onBack: () -> Unit) {
    val ink = when (v.tone) {
        "warn" -> W.warnText
        "muted" -> W.ink2
        else -> W.ink
    }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(24.dp)) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            T(
                if (endsIn != null) "Finished" else v.headline,
                text(60, 600, color = ink, family = Display, lineHeight = 1.em, letterSpacing = (-1.5).sp),
                Modifier.testTag("jf-headline"),
            )
            T(
                if (endsIn != null) "Back to the calendar in $endsIn s"
                else listOf(v.sub, agoText(data.jellyfin?.checkedAt, now)).filter { it.isNotEmpty() }.joinToString(" · "),
                text(18, color = W.ink2),
                Modifier.testTag("jf-sub"),
            )
        }
        Pill(onBack, "jf-back-pill") {
            Icon("chevron-left", 18, W.ink, 2f)
            T("Back", text(15, 600))
        }
    }
}

@Composable
private fun Streams(streams: List<JfStreamView>, posters: PosterSource?) {
    val dense = streams.size > 3
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        for (sv in streams) {
            val s = sv.s
            val audio = s.kind == "audio"
            Row(
                Modifier
                    .fillMaxWidth()
                    .alpha(if (s.paused) 0.72f else 1f)
                    .card(24)
                    .testTag("jf-stream")
                    .padding(start = if (dense) 12.dp else 16.dp, end = if (dense) 18.dp else 20.dp, top = if (dense) 12.dp else 16.dp, bottom = if (dense) 12.dp else 16.dp),
                horizontalArrangement = Arrangement.spacedBy(18.dp),
            ) {
                val pw = if (dense) 64 else 96
                PosterTile(s.poster, audio, posters, 30, 12, Modifier.width(pw.dp).height((if (audio) pw else pw * 3 / 2).dp))
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(if (dense) 2.dp else 4.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        T(s.title, text(if (dense) 24 else 28, 600, family = Display, lineHeight = 1.15.em), Modifier.weight(1f).testTag("jf-title"))
                        sv.method?.let { m ->
                            T(
                                m.label,
                                text(14, 700, color = hex(m.ink)),
                                Modifier
                                    .clip(RoundedCornerShape(999.dp))
                                    .background(hex(m.bg))
                                    .testTag("jf-method")
                                    .padding(horizontal = 12.dp, vertical = 5.dp),
                            )
                        }
                    }
                    if (!dense && s.subtitle != null) T(s.subtitle, text(17, color = W.ink2))
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Icon(if (s.paused) "pause" else "play", 15, if (s.paused) W.roundIcon else hex("#1E9E6A"), 2.2f)
                        T(sv.who, text(17, 600), Modifier.testTag("jf-who"))
                    }
                    sv.pct?.let { pct ->
                        Box(
                            Modifier
                                .padding(top = if (dense) 4.dp else 6.dp)
                                .fillMaxWidth()
                                .height(6.dp)
                                .clip(RoundedCornerShape(3.dp))
                                .background(Color(0xFFEBE7DF))
                                .semantics { contentDescription = "${pct.roundToInt()}% watched" }
                                .testTag("jf-progress"),
                        ) {
                            Box(Modifier.fillMaxWidth((pct / 100).toFloat()).fillMaxHeight().clip(RoundedCornerShape(3.dp)).background(W.ink))
                        }
                    }
                    Row(Modifier.fillMaxWidth()) {
                        T(if (s.paused) "Paused · ${sv.time}" else sv.time, text(14, color = W.ink2), Modifier.weight(1f))
                        if (sv.left.isNotEmpty()) T(sv.left, text(14, color = W.ink2))
                    }
                    if (sv.how.isNotEmpty()) T(sv.how, text(14, 600, color = W.warnText), Modifier.testTag("jf-how"))
                    if (!dense && sv.quality.isNotEmpty()) T(sv.quality, text(13, color = W.ink2))
                }
            }
        }
    }
}

@Composable
private fun Empty(data: DashState, v: JfView) {
    Column(
        Modifier.fillMaxSize().card(24).testTag("jf-empty").padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon("film", 44, W.dotOff)
        T(if (data.jellyfin?.up == false) "Cannot see what is playing" else "Nothing is playing", text(30, 600, family = Display))
        if (v.idle.isNotEmpty()) T("Connected: ${v.idle.joinToString(", ") { it.device }}", text(14, color = W.ink2), maxLines = 2)
        v.today?.recent?.firstOrNull()?.let { (p, ago) ->
            T("Last played: ${p.title}${p.device?.let { " on $it" } ?: ""}, $ago", text(14, color = W.ink2), maxLines = 2)
        }
    }
}

@Composable
private fun CardHead(title: String, tag: String? = null) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        T(title, text(22, 700), Modifier.weight(1f).alignByBaseline())
        if (tag != null) T(tag, text(14, 600, color = W.restartingText), Modifier.alignByBaseline().testTag("jf-task"))
    }
}

@Composable
private fun Today(v: JfView) {
    Column(
        Modifier.fillMaxWidth().card(24).testTag("jf-today").padding(horizontal = 22.dp, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        CardHead("Today", v.tasks.firstOrNull())
        val t = v.today
        if (t == null) {
            T("No numbers from Jellyfin yet.", text(14, color = W.ink2))
            return@Column
        }
        T(t.text, text(26, 600, family = Display, lineHeight = 1.15.em), maxLines = 2)
        T(t.week, text(14, color = W.ink2), maxLines = 2)
        if (t.devices.isNotEmpty()) {
            Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (d in t.devices.take(3)) {
                    Row(
                        Modifier.weight(1f, fill = false).clip(RoundedCornerShape(999.dp)).background(W.bg).padding(horizontal = 12.dp, vertical = 4.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        T(d.device, text(14), Modifier.weight(1f, fill = false))
                        T("${d.plays}", text(14, 700))
                    }
                }
            }
        }
        if (t.recent.isNotEmpty()) {
            Column(Modifier.padding(top = 6.dp).testTag("jf-plays"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                for ((p, ago) in t.recent.take(3)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(if (p.kind == "audio") "music" else "film", 15, W.roundIcon)
                        T(p.title, text(15), Modifier.weight(1f))
                        T(ago, text(14, color = W.ink2))
                    }
                }
            }
        }
    }
}

@Composable
private fun Added(v: JfView, posters: PosterSource?, modifier: Modifier) {
    Column(
        modifier.fillMaxWidth().card(24).testTag("jf-added").padding(horizontal = 22.dp, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        CardHead("Recently added")
        if (v.recent.isEmpty()) {
            T("Nothing new.", text(14, color = W.ink2))
            return@Column
        }
        Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            for ((r, ago) in v.recent.take(4)) {
                Column(Modifier.weight(1f).testTag("jf-added-item"), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    val audio = r.kind == "audio"
                    PosterTile(r.poster, audio, posters, 22, 10, Modifier.fillMaxWidth().aspectRatio(if (audio) 1f else 2f / 3f))
                    T(r.title, text(14, 600, lineHeight = 1.2.em), Modifier.padding(top = 4.dp), maxLines = 2)
                    T(r.subtitle ?: ago, text(14, color = W.ink2))
                }
            }
        }
    }
}

/** The calendar header's way in: "▶ Title · Device +N", or "Jellyfin · N today". */
@Composable
fun NowPlayingPillView(pill: home.wall.dashboard.NowPlayingPill, onClick: () -> Unit) {
    Pill(onClick, "jf-pill", Modifier.widthIn(max = 330.dp)) {
        Icon(if (pill.live) "play" else "film", 18, if (pill.live) hex("#1E9E6A") else W.ink, 2f)
        T(pill.text, text(15, 600), Modifier.weight(1f, fill = false))
        if (pill.extra.isNotEmpty()) T(pill.extra, text(15, 600, color = W.ink2))
    }
}
