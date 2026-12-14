package com.quoterbackflip.nighttv.live

import android.content.Context
import android.os.Handler
import android.os.Looper
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** Einstellungen für das Mitlesen des Chats (keine Zugangsdaten nötig – nur Kanalnamen). */
data class ChatSettings(
    val pollEnabled: Boolean = true,
    /** Begrüßungs-Bot: neuen Zuschauer höchstens alle 5 Minuten im Bild willkommen heißen. */
    val greetEnabled: Boolean = true,
    val twitchChannel: String = "",
    /** Kick-Kanalname (z. B. „meinkanal“) oder direkt die Chatroom-ID (nur Ziffern). */
    val kickChannel: String = "",
    /** Nachtmodus: Wünsche werden angenommen, aber als „kommt morgen“ angekündigt. */
    val nightMode: Boolean = true,
    val nightStartHour: Int = 0,
    val nightEndHour: Int = 8,
    /** Auto-Freigabe sicherer Quellen ohne Prüfung – nur für Kick. */
    val autoApproveKick: Boolean = false
) {
    fun isNight(hour: Int): Boolean = nightMode && if (nightStartHour <= nightEndHour) hour in nightStartHour until nightEndHour
        else hour >= nightStartHour || hour < nightEndHour
}

class ChatSettingsStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("chat_prefs", Context.MODE_PRIVATE)

    fun load() = ChatSettings(
        pollEnabled = prefs.getBoolean("pollEnabled", true),
        greetEnabled = prefs.getBoolean("greetEnabled", true),
        twitchChannel = prefs.getString("twitchChannel", "").orEmpty(),
        kickChannel = prefs.getString("kickChannel", "").orEmpty(),
        nightMode = prefs.getBoolean("nightMode", true),
        nightStartHour = prefs.getInt("nightStartHour", 0).coerceIn(0, 23),
        nightEndHour = prefs.getInt("nightEndHour", 8).coerceIn(0, 23),
        autoApproveKick = prefs.getBoolean("autoApproveKick", false)
    )

    fun save(settings: ChatSettings) {
        prefs.edit()
            .putBoolean("pollEnabled", settings.pollEnabled)
            .putBoolean("greetEnabled", settings.greetEnabled)
            .putString("twitchChannel", normalizeChannel(settings.twitchChannel))
            .putString("kickChannel", normalizeChannel(settings.kickChannel))
            .putBoolean("nightMode", settings.nightMode)
            .putInt("nightStartHour", settings.nightStartHour.coerceIn(0, 23))
            .putInt("nightEndHour", settings.nightEndHour.coerceIn(0, 23))
            .putBoolean("autoApproveKick", settings.autoApproveKick)
            .apply()
    }

    companion object {
        /** Akzeptiert auch „https://twitch.tv/name“, „kick.com/name“ oder „#name“. */
        fun normalizeChannel(raw: String): String =
            raw.trim().substringAfterLast('/').removePrefix("#").removePrefix("@").lowercase()
                .filter { it.isLetterOrDigit() || it == '_' || it == '-' }.take(40)
    }
}

/**
 * Liest den Chat von Twitch (anonymes IRC über WebSocket) und Kick (öffentlicher Pusher-Kanal) mit.
 * Es wird nichts in den Chat geschrieben. Nachrichten kommen auf dem Main-Thread an.
 */
