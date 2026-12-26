package app.kanibar

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Seals a secret with a key that never leaves the phone's keystore ([alias]). */
class Sealed(private val alias: String) {
    fun seal(plain: ByteArray): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        return Base64.encodeToString(cipher.iv + cipher.doFinal(plain), Base64.NO_WRAP)
    }

    fun open(text: String): ByteArray {
        val sealed = Base64.decode(text, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, sealed, 0, 12))
        return cipher.doFinal(sealed, 12, sealed.size - 12)
    }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build())
        }.generateKey()
    }
}

/**
 * The owner's Gemini key for reading in the background (owner's yes, 2026-12-26), typed in the WhatsApp screen: sealed by the
 * keystore, never shown, logged or sent anywhere but to Google. And how the last background reading went.
 */
class ReaderSettings(context: Context) {
    private val prefs = context.getSharedPreferences("reader", Context.MODE_PRIVATE)
    private val sealed = Sealed("gemini_key")

    val hasKey: Boolean get() = prefs.contains("key")
    fun key(): String? = prefs.getString("key", null)?.let { runCatching { String(sealed.open(it)) }.getOrNull() }
    fun saveKey(text: String): Boolean {
        val key = Gemini.parseKey(text) ?: return false
        prefs.edit().putString("key", sealed.seal(key.toByteArray())).remove("error").apply()
        return true
    }
    fun forgetKey() { prefs.edit().remove("key").apply() }

    /** Who claims a file (app.js knows the phone by the "phone-"). */
    val id: String get() = prefs.getString("id", null) ?: ("phone-" + java.util.UUID.randomUUID().toString().take(8)).also { prefs.edit().putString("id", it).apply() }

    /** Files read and not told about yet: a long reading is done in several runs. */
    var untold: Int
        get() = prefs.getInt("untold", 0)
        set(v) { prefs.edit().putInt("untold", v).apply() }

    data class Status(val at: Long, val read: Int, val error: String?)
    fun status(): Status? = prefs.getLong("at", 0L).takeIf { it > 0 }?.let { Status(it, prefs.getInt("read", 0), prefs.getString("error", null)) }
    fun saveStatus(read: Int, error: String? = null) { prefs.edit().putLong("at", System.currentTimeMillis()).putInt("read", read).putString("error", error).apply() }
}
