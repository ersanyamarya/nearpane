package com.sanyamarya.nearpane

import android.os.Build
import android.os.Bundle
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.tv.material3.Button
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.sanyamarya.nearpane.airplay.Native
import com.sanyamarya.nearpane.airplay.Receiver
import com.sanyamarya.nearpane.airplay.ReceiverService
import com.sanyamarya.nearpane.airplay.Session
import com.sanyamarya.nearpane.ui.theme.NearpaneTheme

@OptIn(ExperimentalTvMaterial3Api::class)
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) installSplashScreen()
        setTheme(R.style.Theme_Nearpane)
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        ReceiverService.start(this)

        setContent {
            NearpaneTheme {
                val mirroring by Session.mirroring.collectAsState()
                val running by Session.running.collectAsState()
                val ip by Session.ip.collectAsState()
                var startOnBoot by remember { mutableStateOf(Prefs.startOnBoot(this)) }

                Box(Modifier.fillMaxSize()) {
                    AndroidView(
                        modifier = Modifier.fillMaxSize(),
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
                        Column(
                            Modifier.fillMaxSize(),
                            verticalArrangement = Arrangement.Center,
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            Text(
                                if (running) "Waiting for Mac…" else "Starting…",
                                style = MaterialTheme.typography.displaySmall,
                            )
                            Text("${Receiver.NAME}  ·  ${ip ?: "no network"}", style = MaterialTheme.typography.titleMedium)
                            Button(
                                modifier = Modifier.padding(top = 32.dp),
                                onClick = {
                                    startOnBoot = !startOnBoot
                                    Prefs.setStartOnBoot(this@MainActivity, startOnBoot)
                                },
                            ) { Text("Start on boot: ${if (startOnBoot) "On" else "Off"}") }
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
