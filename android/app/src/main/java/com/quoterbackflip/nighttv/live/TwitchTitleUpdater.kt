package com.quoterbackflip.nighttv.live

import android.content.Context
import android.os.Handler
import android.os.Looper
import okhttp3.FormBody
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** Twitch-Anmeldung für den Streamtitel. Öffentliche App (nur Client-ID, kein Secret); Tokens verschlüsselt. */
data class TwitchAuthSettings(
    val enabled: Boolean = false,
    val clientId: String = "",
    val accessToken: String = "",
    val refreshToken: String = "",
    val broadcasterId: String = "",
    val login: String = ""
) {
    val loggedIn: Boolean get() = refreshToken.isNotBlank() && broadcasterId.isNotBlank()
}

class TwitchAuthStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("twitch_auth", Context.MODE_PRIVATE)
    private val crypto = LiveSettingsStore(context)

    fun load() = TwitchAuthSettings(
        enabled = prefs.getBoolean("enabled", false),
        clientId = prefs.getString("clientId", "").orEmpty(),
        accessToken = prefs.getString("accessToken", null)?.let { crypto.decrypt(it) }.orEmpty(),
        refreshToken = prefs.getString("refreshToken", null)?.let { crypto.decrypt(it) }.orEmpty(),
        broadcasterId = prefs.getString("broadcasterId", "").orEmpty(),
        login = prefs.getString("login", "").orEmpty()
    )

    fun save(s: TwitchAuthSettings) {
        val e = prefs.edit()
            .putBoolean("enabled", s.enabled)
            .putString("clientId", s.clientId.trim())
            .putString("broadcasterId", s.broadcasterId)
            .putString("login", s.login)
        fun secret(key: String, value: String) { if (value.isBlank()) e.remove(key) else e.putString(key, crypto.encrypt(value)) }
        secret("accessToken", s.accessToken)
        secret("refreshToken", s.refreshToken)
        e.apply()
    }
}

/**
 * Setzt den Twitch-Streamtitel (Helix PATCH /channels, Scope channel:manage:broadcast).
 * Anmeldung per Device-Code: Die App zeigt einen Code, du bestätigst ihn auf twitch.tv/activate.
 * Titel höchstens alle 2 Minuten; der neueste Wunsch gewinnt.
 */
object TwitchTitleUpdater {
    private const val MIN_INTERVAL_MS = 2 * 60_000L
    private val main = Handler(Looper.getMainLooper())
    private val client = OkHttpClient.Builder().connectTimeout(20, TimeUnit.SECONDS).readTimeout(20, TimeUnit.SECONDS).build()
    private var lastSentAt = 0L
    private var pendingTitle: String? = null
    private var scheduled = false
    @Volatile private var loginGeneration = 0

    data class DeviceCode(val userCode: String, val verificationUri: String)

    /** Letztes Ergebnis (für die Anzeige im Live-Tab). */
    @Volatile var lastResult: String = ""
        private set

    /** Twitch-Kategorie passend zum Night-TV-Thema. */
    fun categoryFor(topic: String): String = when (ProgramPlanner.normalizeTopic(topic)) {
        "Weltraum", "Wissenschaft", "Technik & Maschinen", "Computer & Internet", "Medizin & Körper", "Wetter & Erde" -> "Science & Technology"
        "Tiere & Natur", "Meer & Ozean" -> "Animals, Aquariums, and Zoos"
        "Verkehr & Reisen", "Städte & Leben" -> "Travel & Outdoors"
        "Animation & Cartoon", "Kunst & Kultur" -> "Art"
        "Musik & Tanz" -> "Music"
        "Sport & Spiel" -> "Sports"
        "Essen & Trinken" -> "Food & Drink"
        else -> "Just Chatting"
    }

    /** Tags: nur Buchstaben/Ziffern, max. 25 Zeichen, max. 10 Stück. */
    fun tagsFor(topic: String): List<String> {
        val fromTopic = ProgramPlanner.normalizeTopic(topic).split(Regex("[^\\p{L}\\p{N}]+")).filter { it.length >= 2 }
        return (listOf("NightTV", "Deutsch", "247", "CreativeCommons") + fromTopic)
            .map { it.filter(Char::isLetterOrDigit).take(25) }
            .filter { it.isNotBlank() }
            .distinctBy { it.lowercase() }
            .take(10)
    }

    private val gameIds = mutableMapOf<String, String>()

    // ---- Anmeldung (Device-Code) -------------------------------------------------------
    /**
     * Startet die Anmeldung. onCode liefert den Code zum Eintippen/Bestätigen, done am Ende null (ok) oder einen Fehler.
     * Beide Rückrufe laufen auf dem Main-Thread.
     */
    fun startLogin(context: Context, onCode: (DeviceCode) -> Unit, done: (String?) -> Unit) {
        val app = context.applicationContext
        val store = TwitchAuthStore(app)
        val clientId = store.load().clientId
        val generation = ++loginGeneration
        Thread {
            val result = runCatching {
                val device = postForm("https://id.twitch.tv/oauth2/device", FormBody.Builder()
                    .add("client_id", clientId).add("scopes", "channel:manage:broadcast").build())
                val code = DeviceCode(device.getString("user_code"), device.getString("verification_uri"))
                main.post { onCode(code) }
                val interval = device.optLong("interval", 5).coerceAtLeast(2) * 1000
                val deadline = System.currentTimeMillis() + device.optLong("expires_in", 1800) * 1000
                var token: JSONObject? = null
                while (token == null && System.currentTimeMillis() < deadline && generation == loginGeneration) {
                    Thread.sleep(interval)
                    token = runCatching {
                        postForm("https://id.twitch.tv/oauth2/token", FormBody.Builder()
                            .add("client_id", clientId)
                            .add("scopes", "channel:manage:broadcast")
                            .add("device_code", device.getString("device_code"))
                            .add("grant_type", "urn:ietf:params:oauth:grant-type:device_code").build())
                    }.getOrNull() // „authorization_pending“ kommt als Fehler zurück → weiter warten
                }
                checkNotNull(token) { "Code abgelaufen oder abgebrochen – bitte neu anmelden." }
                val access = token.getString("access_token")
                val user = getJson("https://api.twitch.tv/helix/users", clientId, access).getJSONArray("data").getJSONObject(0)
                store.save(store.load().copy(
                    accessToken = access,
                    refreshToken = token.optString("refresh_token"),
                    broadcasterId = user.getString("id"),
                    login = user.optString("login")
                ))
            }
            main.post { done(result.exceptionOrNull()?.message) }
        }.start()
    }

