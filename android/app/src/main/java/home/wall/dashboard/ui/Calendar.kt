package home.wall.dashboard.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import home.wall.dashboard.DashState
import home.wall.dashboard.Event
import home.wall.dashboard.addDays
import home.wall.dashboard.clock
import home.wall.dashboard.dayKey
import home.wall.dashboard.dayLabel
import home.wall.dashboard.Person
import home.wall.dashboard.eventWhen
import home.wall.dashboard.eventsOn
import home.wall.dashboard.fitWeighted
import home.wall.dashboard.hasNotes
import home.wall.dashboard.notePreview
import home.wall.dashboard.fitList
import home.wall.dashboard.isoMsOrNull
import home.wall.dashboard.labStatus
import home.wall.dashboard.num
import home.wall.dashboard.personOf
import home.wall.dashboard.timeLabel
import home.wall.dashboard.tint

private fun Event.endMs() = isoMsOrNull(end) ?: isoMsOrNull(start) ?: 0L
private fun Event.startMs() = isoMsOrNull(start) ?: 0L

/** Height of a Today row with a notes line, in plain rows. */
const val NOTE_ROW = 1.25 // 80 dp + gap vs 62 dp + gap, measured on the 1280×800 screen pictures

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun CalendarScreen(
    data: DashState,
    now: Long,
    canEdit: Boolean,
    onEdit: (Chip) -> Unit,
    onLab: () -> Unit,
    onSetup: () -> Unit,
    pages: Int = 2,
    nowPlaying: home.wall.dashboard.NowPlayingPill? = null,
    onNowPlaying: () -> Unit = {},
    onEvent: (Event) -> Unit = {},
) {
    val tz = data.config.timezone
    val today = dayKey(now, tz)
    val label = dayLabel(today)
    val lab = labStatus(data)
    val todayAll = eventsOn(data.events, today, tz)
    val note = data.notes.find { it.date == today }
    // a row with a notes line is taller: it counts as NOTE_ROW plain rows
    val todayFit = fitWeighted(todayAll, if (note != null) 5.0 else 6.0, { if (hasNotes(it)) NOTE_ROW else 1.0 }) { !it.allDay && it.endMs() < now }
    val days = (1..6).map { i ->
        val key = addDays(today, i)
        Triple(key, dayLabel(key), fitList(eventsOn(data.events, key, tz), 6))
    }
    val chips = listOf(Chip("all", data.config.everyone.name, data.config.everyone.color)) +
        data.config.people.map { Chip(it.id ?: "", it.name, it.color) }
    val w = data.weather

    Column(
        Modifier
            .fillMaxSize()
            .testTag("calendar")
            .padding(start = 32.dp, end = 32.dp, top = 28.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
            Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                // press and hold the clock: setup (server address, device token, Android settings)
                BasicText(
                    clock(now, tz),
                    Modifier
                        .alignByBaseline()
                        .combinedClickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null,
                            onLongClick = onSetup,
                            onClick = {},
                        )
                        .testTag("clock"),
                    style = text(84, 600, family = Display, lineHeight = 0.9.em, letterSpacing = (-2).sp),
                    maxLines = 1,
                )
                Column(Modifier.alignByBaseline(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    T(label.weekday, text(22, 600))
                    T(label.date, text(18, color = W.ink2))
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(24.dp), verticalAlignment = Alignment.CenterVertically) {
                if (w != null) {
                    Row(Modifier.testTag("weather"), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(w.icon, 40, hex("#3A5BC7"))
                        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            T("${num(w.temp)}°", text(30, 600, family = Display, lineHeight = 1.em))
                            T("${w.condition} · H ${w.high?.let(::num) ?: "–"}° L ${w.low?.let(::num) ?: "–"}°", text(14, color = W.ink2))
                        }
                    }
                }
                if (nowPlaying != null) NowPlayingPillView(nowPlaying, onNowPlaying)
                Pill(onLab, "lab-pill") {
                    Dot(hex(lab.dot))
                    T("Home lab · ${lab.pill}", text(15, 600))
                    Icon("chevron-right", 18, W.ink, 2f)
                }
            }
        }

        Row(Modifier.weight(1f).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
            Column(
                Modifier
                    .width(400.dp)
                    .fillMaxHeight()
                    .card(24)
                    .testTag("today")
                    .padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                Row(verticalAlignment = Alignment.Bottom) {
                    T("Today", text(24, 700), Modifier.weight(1f).alignByBaseline())
                    T("${todayAll.size} event${if (todayAll.size == 1) "" else "s"}", text(14, color = W.ink2), Modifier.alignByBaseline())
                }
                if (todayFit.shown.isEmpty()) T("Nothing on today", text(15, color = W.ink2), Modifier.padding(horizontal = 14.dp, vertical = 4.dp))
                for (ev in todayFit.shown) {
                    val p = personOf(data.config, ev.person)
                    val past = !ev.allDay && ev.endMs() < now
                    val isNow = !ev.allDay && ev.startMs() <= now && now < ev.endMs()
                    val shape = RoundedCornerShape(16.dp)
                    val time = timeLabel(ev, today, tz)
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .alpha(if (past) 0.45f else 1f)
                            .clip(shape)
                            .background(hex(tint(p.color)))
                            .then(if (isNow) Modifier.border(2.dp, hex(p.color), shape) else Modifier)
                            .clickable(role = Role.Button) { onEvent(ev) }
                            .testTag("event-row")
                            .padding(horizontal = 14.dp, vertical = 12.dp),
                        horizontalArrangement = Arrangement.spacedBy(14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        T(time, if (time == "All day") text(14, 600, family = Display) else text(18, 600, family = Display), Modifier.width(58.dp))
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            T(ev.title, text(17, 600))
                            if (ev.where.isNotEmpty()) T(ev.where, text(13, color = W.ink2))
                            notePreview(ev.notes)?.let { line ->
                                Row(
                                    Modifier.padding(top = 2.dp).testTag("event-note"),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Icon("note", 14, W.ink2, 1.8f)
                                    T(line, text(13, color = W.ink2))
                                }
                            }
                        }
                        Box(Modifier.size(34.dp).clip(CircleShape).background(hex(p.color)), contentAlignment = Alignment.Center) {
                            T(p.initial, text(13, 700, color = W.card))
                        }
                    }
                }
                if (todayFit.more > 0) T("+${todayFit.more} more", text(15, color = W.ink2), Modifier.padding(horizontal = 14.dp, vertical = 4.dp))
                if (note != null) {
                    Spacer(Modifier.weight(1f))
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(16.dp))
                            .background(W.bg)
                            .testTag("note")
                            .padding(14.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon("list", 22, W.ink2, 1.8f)
                        BasicText(
                            buildAnnotatedString {
                                withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(note.label) }
                                append(" ")
                                append(note.text)
                            },
                            style = text(15, color = W.note),
                            maxLines = 2,
                        )
                    }
                }
            }

            Column(Modifier.weight(1f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                for (r in 0..1) {
                    Row(Modifier.weight(1f).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                        for (c in 0..2) {
                            val (key, dl, fit) = days[r * 3 + c]
                            Column(
                                Modifier
                                    .weight(1f)
                                    .fillMaxHeight()
                                    .card(20)
                                    .testTag("day")
                                    .padding(18.dp),
                                // rows carry their own 5 dp above and below: the same 10 dp look, a taller finger target
                                verticalArrangement = Arrangement.spacedBy(0.dp),
                            ) {
                                Row(Modifier.padding(bottom = 5.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    T(dl.short, text(17, 700), Modifier.alignByBaseline())
                                    T(dl.shortDate, text(14, color = W.ink2), Modifier.alignByBaseline())
                                }
                                for (e in fit.shown) {
                                    Row(
                                        Modifier
                                            .fillMaxWidth()
                                            .clip(RoundedCornerShape(8.dp))
                                            .clickable(role = Role.Button) { onEvent(e) }
                                            .testTag("event-row")
                                            .padding(vertical = 5.dp),
                                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Dot(hex(personOf(data.config, e.person).color))
                                        T(timeLabel(e, key, tz), text(13, color = W.ink2), Modifier.width(46.dp))
                                        T(e.title, text(15), Modifier.weight(1f, fill = false))
                                        if (hasNotes(e)) Icon("note", 14, W.ink2, 1.8f, Modifier.testTag("event-note-glyph"))
                                    }
                                }
                                if (fit.more > 0) T("+${fit.more} more", text(13, color = W.ink2), Modifier.padding(start = 20.dp, top = 5.dp))
                            }
                        }
                    }
                }
            }
        }

        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) { Chips(chips, legend = true, canEdit = canEdit, onEdit = onEdit) }
            Dots(0, pages)
        }
    }
}

