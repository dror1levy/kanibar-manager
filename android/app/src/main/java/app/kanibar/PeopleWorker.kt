package app.kanibar

import android.content.Context
import android.os.SystemClock
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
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
    private val drive = DriveSession(ctx)
    /** The backup this run reads, and how many of the people were gone over: for the site. */
    private var backup = 0L
    private var done = 0
    private var of = 0
    /** How the site's button went ([WaBackupService]), or empty for a run by itself. */
    private var press = params.inputData.getString(PRESS).orEmpty()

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
            if (!lasting && runAttemptCount < 5) { report("retry"); Result.retry() }
            else finish(0, if (e is Gemini.Later) ctx.getString(R.string.people_slow) else WhatsAppDailyWorker.errorText(ctx, e))
        }
    }

    private suspend fun run(wa: WhatsAppBackup, key: String): Result {
        // A backup that was just asked for (WaBackupService): about 45 seconds. One that does not come leaves the last one to read.
        val after = inputData.getLong(AFTER, 0L)
        if (press == WaBackupService.MADE || press == WaBackupService.BUSY) {
            report("backup")
            if (!waitForBackup(wa, after)) press = WaBackupService.FAILED
        }
        backup = wa.backupAt() ?: 0L
        report("running")
        val people = drive.call { it.people() }?.let(People::parse).orEmpty().filter { People.sources(it).isNotEmpty() }
        if (people.isEmpty()) {
            val groups = wa.listGroups()
            drive.call { it.saveGroups(groups) }
            return finish(0, ctx.getString(R.string.people_none))
        }
        val files = drive.call { it.summaries() }
        val states = people.associate { p -> p.id to files[p.id]?.let { id -> drive.call { d -> JSONObject(String(d.bytes(id))) } } }
        val first = System.currentTimeMillis() - People.FIRST_DAYS * 24L * 3600 * 1000
        val since = people.flatMap { p -> People.sources(p).map { it to if (People.old(states[p.id])) first else maxOf(People.through(states[p.id], it), first) } }
            .groupBy({ it.first }, { it.second }).mapValues { it.value.min() }
        of = people.size
        val names = people.flatMap { p -> p.phones.map { it to p.name } }.toMap()
        val read = wa.messages(names, people.flatMap { it.groups }.toSet(), since)
        drive.call { it.saveGroups(read.groups) }
        report("running")

        val (ask, listen, look) = loadAsk()
        fun gemini(a: Ask) = Gemini(a, { model, body -> Web.gemini(key, model, body) }) { delay(it) }
        val gemini = gemini(ask); val ear = gemini(listen); val eye = gemini(look)
        val lookFrom = System.currentTimeMillis() - People.LOOK_DAYS * 24L * 3600 * 1000
        val until = SystemClock.elapsedRealtime() + RUN
        var updated = 0; var failed = 0
        for (p in people) {
            var state = states[p.id]
            var file = files[p.id]
            state?.takeIf(People::old)?.let { s ->
                val next = People.upgrade(p, s, read.messages, System.currentTimeMillis())
                keepMedia(wa, p, next)
                file = drive.call { it.saveSummary(file, p.id, next) }
                state = next
            }
            val portions = People.portions(People.unread(p, state, read.messages).map { if (it.unseen && (it.at < lookFrom || !readable(wa, it))) it.copy(file = null) else it })
            for (unheard in portions) {
                if (SystemClock.elapsedRealtime() > until) { start(ctx); return finish(updated, null, more = true) }
                val portion = see(wa, eye, hear(wa, ear, unheard))
                val answer = try { gemini.ask(People.request(p, state, portion), "new_items") } catch (e: Gemini.Unread) {
                    android.util.Log.w(TAG, "a portion was not read")
                    failed++
                    break // the same messages again in the next run
                }
                // Taken off the site's list, or the switch turned off, meanwhile: nothing more is written about them.
                if (!settings.on) return finish(updated, null)
                if (drive.call { it.people() }?.let(People::parse).orEmpty().none { it.id == p.id }) break
                val next = People.merge(p, state, answer, portion, System.currentTimeMillis())
                keepMedia(wa, p, next)
                file = drive.call { it.saveSummary(file, p.id, next) }
                state = next
                delay(PAUSE)
            }
            if (state !== states[p.id]) updated++
            done++
            if (portions.isNotEmpty() && done < of) report("running")
        }
        val error = when {
            failed > 0 -> ctx.getString(R.string.people_failed, failed)
            read.missed -> ctx.getString(R.string.wa_auto_missed)
            read.unknownGroups.isNotEmpty() -> ctx.getString(R.string.people_no_group, read.unknownGroups.joinToString(", "))
            else -> null
        }
        return finish(updated, error)
    }

    private val inDrive = HashMap<String, String>()

    /** Puts the recordings, pictures and videos a note was taken from in Drive, for the site to show. One whose file is gone stays with its words alone. */
    private suspend fun keepMedia(wa: WhatsAppBackup, p: People.Person, summary: JSONObject) {
        for (m in People.recordings(summary)) {
            val path = m.getString("path")
            val recording = wa.recording(path)
            val id = inDrive[path] ?: if (recording.length() in 1..MAX_MEDIA) drive.call { it.saveMedia(p.id, m.getString("mime"), recording.readBytes()) } else null
            if (id != null) { inDrive[path] = id; m.put("media", id) }
            m.remove("path")
        }
    }

    /** Its file is on the phone, and not too large to send. */
    private fun readable(wa: WhatsAppBackup, m: People.Message) = People.together(listOf(m)) { wa.recording(it.file!!).length() }.isNotEmpty()

    /** What is in the pictures and videos, written down. One Gemini made nothing of stays with its caption alone. */
    private suspend fun see(wa: WhatsAppBackup, eye: Gemini, portion: List<People.Message>): List<People.Message> {
        val found = HashMap<People.Message, Gemini.Seen>()
        suspend fun ask(group: List<People.Message>) {
            eye.look(group.map { People.look(it.mime)!! to wa.recording(it.file!!).readBytes() }).forEachIndexed { i, s -> found[group[i]] = s }
            delay(PAUSE)
        }
        for (group in People.together(portion.filter { it.unseen }) { wa.recording(it.file!!).length() }) {
            try { ask(group) } catch (e: Gemini.Unread) {
                if (group.size > 1) for (one in group) try { ask(listOf(one)) } catch (e: Gemini.Unread) { android.util.Log.w(TAG, "a picture was not looked at") }
            }
        }
        // Not looked at: it may show something private, so the file stays on the phone.
        return portion.map { m -> found[m]?.let { m.copy(seen = it.text, hidden = it.private) } ?: if (m.visual) m.copy(hidden = true) else m }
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

    private suspend fun waitForBackup(wa: WhatsAppBackup, after: Long): Boolean {
        val end = SystemClock.elapsedRealtime() + BACKUP
        var size = -1L
        while (SystemClock.elapsedRealtime() < end) {
            val (ready, now) = wa.madeAfter(after, size)
            if (ready) return true
            size = now
            delay(4000)
        }
        return false
    }

    /** [more]: another run goes on from here, so for the site it is not over. */
    private suspend fun finish(people: Int, error: String?, more: Boolean = false): Result {
        settings.saveStatus(people, error)
        report(if (more) "running" else "done", people, error)
        return Result.success()
    }

    /** Leaves in Drive how the run stands. The summaries do not depend on it, so a failure here stops nothing. */
    private suspend fun report(state: String, updated: Int = 0, error: String? = null) {
        val run = JSONObject().put("v", 1).put("state", state).put("at", System.currentTimeMillis()).put("backup", backup)
            .put("done", done).put("of", of).put("updated", updated).put("error", error ?: "").put("press", press)
        try { drive.call { it.saveRun(run) } } catch (e: CancellationException) { throw e } catch (e: Exception) { android.util.Log.w(TAG, "the site was not told: ${e.javaClass.simpleName}") }
    }

    /** The site's people.json, so a change of the prompt needs no new app; without it, the copy built into the app. */
    private fun loadAsk(): Triple<Ask, Ask, Ask> {
        fun both(text: String) = Triple(Ask.people(text), Ask.voice(text), Ask.look(text))
        return runCatching { both(Web.get(ctx.getString(R.string.site_url).substringBefore('?') + "people.json")) }.getOrNull()
            ?: both(ctx.assets.open("people.json").use { it.readBytes().decodeToString() })
    }

    companion object {
        private const val TAG = "KanibarPeople"
        private const val NAME = "people-summaries"
        /** Between two requests, for the free tier. */
        private const val PAUSE = 5000L
        /** No new request after this long: Android stops a background run at about ten minutes. */
        private const val RUN = 6 * 60_000L
        /** The longest wait for a new backup of WhatsApp. */
        private const val BACKUP = 150_000L
        private const val MAX_MEDIA = 15_000_000L
        private const val PRESS = "press"
        private const val AFTER = "after"

        /** Summarizes what is new, after a run already going. Nothing while it is off. */
        fun start(context: Context) {
            if (PeopleSettings(context).on) enqueue(context, ExistingWorkPolicy.APPEND_OR_REPLACE)
        }

        /** Everything a run needs is set up in the WhatsApp screen. */
        fun ready(context: Context): Boolean =
            PeopleSettings(context).on && ReaderSettings(context).hasKey && WhatsAppBackup(context).run { canRead && hasKey }

        /** The site's button, after [press] went as it did: at once, also when an earlier run waits to try again. One that is
         *  reading now is left to finish. A backup asked for is waited for until there is one from [after]. */
        suspend fun now(context: Context, press: String, after: Long) = withContext(Dispatchers.IO) {
            val runs = WorkManager.getInstance(context).getWorkInfosForUniqueWork(NAME).get().map { it.state }
            when {
                WorkInfo.State.RUNNING !in runs -> enqueue(context, ExistingWorkPolicy.REPLACE, press, after)
                WorkInfo.State.BLOCKED !in runs -> enqueue(context, ExistingWorkPolicy.APPEND_OR_REPLACE, press, after)
            }
        }

        private fun enqueue(context: Context, policy: ExistingWorkPolicy, press: String = "", after: Long = 0L) {
            WorkManager.getInstance(context).enqueueUniqueWork(NAME, policy,
                OneTimeWorkRequestBuilder<PeopleWorker>()
                    .setInputData(workDataOf(PRESS to press, AFTER to after))
                    .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.MINUTES).build())
        }
    }
}
