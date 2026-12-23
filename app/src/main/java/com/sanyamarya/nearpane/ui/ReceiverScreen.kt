package com.sanyamarya.nearpane.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.sanyamarya.nearpane.Prefs
import com.sanyamarya.nearpane.R
import com.sanyamarya.nearpane.airplay.ReceiverState
import com.sanyamarya.nearpane.ui.theme.MutedOnDark
import com.sanyamarya.nearpane.ui.theme.Mint
import com.sanyamarya.nearpane.ui.theme.White
import com.sanyamarya.nearpane.ui.theme.Yellow
import kotlinx.coroutines.delay

/**
 * Everything the screen shows when no video is playing: which Mac we are waiting for, what to do, and the
 * few controls. The device name is the hero because it is what the user hunts for in the Mac's list.
 */
@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun ReceiverScreen(
    state: ReceiverState,
    ip: String?,
    deviceName: String,
    startOnBoot: Boolean,
    onToggleBoot: () -> Unit,
    lowLatency: Boolean,
    onToggleLowLatency: () -> Unit,
    videoFill: Boolean,
    onToggleVideoFill: () -> Unit,
    /** Saves the name and re-announces; returns the name that is now in effect. */
    onSaveName: (String) -> String,
    onStart: () -> Unit,
    onRetry: () -> Unit,
    onQuit: () -> Unit,
    /** Show the one-time card asking for "Display over other apps". */
    overlayPrompt: Boolean,
    /** Overlay is off and can't (or won't) be granted: tell people to open the app before mirroring. */
    overlayHint: Boolean,
    /** Offer the permission again in settings (it was skipped). */
    overlayRow: Boolean,
    onOverlayOpen: () -> Unit,
    onOverlayDismiss: () -> Unit,
) {
    var settingsOpen by remember { mutableStateOf(false) }
    var name by remember { mutableStateOf(deviceName) }
    var editing by remember { mutableStateOf(false) }
    var savedName by remember { mutableStateOf<String?>(null) }
    val primaryFocus = remember { FocusRequester() }
    val nameFocus = remember { FocusRequester() }
    val motion = rememberMotionEnabled()
    val nameLabel = stringResource(R.string.name_field_label)

    LaunchedEffect(deviceName) { if (!editing) name = deviceName }
    LaunchedEffect(savedName) { if (savedName != null) { delay(3000); savedName = null } }
    // D-pad users land on the main control, and return to it after an edit.
    LaunchedEffect(editing, settingsOpen, overlayPrompt) { if (!editing && !settingsOpen && !overlayPrompt) runCatching { primaryFocus.requestFocus() } }
    // Back drops an unfinished edit instead of leaving the app.
    BackHandler(enabled = editing) {
        name = deviceName
        editing = false
    }
    BackHandler(enabled = settingsOpen && !editing) { settingsOpen = false }

    fun save() {
        name = onSaveName(name)
        editing = false
        savedName = name
    }

    // A few pixels of slow drift keep a static idle screen from burning in; off when animations are off.
    val drift = if (motion) {
        val t = rememberInfiniteTransition(label = "drift")
        val dx by t.animateFloat(-10f, 10f, infiniteRepeatable(tween(47_000, easing = LinearEasing), RepeatMode.Reverse), label = "dx")
        val dy by t.animateFloat(-6f, 6f, infiniteRepeatable(tween(61_000, easing = LinearEasing), RepeatMode.Reverse), label = "dy")
        dx to dy
    } else {
        0f to 0f
    }
    val breathing = if (motion && state is ReceiverState.Ready) {
        val t = rememberInfiniteTransition(label = "breath")
        t.animateFloat(1f, 1.06f, infiniteRepeatable(tween(3200, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "scale").value
    } else {
        1f
    }

    BoxWithConstraints(Modifier.fillMaxSize()) {
        val compact = maxWidth < 600.dp
        Column(
            Modifier
                .fillMaxSize()
                .graphicsLayer { translationX = drift.first * density; translationY = drift.second * density }
                .windowInsetsPadding(WindowInsets.safeDrawing)
                .padding(if (compact) 24.dp else 48.dp),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                NearpaneLogo(
                    Modifier.graphicsLayer { scaleX = breathing; scaleY = breathing },
                    size = 64.dp,
                    contentDescription = stringResource(R.string.logo_description),
                )
                Spacer(Modifier.width(16.dp))
                Text(stringResource(R.string.wordmark), style = MaterialTheme.typography.titleLarge, color = White)
            }

            Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                if (settingsOpen) {
                    SettingsPanel(
                        startOnBoot, onToggleBoot, lowLatency, onToggleLowLatency, videoFill, onToggleVideoFill, onQuit, onClose = { settingsOpen = false },
                        overlayRow = overlayRow, onOverlayOpen = onOverlayOpen,
                    )
                } else if (overlayPrompt && state is ReceiverState.Ready && !editing) {
                    OverlayCard(onOpen = onOverlayOpen, onNotNow = onOverlayDismiss)
                } else {
                    Status(state, deviceName = name, compact = compact, overlayHint = overlayHint, onStart = onStart, onRetry = onRetry)
                }
            }

            val controls: @Composable () -> Unit = {
                if (editing) {
                    BasicTextField(
                        value = name,
                        onValueChange = { name = it.take(Prefs.MAX_NAME_LENGTH) },
                        modifier = Modifier
                            .width(480.dp)
                            .height(72.dp)
                            .border(2.dp, Yellow)
                            .padding(horizontal = 24.dp)
                            .focusRequester(nameFocus)
                            .semantics { contentDescription = nameLabel },
                        textStyle = MaterialTheme.typography.titleLarge.copy(color = White),
                        cursorBrush = SolidColor(Mint),
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = { save() }),
                        decorationBox = { inner ->
                            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.CenterStart) { inner() }
                        },
                    )
                    LaunchedEffect(Unit) { nameFocus.requestFocus() }
                } else {
                    ControlButton(
                        text = stringResource(R.string.name_button, name),
                        onClick = { editing = true },
                        modifier = Modifier.focusRequester(primaryFocus),
                    )
                    ControlButton(text = stringResource(R.string.settings_button), onClick = { settingsOpen = true })
                }
            }
            // Left slot: the address (diagnostic) or, for a moment after a rename, the confirmation.
            val note = savedName?.let { stringResource(R.string.name_saved, it) } ?: (ip ?: stringResource(R.string.no_network))
            val noteColor = if (savedName != null) Mint else MutedOnDark
            if (settingsOpen) {
                // the panel carries its own controls
            } else if (compact) {
                Column(
                    Modifier.fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(note, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = MaterialTheme.typography.bodyMedium, color = noteColor)
                    controls()
                }
            } else {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(note, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = MaterialTheme.typography.bodyMedium, color = noteColor)
                    Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) { controls() }
                }
            }
        }
    }
}

