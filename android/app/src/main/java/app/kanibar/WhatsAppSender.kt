package app.kanibar

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

/** Sends files found in WhatsApp's backup to the site's inbox in Drive. */
object WhatsAppSender {
    class NeedsSignIn : Exception()

    /** [sent] went up, [known] were in Drive already, [failed] wait for the next time ([error]: why). */
    data class Result(val sent: Int, val known: Int, val failed: Int, val error: String?)

    /** One at a time: the morning run and the screen's button would send the same file twice. */
    private val lock = Mutex()

    /**
     * Each file is marked as imported only once it is in Drive, so one that failed, or was not
     * reached because the app was closed, is offered again.
     */
    suspend fun send(context: Context, wa: WhatsAppBackup, files: List<WhatsAppBackup.WaFile>, progress: (Int, Int) -> Unit = { _, _ -> }): Result =
        lock.withLock { withContext(Dispatchers.IO) { sendNow(context, wa, files, progress) } }

    private suspend fun sendNow(context: Context, wa: WhatsAppBackup, files: List<WhatsAppBackup.WaFile>, progress: (Int, Int) -> Unit): Result {
        var token = DriveAuth.silentToken(context) ?: throw NeedsSignIn()
        var drive = Drive(token)
        /** A token refused by Google is replaced once. */
        suspend fun <T> call(what: (Drive) -> T): T = try {
            what(drive)
        } catch (e: DriveException) {
            if (e.code != 401) throw e
            DriveAuth.forget(context, token)
            token = DriveAuth.silentToken(context) ?: throw NeedsSignIn()
            drive = Drive(token)
            what(drive)
        }
        val folder = call { it.folder() }
        val there = call { it.sentHashes() }.toMutableSet()
        val names = wa.contacts.associate { it.phone to it.name }
        var sent = 0; var known = 0; var failed = 0; var error: String? = null
        for ((i, f) in files.withIndex()) {
            progress(i + 1, files.size)
            try {
                val file = wa.file(f)
                val sha = sha256(file)
                if (sha in there) known++ else {
                    val about = JSONObject().put("at", f.at).put("sender", senderName(context, names, f.phone) ?: JSONObject.NULL).put("group", f.group ?: JSONObject.NULL)
                    call { it.send(file, withExtension(f.name, f.mime), f.mime, folder, sha, about) }
                    there += sha
                    sent++
                }
                wa.markHandled(listOf(f.path), emptyList())
            } catch (e: NeedsSignIn) {
                throw e
            } catch (e: java.io.IOException) {
                android.util.Log.w("WhatsAppSender", "${f.path} not sent", e)
                failed++
                error = e.message ?: e.javaClass.simpleName
            }
        }
        return Result(sent, known, failed, error)
    }

    /** Who sent a file, as written to the owner: the contact's name, "me", the number, or null when not known. */
    fun senderName(context: Context, names: Map<String, String>, phone: String): String? =
        names[phone] ?: when (phone) { WaBackup.ME -> context.getString(R.string.wa_me); "" -> null; else -> "+$phone" }

    /** The site tells a file's kind by its name (whatsapp.js), and WhatsApp may keep one without an extension. */
    fun withExtension(name: String, mime: String): String {
        if (Regex("""\.(pdf|jpe?g|png|heic|heif)$""", RegexOption.IGNORE_CASE).containsMatchIn(name)) return name
        return name + when (mime) { "application/pdf" -> ".pdf"; "image/png" -> ".png"; "image/heic" -> ".heic"; else -> ".jpg" }
    }

    /** The same hash the site keeps of every file (hex), so a file it has is not read twice. */
    private fun sha256(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { s -> val buf = ByteArray(1 shl 16); while (true) { val n = s.read(buf); if (n < 0) break; md.update(buf, 0, n) } }
        return md.digest().joinToString("") { "%02x".format(it) }
    }
}
