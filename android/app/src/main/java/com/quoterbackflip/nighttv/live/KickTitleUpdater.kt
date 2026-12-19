package com.quoterbackflip.nighttv.live

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Base64
import okhttp3.FormBody
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.TimeUnit

/** Einstellungen für den automatischen Kick-Streamtitel. Tokens liegen verschlüsselt (Android Keystore). */
data class KickAuthSettings(
    val enabled: Boolean = false,
    val clientId: String = "",
    val clientSecret: String = "",
    val template: String = KickTitleUpdater.DEFAULT_TEMPLATE,
    val accessToken: String = "",
    val refreshToken: String = "",
    val expiresAtMs: Long = 0L
) {
    val loggedIn: Boolean get() = refreshToken.isNotBlank() || accessToken.isNotBlank()
    val configured: Boolean get() = clientId.isNotBlank() && clientSecret.isNotBlank()
}

class KickAuthStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("kick_auth", Context.MODE_PRIVATE)
    private val crypto = LiveSettingsStore(context)

    fun load() = KickAuthSettings(
        enabled = prefs.getBoolean("enabled", false),
        clientId = prefs.getString("clientId", "").orEmpty(),
        clientSecret = prefs.getString("clientSecret", null)?.let { crypto.decrypt(it) }.orEmpty(),
        template = prefs.getString("template", KickTitleUpdater.DEFAULT_TEMPLATE).orEmpty().ifBlank { KickTitleUpdater.DEFAULT_TEMPLATE }
            .let { if (it == KickTitleUpdater.OLD_DEFAULT_TEMPLATE) KickTitleUpdater.DEFAULT_TEMPLATE else it },
        accessToken = prefs.getString("accessToken", null)?.let { crypto.decrypt(it) }.orEmpty(),
        refreshToken = prefs.getString("refreshToken", null)?.let { crypto.decrypt(it) }.orEmpty(),
        expiresAtMs = prefs.getLong("expiresAtMs", 0L)
    )

    fun save(s: KickAuthSettings) {
        val e = prefs.edit()
            .putBoolean("enabled", s.enabled)
            .putString("clientId", s.clientId.trim())
            .putString("template", s.template)
            .putLong("expiresAtMs", s.expiresAtMs)
        fun secret(key: String, value: String) { if (value.isBlank()) e.remove(key) else e.putString(key, crypto.encrypt(value)) }
        secret("clientSecret", s.clientSecret.trim())
        secret("accessToken", s.accessToken)
        secret("refreshToken", s.refreshToken)
        e.apply()
    }

    /** PKCE-Werte zwischen Login-Start und Rückkehr merken. */
    fun savePending(verifier: String, state: String) = prefs.edit().putString("pkceVerifier", verifier).putString("pkceState", state).apply()
    fun pendingVerifier(state: String): String? = prefs.getString("pkceVerifier", null)?.takeIf { prefs.getString("pkceState", null) == state }
}

/**
 * Setzt den Kick-Streamtitel über die offizielle Kick-API (api.kick.com/public/v1/channels, Scope channel:write).
 * Anmeldung: OAuth 2.1 mit PKCE über id.kick.com; die Weiterleitung wird in der App abgefangen.
 * Titel werden höchstens alle 2 Minuten geändert; der jeweils neueste Wunsch gewinnt.
 */
object KickTitleUpdater {
    const val REDIRECT_URI = "http://localhost/nighttv-callback"
    const val DEFAULT_TEMPLATE = "Bubble Breaker 24/7 · Jetzt: {thema} · Chat: !wunsch Thema · !skip · 1/2/3 wählt das nächste Thema"
    /** Frühere Standard-Vorlage: wer sie nie geändert hat, bekommt automatisch die neue (mit Befehlen). */
    const val OLD_DEFAULT_TEMPLATE = "Night-TV 24/7 · Jetzt: {thema}"
    private const val MIN_INTERVAL_MS = 2 * 60_000L

    private val main = Handler(Looper.getMainLooper())
    private val client = OkHttpClient.Builder().connectTimeout(20, TimeUnit.SECONDS).readTimeout(20, TimeUnit.SECONDS).build()
    private var lastSentAt = 0L
    private var pendingTitle: String? = null
    private var scheduled = false

    fun render(template: String, topic: String, title: String): String =
        template.replace("{thema}", topic).replace("{titel}", title).replace(Regex("\\s+"), " ").trim().take(140)

