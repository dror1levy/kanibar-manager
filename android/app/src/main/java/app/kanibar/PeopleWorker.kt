package app.kanibar

import android.content.Context
import android.os.SystemClock
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** Whether the chats are summarized (off until the owner turns it on in the WhatsApp screen), and how the last run went. */
class PeopleSettings(context: Context) {
    private val prefs = context.getSharedPreferences("people", Context.MODE_PRIVATE)

    var on: Boolean
        get() = prefs.getBoolean("on", false)
        set(v) { prefs.edit().putBoolean("on", v).apply() }

    data class Status(val at: Long, val people: Int, val error: String?)
    fun status(): Status? = prefs.getLong("at", 0L).takeIf { it > 0 }?.let { Status(it, prefs.getInt("people", 0), prefs.getString("error", null)) }
    fun saveStatus(people: Int, error: String?) { prefs.edit().putLong("at", System.currentTimeMillis()).putInt("people", people).putString("error", error).apply() }
}

/**
 * Summarizes the chats with the people picked on the site ([People]): takes their list from Drive, reads their new messages from
 * the night's backup, leaves the groups' names for the site to pick from, asks Gemini and leaves each one's summary in Drive, where the site shows it (people.js). Each portion is
 * saved as it is done, so a run that was stopped goes on from there.
 */
class PeopleWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    private val ctx = applicationContext
    private val settings = PeopleSettings(ctx)

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val wa = WhatsAppBackup(ctx)
        if (!settings.on) return@withContext Result.success()
        val reader = ReaderSettings(ctx)
        val key = reader.key() ?: return@withContext finish(0, ctx.getString(R.string.people_need_key))
        if (!wa.canRead || !wa.hasKey) return@withContext finish(0, ctx.getString(R.string.people_need_backup))
        try {
            run(wa, key)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Gemini.BadKey) {
            reader.forgetKey()
            finish(0, ctx.getString(if (e.paid) R.string.reader_paid_key else R.string.reader_bad_key))
        } catch (e: Gemini.Denied) {
            finish(0, ctx.getString(R.string.reader_denied))
        } catch (e: Exception) {
            android.util.Log.w(TAG, "stopped for now: ${e.javaClass.simpleName}") // never the message: it may hold words of a chat
            val lasting = e is WaBackup.WrongKey || e is WhatsAppSender.NeedsSignIn
            if (!lasting && runAttemptCount < 5) Result.retry()
            else finish(0, if (e is Gemini.Later) ctx.getString(R.string.people_slow) else WhatsAppDailyWorker.errorText(ctx, e))
        }
    }

    private suspend fun run(wa: WhatsAppBackup, key: String): Result {
        val drive = DriveSession(ctx)
        val people = drive.call { it.people() }?.let(People::parse).orEmpty().filter { People.sources(it).isNotEmpty() }
        if (people.isEmpty()) {
            val groups = wa.listGroups()
            drive.call { it.saveGroups(groups) }
            return finish(0, ctx.getString(R.string.people_none))
        }
        val files = drive.call { it.summaries() }
        val states = people.associate { p -> p.id to files[p.id]?.let { id -> drive.call { d -> JSONObject(String(d.bytes(id))) } } }
        val first = System.currentTimeMillis() - People.FIRST_DAYS * 24L * 3600 * 1000
        val since = people.flatMap { p -> People.sources(p).map { it to maxOf(People.through(states[p.id], it), first) } }
            .groupBy({ it.first }, { it.second }).mapValues { it.value.min() }
        val names = people.flatMap { p -> p.phones.map { it to p.name } }.toMap()
        val read = wa.messages(names, people.flatMap { it.groups }.toSet(), since)
        drive.call { it.saveGroups(read.groups) }

        val (ask, listen) = loadAsk()
        fun gemini(a: Ask) = Gemini(a, { model, body -> Web.gemini(key, model, body) }) { delay(it) }
        val gemini = gemini(ask); val ear = gemini(listen)
        val until = SystemClock.elapsedRealtime() + RUN
        var updated = 0; var failed = 0
        for (p in people) {
            var state = states[p.id]
            var file = files[p.id]
            val portions = People.portions(People.unread(p, state, read.messages))
            for (unheard in portions) {
                if (SystemClock.elapsedRealtime() > until) { start(ctx); return finish(updated, null) }
                val portion = hear(wa, ear, unheard)
                val answer = try { gemini.ask(People.request(p, state, portion), "new_items") } catch (e: Gemini.Unread) {
                    android.util.Log.w(TAG, "a portion was not read")
                    failed++
                    break // the same messages again in the next run
                }
                // Taken off the site's list, or the switch turned off, meanwhile: nothing more is written about them.
                if (!settings.on) return finish(updated, null)
                if (drive.call { it.people() }?.let(People::parse).orEmpty().none { it.id == p.id }) break
                val next = People.merge(p, state, answer, portion, System.currentTimeMillis())
                file = drive.call { it.saveSummary(file, p.id, next) }
                state = next
                delay(PAUSE)
            }
            if (state !== states[p.id]) updated++
        }
        val error = when {
            failed > 0 -> ctx.getString(R.string.people_failed, failed)
            read.missed -> ctx.getString(R.string.wa_auto_missed)
            read.unknownGroups.isNotEmpty() -> ctx.getString(R.string.people_no_group, read.unknownGroups.joinToString(", "))
            else -> null
        }
        return finish(updated, error)
    }

    /** The voice messages written down. One that could not be (its file is gone, or Gemini made nothing of it) stays without words and is counted. */
    private suspend fun hear(wa: WhatsAppBackup, ear: Gemini, portion: List<People.Message>): List<People.Message> {
        val words = HashMap<People.Message, String>()
        suspend fun ask(group: List<People.Message>) {
            ear.hear(group.map { People.audio(it.mime)!! to wa.recording(it.file!!).readBytes() }).forEachIndexed { i, t -> words[group[i]] = t }
            delay(PAUSE)
        }
        val recordings = portion.filter { it.unheard && it.file != null && People.audio(it.mime) != null }
        for (group in People.together(recordings) { wa.recording(it.file!!).length() }) {
            try { ask(group) } catch (e: Gemini.Unread) {
                if (group.size > 1) for (one in group) try { ask(listOf(one)) } catch (e: Gemini.Unread) { android.util.Log.w(TAG, "a voice message was not written down") }
            }
        }
        return portion.map { m -> words[m]?.let { m.copy(text = it) } ?: m }
    }

    private fun finish(people: Int, error: String?): Result { settings.saveStatus(people, error); return Result.success() }

    /** The site's people.json, so a change of the prompt needs no new app; without it, the copy built into the app. */
    private fun loadAsk(): Pair<Ask, Ask> {
        fun both(text: String) = Ask.people(text) to Ask.voice(text)
        return runCatching { both(Web.get(ctx.getString(R.string.site_url).substringBefore('?') + "people.json")) }.getOrNull()
            ?: both(ctx.assets.open("people.json").use { it.readBytes().decodeToString() })
    }

    companion object {
        private const val TAG = "KanibarPeople"
        /** Between two requests, for the free tier. */
        private const val PAUSE = 5000L
        /** No new request after this long: Android stops a background run at about ten minutes. */
        private const val RUN = 6 * 60_000L

        /** Summarizes what is new, after a run already going. Nothing while it is off. */
        fun start(context: Context) {
            if (!PeopleSettings(context).on) return
            WorkManager.getInstance(context).enqueueUniqueWork("people-summaries", ExistingWorkPolicy.APPEND_OR_REPLACE,
                OneTimeWorkRequestBuilder<PeopleWorker>()
                    .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.MINUTES).build())
        }
    }
}