/**
 * One event in full: person colour bar, title, when, who and where, then the notes with their
 * line breaks (scrolls inside when long). Tap outside, Close or Back closes; the model closes it after 30 s idle.
 */
@Composable
fun EventSheet(ev: Event, person: Person, tz: String, onClose: () -> Unit) {
    Box(Modifier.fillMaxSize().testTag("event-sheet-root")) {
        Box(
            Modifier
                .matchParentSize()
                .background(W.scrim)
                .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClick = onClose)
                .testTag("event-scrim"),
        )
        val bar = hex(person.color)
        Column(
            Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = 84.dp, top = 40.dp)
                .width(760.dp)
                .shadow(12.dp, RoundedCornerShape(24.dp))
                .clip(RoundedCornerShape(24.dp))
                .background(W.card)
                .drawBehind { drawRect(bar, size = Size(10.dp.toPx(), size.height)) }
                .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {}
                .testTag("event-sheet")
                .padding(start = 34.dp, end = 22.dp, top = 22.dp, bottom = 26.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    T(ev.title, text(26, 700, family = Display), maxLines = 2)
                    T(eventWhen(ev, tz), text(16, 600, color = W.ink2), Modifier.testTag("event-sheet-when"))
                }
                Spacer(Modifier.width(20.dp))
                Btn(onClose, Modifier.testTag("event-sheet-close"), shape = RoundedCornerShape(22.dp), color = W.bg, height = 44) { T("Close", text(15, 600)) }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(20.dp), verticalAlignment = Alignment.CenterVertically) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Dot(bar)
                    T(person.name, text(15, 600))
                }
                if (ev.where.isNotEmpty()) T(ev.where, text(15, color = W.ink2), Modifier.weight(1f, fill = false))
            }
            val notes = ev.notes?.trim().orEmpty()
            if (notes.isNotEmpty()) {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(max = 360.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(W.bg)
                        .verticalScroll(rememberScrollState())
                        .testTag("event-sheet-notes")
                        .padding(horizontal = 18.dp, vertical = 14.dp),
                ) {
                    BasicText(notes, style = text(17, color = W.note, lineHeight = 1.45.em), softWrap = true)
                }
            }
        }
    }
}
