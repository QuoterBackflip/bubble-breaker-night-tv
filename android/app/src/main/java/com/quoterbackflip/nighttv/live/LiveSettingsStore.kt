package com.quoterbackflip.nighttv.live

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Speichert Live-Ziele lokal. Streamschlüssel werden mit einem Schlüssel aus dem
 * Android Keystore (AES-GCM) verschlüsselt; der Keystore-Schlüssel verlässt das Gerät nie.
 * Nach einer Wiederherstellung auf einem anderen Gerät sind Schlüssel deshalb leer
 * und müssen neu eingegeben werden.
 */
class LiveSettingsStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("live_settings", Context.MODE_PRIVATE)

    fun load(): LiveSettings = LiveSettings(
        destinations = LiveDestinationId.entries.map { id ->
            LiveDestinationSettings(
                id = id,
                enabled = prefs.getBoolean("${id.name}.enabled", false),
                ingestUrl = prefs.getString("${id.name}.ingestUrl", id.defaultIngestUrl).orEmpty(),
                streamKey = prefs.getString("${id.name}.streamKey", null)?.let { decrypt(it) }.orEmpty()
            )
        },
        videoKbps = LivePolicy.clampVideoKbps(prefs.getInt("videoKbps", LivePolicy.DEFAULT_VIDEO_KBPS)),
        phoneAudio = prefs.getBoolean("phoneAudio", false)
    )

    fun save(settings: LiveSettings) {
        val editor = prefs.edit()
        settings.destinations.forEach { destination ->
            editor.putBoolean("${destination.id.name}.enabled", destination.enabled)
            editor.putString("${destination.id.name}.ingestUrl", destination.ingestUrl)
            if (destination.streamKey.isBlank()) editor.remove("${destination.id.name}.streamKey")
            else editor.putString("${destination.id.name}.streamKey", encrypt(destination.streamKey))
        }
        editor.putInt("videoKbps", LivePolicy.clampVideoKbps(settings.videoKbps))
        editor.putBoolean("phoneAudio", settings.phoneAudio)
        editor.apply()
    }

    fun loadTwitchAccount(): TwitchAccount = TwitchAccount(
        clientId = prefs.getString("twitch.clientId", "").orEmpty(),
        refreshToken = prefs.getString("twitch.refreshToken", null)?.let { decrypt(it) }.orEmpty(),
        userId = prefs.getString("twitch.userId", "").orEmpty(),
        login = prefs.getString("twitch.login", "").orEmpty(),
        displayName = prefs.getString("twitch.displayName", "").orEmpty()
    )

    fun saveTwitchAccount(account: TwitchAccount) {
        val editor = prefs.edit()
            .putString("twitch.clientId", account.clientId)
            .putString("twitch.userId", account.userId)
            .putString("twitch.login", account.login)
            .putString("twitch.displayName", account.displayName)
        if (account.refreshToken.isBlank()) editor.remove("twitch.refreshToken")
        else editor.putString("twitch.refreshToken", encrypt(account.refreshToken))
        editor.apply()
    }

    private fun secretKey(): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keyStore.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return generator.generateKey()
    }

    private fun encrypt(plain: String): String {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, secretKey())
        val payload = cipher.iv + cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(payload, Base64.NO_WRAP)
    }

    private fun decrypt(encoded: String): String? = runCatching {
        val payload = Base64.decode(encoded, Base64.NO_WRAP)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(128, payload, 0, IV_BYTES))
        String(cipher.doFinal(payload, IV_BYTES, payload.size - IV_BYTES), Charsets.UTF_8)
    }.getOrNull()

    private companion object {
        const val KEY_ALIAS = "nighttv_live_stream_keys"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val IV_BYTES = 12
    }
}
