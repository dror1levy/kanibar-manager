package app.kanibar

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.ForegroundInfo
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

/** The site's files and Gemini, over the network. Blocking: call off the main thread. */
internal object Web {
    private val http = OkHttpClient.Builder().connectTimeout(30, TimeUnit.SECONDS).readTimeout(120, TimeUnit.SECONDS).writeTimeout(60, TimeUnit.SECONDS).build()

    fun get(url: String): String = http.newCall(Request.Builder().url(url).header("Cache-Control", "no-cache").build()).execute().use { r ->
        if (!r.isSuccessful) throw IOException("${r.code}")
        r.body!!.string()
    }

    fun gemini(key: String, model: String, body: String): Gemini.Reply = try {
        http.newCall(Request.Builder().url("https://generativelanguage.googleapis.com/v1beta/models/$model:generateContent")
            .header("x-goog-api-key", key).post(body.toRequestBody("application/json".toMediaType())).build())
            .execute().use { Gemini.Reply(it.code, it.body?.string().orEmpty()) }
    } catch (e: IOException) {
        Gemini.Reply(0, e.javaClass.simpleName)
    }
}

/**
 * Reads the files waiting in Drive's inbox with Gemini, with the site closed: one at a time, slowly (the free tier), and
 * leaves each finished reading in Drive beside its file. The site adds them the next time it is open (app.js takeInbox).
 *
 * Android gives a run about ten minutes, unless it may show a notification as a foreground service, which it allows
 * only when the run starts with the app on the screen. So a run stops after a few minutes and the next goes on from there.
 */
class ReadWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    private val ctx = applicationContext
    private val settings = ReaderSettings(ctx)

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val key = settings.key() ?: return@withContext Result.success()
        try {
            readAll(key)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Gemini.BadKey) {
            android.util.Log.w(TAG, "the key was refused: ${e.message}") // Google's words; the key goes in a header and is not in them
            settings.forgetKey()
            handBack()
            finish(ctx.getString(if (e.paid) R.string.reader_paid_key else R.string.reader_bad_key))
        } catch (e: Gemini.Denied) {
            handBack()
            finish(ctx.getString(R.string.reader_denied))
        } catch (e: WhatsAppSender.NeedsSignIn) {
            finish(ctx.getString(R.string.wa_need_drive))
        } catch (e: Exception) { // Gemini.Later, Drive or the network: from here again, later
            android.util.Log.w(TAG, "stopped for now: ${e.javaClass.simpleName} ${e.message}")
            if (runAttemptCount < 7) Result.retry() else finish(ctx.getString(R.string.reader_slow))
        }
    }

    private suspend fun readAll(key: String): Result {
        val drive = DriveSession(ctx)
        val me = settings.id
        var files = drive.call { it.inbox() }
        if (files.none { Inbox.open(it.props, me, System.currentTimeMillis()) }) return finish(null)
        val long = runCatching { setForeground(progress(0)) }.isSuccess
        val until = SystemClock.elapsedRealtime() + if (long) LONG_RUN else SHORT_RUN
        val ask = loadAsk()
        val gemini = Gemini(ask, { model, body -> Web.gemini(key, model, body) }) { delay(it) }
        val passed = HashSet<String>()
        while (true) {
            val f = files.firstOrNull { it.id !in passed && Inbox.open(it.props, me, System.currentTimeMillis()) } ?: return finish(null)
            if (SystemClock.elapsedRealtime() > until) { start(ctx); return Result.success() }
            if (long) runCatching { setForeground(progress(files.count { Inbox.open(it.props, me, System.currentTimeMillis()) })) }
            if (!readOne(drive, gemini, ask, me, f.id, f.mime)) passed += f.id
            delay(PAUSE)
            files = drive.call { it.inbox() }
        }
    }

    /** False when the file was left: somebody took it meanwhile, or it could not be read (the site tries it). */
    private suspend fun readOne(drive: DriveSession, gemini: Gemini, ask: Ask, me: String, id: String, mime: String): Boolean {
        // Claimed by what Drive says now, and looked at again: the site may be taking it at the same moment.
        val before = drive.call { it.props(id) }
        if (!Inbox.open(before, me, System.currentTimeMillis())) return false
        val tries = Inbox.tries(before)
        drive.call { it.patch(id, mapOf("claim" to me, "claimAt" to now(), "tries" to "${tries + 1}")) }
        if (drive.call { it.props(id) }["claim"] != me) return false
        val data = try {
            gemini.read(mime, drive.call { it.bytes(id) })
        } catch (e: Gemini.Unread) {
            android.util.Log.w(TAG, "a file was not read: ${e.message}")
            drive.call { it.patch(id, mapOf("claim" to null, "claimAt" to null, "tries" to "${Inbox.MAX_TRIES}")) }
            return false
        } catch (e: CancellationException) {
            throw e // the claim stays this phone's, and the next run takes it up
        } catch (e: Exception) {
            // Not the file's fault: given back as it was.
            runCatching { drive.call { it.patch(id, mapOf("claim" to null, "claimAt" to null, "tries" to "$tries")) } }
            throw e
        }
        if (drive.call { it.props(id) }["claim"] != me) return false
        val folder = drive.call { it.folder() }
        val reading = drive.call { it.saveReading(folder, id, JSONObject().put("v", ask.v).put("at", System.currentTimeMillis()).put("data", data)) }
        drive.call { it.patch(id, mapOf("reading" to reading, "phoneAt" to now(), "claim" to null, "claimAt" to null, "tries" to null)) }
        settings.untold += 1
        return true
    }

    /** This phone cannot read now: without `phoneAt` the site takes the waiting files at once, not after its quarter of an hour. */
    private suspend fun handBack() {
        runCatching {
            val drive = DriveSession(ctx)
            for (f in drive.call { it.inbox() }) if ("phoneAt" in f.props && "reading" !in f.props) drive.call { it.patch(f.id, mapOf("phoneAt" to null)) }
        }.onFailure { if (it is CancellationException) throw it }
    }

    private fun now() = System.currentTimeMillis().toString()

    private fun finish(error: String?): Result {
        val read = settings.untold
        if (read > 0 || error != null) {
            settings.untold = 0
            settings.saveStatus(read, error)
            tell(listOfNotNull(if (read > 0) ctx.getString(R.string.reader_done, read) else null, error).joinToString(" · "))
        }
        return Result.success()
    }

    // --- the prompt and Gemini ---

    /** The site's own files, so a change of the prompt needs no new app; without them, the copies built into the app. */
    private fun loadAsk(): Ask {
        val site = ctx.getString(R.string.site_url).substringBefore('?')
        val live = runCatching { Ask.parse(Web.get(site + "reading.json"), Web.get(site + "cloud/prompt.json")) }.getOrNull()
        return live ?: Ask.parse(asset("reading.json"), asset("prompt.json"))
    }
    private fun asset(name: String) = ctx.assets.open(name).use { it.readBytes().decodeToString() }

    // --- notifications ---

    private fun channel(id: String, name: Int, importance: Int) =
        ctx.getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(id, ctx.getString(name), importance))

    private fun toSite() = PendingIntent.getActivity(ctx, 2, siteIntent(ctx, sent = true), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun progress(left: Int): ForegroundInfo {
        channel(RUNNING, R.string.reader_channel_running, NotificationManager.IMPORTANCE_LOW)
        val n = NotificationCompat.Builder(ctx, RUNNING).setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(ctx.getString(R.string.reader_running))
            .setContentText(if (left > 0) ctx.getString(R.string.reader_left, left) else null)
            .setProgress(0, 0, true).setOngoing(true).setOnlyAlertOnce(true).setContentIntent(toSite()).build()
        return if (Build.VERSION.SDK_INT >= 29) ForegroundInfo(2, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC) else ForegroundInfo(2, n)
    }

    private fun tell(text: String) {
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        channel(DONE, R.string.reader_channel_done, NotificationManager.IMPORTANCE_DEFAULT)
        ctx.getSystemService(NotificationManager::class.java).notify(3, NotificationCompat.Builder(ctx, DONE).setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(ctx.getString(R.string.wa_title)).setContentText(text).setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(toSite()).setAutoCancel(true).build())
    }

    companion object {
        private const val TAG = "KanibarReader"
        private const val UNIQUE_NAME = "read-inbox"
        private const val RUNNING = "reader_running"
        private const val DONE = "reader_done"
        /** Between two files, for the free tier. */
        private const val PAUSE = 4000L
        /** No new file after this long: one file may take minutes when Google asks to slow down. */
        private const val SHORT_RUN = 4 * 60_000L
        private const val LONG_RUN = 3 * 3600_000L

        /** Reads what waits, after a run already going. Nothing without a key. */
        fun start(context: Context) {
            if (!ReaderSettings(context).hasKey) return
            WorkManager.getInstance(context).enqueueUniqueWork(UNIQUE_NAME, ExistingWorkPolicy.APPEND_OR_REPLACE,
                OneTimeWorkRequestBuilder<ReadWorker>()
                    .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.MINUTES).build())
        }
    }
}
