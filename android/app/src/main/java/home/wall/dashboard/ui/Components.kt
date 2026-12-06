package home.wall.dashboard.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.platform.ViewConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

/** White card with the web page's faint 1px shadow. */
fun Modifier.card(radius: Int): Modifier {
    val shape = RoundedCornerShape(radius.dp)
    return this
        .shadow(1.dp, shape, clip = false, ambientColor = Color(0x0D000000), spotColor = Color(0x0D000000))
        .clip(shape)
        .background(W.card)
}

@Composable
fun T(
    text: String,
    style: androidx.compose.ui.text.TextStyle,
    modifier: Modifier = Modifier,
    maxLines: Int = 1,
) = BasicText(text, modifier, style = style, maxLines = maxLines, overflow = TextOverflow.Ellipsis, softWrap = maxLines > 1)

@Composable
fun Dot(color: Color, size: Int = 10) = Box(Modifier.size(size.dp).clip(CircleShape).background(color))

/** Rounded button with no Material dependency. */
@Composable
fun Btn(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    shape: Shape = RoundedCornerShape(14.dp),
    color: Color = W.ink,
    height: Int = 48,
    label: String? = null,
    content: @Composable RowScope.() -> Unit,
) {
    Row(
        modifier
            .height(height.dp)
            .clip(shape)
            .background(color)
            .clickable(role = Role.Button, onClick = onClick)
            .then(if (label != null) Modifier.semantics { contentDescription = label } else Modifier)
            .padding(horizontal = 12.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
        content = content,
    )
}

/** Header pill: "Home lab · All up ›" and "‹ Calendar · 3 today". */
@Composable
fun Pill(onClick: () -> Unit, tag: String, modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) {
    Row(
        modifier
            .height(52.dp)
            .card(26)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 18.dp)
            .testTag(tag),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
        content = content,
    )
}

data class Chip(val id: String, val name: String, val color: String, val fixed: Boolean = false)

private class HoldConfig(private val base: ViewConfiguration, private val holdMs: Long) : ViewConfiguration by base {
    override val longPressTimeoutMillis: Long get() = holdMs
}

/**
 * filter mode: tap filters, press and hold (600 ms) asks to recolour the chip.
 * legend mode: chips only name the colours; a tap asks to recolour.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun Chips(
    chips: List<Chip>,
    legend: Boolean,
    canEdit: Boolean,
    onEdit: (Chip) -> Unit,
    selected: String? = null,
    onSelect: (String) -> Unit = {},
    tagPrefix: String = "chip-",
) {
    val base = LocalViewConfiguration.current
    val hold = remember(base) { HoldConfig(base, 600) }
    CompositionLocalProvider(LocalViewConfiguration provides hold) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            for (c in chips) {
                val on = !legend && selected == c.id
                val editable = canEdit && !c.fixed
                val shape = RoundedCornerShape(22.dp)
                Row(
                    Modifier
                        .height(44.dp)
                        .clip(shape)
                        .background(W.card)
                        .border(2.dp, if (on) W.ink else Color.Transparent, shape)
                        .combinedClickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null,
                            role = Role.Button,
                            onLongClick = if (!legend && editable) ({ onEdit(c) }) else null,
                            onClick = {
                                if (legend) {
                                    if (canEdit) onEdit(c)
                                } else onSelect(c.id)
                            },
                        )
                        .testTag("$tagPrefix${c.id}")
                        .padding(horizontal = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Dot(hex(c.color), 12)
                    T(c.name, text(15, 600))
                }
            }
        }
    }
}

/** Page dots: the wide one marks the current page. */
@Composable
fun Dots(page: Int, count: Int = 2) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        for (i in 0 until count) {
            Box(
                Modifier
                    .height(8.dp)
                    .width(if (i == page) 28.dp else 8.dp)
                    .clip(RoundedCornerShape(4.dp))
                    .background(if (i == page) W.ink else W.dotOff),
            )
        }
    }
}

@Composable
fun Gap(w: Int = 0, h: Int = 0) = Spacer(Modifier.width(w.dp).height(h.dp))

/** Colour picker sheet, drawn above both pages so the pager cannot move it. */
@Composable
fun ColorSheet(chip: Chip, onPick: (String) -> Unit, onCancel: () -> Unit) {
    Box(Modifier.fillMaxSize().testTag("color-sheet-root")) {
        Box(
            Modifier
                .matchParentSize()
                .background(W.scrim)
                .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClick = onCancel)
                .testTag("scrim"),
        )
        Column(
            Modifier
                .align(Alignment.BottomStart)
                .padding(start = 32.dp, bottom = 84.dp)
                .shadow(12.dp, RoundedCornerShape(24.dp))
                .clip(RoundedCornerShape(24.dp))
                .background(W.card)
                .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {}
                .testTag("color-sheet")
                .padding(start = 22.dp, end = 22.dp, top = 20.dp, bottom = 22.dp)
                .width(IntrinsicSize.Max),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                T("Colour for ${chip.name}", text(18, 700), Modifier.weight(1f))
                Gap(w = 24)
                Btn(onCancel, shape = RoundedCornerShape(22.dp), color = W.bg, height = 44) { T("Cancel", text(15, 600)) }
            }
            Column {
            for (row in home.wall.dashboard.PALETTE.chunked(6)) {
                Row {
                    for (color in row) {
                        val current = color.equals(chip.color, ignoreCase = true)
                        Box(
                            Modifier
                                .size(64.dp)
                                .border(3.dp, if (current) W.ink else Color.Transparent, CircleShape)
                                .padding(6.dp)
                                .clip(CircleShape)
                                .background(hex(color))
                                .clickable(role = Role.Button) { onPick(color) }
                                .semantics { contentDescription = "Use $color" }
                                .testTag("swatch-$color"),
                        )
                    }
                }
            }
            }
        }
    }
}
