package app.kanibar

import android.accounts.Account
import android.content.Context
import com.google.android.gms.auth.GoogleAuthUtil
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * Google authorization for the restaurant's Drive. `drive.file` only: the app sees the files made by
 * this Google Cloud project (the site's and its own), not the rest of the Drive.
 */
object DriveAuth {
    /** The same account the site expects (config.js). */
    const val EMAIL = "info.kanibar@gmail.com"

    /** May return a result that needs the user ([AuthorizationResult.hasResolution]). */
    suspend fun authorize(context: Context): AuthorizationResult =
        Identity.getAuthorizationClient(context).authorize(
            AuthorizationRequest.builder()
                .setRequestedScopes(listOf(Scope("https://www.googleapis.com/auth/drive.file")))
                .setAccount(Account(EMAIL, "com.google"))
                .build(),
        ).await()

    /** A token without showing anything, or null when the user has to sign in. */
    suspend fun silentToken(context: Context): String? = authorize(context).let { if (it.hasResolution()) null else it.accessToken }

    /** Makes Play Services forget a token Google refused, so the next one is new. */
    suspend fun forget(context: Context, token: String) {
        withContext(Dispatchers.IO) { runCatching { GoogleAuthUtil.clearToken(context.applicationContext, token) } }
    }
}

/** Drive with a token taken silently; one refused by Google is replaced once. */
class DriveSession(private val context: Context) {
    private var token: String? = null

    suspend fun <T> call(what: (Drive) -> T): T {
        val t = token ?: fresh()
        return try {
            what(Drive(t))
        } catch (e: DriveException) {
            if (e.code != 401) throw e
            DriveAuth.forget(context, t)
            what(Drive(fresh()))
        }
    }

    private suspend fun fresh(): String = (DriveAuth.silentToken(context) ?: throw WhatsAppSender.NeedsSignIn()).also { token = it }
}

class DriveException(val code: Int, message: String) : IOException("Drive $code: $message")

/** The little of Drive's API that is needed here. Blocking: call off the main thread. */
class Drive(private val token: String) {
    private val files = "https://www.googleapis.com/drive/v3/files".toHttpUrl()
    private val upload = "https://www.googleapis.com/upload/drive/v3/files".toHttpUrl()
    private val json = "application/json; charset=UTF-8".toMediaType()

    /** The site's folder, found as the site finds it (app.js folder()), made if there is none. */
    fun folder(): String {
        list("mimeType='$FOLDER' and appProperties has { key='app' and value='$APP' } and trashed=false", "files(id)")
            .firstOrNull()?.let { return it.getString("id") }
        val body = JSONObject().put("name", "קניבר - חשבוניות").put("mimeType", FOLDER).put("appProperties", JSONObject().put("app", APP))
        return run(Request.Builder().url(files.newBuilder().addQueryParameter("fields", "id").build()).post(body.toString().toRequestBody(json))).getString("id")
    }

    /** SHA-256 of the files sent from here before, waiting for the site or taken by it. */
    fun sentHashes(): Set<String> =
        list("appProperties has { key='app' and value='$APP' } and appProperties has { key='from' and value='wa-phone' } and trashed=false", "files(appProperties)")
            .mapNotNull { it.optJSONObject("appProperties")?.optString("sha256")?.ifEmpty { null } }.toSet()

    /**
     * Puts [file] in the site's folder with role=[INBOX]: the site takes it from there into its import
     * queue (app.js takeInbox) and changes the role. [about] (who sent it, when, the group) goes in the
     * description: an app property holds 124 bytes only. [phoneReads]: this app will read it too (ReadWorker), so the site waits for it.
     */
    fun send(file: File, name: String, mime: String, folder: String, sha256: String, about: JSONObject, phoneReads: Boolean) {
        val meta = JSONObject().put("name", name).put("parents", JSONArray().put(folder)).put("description", about.toString())
            .put("appProperties", JSONObject().put("app", APP).put("role", INBOX).put("from", "wa-phone").put("sha256", sha256)
                .apply { if (phoneReads) put("phoneAt", System.currentTimeMillis().toString()) })
        create(meta, file.asRequestBody(mime.toMediaType()))
    }

    private fun create(meta: JSONObject, content: RequestBody): String {
        val body = MultipartBody.Builder().setType("multipart/related".toMediaType())
            .addPart(meta.toString().toRequestBody(json)).addPart(content).build()
        return run(Request.Builder().url(upload.newBuilder().addQueryParameter("uploadType", "multipart").addQueryParameter("fields", "id").build()).post(body)).getString("id")
    }

    /** A file waiting for the site, and its app properties (who claimed it, its reading). */
    data class Waiting(val id: String, val mime: String, val props: Map<String, String>)

    /** What waits in the inbox, the oldest first. */
    fun inbox(): List<Waiting> =
        list("appProperties has { key='app' and value='$APP' } and appProperties has { key='role' and value='$INBOX' } and trashed=false", "files(id,mimeType,createdTime,appProperties)")
            .sortedBy { it.optString("createdTime") }.map { Waiting(it.getString("id"), it.getString("mimeType"), props(it)) }

    /** The app properties now; none when the file is in the bin or gone. */
    fun props(id: String): Map<String, String> = try {
        run(Request.Builder().url(files.newBuilder().addPathSegment(id).addQueryParameter("fields", "trashed,appProperties").build()))
            .let { if (it.optBoolean("trashed")) emptyMap() else props(it) }
    } catch (e: DriveException) { if (e.code == 404) emptyMap() else throw e }

    private fun props(o: JSONObject): Map<String, String> = o.optJSONObject("appProperties")?.let { p -> p.keys().asSequence().associateWith { p.getString(it) } }.orEmpty()

    /** Sets app properties; null removes one. */
    fun patch(id: String, props: Map<String, String?>) {
        val body = JSONObject().put("appProperties", JSONObject().apply { props.forEach { (k, v) -> put(k, v ?: JSONObject.NULL) } })
        run(Request.Builder().url(files.newBuilder().addPathSegment(id).addQueryParameter("fields", "id").build()).patch(body.toString().toRequestBody(json)))
    }

    fun bytes(id: String): ByteArray =
        http.newCall(Request.Builder().url(files.newBuilder().addPathSegment(id).addQueryParameter("alt", "media").build()).header("Authorization", "Bearer $token").build()).execute().use { r ->
            if (!r.isSuccessful) throw DriveException(r.code, r.body?.string().orEmpty().take(300))
            r.body!!.bytes()
        }

    /** Puts the finished reading of the file [of] in Drive; its id goes in that file's `reading` property. */
    fun saveReading(folder: String, of: String, reading: JSONObject): String =
        create(JSONObject().put("name", "קריאה-$of.json").put("parents", JSONArray().put(folder)).put("mimeType", "application/json")
            .put("appProperties", JSONObject().put("app", APP).put("role", "wa-reading").put("of", of)), reading.toString().toRequestBody(json))

    private fun byRole(role: String, fields: String) =
        list("appProperties has { key='app' and value='$APP' } and appProperties has { key='role' and value='$role' } and trashed=false", "files($fields)")

    /** The people picked on the site (people.js), or null when it never saved any. */
    fun people(): JSONObject? = byRole("wa-people", "id,modifiedTime").maxByOrNull { it.optString("modifiedTime") }?.let { JSONObject(String(bytes(it.getString("id")))) }

    /** The names of WhatsApp's groups, for the site to pick from (people.js). */
    fun saveGroups(groups: List<WhatsAppBackup.Group>) = saveOne("wa-groups", "קבוצות.json", JSONObject().put("v", 1).put("at", System.currentTimeMillis())
        .put("groups", JSONArray(groups.map { JSONObject().put("jid", it.jid).put("name", it.name) })))

    /** How the run of the summaries stands, for the site to show ([PeopleWorker]). */
    fun saveRun(run: JSONObject) = saveOne("wa-people-run", "ריצת סיכומים.json", run)

    /** The one file of a role, written over. */
    private fun saveOne(role: String, name: String, content: JSONObject) {
        val body = content.toString().toRequestBody(json)
        val file = byRole(role, "id,modifiedTime").maxByOrNull { it.optString("modifiedTime") }?.getString("id")
        if (file == null) create(JSONObject().put("name", name).put("parents", JSONArray().put(folder())).put("mimeType", "application/json")
            .put("appProperties", JSONObject().put("app", APP).put("role", role)), body)
        else run(Request.Builder().url(upload.newBuilder().addPathSegment(file).addQueryParameter("uploadType", "media").addQueryParameter("fields", "id").build()).patch(body))
    }

    /** Each person's summary: the person's id -> the file's. */
    fun summaries(): Map<String, String> = byRole("wa-people-summary", "id,modifiedTime,appProperties").sortedBy { it.optString("modifiedTime") }
        .mapNotNull { f -> props(f)["person"]?.let { it to f.getString("id") } }.toMap()

    /** Writes a person's summary over [file], or into a new one; returns the file's id. */
    fun saveSummary(file: String?, person: String, summary: JSONObject): String {
        val body = summary.toString().toRequestBody(json)
        if (file == null) return create(JSONObject().put("name", "סיכום-$person.json").put("parents", JSONArray().put(folder())).put("mimeType", "application/json")
            .put("appProperties", JSONObject().put("app", APP).put("role", "wa-people-summary").put("person", person)), body)
        run(Request.Builder().url(upload.newBuilder().addPathSegment(file).addQueryParameter("uploadType", "media").addQueryParameter("fields", "id").build()).patch(body))
        return file
    }

    /** A voice message, picture or video a note was taken from; the site shows it (people.js). */
    fun saveMedia(person: String, mime: String, bytes: ByteArray): String =
        create(JSONObject().put("name", "מדיה-$person").put("parents", JSONArray().put(folder())).put("mimeType", mime)
            .put("appProperties", JSONObject().put("app", APP).put("role", "wa-media").put("person", person)), bytes.toRequestBody(mime.toMediaType()))

    private fun list(q: String, fields: String): List<JSONObject> {
        val out = ArrayList<JSONObject>()
        var page: String? = null
        do {
            val url = files.newBuilder().addQueryParameter("q", q).addQueryParameter("pageSize", "1000")
                .addQueryParameter("fields", "nextPageToken,$fields").apply { page?.let { addQueryParameter("pageToken", it) } }.build()
            val r = run(Request.Builder().url(url))
            r.optJSONArray("files")?.let { a -> for (i in 0 until a.length()) out += a.getJSONObject(i) }
            page = r.optString("nextPageToken").ifEmpty { null }
        } while (page != null)
        return out
    }

    private fun run(request: Request.Builder): JSONObject =
        http.newCall(request.header("Authorization", "Bearer $token").build()).execute().use { r ->
            val text = r.body?.string().orEmpty()
            if (!r.isSuccessful) throw DriveException(r.code, text.take(300))
            if (text.isBlank()) JSONObject() else JSONObject(text)
        }

    companion object {
        /** APP in app.js; never renamed. */
        private const val APP = "kanibar-invoices"
        private const val INBOX = "wa-inbox"
        private const val FOLDER = "application/vnd.google-apps.folder"
        private val http = OkHttpClient.Builder().connectTimeout(30, TimeUnit.SECONDS).readTimeout(120, TimeUnit.SECONDS).writeTimeout(120, TimeUnit.SECONDS).build()
    }
}