    fun cancelLogin() { loginGeneration++ }

    fun logout(context: Context) {
        val store = TwitchAuthStore(context)
        store.save(store.load().copy(accessToken = "", refreshToken = "", broadcasterId = "", login = ""))
    }

    // ---- Titel setzen --------------------------------------------------------------
    private var pendingTopic: String = ""

    fun request(context: Context, title: String, topic: String = "", log: (String) -> Unit) {
        val app = context.applicationContext
        pendingTitle = title
        pendingTopic = topic
        if (scheduled) return
        val wait = (lastSentAt + MIN_INTERVAL_MS - System.currentTimeMillis()).coerceAtLeast(0)
        scheduled = true
        main.postDelayed({
            scheduled = false
            val next = pendingTitle ?: return@postDelayed
            val topic = pendingTopic
            pendingTitle = null
            lastSentAt = System.currentTimeMillis()
            sendNow(app, next, topic, log)
        }, wait)
    }

    /** Sofort senden (auch für den Test-Knopf). log läuft auf dem Main-Thread. */
    fun sendNow(context: Context, title: String, topic: String, log: (String) -> Unit) {
        val app = context.applicationContext
        Thread {
            val result = runCatching { send(app, title, topic) }
            val line = result.fold(
                { extra -> "Twitch-Titel gesetzt: $title$extra" },
                { "Twitch-Titel nicht gesetzt: ${it.message}" }
            )
            lastResult = line
            main.post { log(line) }
        }.start()
    }

    /** Setzt Titel, Kategorie und Tags. Kategorie/Tags sind Zusatz – scheitern sie, bleibt der Titel. */
    private fun send(context: Context, title: String, topic: String, retried: Boolean = false): String {
        val store = TwitchAuthStore(context)
        val s = store.load()
        check(s.clientId.isNotBlank()) { "keine Twitch Client-ID eingetragen" }
        check(s.loggedIn) { "nicht bei Twitch angemeldet" }
        val body = JSONObject().put("title", title.take(140))
        var extra = ""
        if (topic.isNotBlank()) {
            val category = categoryFor(topic)
            runCatching { gameId(s, category) }.getOrNull()?.let { body.put("game_id", it); extra += " · Kategorie: $category" }
            body.put("tags", org.json.JSONArray(tagsFor(topic)))
            extra += " · Tags: ${tagsFor(topic).joinToString(", ")}"
        }
        val request = Request.Builder()
            .url("https://api.twitch.tv/helix/channels?broadcaster_id=${s.broadcasterId}")
            .header("Client-Id", s.clientId)
            .header("Authorization", "Bearer ${s.accessToken}")
            .patch(body.toString().toRequestBody("application/json".toMediaTypeOrNull()))
            .build()
        client.newCall(request).execute().use { response ->
            if (response.code == 401 && !retried) {
                refresh(store, s)
                return send(context, title, topic, retried = true)
            }
            check(response.isSuccessful) { "HTTP ${response.code} ${response.body?.string().orEmpty().take(160)}" }
        }
        return extra
    }

    /** Kategorie-Name → Twitch game_id (zwischengespeichert). */
    private fun gameId(s: TwitchAuthSettings, name: String): String? {
        gameIds[name]?.let { return it }
        val url = "https://api.twitch.tv/helix/games?name=" + java.net.URLEncoder.encode(name, "UTF-8")
        val id = getJson(url, s.clientId, s.accessToken).optJSONArray("data")?.optJSONObject(0)?.optString("id")?.takeIf { it.isNotBlank() }
        if (id != null) gameIds[name] = id
        return id
    }

    /** Öffentliche Apps erneuern ohne Secret; Twitch gibt dabei ein neues Refresh-Token aus. */
    private fun refresh(store: TwitchAuthStore, s: TwitchAuthSettings) {
        val token = postForm("https://id.twitch.tv/oauth2/token", FormBody.Builder()
            .add("client_id", s.clientId)
            .add("grant_type", "refresh_token")
            .add("refresh_token", s.refreshToken).build())
        store.save(s.copy(accessToken = token.getString("access_token"), refreshToken = token.optString("refresh_token").ifBlank { s.refreshToken }))
    }

    private fun postForm(url: String, body: FormBody): JSONObject {
        client.newCall(Request.Builder().url(url).post(body).build()).execute().use { response ->
            val text = response.body?.string().orEmpty()
            check(response.isSuccessful) { "HTTP ${response.code} ${text.take(120)}" }
            return JSONObject(text)
        }
    }

    private fun getJson(url: String, clientId: String, token: String): JSONObject {
        val request = Request.Builder().url(url).header("Client-Id", clientId).header("Authorization", "Bearer $token").build()
        client.newCall(request).execute().use { response ->
            val text = response.body?.string().orEmpty()
            check(response.isSuccessful) { "HTTP ${response.code} ${text.take(120)}" }
            return JSONObject(text)
        }
    }
}
