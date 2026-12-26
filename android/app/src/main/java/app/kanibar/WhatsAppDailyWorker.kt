package app.kanibar

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.time.Duration
import java.time.LocalDateTime
import java.util.concurrent.TimeUnit

/**
 * WhatsApp's morning run: reads the backup made in the night and sends the new PDFs of the chosen
 * contacts and groups, from the last [DAYS] days, to the site's inbox in Drive. Pictures are not sent,
 * unless the owner turned that on for a group (most are
 * not invoices, and each file is read by Gemini): a notification says how many new ones wait in the
 * WhatsApp screen. [ReadWorker] then reads what was sent, or the site does the next time it is open.
 */
class WhatsAppDailyWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val ctx = applicationContext
        val wa = WhatsAppBackup(ctx)
        PeopleWorker.start(ctx) // the people tab's summaries, from the same backup (a run of its own)
        if (!wa.auto || !wa.ready) return@withContext Result.success()
        try {
            val summary = wa.read()
            val handled = wa.handled()
            val open = summary.files.filter { it.at >= since() && it.path !in handled && wa.file(it).exists() }
            val picturesSince = wa.groups.associate { it.jid to it.picturesSince }
            val (take, ask) = open.partition { WaBackup.goesByItself(it.mime, it.at, picturesSince[it.groupJid] ?: 0L) }
            val pictures = ask.count { it.at > wa.autoSeen }

            val r = if (take.isEmpty()) WhatsAppSender.Result(0, 0, 0, null) else WhatsAppSender.send(ctx, wa, take)
            if (r.failed > 0 && runAttemptCount < 2) return@withContext Result.retry()
            summary.files.maxOfOrNull { it.at }?.let { if (it > wa.autoSeen) wa.autoSeen = it }
            ReadWorker.start(ctx) // what was left from before too
            wa.saveAutoStatus(imported = r.sent, pictures = pictures, error = if (r.failed > 0) ctx.getString(R.string.wa_sent_failed, r.failed, r.error) else null)
            val parts = buildList {
                if (r.sent > 0) add(ctx.getString(R.string.wa_auto_imported, r.sent))
                if (pictures > 0) add(ctx.getString(R.string.wa_auto_pictures, pictures))
                if (r.failed > 0) add(ctx.getString(R.string.wa_sent_failed, r.failed, r.error))
                if (summary.missed.isNotEmpty()) add(ctx.getString(R.string.wa_auto_missed))
            }
            if (parts.isNotEmpty()) notify(ctx, parts.joinToString(" · "), toSite = r.sent > 0 && pictures == 0 && r.failed == 0)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.w(TAG, "morning run failed", e)
            // Trying again does not help a wrong key or a missing sign-in.
            val lasting = e is WaBackup.WrongKey || e is WhatsAppSender.NeedsSignIn
            if (!lasting && runAttemptCount < 2) return@withContext Result.retry()
            val error = errorText(ctx, e)
            wa.saveAutoStatus(error = error)
            notify(ctx, ctx.getString(R.string.wa_auto_failed, error), toSite = false)
        }
        Result.success()
    }

    companion object {
        private const val TAG = "WhatsAppDaily"
        private const val UNIQUE_NAME = "daily-whatsapp-import"
        private const val CHANNEL = "whatsapp_daily"
        const val PDF = "application/pdf"
        /** WhatsApp backs up in the night; the run comes after. */
        private const val HOUR = 8
        /** How far back files are offered and sent. */
        const val DAYS = 60

        fun since(): Long = System.currentTimeMillis() - DAYS * 24L * 3600 * 1000

        fun errorText(context: Context, e: Throwable): String = when {
            e is WaBackup.WrongKey -> context.getString(R.string.wa_wrong_key)
            e is WhatsAppSender.NeedsSignIn -> context.getString(R.string.wa_need_drive)
            e is IllegalStateException && e.message == "no backup" -> context.getString(R.string.wa_no_backup)
            else -> e.message ?: e.javaClass.simpleName
        }

        /** Keeps the morning run scheduled while it is on (the time already set stays), or cancels it. */
        fun schedule(context: Context) {
            val wm = WorkManager.getInstance(context)
            if (!WhatsAppBackup(context).auto && !PeopleSettings(context).on) { wm.cancelUniqueWork(UNIQUE_NAME); return }
            val now = LocalDateTime.now()
            var next = now.toLocalDate().atTime(HOUR, 0)
            if (!next.isAfter(now)) next = next.plusDays(1)
            val request = PeriodicWorkRequestBuilder<WhatsAppDailyWorker>(1, TimeUnit.DAYS)
                .setInitialDelay(Duration.between(now, next).toMinutes(), TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).setRequiresBatteryNotLow(true).build())
                .build()
            wm.enqueueUniquePeriodicWork(UNIQUE_NAME, ExistingPeriodicWorkPolicy.KEEP, request)
        }

        /** One run now, besides the morning one. */
        fun runNow(context: Context) {
            WorkManager.getInstance(context).enqueueUniqueWork(
                "$UNIQUE_NAME-now", ExistingWorkPolicy.KEEP,
                OneTimeWorkRequestBuilder<WhatsAppDailyWorker>()
                    .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build(),
            )
        }

        private fun notify(context: Context, text: String, toSite: Boolean) {
            if (Build.VERSION.SDK_INT >= 33 &&
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            ) return
            val nm = context.getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(NotificationChannel(CHANNEL, context.getString(R.string.wa_auto_channel), NotificationManager.IMPORTANCE_DEFAULT))
            val target = if (toSite) siteIntent(context, sent = true) else Intent(context, WhatsAppActivity::class.java)
            val open = PendingIntent.getActivity(context, if (toSite) 1 else 0, target, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            nm.notify(
                1,
                NotificationCompat.Builder(context, CHANNEL)
                    .setSmallIcon(R.drawable.ic_notification)
                    .setContentTitle(context.getString(R.string.wa_title))
                    .setContentText(text)
                    .setStyle(NotificationCompat.BigTextStyle().bigText(text))
                    .setContentIntent(open)
                    .setAutoCancel(true)
                    .build(),
            )
        }
    }
}