    // ---- Anmeldung -------------------------------------------------------------------
    fun buildLoginUrl(context: Context, clientId: String): String {
        val random = SecureRandom()
        val verifier = ByteArray(48).also(random::nextBytes).let { b64url(it) }
        val state = ByteArray(16).also(random::nextBytes).let { b64url(it) }
        val challenge = b64url(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII)))
        KickAuthStore(context).savePending(verifier, state)
        return Uri.parse("https://id.kick.com/oauth/authorize").buildUpon()
            .appendQueryParameter("response_type", "code")
            .appendQueryParameter("client_id", clientId.trim())
            .appendQueryParameter("redirect_uri", REDIRECT_URI)
            .appendQueryParameter("scope", "channel:read channel:write")
            .appendQueryParameter("state", state)
            .appendQueryParameter("code_challenge", challenge)
            .appendQueryParameter("code_challenge_method", "S256")
            .build().toString()
    }

    /** Wird mit der abgefangenen Weiterleitungs-URL aufgerufen. Ergebnis (null = ok, sonst Fehlertext) kommt auf dem Main-Thread. */
    fun finishLogin(context: Context, redirectUrl: String, done: (String?) -> Unit) {
        val uri = Uri.parse(redirectUrl)
        uri.getQueryParameter("error")?.let { done("Kick: ${uri.getQueryParameter("error_description") ?: it}"); return }
        val code = uri.getQueryParameter("code") ?: run { done("Kein Code von Kick erhalten."); return }
        val store = KickAuthStore(context)
        val verifier = store.pendingVerifier(uri.getQueryParameter("state").orEmpty()) ?: run { done("Anmeldung abgelaufen – bitte noch einmal."); return }
        val settings = store.load()
        Thread {
            val result = runCatching {
                val body = FormBody.Builder()
                    .add("grant_type", "authorization_code")
                    .add("client_id", settings.clientId)
                    .add("client_secret", settings.clientSecret)
                    .add("redirect_uri", REDIRECT_URI)
                    .add("code_verifier", verifier)
                    .add("code", code)
                    .build()
                tokenRequest(body)
            }
            main.post {
                result.onSuccess { (access, refresh, expiresIn) ->
                    store.save(store.load().copy(accessToken = access, refreshToken = refresh, expiresAtMs = System.currentTimeMillis() + expiresIn * 1000))
                    done(null)
                }.onFailure { done("Token-Abruf fehlgeschlagen: ${it.message}") }
            }
        }.start()
    }

    fun logout(context: Context) {
        val store = KickAuthStore(context)
        store.save(store.load().copy(accessToken = "", refreshToken = "", expiresAtMs = 0))
    }

    // ---- Titel setzen --------------------------------------------------------------
    /** Titel anfordern; wird gebündelt und höchstens alle 2 Minuten gesendet. log läuft auf dem Main-Thread. */
    fun request(context: Context, title: String, log: (String) -> Unit) {
        val app = context.applicationContext
        pendingTitle = title
        if (scheduled) return
        val wait = (lastSentAt + MIN_INTERVAL_MS - System.currentTimeMillis()).coerceAtLeast(0)
        scheduled = true
        main.postDelayed({
            scheduled = false
            val next = pendingTitle ?: return@postDelayed
            pendingTitle = null
            lastSentAt = System.currentTimeMillis()
            Thread {
                val error = runCatching { send(app, next) }.exceptionOrNull()
                main.post { log(if (error == null) "Kick-Titel gesetzt: $next" else "Kick-Titel nicht gesetzt: ${error.message}") }
            }.start()
        }, wait)
    }

    private fun send(context: Context, title: String) {
        val token = validAccessToken(context)
        val request = Request.Builder()
            .url("https://api.kick.com/public/v1/channels")
            .header("Authorization", "Bearer $token")
            .header("Accept", "application/json")
            .patch(JSONObject().put("stream_title", title).toString().toRequestBody("application/json".toMediaTypeOrNull()))
            .build()
        client.newCall(request).execute().use { response ->
            check(response.isSuccessful) { "HTTP ${response.code} ${response.body?.string().orEmpty().take(120)}" }
        }
    }

    private fun validAccessToken(context: Context): String {
        val store = KickAuthStore(context)
        val s = store.load()
        check(s.loggedIn) { "nicht bei Kick angemeldet" }
        if (s.accessToken.isNotBlank() && System.currentTimeMillis() < s.expiresAtMs - 60_000) return s.accessToken
        check(s.refreshToken.isNotBlank()) { "Anmeldung abgelaufen – bitte neu anmelden" }
        val body = FormBody.Builder()
            .add("grant_type", "refresh_token")
            .add("client_id", s.clientId)
            .add("client_secret", s.clientSecret)
            .add("refresh_token", s.refreshToken)
            .build()
        val (access, refresh, expiresIn) = tokenRequest(body)
        // Kick tauscht das Refresh-Token bei jedem Abruf – das neue sofort speichern.
        store.save(s.copy(accessToken = access, refreshToken = refresh.ifBlank { s.refreshToken }, expiresAtMs = System.currentTimeMillis() + expiresIn * 1000))
        return access
    }

    private fun tokenRequest(body: FormBody): Triple<String, String, Long> {
        val request = Request.Builder().url("https://id.kick.com/oauth/token").post(body).build()
        client.newCall(request).execute().use { response ->
            val text = response.body?.string().orEmpty()
            check(response.isSuccessful) { "HTTP ${response.code} ${text.take(120)}" }
            val json = JSONObject(text)
            val access = json.optString("access_token")
            check(access.isNotBlank()) { "keine access_token in der Antwort" }
            return Triple(access, json.optString("refresh_token"), json.optLong("expires_in", 3600))
        }
    }

    private fun b64url(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
}
