package com.quoterbackflip.nighttv.live

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

/** Verknüpftes Twitch-Konto. Das Refresh-Token wird verschlüsselt gespeichert (LiveSettingsStore). */
data class TwitchAccount(
    val clientId: String = "",
    val refreshToken: String = "",
    val userId: String = "",
    val login: String = "",
    val displayName: String = ""
) {
    val isLinked: Boolean get() = refreshToken.isNotBlank() && userId.isNotBlank()
}

data class TwitchDeviceCode(val deviceCode: String, val userCode: String, val verificationUri: String, val expiresInSeconds: Int, val intervalSeconds: Int)
data class TwitchToken(val accessToken: String, val refreshToken: String)

enum class TwitchPollState { OK, PENDING, SLOW_DOWN, DENIED, EXPIRED, ERROR }

/** Reine Regeln zur OAuth-Verknüpfung (ohne Netzwerk, per Unit-Test prüfbar). */
object TwitchAuthPolicy {
    const val SCOPES = "channel:read:stream_key"
    private val clientIdPattern = Regex("^[A-Za-z0-9]{20,40}$")

    fun normalizeClientId(value: String): String {
        val text = value.trim()
        if (text.isEmpty()) return ""
        require(clientIdPattern.matches(text)) { "Die Twitch Client-ID sieht ungültig aus (20–40 Buchstaben und Ziffern)." }
        return text
    }

    /** Einordnung einer Token-Antwort anhand von Status und Rohtext (ohne JSON-Parser). */
    fun classifyPoll(status: Int, body: String): TwitchPollState {
        val text = body.lowercase()
        return when {
            status in 200..299 && text.contains("\"access_token\"") -> TwitchPollState.OK
            text.contains("authorization_pending") -> TwitchPollState.PENDING
            text.contains("slow_down") -> TwitchPollState.SLOW_DOWN
            text.contains("access_denied") || text.contains("denied") -> TwitchPollState.DENIED
            text.contains("expired") || text.contains("invalid device code") -> TwitchPollState.EXPIRED
            else -> TwitchPollState.ERROR
        }
    }

    fun formEncode(params: Map<String, String>): String =
        params.entries.joinToString("&") { (key, value) ->
            "${URLEncoder.encode(key, StandardCharsets.UTF_8.name())}=${URLEncoder.encode(value, StandardCharsets.UTF_8.name())}"
        }
}

/**
 * Twitch OAuth „Device Code Flow“ für öffentliche Clients (kein Client-Secret).
 * Alle Aufrufe blockieren und gehören auf einen Hintergrund-Thread.
 */
object TwitchAuthClient {
    private const val AUTH = "https://id.twitch.tv/oauth2"
    private const val HELIX = "https://api.twitch.tv/helix"

    private data class HttpResult(val status: Int, val body: String)

    private fun request(url: String, form: Map<String, String>? = null, headers: Map<String, String> = emptyMap()): HttpResult {
        val connection = URL(url).openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = 15_000
            connection.readTimeout = 15_000
            connection.setRequestProperty("Accept", "application/json")
            headers.forEach { (key, value) -> connection.setRequestProperty(key, value) }
            if (form != null) {
                connection.requestMethod = "POST"
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
                connection.outputStream.use { it.write(TwitchAuthPolicy.formEncode(form).toByteArray(StandardCharsets.UTF_8)) }
            }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val body = stream?.bufferedReader()?.use { it.readText() }.orEmpty().take(64_000)
            return HttpResult(status, body)
        } finally {
            connection.disconnect()
        }
    }

    private fun errorText(result: HttpResult): String {
        val message = runCatching { JSONObject(result.body).optString("message") }.getOrDefault("").take(200)
        return "Twitch antwortet mit ${result.status}${if (message.isNotBlank()) ": $message" else ""}"
    }

    fun startDeviceFlow(clientId: String): TwitchDeviceCode {
        val result = request("$AUTH/device", mapOf("client_id" to clientId, "scopes" to TwitchAuthPolicy.SCOPES))
        val json = runCatching { JSONObject(result.body) }.getOrNull()
        if (result.status !in 200..299 || json?.optString("device_code").isNullOrBlank()) {
            throw IllegalStateException("Twitch-Anmeldung konnte nicht starten. ${errorText(result)}. Ist die Anwendung als „Öffentlich“ registriert?")
        }
        return TwitchDeviceCode(
            deviceCode = json!!.getString("device_code"),
            userCode = json.optString("user_code"),
            verificationUri = json.optString("verification_uri").ifBlank { "https://www.twitch.tv/activate" },
            expiresInSeconds = json.optInt("expires_in", 1800),
            intervalSeconds = json.optInt("interval", 5).coerceAtLeast(1)
        )
    }

    fun pollToken(clientId: String, deviceCode: String): Pair<TwitchPollState, TwitchToken?> {
        val result = request("$AUTH/token", mapOf(
            "client_id" to clientId,
            "device_code" to deviceCode,
            "scopes" to TwitchAuthPolicy.SCOPES,
            "grant_type" to "urn:ietf:params:oauth:grant-type:device_code"
        ))
        val state = TwitchAuthPolicy.classifyPoll(result.status, result.body)
        return state to (if (state == TwitchPollState.OK) tokenFrom(result.body) else null)
    }

    fun refresh(clientId: String, refreshToken: String): TwitchToken {
        val result = request("$AUTH/token", mapOf("client_id" to clientId, "grant_type" to "refresh_token", "refresh_token" to refreshToken))
        if (result.status !in 200..299) throw IllegalStateException("Twitch-Verbindung abgelaufen. Bitte neu verbinden. (${errorText(result)})")
        return tokenFrom(result.body)
    }

    fun revoke(clientId: String, token: String) {
        runCatching { request("$AUTH/revoke", mapOf("client_id" to clientId, "token" to token)) }
    }

    private fun tokenFrom(body: String): TwitchToken {
        val json = JSONObject(body)
        return TwitchToken(json.getString("access_token"), json.optString("refresh_token"))
    }

    private fun helix(path: String, clientId: String, accessToken: String): JSONObject {
        val result = request("$HELIX/$path", headers = mapOf("Client-Id" to clientId, "Authorization" to "Bearer $accessToken"))
        if (result.status !in 200..299) throw IllegalStateException(errorText(result))
        return JSONObject(result.body)
    }

    /** Liefert Konto und aktuellen Streamschlüssel zu einem frischen Access-Token. */
    fun accountAndKey(clientId: String, token: TwitchToken): Pair<TwitchAccount, String> {
        val user = helix("users", clientId, token.accessToken).optJSONArray("data")?.optJSONObject(0)
            ?: throw IllegalStateException("Twitch hat kein Benutzerkonto zurückgegeben.")
        val userId = user.getString("id")
        val key = helix("streams/key?broadcaster_id=${URLEncoder.encode(userId, "UTF-8")}", clientId, token.accessToken)
            .optJSONArray("data")?.optJSONObject(0)?.optString("stream_key").orEmpty()
        if (key.isBlank()) throw IllegalStateException("Twitch hat keinen Streamschlüssel geliefert.")
        val account = TwitchAccount(
            clientId = clientId,
            refreshToken = token.refreshToken,
            userId = userId,
            login = user.optString("login"),
            displayName = user.optString("display_name").ifBlank { user.optString("login") }
        )
        return account to key
    }
}