/** The centre of the idle screen: one headline for the current state, plus what to do about it. */
@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun Status(state: ReceiverState, deviceName: String, compact: Boolean, overlayHint: Boolean, onStart: () -> Unit, onRetry: () -> Unit) {
    // Long names step down a size so they wrap on spaces at most, never mid-word.
    val type = MaterialTheme.typography
    val big = when {
        compact -> if (deviceName.length > 12) type.titleLarge else type.headlineMedium
        deviceName.length > 14 -> type.headlineMedium
        else -> type.displayMedium
    }
    val unknownMac = stringResource(R.string.client_unknown)
    Column(
        Modifier
            .fillMaxWidth()
            .semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        when (state) {
            is ReceiverState.Ready, ReceiverState.Starting, ReceiverState.Offline -> {
                Headline(deviceName, big, White)
                when (state) {
                    is ReceiverState.Ready -> {
                        Text(
                            highlighted(R.string.status_waiting, stringResource(R.string.mac_word), Mint),
                            style = MaterialTheme.typography.titleLarge, color = White, textAlign = TextAlign.Center,
                        )
                        Text(
                            stringResource(R.string.hint_connect, deviceName),
                            style = MaterialTheme.typography.bodyLarge, color = MutedOnDark, textAlign = TextAlign.Center,
                        )
                        if (overlayHint) {
                            Text(
                                stringResource(R.string.overlay_hint),
                                style = MaterialTheme.typography.bodyLarge, color = White, textAlign = TextAlign.Center,
                            )
                        }
                    }
                    ReceiverState.Offline -> Text(
                        stringResource(R.string.status_offline),
                        style = MaterialTheme.typography.titleLarge, color = White, textAlign = TextAlign.Center,
                    )
                    else -> Text(stringResource(R.string.status_starting), style = MaterialTheme.typography.titleLarge, color = White)
                }
            }
            is ReceiverState.Connecting -> {
                val text = state.client?.let { highlighted(R.string.status_connecting, it, Mint) }
                Headline(text ?: androidx.compose.ui.text.AnnotatedString(stringResource(R.string.status_connecting_unknown)), big, White)
            }
            is ReceiverState.AudioOnly -> Headline(highlighted(R.string.status_audio_only, state.client, Mint), big, White)
            ReceiverState.Stopped -> {
                Headline(stringResource(R.string.status_stopped), big, White)
                Text(stringResource(R.string.stopped_hint), style = MaterialTheme.typography.bodyLarge, color = MutedOnDark, textAlign = TextAlign.Center)
                Spacer(Modifier.height(8.dp))
                ControlButton(text = stringResource(R.string.start_button), onClick = onStart, filled = true)
            }
            is ReceiverState.Disconnected -> {
                Headline(stringResource(R.string.status_disconnected), big, White)
                Text(
                    stringResource(
                        if (state.client != null) R.string.status_disconnected_detail else R.string.status_disconnected_detail_unknown,
                        state.client ?: unknownMac,
                    ),
                    style = MaterialTheme.typography.bodyLarge, color = MutedOnDark, textAlign = TextAlign.Center,
                )
            }
            is ReceiverState.Error -> {
                Headline(stringResource(R.string.status_error), big, White)
                Text(stringResource(R.string.error_hint), style = MaterialTheme.typography.bodyLarge, color = MutedOnDark, textAlign = TextAlign.Center)
                Spacer(Modifier.height(8.dp))
                ControlButton(text = stringResource(R.string.retry), onClick = onRetry, filled = true)
            }
            // Video states are drawn by the activity, not here.
            is ReceiverState.Mirroring, is ReceiverState.Stalled -> Unit
        }
    }
}

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun Headline(text: String, style: androidx.compose.ui.text.TextStyle, color: androidx.compose.ui.graphics.Color) =
    Text(text, style = style, color = color, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun Headline(text: androidx.compose.ui.text.AnnotatedString, style: androidx.compose.ui.text.TextStyle, color: androidx.compose.ui.graphics.Color) =
    Text(text, style = style, color = color, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)

/** Rarely needed options, kept off the idle screen so it stays calm. Replaces the status while open. */
@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun SettingsPanel(
    startOnBoot: Boolean,
    onToggleBoot: () -> Unit,
    lowLatency: Boolean,
    onToggleLowLatency: () -> Unit,
    videoFill: Boolean,
    onToggleVideoFill: () -> Unit,
    onQuit: () -> Unit,
    onClose: () -> Unit,
    overlayRow: Boolean,
    onOverlayOpen: () -> Unit,
) {
    val first = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { first.requestFocus() } }
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text(stringResource(R.string.settings_title), style = MaterialTheme.typography.titleLarge, color = White)
        Spacer(Modifier.height(8.dp))
        ControlButton(
            text = stringResource(R.string.boot_button, stringResource(if (startOnBoot) R.string.on else R.string.off)),
            onClick = onToggleBoot,
            modifier = Modifier.focusRequester(first),
        )
        ControlButton(
            text = stringResource(R.string.latency_button, stringResource(if (lowLatency) R.string.on else R.string.off)),
            onClick = onToggleLowLatency,
        )
        ControlButton(
            text = stringResource(R.string.scaling_button, stringResource(if (videoFill) R.string.scaling_fill else R.string.scaling_fit)),
            onClick = onToggleVideoFill,
        )
        if (overlayRow) ControlButton(text = stringResource(R.string.overlay_row), onClick = onOverlayOpen)
        ControlButton(text = stringResource(R.string.quit_button), onClick = onQuit)
        ControlButton(text = stringResource(R.string.settings_done), onClick = onClose, filled = true)
    }
}

/** One-time, skippable ask for "Display over other apps". It never blocks mirroring. */
@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun OverlayCard(onOpen: () -> Unit, onNotNow: () -> Unit) {
    val first = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { first.requestFocus() } }
    Column(
        Modifier.widthIn(max = 900.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Column(
            Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Text(stringResource(R.string.overlay_card_title), style = MaterialTheme.typography.headlineMedium, color = White, textAlign = TextAlign.Center)
            Text(stringResource(R.string.overlay_card_body), style = MaterialTheme.typography.bodyLarge, color = MutedOnDark, textAlign = TextAlign.Center)
        }
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            ControlButton(text = stringResource(R.string.overlay_open), onClick = onOpen, filled = true, modifier = Modifier.focusRequester(first))
            ControlButton(text = stringResource(R.string.overlay_not_now), onClick = onNotNow)
        }
    }
}
