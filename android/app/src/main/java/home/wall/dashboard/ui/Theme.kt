package home.wall.dashboard.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.sp
import home.wall.dashboard.R

/** Design tokens from frontend/src/app.css. The A8 is ~1280×800 dp, so web px map 1:1 to dp/sp. */
object W {
    val bg = Color(0xFFF4F2EE)
    val card = Color(0xFFFFFFFF)
    val ink = Color(0xFF1C1B19)
    val ink2 = Color(0xFF5E5A53)
    val muted = Color(0xFFB5AFA4)
    val dotOff = Color(0xFFC9C4BA)
    val warnBg = Color(0xFFFBF0E0)
    val warnText = Color(0xFF8A5A0B)
    val issueDetail = Color(0xFF6B4A12)
    val goodBg = Color(0xFFE8F5EF)
    val goodText = Color(0xFF1A7A52)
    val danger = Color(0xFFB5340F)
    val hot = Color(0xFFA0610A)
    val roundIcon = Color(0xFF8C877E)
    val note = Color(0xFF3D3A35)
    val scrim = Color(0x2E1C1B19)
    val restartingText = Color(0xFF2A46A0)
}

/** "#3A5BC7" -> Color; bad input falls back to the secondary ink instead of crashing the wall. */
fun hex(s: String?): Color = runCatching {
    val v = s!!.removePrefix("#")
    require(v.length == 6)
    Color(0xFF000000 or v.toLong(16))
}.getOrDefault(W.ink2)

@OptIn(ExperimentalTextApi::class)
private fun variable(res: Int, weight: Int) =
    Font(res, FontWeight(weight), variationSettings = FontVariation.Settings(FontVariation.weight(weight)))

val Inter = FontFamily(
    variable(R.font.inter, 400),
    variable(R.font.inter, 500),
    variable(R.font.inter, 600),
    variable(R.font.inter, 700),
)

val Display = FontFamily(
    variable(R.font.space_grotesk, 400),
    variable(R.font.space_grotesk, 600),
)

fun text(size: Int, weight: Int = 400, color: Color = W.ink, family: FontFamily = Inter, lineHeight: TextUnit = TextUnit.Unspecified, letterSpacing: TextUnit = TextUnit.Unspecified) =
    TextStyle(fontFamily = family, fontSize = size.sp, fontWeight = FontWeight(weight), color = color, lineHeight = lineHeight, letterSpacing = letterSpacing)
