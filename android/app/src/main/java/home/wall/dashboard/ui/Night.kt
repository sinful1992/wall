package home.wall.dashboard.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import home.wall.dashboard.DashState
import home.wall.dashboard.clock
import home.wall.dashboard.dayKey
import home.wall.dashboard.dayLabel
import home.wall.dashboard.nextEvent
import home.wall.dashboard.nightWarning
import home.wall.dashboard.num

private val NIGHT_BG = Color(0xFF0B0B0C)
private val DIM = Color(0xFF8C877E)
private val HI = Color(0xFFB9B4AB)

/** Dark clock for the night window. A tap anywhere wakes the dashboard. */
@Composable
fun NightScreen(data: DashState, now: Long, onWake: () -> Unit) {
    val tz = data.config.timezone
    val label = dayLabel(dayKey(now, tz))
    val next = nextEvent(data.events, now, tz)
    val warn = nightWarning(data)
    Column(
        Modifier
            .fillMaxSize()
            .background(NIGHT_BG)
            .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClick = onWake)
            .semantics { contentDescription = "Wake the dashboard" }
            .testTag("night")
            .padding(horizontal = 72.dp, vertical = 56.dp),
        verticalArrangement = Arrangement.SpaceBetween,
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            T("${label.weekday} ${label.date}", text(18, color = DIM))
            data.weather?.let { w ->
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(if (w.icon == "clear") "night" else w.icon, 22, DIM)
                    T("${num(w.temp)}° · ${w.condition}", text(18, color = DIM))
                }
            }
        }
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(18.dp)) {
            T(clock(now, tz), text(220, 400, color = Color(0xFFC9C2B6), family = Display, lineHeight = 0.9.em, letterSpacing = (-6).sp), Modifier.testTag("night-clock"))
            next?.let { n ->
                BasicText(
                    buildAnnotatedString {
                        append("Next: ")
                        withStyle(SpanStyle(color = HI)) { append("${n.title} at ${n.`when`}") }
                    },
                    style = text(20, color = DIM),
                    maxLines = 1,
                )
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Dot(if (warn != null) Color(0xFF8A6A1E) else Color(0xFF2C5E47), 8)
                T(warn ?: "Home lab: all up", text(16, color = DIM))
            }
            T("Tap anywhere to wake", text(15, color = Color(0xFF6F6A62)))
        }
    }
}
