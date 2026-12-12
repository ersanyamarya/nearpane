package com.sanyamarya.nearpane.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.sanyamarya.nearpane.ui.theme.Ink
import com.sanyamarya.nearpane.ui.theme.Mint
import com.sanyamarya.nearpane.ui.theme.Yellow

/** The two-screen mark from docs/assets/logo.svg: yellow behind, mint in front, ink outlines. */
@Composable
fun NearpaneLogo(modifier: Modifier = Modifier, size: Dp = 120.dp, contentDescription: String? = null) {
    val semantic = if (contentDescription != null) Modifier.semantics { this.contentDescription = contentDescription } else Modifier
    Canvas(modifier.size(size).then(semantic)) {
        // The SVG viewBox is 192 units wide starting at 32; this maps it onto the canvas.
        val unit = this.size.width / 192f
        val outline = 16f * unit
        fun screen(left: Float, fill: Color) {
            val topLeft = Offset(left * unit, left * unit)
            val box = Size(136f * unit, 136f * unit)
            val corner = CornerRadius(32f * unit)
            drawRoundRect(fill, topLeft, box, corner)
            drawRoundRect(Ink, topLeft, box, corner, Stroke(outline))
        }
        screen(8f, Yellow)
        screen(48f, Mint)
    }
}
