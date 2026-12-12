package com.sanyamarya.nearpane.ui.theme

import androidx.compose.runtime.Composable
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.darkColorScheme

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun NearpaneTheme(
    content: @Composable () -> Unit,
) {
    val colorScheme = darkColorScheme(
        primary = Mint,
        onPrimary = Ink,
        secondary = Yellow,
        onSecondary = Ink,
        background = Ink,
        onBackground = White,
        surface = Ink,
        onSurface = White,
    )
    MaterialTheme(
        colorScheme = colorScheme,
        typography = Typography,
        content = content
    )
}
