package com.sanyamarya.nearpane.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.darkColorScheme
import androidx.tv.material3.lightColorScheme

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun NearpaneTheme(
    isInDarkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit,
) {
    val colorScheme = if (isInDarkTheme) {
        darkColorScheme(
            primary = Mint,
            onPrimary = Ink,
            secondary = Yellow,
            onSecondary = Ink,
            background = Ink,
            onBackground = White,
            surface = Ink,
            onSurface = White,
        )
    } else {
        lightColorScheme(
            primary = Mint,
            onPrimary = Ink,
            secondary = Yellow,
            onSecondary = Ink,
            background = White,
            onBackground = Ink,
            surface = White,
            onSurface = Ink,
        )
    }
    MaterialTheme(
        colorScheme = colorScheme,
        typography = Typography,
        content = content
    )
}
