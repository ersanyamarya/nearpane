package com.sanyamarya.nearpane

import android.os.Bundle
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.sanyamarya.nearpane.airplay.Native
import com.sanyamarya.nearpane.airplay.Receiver
import com.sanyamarya.nearpane.ui.theme.NearpaneTheme

class MainActivity : ComponentActivity() {
    private lateinit var receiver: Receiver

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        receiver = Receiver(applicationContext)
        val started = receiver.start()
        val ip = Receiver.localIp()

        setContent {
            NearpaneTheme {
                val mirroring by receiver.mirroring.collectAsState()
                Box(Modifier.fillMaxSize()) {
                    AndroidView(
                        modifier = Modifier.fillMaxSize(),
                        factory = { context ->
                            SurfaceView(context).apply {
                                holder.addCallback(object : SurfaceHolder.Callback {
                                    override fun surfaceCreated(h: SurfaceHolder) = Native.setSurface(h.surface)
                                    override fun surfaceChanged(h: SurfaceHolder, f: Int, w: Int, ht: Int) = Unit
                                    override fun surfaceDestroyed(h: SurfaceHolder) = Native.setSurface(null)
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
                                if (started) "Waiting for Mac…" else "Could not start receiver",
                                style = MaterialTheme.typography.displaySmall,
                            )
                            Text("${receiver.name}  ·  ${ip ?: "no network"}", style = MaterialTheme.typography.titleMedium)
                        }
                    }
                }
            }
        }
    }

    override fun onDestroy() {
        receiver.stop()
        super.onDestroy()
    }
}
