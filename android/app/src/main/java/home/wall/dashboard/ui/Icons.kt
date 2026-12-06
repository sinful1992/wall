package home.wall.dashboard.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.unit.dp

/** The line icons of frontend/src/lib/Icon.svelte, same 24×24 paths, drawn as strokes. */
val ICON_PATHS: Map<String, List<String>> = mapOf(
    "rain" to listOf("M17.5 17H7a4 4 0 1 1 .9-7.9A5.5 5.5 0 0 1 18.5 10a3.5 3.5 0 0 1-1 7z", "M9 20l-1 2M13 20l-1 2M17 20l-1 2"),
    "cloud" to listOf("M17.5 19H7a4 4 0 1 1 .9-7.9A5.5 5.5 0 0 1 18.5 12a3.5 3.5 0 0 1-1 7z"),
    "partly" to listOf("M8 3v1.5M3.5 8H2M4.5 4.5l1 1M12.5 5.5l1-1", "M5.5 10.5A3.5 3.5 0 0 1 11.6 7", "M17.5 20H9a3.5 3.5 0 1 1 .8-6.9A5 5 0 0 1 18.5 14a3 3 0 0 1-1 6z"),
    "clear" to listOf("M12 7.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9z", "M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"),
    "night" to listOf("M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"),
    "fog" to listOf("M4 9h16M2 13h20M5 17h14"),
    "snow" to listOf("M17.5 15H7a4 4 0 1 1 .9-7.9A5.5 5.5 0 0 1 18.5 8a3.5 3.5 0 0 1-1 7z", "M8 19h.01M12 21h.01M16 19h.01M10 22h.01M14 18h.01"),
    "storm" to listOf("M17.5 15H7a4 4 0 1 1 .9-7.9A5.5 5.5 0 0 1 18.5 8a3.5 3.5 0 0 1-1 7z", "M13 16l-2 3h3l-2 3"),
    "chevron-right" to listOf("M9 6l6 6-6 6"),
    "chevron-left" to listOf("M15 6l-6 6 6 6"),
    "note" to listOf("M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z", "M14 3v5h5", "M9 13h6M9 17h4"),
    "list" to listOf("M3 6h18M3 12h18M3 18h12"),
    "warning" to listOf("M12 8v5M12 17h.01", "M10.3 3.9L2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"),
    "restart" to listOf("M20 12a8 8 0 1 1-2.3-5.6", "M20 4v5h-5"),
    "close" to listOf("M6 6l12 12M18 6L6 18"),
    "play" to listOf("M7 4.5v15l12-7.5z"),
    "pause" to listOf("M8 5v14M16 5v14"),
    "music" to listOf("M9 18V5l11-2v13", "M3 18a3 3 0 1 0 6 0a3 3 0 1 0 -6 0", "M14 16a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"),
    "film" to listOf("M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z", "M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"),
    "offline" to listOf("M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M5 12.9a10 10 0 0 1 5.2-2.8M19 12.9a10 10 0 0 0-2.4-1.6M2 8.8a15 15 0 0 1 4.2-2.7M22 8.8A15 15 0 0 0 11 5", "M12 20h.01"),
)

fun iconVector(name: String, color: Color, stroke: Float): ImageVector {
    val b = ImageVector.Builder(name = name, defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f)
    for (d in ICON_PATHS[name] ?: ICON_PATHS.getValue("cloud")) {
        b.addPath(
            pathData = PathParser().parsePathString(d).toNodes(),
            stroke = SolidColor(color),
            strokeLineWidth = stroke,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round,
        )
    }
    return b.build()
}

@Composable
fun Icon(name: String, size: Int = 24, color: Color = W.ink, stroke: Float = 1.6f, modifier: Modifier = Modifier) {
    val v = remember(name, color, stroke) { iconVector(name, color, stroke) }
    Image(rememberVectorPainter(v), contentDescription = null, modifier = modifier.size(size.dp))
}