class ChatBridge(
    private val onMessage: (platform: String, user: String, text: String) -> Unit,
    private val onStatus: (String) -> Unit
) {
    private val main = Handler(Looper.getMainLooper())
    private val client = OkHttpClient.Builder()
        .pingInterval(30, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .build()
    // Kick (Pusher) antwortet nicht auf WebSocket-Pings – darum ein eigener Client ohne Ping
    // und stattdessen Pusher-eigene Pings („pusher:ping“) plus Wächter.
    private val kickClient = OkHttpClient.Builder()
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .build()
    private var kickLastMessageAt = 0L
    private var twitch: WebSocket? = null
    private var kick: WebSocket? = null
    private var running = false
    private var generation = 0
    private var settings = ChatSettings()

    fun start(chat: ChatSettings) {
        stop()
        running = true
        generation += 1
        settings = chat
        if (chat.twitchChannel.isNotBlank()) connectTwitch(chat.twitchChannel)
        if (chat.kickChannel.isNotBlank()) connectKick(chat.kickChannel)
        if (chat.twitchChannel.isBlank() && chat.kickChannel.isBlank()) status("Chat: kein Kanal eingetragen – Abstimmung nur im Bild sichtbar.")
    }

    fun stop() {
        running = false
        main.removeCallbacksAndMessages(null)
        twitch?.close(1000, null); twitch = null
        kick?.close(1000, null); kick = null
    }

    // ---- Twitch ------------------------------------------------------------------
    private fun connectTwitch(channel: String) {
        val request = Request.Builder().url("wss://irc-ws.chat.twitch.tv:443").build()
        twitch = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.send("PASS SCHMOOPIIE")
                webSocket.send("NICK justinfan${(10000..99999).random()}")
                webSocket.send("JOIN #$channel")
                status("Twitch-Chat: verbunden mit #$channel")
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                text.split("\r\n").filter(String::isNotBlank).forEach { line ->
                    if (line.startsWith("PING")) { webSocket.send(line.replaceFirst("PING", "PONG")); return@forEach }
                    parseTwitch(line)?.let { (user, msg) -> deliver("twitch", user, msg) }
                }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                status("Twitch-Chat getrennt (${t.message ?: "Fehler"}) – neuer Versuch in 15 s")
                retry { if (settings.twitchChannel.isNotBlank()) connectTwitch(settings.twitchChannel) }
            }
        })
    }

    // ---- Kick --------------------------------------------------------------------
    private fun connectKick(channel: String) {
        if (channel.all(Char::isDigit)) { openKick(channel); return }
        // Kanalname → Chatroom-ID. Kick blockiert das manchmal (Cloudflare); dann hilft die Ziffern-ID.
        val token = generation
        Thread {
            val id = runCatching {
                val request = Request.Builder()
                    .url("https://kick.com/api/v2/channels/$channel")
                    .header("Accept", "application/json")
                    .header("User-Agent", "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36")
                    .build()
                client.newCall(request).execute().use { response ->
                    check(response.isSuccessful) { "HTTP ${response.code}" }
                    JSONObject(response.body?.string().orEmpty()).optJSONObject("chatroom")?.optLong("id")?.takeIf { it > 0 }?.toString()
                }
            }
            main.post {
                if (!running || token != generation) return@post
                val chatroomId = id.getOrNull()
                if (chatroomId != null) openKick(chatroomId)
                else status("Kick-Chat: Chatroom-ID zu „$channel“ nicht abrufbar (${id.exceptionOrNull()?.message ?: "keine ID"}). Trag die Chatroom-ID als Zahl ein.")
            }
        }.start()
    }

    private fun openKick(chatroomId: String) {
        val request = Request.Builder()
            .url(KICK_PUSHER_URL)
            .header("Origin", "https://kick.com")
            .header("User-Agent", "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36")
            .build()
        val token = generation
        kickLastMessageAt = System.currentTimeMillis()
        kick = kickClient.newWebSocket(request, object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) {
                kickLastMessageAt = System.currentTimeMillis()
                val envelope = runCatching { JSONObject(text) }.getOrNull() ?: return
                when (envelope.optString("event")) {
                    "pusher:error" -> status("Kick-Chat meldet Fehler: ${envelope.optString("data").take(120)}")
                    "pusher:connection_established" -> {
                        status("Kick-Chat: Verbindung steht, abonniere Chatroom $chatroomId …")
                        val sub = JSONObject().put("event", "pusher:subscribe")
                            .put("data", JSONObject().put("auth", "").put("channel", "chatrooms.$chatroomId.v2"))
                        webSocket.send(sub.toString())
                    }
                    "pusher_internal:subscription_succeeded" -> status("Kick-Chat: verbunden (Chatroom $chatroomId)")
                    "pusher:ping" -> webSocket.send("{\"event\":\"pusher:pong\",\"data\":{}}")
                    "App\\Events\\ChatMessageEvent" -> {
                        val data = runCatching { JSONObject(envelope.optString("data")) }.getOrNull() ?: return
                        val user = data.optJSONObject("sender")?.optString("username").orEmpty()
                        deliver("kick", user, data.optString("content"))
                    }
                }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                if (webSocket != kick) return
                status("Kick-Chat getrennt (${t.message ?: "Fehler"}) – neuer Versuch in 15 s")
                retry { openKick(chatroomId) }
            }
        })
        scheduleKickKeepAlive(chatroomId, token)
    }

    /** Alle 60 s ein Pusher-Ping; kommt 150 s lang gar nichts zurück, neu verbinden. */
    private fun scheduleKickKeepAlive(chatroomId: String, token: Int) {
        main.postDelayed({
            if (!running || token != generation) return@postDelayed
            val socket = kick ?: return@postDelayed
            if (System.currentTimeMillis() - kickLastMessageAt > 150_000) {
                status("Kick-Chat: keine Antwort mehr – verbinde neu")
                socket.cancel()
                kick = null
                openKick(chatroomId)
                return@postDelayed
            }
            socket.send("{\"event\":\"pusher:ping\",\"data\":{}}")
            scheduleKickKeepAlive(chatroomId, token)
        }, 60_000)
    }

    private fun deliver(platform: String, user: String, text: String) {
        if (user.isBlank() || text.isBlank()) return
        main.post { if (running) onMessage(platform, user, text.take(200)) }
    }

    private fun status(text: String) = main.post { if (running) onStatus(text) }

    private fun retry(block: () -> Unit) = main.postDelayed({ if (running) block() }, 15_000)

    companion object {
        /** Öffentlicher Pusher-Schlüssel, den kick.com selbst im Browser verwendet. */
        private const val KICK_PUSHER_URL =
            "wss://ws-us2.pusher.com/app/32cbd69e4b950bf97679?protocol=7&client=js&version=8.4.0&flash=false"

        /** „:name!name@name.tmi.twitch.tv PRIVMSG #kanal :text“ → (name, text) */
        fun parseTwitch(line: String): Pair<String, String>? {
            val raw = if (line.startsWith("@")) line.substringAfter(' ') else line
            if (!raw.startsWith(":")) return null
            val parts = raw.split(' ', limit = 4)
            if (parts.size < 4 || parts[1] != "PRIVMSG") return null
            val user = parts[0].removePrefix(":").substringBefore('!')
            val text = parts[3].removePrefix(":")
            return if (user.isBlank()) null else user to text
        }
    }
}
