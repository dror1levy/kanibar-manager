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
     * description: an app property holds 124 bytes only.
     */
    fun send(file: File, name: String, mime: String, folder: String, sha256: String, about: JSONObject) {
        val meta = JSONObject().put("name", name).put("parents", JSONArray().put(folder)).put("description", about.toString())
            .put("appProperties", JSONObject().put("app", APP).put("role", INBOX).put("from", "wa-phone").put("sha256", sha256))
        val body = MultipartBody.Builder().setType("multipart/related".toMediaType())
            .addPart(meta.toString().toRequestBody(json)).addPart(file.asRequestBody(mime.toMediaType())).build()
        run(Request.Builder().url(upload.newBuilder().addQueryParameter("uploadType", "multipart").addQueryParameter("fields", "id").build()).post(body))
    }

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
