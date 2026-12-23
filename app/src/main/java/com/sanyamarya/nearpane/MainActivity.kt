package com.sanyamarya.nearpane

import android.Manifest
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.WindowCompat
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.sanyamarya.nearpane.airplay.Native
import com.sanyamarya.nearpane.airplay.ReceiverService
import com.sanyamarya.nearpane.airplay.ReceiverState
import com.sanyamarya.nearpane.airplay.Session
import com.sanyamarya.nearpane.ui.ReceiverScreen
import com.sanyamarya.nearpane.ui.theme.Ink
import com.sanyamarya.nearpane.ui.theme.NearpaneTheme
import com.sanyamarya.nearpane.ui.theme.White

@OptIn(ExperimentalTvMaterial3Api::class)
class MainActivity : ComponentActivity() {
    /** "Display over other apps"; re-read in onResume because the user returns from the settings screen. */
    private var overlayGranted by mutableStateOf(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) installSplashScreen()
        setTheme(R.style.Theme_Nearpane)
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        askForNotificationsOnce()

        setContent {
            NearpaneTheme {
                val facts by Session.facts.collectAsState()
                val state = remember(facts) { facts.state() }
                val showingVideo = state is ReceiverState.Mirroring || state is ReceiverState.Stalled

                LaunchedEffect(showingVideo) {
                    // Landscape only while mirroring; the screen stays on only while there is video to watch,
                    // so the TV's screensaver can run the rest of the time.
                    requestedOrientation = if (showingVideo) {
                        ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                    } else {
                        ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                    }
                    if (showingVideo) {
                        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    } else {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    }
                }
                // Back ends the session on the receiver, so audio never keeps playing with no picture.
                BackHandler(enabled = showingVideo) { ReceiverService.restart(this@MainActivity) }

                var startOnBoot by remember { mutableStateOf(Prefs.startOnBoot(this)) }
                // "Display over other apps": re-read when we come back from the settings screen.
                var videoFill by remember { mutableStateOf(Prefs.videoFill(this)) }
                var lowLatency by remember { mutableStateOf(Prefs.lowLatency(this)) }
                var promptSeen by remember { mutableStateOf(Prefs.overlayPromptSeen(this)) }
                val canAsk = remember(overlayGranted) { OverlayAccess.canAsk(this@MainActivity) }
                val openOverlaySettings = {
                    Prefs.setOverlayPromptSeen(this@MainActivity)
                    promptSeen = true
                    OverlayAccess.settingsIntent(this@MainActivity)?.let { runCatching { startActivity(it) } }
                    Unit
                }
                val deviceName = facts.name.ifEmpty { Prefs.deviceName(this) }

                BoxWithConstraints(Modifier.fillMaxSize().background(Ink).clipToBounds(), contentAlignment = Alignment.Center) {
                    // Fit letterboxes the whole picture; Fill scales it to cover the screen and crops the overflow.
                    val aspect = if (facts.width > 0 && facts.height > 0) facts.width.toFloat() / facts.height else 0f
                    val videoModifier = when {
                        !showingVideo || aspect == 0f -> Modifier.fillMaxSize()
                        !videoFill -> Modifier.aspectRatio(aspect)
                        maxWidth / maxHeight > aspect -> Modifier.requiredSize(maxWidth, maxWidth / aspect)
                        else -> Modifier.requiredSize(maxHeight * aspect, maxHeight)
                    }
                    AndroidView(
                        modifier = videoModifier,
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
                    if (state is ReceiverState.Stalled) {
                        Box(Modifier.fillMaxSize().background(Ink.copy(alpha = 0.6f)), contentAlignment = Alignment.Center) {
                            Text(
                                stringResource(R.string.status_reconnecting),
                                Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                                style = MaterialTheme.typography.displayMedium,
                                color = White,
                            )
                        }
                    }
                    if (!showingVideo) {
                        ReceiverScreen(
                            state = state,
                            ip = facts.ip,
                            deviceName = deviceName,
                            startOnBoot = startOnBoot,
                            lowLatency = lowLatency,
                            onToggleLowLatency = {
                                lowLatency = !lowLatency
                                Prefs.setLowLatency(this@MainActivity, lowLatency)
                                Native.setLowLatency(lowLatency)
                            },
                            videoFill = videoFill,
                            onToggleVideoFill = {
                                videoFill = !videoFill
                                Prefs.setVideoFill(this@MainActivity, videoFill)
                            },
                            onToggleBoot = {
                                startOnBoot = !startOnBoot
                                Prefs.setStartOnBoot(this@MainActivity, startOnBoot)
                            },
                            onSaveName = { typed ->
                                Prefs.setDeviceName(this@MainActivity, typed)
                                ReceiverService.restart(this@MainActivity)
                                Prefs.deviceName(this@MainActivity)
                            },
                            onStart = { ReceiverService.start(this@MainActivity) },
                            onRetry = { ReceiverService.restart(this@MainActivity) },
                            overlayPrompt = canAsk && !promptSeen,
                            overlayHint = !overlayGranted && (!canAsk || promptSeen),
                            overlayRow = canAsk && promptSeen,
                            onOverlayOpen = openOverlaySettings,
                            onOverlayDismiss = {
                                Prefs.setOverlayPromptSeen(this@MainActivity)
                                promptSeen = true
                            },
                            onQuit = {
                                ReceiverService.quit(this@MainActivity)
                                finishAndRemoveTask()
                            },
                        )
                    }
                }
            }
        }
    }

    /** Phones and tablets only, once, and never blocking: the foreground notification shows either way. */
    private fun askForNotificationsOnce() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        if (packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK) || Prefs.notificationsAsked(this)) return
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
        Prefs.setNotificationsAsked(this)
        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 0)
    }

    override fun onResume() {
        super.onResume()
        ReceiverService.start(this) // here, not in onCreate: it may have been stopped since
        overlayGranted = OverlayAccess.granted(this)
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
