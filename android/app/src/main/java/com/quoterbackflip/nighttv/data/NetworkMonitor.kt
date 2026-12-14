package com.quoterbackflip.nighttv.data

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper

class NetworkMonitor(context: Context) {
    private val manager = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    private val mainHandler = Handler(Looper.getMainLooper())

    fun isOnline(): Boolean {
        val network = manager.activeNetwork ?: return false
        val capabilities = manager.getNetworkCapabilities(network) ?: return false
        return capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
            capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
    }

    fun observeOnline(onChanged: (Boolean) -> Unit): () -> Unit {
        fun dispatch(online: Boolean) {
            if (Looper.myLooper() == Looper.getMainLooper()) {
                onChanged(online)
            } else {
                mainHandler.post { onChanged(online) }
            }
        }

        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                dispatch(isOnline())
            }

            override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
                val online = networkCapabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                    networkCapabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
                dispatch(online)
            }

            override fun onLost(network: Network) {
                dispatch(isOnline())
            }
        }

        return runCatching<() -> Unit> {
            manager.registerDefaultNetworkCallback(callback)
            dispatch(isOnline())
            val unsubscribe: () -> Unit = { runCatching { manager.unregisterNetworkCallback(callback) } }
            unsubscribe
        }.getOrElse {
            dispatch(isOnline())
            val noop: () -> Unit = {}
            noop
        }
    }
}

