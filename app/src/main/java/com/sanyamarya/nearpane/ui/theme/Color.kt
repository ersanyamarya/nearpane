package com.sanyamarya.nearpane.ui.theme

import androidx.compose.ui.graphics.Color

// Brand palette, from docs/brand.md
val Mint = Color(0xFF2BD9A0)
val Yellow = Color(0xFFFFD60A)
val Ink = Color(0xFF111111)
val White = Color(0xFFFFFFFF)
val Muted = Color(0xFF5E5E5E)

/**
 * Secondary text on Ink. Muted (#5E5E5E) is only for White backgrounds: on Ink it is 2.9:1.
 * #A8A8A8 on #111111 is 7.9:1 (WCAG AA needs 4.5:1).
 */
val MutedOnDark = Color(0xFFA8A8A8)
