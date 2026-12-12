package com.sanyamarya.nearpane.ui

import android.provider.Settings
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.sanyamarya.nearpane.ui.theme.Ink
import com.sanyamarya.nearpane.ui.theme.Mint
import com.sanyamarya.nearpane.ui.theme.MutedOnDark
import com.sanyamarya.nearpane.ui.theme.White
import com.sanyamarya.nearpane.ui.theme.Yellow

/**
 * A pill button for touch and D-pad. The TV Material Button ignored touch on the phone, so this is a plain
 * clickable that draws its own focus state: yellow fill, white ring and a slight scale-up, which reads from
 * across the room. [filled] is the one primary action (Mint); the default is a quiet outlined ghost.
 * The scale is static, so it needs no reduced-motion handling.
 */
@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun ControlButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    filled: Boolean = false,
) {
    var focused by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(50)
    val container = when {
        focused -> Yellow
        filled -> Mint
        else -> Color.Transparent
    }
    val content = if (focused || filled) Ink else MutedOnDark
    val ring = when {
        focused -> White
        filled -> Color.Transparent
        else -> MutedOnDark.copy(alpha = 0.5f)
    }
    Box(
        modifier
            .graphicsLayer { scaleX = if (focused) 1.05f else 1f; scaleY = scaleX }
            .onFocusChanged { focused = it.isFocused }
            .clip(shape)
            .background(container)
            .border(if (focused) 3.dp else 2.dp, ring, shape)
            .clickable(onClick = onClick)
            .heightIn(min = 56.dp)
            .padding(horizontal = 32.dp, vertical = 12.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(text, style = MaterialTheme.typography.labelLarge, color = content)
    }
}

/**
 * A localised sentence with one argument picked out in [color], e.g. "Waiting for **Mac**…". The argument
 * stays wherever the translation puts it.
 */
@Composable
fun highlighted(@StringRes id: Int, argument: String, color: Color): AnnotatedString {
    val marker = "\u0000"
    val parts = stringResource(id, marker).split(marker)
    return buildAnnotatedString {
        append(parts.first())
        withStyle(SpanStyle(color = color)) { append(argument) }
        append(parts.getOrElse(1) { "" })
    }
}

/** False when the user turned animations off in developer options (animator duration scale 0). */
@Composable
fun rememberMotionEnabled(): Boolean {
    val resolver = LocalContext.current.contentResolver
    return remember { Settings.Global.getFloat(resolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) != 0f }
}
