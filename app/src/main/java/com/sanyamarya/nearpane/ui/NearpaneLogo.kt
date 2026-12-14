package com.sanyamarya.nearpane.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.sanyamarya.nearpane.ui.theme.Ink
import com.sanyamarya.nearpane.ui.theme.Mint
import com.sanyamarya.nearpane.ui.theme.Yellow

/** The two-screen mark from docs/brand/mark.svg (generated as NearpaneMark.g.kt): yellow behind, mint in front, ink outlines. */
@Composable
fun NearpaneLogo(modifier: Modifier = Modifier, size: Dp = 120.dp, contentDescription: String? = null) {
    val mark = remember { nearpaneMark(accent = Yellow, secondary = Mint, tertiary = Ink) }
    Image(rememberVectorPainter(mark), contentDescription, modifier.size(size))
}
