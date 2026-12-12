package com.sanyamarya.nearpane

import android.content.pm.ActivityInfo
import android.os.Build
import android.os.Bundle
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.WindowCompat
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.sanyamarya.nearpane.airplay.Native
import com.sanyamarya.nearpane.airplay.ReceiverService
import com.sanyamarya.nearpane.airplay.Session
import com.sanyamarya.nearpane.ui.NearpaneLogo
import com.sanyamarya.nearpane.ui.theme.Ink
import com.sanyamarya.nearpane.ui.theme.Mint
import com.sanyamarya.nearpane.ui.theme.MutedOnDark
import com.sanyamarya.nearpane.ui.theme.NearpaneTheme
import com.sanyamarya.nearpane.ui.theme.White
import com.sanyamarya.nearpane.ui.theme.Yellow

@OptIn(ExperimentalTvMaterial3Api::class)
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) installSplashScreen()
        setTheme(R.style.Theme_Nearpane)
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        ReceiverService.start(this)

        setContent {
            NearpaneTheme {
                val mirroring by Session.mirroring.collectAsState()
                LaunchedEffect(mirroring) {
                    this@MainActivity.requestedOrientation = if (mirroring) {
                        ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                    } else {
                        ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                    }
                }
                val running by Session.running.collectAsState()
                val ip by Session.ip.collectAsState()
                var startOnBoot by remember { mutableStateOf(Prefs.startOnBoot(this)) }
                var name by remember { mutableStateOf(Prefs.deviceName(this)) }
                var editingName by remember { mutableStateOf(false) }
                val nameFocus = remember { FocusRequester() }
                val primaryFocus = remember { FocusRequester() }
                val startError by Session.startError.collectAsState()

                // Back drops an unfinished edit instead of leaving the app.
                BackHandler(enabled = editingName) {
                    name = Prefs.deviceName(this@MainActivity)
                    editingName = false
                }
                // D-pad users land on the main control, and return to it after an edit.
                LaunchedEffect(editingName, mirroring) {
                    if (!editingName && !mirroring) runCatching { primaryFocus.requestFocus() }
                }

                fun saveName() {
                    Prefs.setDeviceName(this, name)
                    name = Prefs.deviceName(this)
                    editingName = false
                    ReceiverService.restart(this)
                }

                val videoSize by Session.videoSize.collectAsState()
                Box(Modifier.fillMaxSize().background(Ink), contentAlignment = Alignment.Center) {
                    AndroidView(
                        modifier = if (videoSize.first > 0 && videoSize.second > 0) {
                            Modifier.aspectRatio(videoSize.first.toFloat() / videoSize.second)
                        } else {
                            Modifier.fillMaxSize()
                        },
                        factory = { context ->
                            SurfaceView(context).apply {
                                holder.addCallback(object : SurfaceHolder.Callback {
                                    override fun surfaceCreated(h: SurfaceHolder) = Native.display(h.surface)
                                    override fun surfaceChanged(h: SurfaceHolder, f: Int, w: Int, ht: Int) = Unit
                                    override fun surfaceDestroyed(h: SurfaceHolder) = Native.display(null)
                                })
                            }
                        },
                    )
                    if (!mirroring) {
                        BoxWithConstraints(Modifier.fillMaxSize()) {
                            val compact = maxWidth < 600.dp
                            val bigStyle = if (compact) MaterialTheme.typography.headlineMedium else MaterialTheme.typography.displayMedium
                            val controls: @Composable () -> Unit = {
                                if (editingName) {
                                    BasicTextField(
                                        value = name,
                                        onValueChange = { name = it.take(Prefs.MAX_NAME_LENGTH) },
                                        modifier = Modifier
                                            .width(480.dp)
                                            .height(72.dp)
                                            .border(2.dp, Yellow)
                                            .padding(horizontal = 24.dp)
                                            .focusRequester(nameFocus),
                                        textStyle = MaterialTheme.typography.titleLarge.copy(color = White),
                                        cursorBrush = SolidColor(Mint),
                                        singleLine = true,
                                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                                        keyboardActions = KeyboardActions(onDone = { saveName() }),
                                        decorationBox = { inner ->
                                            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.CenterStart) { inner() }
                                        },
                                    )
                                    LaunchedEffect(Unit) { nameFocus.requestFocus() }
                                } else {
                                    ControlButton(
                                        text = "Name: $name",
                                        modifier = Modifier.focusRequester(primaryFocus),
                                        onClick = { editingName = true },
                                        containerColor = Yellow,
                                        contentColor = Ink,
                                        focusedContainerColor = Yellow,
                                        focusedContentColor = Ink,
                                    )
                                }
                                if (!editingName) ControlButton(
                                    text = "Start on boot: ${if (startOnBoot) "On" else "Off"}",
                                    onClick = {
                                        startOnBoot = !startOnBoot
                                        Prefs.setStartOnBoot(this@MainActivity, startOnBoot)
                                    },
                                    containerColor = Color.Transparent,
                                    contentColor = White,
                                    focusedContainerColor = Mint,
                                    focusedContentColor = Ink,
                                )
                            }
                            Column(
                                Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing).padding(if (compact) 24.dp else 48.dp),
                                verticalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                    NearpaneLogo(size = 64.dp)
                                    Spacer(Modifier.width(16.dp))
                                    Text("nearpane", style = MaterialTheme.typography.titleLarge, color = White)
                                    if (!compact) {
                                        Spacer(Modifier.width(48.dp))
                                        Text(
                                            "Your Mac, on any Android screen",
                                            Modifier.weight(1f),
                                            style = MaterialTheme.typography.bodyLarge,
                                            color = MutedOnDark,
                                        )
                                    }
                                }
                                Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                                    if (running) {
                                        Row {
                                            Text("Waiting for ", style = bigStyle, color = White)
                                            Text("Mac", style = bigStyle, color = Mint)
                                            Text("…", style = bigStyle, color = White)
                                        }
                                    } else if (startError != null) {
                                        Text("Couldn't start the receiver", style = bigStyle, color = White)
                                        Spacer(Modifier.height(16.dp))
                                        ControlButton(
                                            text = "Retry",
                                            onClick = { ReceiverService.restart(this@MainActivity) },
                                            containerColor = Mint,
                                            contentColor = Ink,
                                            focusedContainerColor = Mint,
                                            focusedContentColor = Ink,
                                        )
                                    } else {
                                        Text("Starting…", style = bigStyle, color = White)
                                    }
                                    Text(
                                        "$name  ·  ${ip ?: "no network"}",
                                        style = MaterialTheme.typography.titleMedium,
                                        color = MutedOnDark,
                                    )
                                }
                                if (compact) {
                                    Column(
                                        Modifier.fillMaxWidth(),
                                        verticalArrangement = Arrangement.spacedBy(16.dp),
                                        horizontalAlignment = Alignment.CenterHorizontally,
                                    ) { controls() }
                                } else {
                                    Row(
                                        Modifier.fillMaxWidth(),
                                        verticalAlignment = Alignment.Bottom,
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                    ) { controls() }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    override fun onStart() {
        super.onStart()
        Session.visible = true
    }

    override fun onStop() {
        Session.visible = false
        super.onStop()
    }
}

/**
 * A pill button that responds to both touch and D-pad. The TV Material Button ignored
 * touch on the phone, so this uses a plain clickable and draws the focus state itself.
 */
@Composable
private fun ControlButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    containerColor: Color,
    contentColor: Color,
    focusedContainerColor: Color,
    focusedContentColor: Color,
) {
    var focused by remember { mutableStateOf(false) }
    // Focus is always visible from across the room: a white ring and a slight scale-up,
    // on top of the colour change. The scale is static, so it needs no reduced-motion handling.
    val shape = RoundedCornerShape(50)
    Box(
        modifier
            .graphicsLayer { scaleX = if (focused) 1.05f else 1f; scaleY = scaleX }
            .onFocusChanged { focused = it.isFocused }
            .clip(shape)
            .background(if (focused) focusedContainerColor else containerColor)
            .border(3.dp, if (focused) White else Color.Transparent, shape)
            .clickable(onClick = onClick)
            .padding(horizontal = 32.dp, vertical = 16.dp),
    ) {
        Text(
            text,
            style = MaterialTheme.typography.labelLarge,
            color = if (focused) focusedContentColor else contentColor,
        )
    }
}
