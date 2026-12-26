package app.kanibar

import android.Manifest
import android.accessibilityservice.AccessibilityService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.provider.Settings
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.Toast
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Presses WhatsApp's own "back up" button for the people tab (owner, 2026-12-26), as an accessibility service the owner turns on
 * once in the phone's settings. It acts only after the site's button was pressed: opens WhatsApp, goes by [BackupPath] to
 * the backup screen, presses once and comes back; [PeopleWorker] then waits for the new backup and reads it. It keeps and
 * sends nothing of what is on the screen.
 */
class WaBackupService : AccessibilityService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var job: Job? = null

    override fun onServiceConnected() { instance = this }
    override fun onUnbind(intent: Intent?): Boolean { instance = null; return super.onUnbind(intent) }
    override fun onDestroy() { if (instance === this) instance = null; scope.cancel(); super.onDestroy() }
    override fun onAccessibilityEvent(event: AccessibilityEvent?) {} // nothing is followed; the screen is looked at only during a press
    override fun onInterrupt() {}

    private fun begin() {
        if (job?.isActive == true) return
        job = scope.launch {
            val pressedAt = System.currentTimeMillis()
            val how = try { withTimeoutOrNull(LONGEST) { press() } ?: FAILED } catch (e: RuntimeException) { android.util.Log.w(TAG, "stopped: ${e.javaClass.simpleName}"); FAILED }
            // Back to the site as it was left.
            packageManager.getLaunchIntentForPackage(packageName)?.let { startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            val ok = runCatching { PeopleWorker.now(applicationContext, how, if (how == MADE) pressedAt else 0L) }.isSuccess
            Toast.makeText(applicationContext, if (ok) R.string.people_now else R.string.people_now_failed, Toast.LENGTH_SHORT).show()
        }
    }

    /** [MADE] once WhatsApp has started a backup, [BUSY] when one was already going, [FAILED] when the way was not found. */
    private suspend fun press(): String {
        val open = packageManager.getLaunchIntentForPackage(WHATSAPP) ?: return FAILED
        startActivity(open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
        val path = BackupPath()
        while (true) {
            delay(LOOK)
            when (val step = path.next({ find(it) != null }, label())) {
                is BackupPath.Step.Press -> find(step.id)?.let(::click)
                BackupPath.Step.Scroll -> scrollable(screen())?.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD)
                BackupPath.Step.Wait -> {}
                BackupPath.Step.Busy -> return BUSY
                BackupPath.Step.Start -> {
                    // The screen fills in what is going on a moment after it opens: look again before pressing.
                    delay(SETTLE)
                    if (find(BackupPath.PROGRESS) != null || !BackupPath.isBackup(label())) continue
                    if (find(BackupPath.BUTTON)?.let(::click) != true) return FAILED
                    // Pressed once, whatever comes. A question of WhatsApp's (which account, mobile data) is not answered here.
                    repeat(20) { delay(LOOK); if (find(BackupPath.PROGRESS) != null || BackupPath.isCancel(label())) return MADE }
                    return FAILED
                }
            }
        }
    }

    private fun screen(): AccessibilityNodeInfo? = rootInActiveWindow?.takeIf { it.packageName == WHATSAPP }
    private fun find(id: String): AccessibilityNodeInfo? = screen()?.findAccessibilityNodeInfosByViewId("$WHATSAPP:id/$id")?.firstOrNull { it.isVisibleToUser }
    private fun label(): String? = find(BackupPath.BUTTON)?.text?.toString()
    private fun click(node: AccessibilityNodeInfo): Boolean =
        generateSequence(node) { it.parent }.firstOrNull { it.isClickable }?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true
    private fun scrollable(node: AccessibilityNodeInfo?): AccessibilityNodeInfo? {
        if (node == null || node.isScrollable) return node
        return (0 until node.childCount).firstNotNullOfOrNull { scrollable(node.getChild(it)) }
    }

    companion object {
        private const val TAG = "KanibarBackup"
        private const val WHATSAPP = "com.whatsapp"
        private const val LOOK = 400L
        private const val SETTLE = 1200L
        private const val LONGEST = 40_000L

        // How a press went, for the site (`press` in the run's file, people.js).
        const val MADE = "made"
        const val BUSY = "busy"
        const val FAILED = "failed"
        const val OFF = "off"
        /** Turned on, but the phone closed it and did not start it again. */
        const val STOPPED = "stopped"
        const val NO_WIFI = "nowifi"

        @Volatile private var instance: WaBackupService? = null
        val on: Boolean get() = instance != null

        /** Turned on in the phone's settings, whether or not it is running. */
        fun allowed(context: Context): Boolean {
            val me = ComponentName(context, WaBackupService::class.java)
            return Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty().split(':').any { ComponentName.unflattenFromString(it) == me }
        }

        /**
         * Has the phone start a service that it closed and left closed, the way the switch in its settings does: off and on again.
         * Only when the owner allowed it once from the computer (`adb shell pm grant app.kanibar android.permission.WRITE_SECURE_SETTINGS`),
         * and never one that the owner did not turn on. The other services in the list stay as they are.
         */
        private suspend fun wake(context: Context) {
            if (context.checkSelfPermission(Manifest.permission.WRITE_SECURE_SETTINGS) != PackageManager.PERMISSION_GRANTED) return
            val me = ComponentName(context, WaBackupService::class.java)
            val list = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
            fun put(v: String) = Settings.Secure.putString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, v)
            // On again whatever happens in between, also when the screen that asked is closed.
            withContext(NonCancellable) {
                try { put(list.split(':').filter { ComponentName.unflattenFromString(it) != me }.joinToString(":")); delay(600) } finally { put(list) }
            }
        }

        /** Starts it. Null when it did, or else why not. Only on Wi-Fi: WhatsApp goes on to upload its backup to Google, gigabytes. */
        suspend fun start(context: Context): String? {
            if (instance == null) {
                if (!allowed(context)) return OFF
                // The app may only now have come up, and the phone connects the service a moment later.
                withTimeoutOrNull(3000) { while (instance == null) delay(200) }
                if (instance == null) {
                    runCatching { wake(context) }.onFailure { android.util.Log.w(TAG, "not woken: ${it.javaClass.simpleName}") }
                    withTimeoutOrNull(5000) { while (instance == null) delay(200) }
                }
            }
            val service = instance ?: return STOPPED
            val net = context.getSystemService(ConnectivityManager::class.java)
            if (net.getNetworkCapabilities(net.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) != true) return NO_WIFI
            service.begin()
            return null
        }
    }
}
