package com.quoterbackflip.nighttv

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import com.quoterbackflip.nighttv.ui.NightTvApp

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Abstürze mitschreiben und den Grund für das letzte App-Ende ins Sendeprotokoll holen
        com.quoterbackflip.nighttv.live.LiveCrashWatch.install(this)
        com.quoterbackflip.nighttv.live.LiveCrashWatch.reportLastExit(this)
        setContent {
            NightTvApp()
        }
    }
}
