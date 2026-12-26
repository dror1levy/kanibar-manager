package app.kanibar

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.ContactsContract
import android.provider.Settings
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.lifecycleScope
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.CommonStatusCodes
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.time.Instant
import java.time.ZoneId

/** Opens the site; after files were [sent], it is told to take them from Drive (`wa=1`, app.js takeInbox). */
fun siteIntent(context: Context, sent: Boolean): Intent =
    Intent(Intent.ACTION_VIEW, Uri.parse(context.getString(R.string.site_url) + if (sent) "&wa=1" else ""))
        .setClassName(context, "com.google.androidbrowserhelper.trusted.LauncherActivity")

/** Invoices from chosen WhatsApp contacts and groups: setting up, reading the backup, choosing files and sending them to the site. */
class WhatsAppActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // The people tab's button (WA_NOW in importer.js): has WhatsApp make a backup when it can (WaBackupService), starts the
        // reading and goes straight back to the site. When something is not set up yet, the screen opens to do it.
        if (savedInstanceState == null && intent?.data?.getQueryParameter("now") == "1") {
            if (PeopleWorker.ready(applicationContext)) {
                lifecycleScope.launch {
                    val why = WaBackupService.start(applicationContext)
                    if (why == null) { finish(); return@launch }
                    val ok = runCatching { PeopleWorker.now(applicationContext, why, 0L) }.isSuccess
                    Toast.makeText(applicationContext, if (ok) R.string.people_now else R.string.people_now_failed, Toast.LENGTH_SHORT).show()
                    finish()
                }
                return
            }
            Toast.makeText(applicationContext, R.string.people_now_setup, Toast.LENGTH_LONG).show()
        }
        enableEdgeToEdge()
        setContent {
            val brand = colorResource(R.color.brand)
            MaterialTheme(lightColorScheme(primary = brand, primaryContainer = Color(0xFFFFEFB0), onPrimaryContainer = Color(0xFF17151F), background = colorResource(R.color.page), surface = Color.White, secondary = brand)) {
                // Hebrew only, whatever the phone's language.
                CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                    WhatsAppScreen(onBack = ::finish, onSite = { sent -> startActivity(siteIntent(this, sent)); finish() })
                }
            }
        }
    }
}

private fun ltr(text: String) = "\u2066$text\u2069"
private fun at(ms: Long) = Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault())
private fun dayText(ms: Long) = at(ms).let { ltr("${it.dayOfMonth}.${it.monthValue}.${it.year}") }
private fun timeText(ms: Long) = at(ms).let { ltr("${it.dayOfMonth}.${it.monthValue} %02d:%02d".format(it.hour, it.minute)) }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun WhatsAppScreen(onBack: () -> Unit, onSite: (sent: Boolean) -> Unit) {
    val context = LocalContext.current
    val wa = remember { WhatsAppBackup(context.applicationContext) }
    val scope = rememberCoroutineScope()
    var canRead by remember { mutableStateOf(wa.canRead) }
    var hasKey by remember { mutableStateOf(wa.hasKey) }
    /** The key kept does not open the backup: the card to give another is shown again. */
    var wrongKey by remember { mutableStateOf(false) }
    /** Null until it is known. */
    var signedIn by remember { mutableStateOf<Boolean?>(null) }
    var contacts by remember { mutableStateOf(wa.contacts) }
    var groups by remember { mutableStateOf(wa.groups) }
    /** The groups to choose from, while the list is open. */
    var groupList by remember { mutableStateOf<List<WhatsAppBackup.Group>?>(null) }
    val anyChosen = contacts.isNotEmpty() || groups.isNotEmpty()
    var summary by remember { mutableStateOf<WhatsAppBackup.Summary?>(null) }
    var backupAt by remember { mutableStateOf<Long?>(null) }
    var handled by remember { mutableStateOf(wa.handled()) }
    var auto by remember { mutableStateOf(wa.auto) }
    val reader = remember { ReaderSettings(context.applicationContext) }
    var reads by remember { mutableStateOf(reader.hasKey) }
    var readStatus by remember { mutableStateOf(reader.status()) }
    // Until the first look at the phone nothing is said (not "no backup", not "not read").
    var loaded by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var said by remember { mutableStateOf<String?>(null) }
    var viewing by remember { mutableStateOf<WhatsAppBackup.WaFile?>(null) }
    var showAll by remember { mutableStateOf(false) }

    suspend fun look() {
        withContext(Dispatchers.IO) { summary = wa.summary(); backupAt = if (canRead) wa.backupAt() else null; handled = wa.handled() }
        reads = reader.hasKey; readStatus = reader.status()
        loaded = true
    }
    // What was left unread goes on when the screen opens.
    LaunchedEffect(Unit) { ReadWorker.start(context.applicationContext) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { canRead = wa.canRead; scope.launch { look() } }

    // --- Drive ---
    val configText = stringResource(R.string.wa_drive_config)
    val accountText = stringResource(R.string.wa_drive_account, DriveAuth.EMAIL)
    fun driveError(e: Throwable) { error = if (e is ApiException && (e.statusCode == CommonStatusCodes.DEVELOPER_ERROR || "UNREGISTERED" in e.message.orEmpty())) configText else "$accountText (${e.message})" }
    val consent = rememberLauncherForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { r ->
        // Why it did not work is only in the answer Google's screen gives back.
        runCatching { Identity.getAuthorizationClient(context).getAuthorizationResultFromIntent(r.data) }
            .onSuccess { signedIn = it.accessToken != null; if (signedIn == false) error = accountText }
            .onFailure { android.util.Log.w("KanibarDrive", "sign-in not completed", it); signedIn = false; driveError(it) }
    }
    fun signIn() {
        error = null
        scope.launch {
            runCatching { DriveAuth.authorize(context) }.onSuccess { r ->
                val ask = r.pendingIntent
                if (r.hasResolution() && ask != null) consent.launch(IntentSenderRequest.Builder(ask.intentSender).build()) else signedIn = r.accessToken != null
            }.onFailure(::driveError)
        }
    }
    LaunchedEffect(Unit) { signedIn = runCatching { DriveAuth.silentToken(context) != null }.getOrDefault(false) }

    // --- the key from the owner's other app ---
    val takeKey = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        val key = r.data?.getStringExtra(TakeKey.EXTRA_KEY)
        when {
            r.resultCode == Activity.RESULT_OK && key != null && wa.saveKey(key) -> { hasKey = true; wrongKey = false; error = null; said = context.getString(R.string.wa_key_taken) }
            r.resultCode == TakeKey.RESULT_NO_KEY -> error = context.getString(R.string.wa_key_none_there)
            else -> error = context.getString(R.string.wa_key_not_taken)
        }
    }

    // --- reading and sending ---
    val fullText = stringResource(R.string.wa_reading_full)
    val addText = stringResource(R.string.wa_reading_add)
    val readingText = stringResource(R.string.wa_reading)
    fun read() {
        if (busy != null || !anyChosen) return
        busy = readingText; error = null; said = null
        val before = summary?.files?.map { it.path }?.toSet()
        scope.launch {
            val r = withContext(Dispatchers.IO) { runCatching { wa.read { step, of -> busy = (if (step == 1) fullText else addText).format(step, of) } } }
            busy = null
            r.onSuccess { s ->
                look()
                val fresh = before?.let { b -> s.files.count { it.path !in b } }
                said = when (fresh) {
                    null -> context.getString(R.string.wa_result_first)
                    0 -> context.getString(R.string.wa_result_no_new)
                    else -> context.getString(R.string.wa_result_new, fresh)
                }
            }.onFailure { wrongKey = it is WaBackup.WrongKey; error = WhatsAppDailyWorker.errorText(context, it) }
        }
    }
    fun openGroups() {
        if (busy != null) return
        busy = context.getString(R.string.wa_groups_reading); error = null; said = null
        scope.launch {
            val r = withContext(Dispatchers.IO) { runCatching { wa.listGroups() } }
            busy = null
            r.onSuccess { groupList = it }.onFailure { wrongKey = it is WaBackup.WrongKey; error = WhatsAppDailyWorker.errorText(context, it) }
        }
    }
    fun send(take: List<WhatsAppBackup.WaFile>, skip: List<String>) {
        if (busy != null) return
        busy = context.getString(R.string.wa_uploading, 0, take.size); error = null; said = null
        scope.launch {
            val r = runCatching { WhatsAppSender.send(context.applicationContext, wa, take) { i, n -> busy = context.getString(R.string.wa_uploading, i, n) } }
            r.onSuccess {
                wa.markHandled(emptyList(), skip)
                if (it.failed > 0) error = context.getString(R.string.wa_sent_failed, it.failed, it.error)
                else said = context.getString(if (reader.hasKey) R.string.wa_sent_reading else R.string.wa_sent, it.sent + it.known)
            }.onFailure {
                if (it is WhatsAppSender.NeedsSignIn) signedIn = false
                error = WhatsAppDailyWorker.errorText(context, it)
            }
            busy = null
            look()
            if (r.getOrNull()?.failed == 0) onSite(true)
        }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.wa_title)) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = stringResource(R.string.back)) } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
            )
        },
    ) { inner ->
        val names = contacts.associate { it.phone to it.name }
        val picturesSince = groups.associate { it.jid to it.picturesSince }
        val all = summary?.files.orEmpty().filter { (it.phone in names || it.groupJid in picturesSince) && it.at >= WhatsAppDailyWorker.since() }
        val shown = if (showAll) all else all.filter { it.path !in handled }
        // What the morning run would send is taken at first; other pictures and files dealt with before are not.
        var off by remember(shown) { mutableStateOf(shown.filter { !WaBackup.goesByItself(it.mime, it.at, picturesSince[it.groupJid] ?: 0L) || it.path in handled }.map { it.path }.toSet()) }
        val present = remember(shown) { shown.filter { wa.file(it).exists() }.map { it.path }.toSet() }
        val ready = canRead && hasKey && signedIn == true && anyChosen

        LazyColumn(Modifier.padding(inner).padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            error?.let { item { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium) } }
            said?.let { item {
                Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.primaryContainer).padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(it, Modifier.weight(1f), color = MaterialTheme.colorScheme.onPrimaryContainer, style = MaterialTheme.typography.bodyMedium)
                    TextButton(onClick = { onSite(false) }) { Text(stringResource(R.string.wa_open_site)) }
                }
            } }
            busy?.let { item { Column { LinearProgressIndicator(Modifier.fillMaxWidth()); Text(it, style = MaterialTheme.typography.bodySmall) } } }

            // What is still missing, one card each.
            if (!canRead) item {
                Section(stringResource(R.string.wa_access_title)) {
                    Hint(stringResource(R.string.wa_access_hint))
                    Button(onClick = {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) context.startActivity(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:${context.packageName}")))
                    }, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.wa_access_button)) }
                }
            }
            if (signedIn == false) item {
                Section(stringResource(R.string.wa_drive_title)) {
                    Hint(stringResource(R.string.wa_drive_hint, DriveAuth.EMAIL))
                    Button(onClick = ::signIn, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.wa_drive_button)) }
                }
            }
            if (!hasKey || wrongKey) item {
                Section(stringResource(R.string.wa_key_title)) {
                    Hint(stringResource(R.string.wa_key_hint))
                    if (TakeKey.possible(context)) {
                        Button(onClick = {
                            error = null; said = null
                            try { takeKey.launch(TakeKey.intent()) } catch (e: ActivityNotFoundException) { error = context.getString(R.string.wa_key_old_app) }
                        }, enabled = busy == null, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.wa_key_take)) }
                        Hint(stringResource(R.string.wa_key_or))
                    }
                    var text by remember { mutableStateOf("") }
                    OutlinedTextField(text, { text = it }, label = { Text(stringResource(R.string.wa_key_label)) },
                        visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth(),
                        supportingText = { Text(stringResource(R.string.wa_key_count, text.count { it.isLetterOrDigit() })) })
                    Button(onClick = { if (wa.saveKey(text)) { text = ""; hasKey = true; wrongKey = false; error = null } }, enabled = WaBackup.parseKey(text) != null, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.wa_key_save)) }
                }
            }

            if (canRead && hasKey && anyChosen) item {
                Section(stringResource(R.string.wa_backup_title)) {
                    val b = backupAt; val s = summary
                    if (!loaded) LinearProgressIndicator(Modifier.fillMaxWidth()) else {
                        Text(if (b != null) stringResource(R.string.wa_backup_at, timeText(b)) else stringResource(R.string.wa_no_backup), style = MaterialTheme.typography.bodyMedium)
                        s?.let { Hint(stringResource(R.string.wa_read_at, timeText(it.readAt))) }
                        val note = when {
                            s == null || contacts.any { it.phone !in s.phones } || groups.any { it.jid !in s.groups } -> R.string.wa_stale
                            b != null && b > s.backupAt -> R.string.wa_newer_backup
                            else -> null
                        }
                        if (note != null) Text(stringResource(note), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.primary)
                        s?.missed?.maxOrNull()?.let { Text(stringResource(R.string.wa_missed, dayText(it)), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium) }
                        OutlinedButton(onClick = ::read, enabled = b != null && busy == null, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.wa_read)) }
                    }
                }
            }

            if (ready && summary != null) {
                item {
                    Column {
                        Text(stringResource(R.string.wa_files_title), style = MaterialTheme.typography.titleMedium)
                        val hidden = all.count { it.path in handled }
                        if (shown.isEmpty()) Hint(stringResource(if (hidden > 0) R.string.wa_files_none_new else R.string.wa_files_none, WhatsAppDailyWorker.DAYS))
                        if (hidden > 0) Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(stringResource(if (showAll) R.string.wa_handled_shown else R.string.wa_handled_hidden, hidden), Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                            TextButton(onClick = { showAll = !showAll }) { Text(stringResource(if (showAll) R.string.wa_handled_hide else R.string.wa_handled_show)) }
                        }
                        if (shown.size > 1) Row {
                            TextButton(onClick = { off = emptySet() }) { Text(stringResource(R.string.wa_pick_all)) }
                            TextButton(onClick = { off = shown.map { it.path }.toSet() }) { Text(stringResource(R.string.wa_pick_none)) }
                            TextButton(onClick = { off = shown.filter { it.mime != WhatsAppDailyWorker.PDF }.map { it.path }.toSet() }) { Text(stringResource(R.string.wa_pick_pdf)) }
                        }
                    }
                }
                items(shown, key = { it.path }) { f ->
                    val there = f.path in present
                    val state = when (handled[f.path]) {
                        WhatsAppBackup.IMPORTED -> stringResource(R.string.wa_was_imported)
                        WhatsAppBackup.SKIPPED -> stringResource(R.string.wa_was_skipped)
                        else -> null
                    }
                    val toggle = { off = if (f.path in off) off - f.path else off + f.path }
                    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(Color.White).clickable(enabled = there, onClick = toggle).padding(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = there && f.path !in off, enabled = there, onCheckedChange = { toggle() })
                        Column(Modifier.weight(1f)) {
                            Text(f.name, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
                            Hint(listOfNotNull(state, WhatsAppSender.senderName(context, names, f.phone)?.let { if (it.startsWith("+")) ltr(it) else it }, f.group, dayText(f.at), if (there) null else stringResource(R.string.wa_file_missing)).joinToString(" · "))
                        }
                        if (there) Thumb(wa.file(f), f.mime) { viewing = f }
                    }
                }
                item {
                    val take = shown.filter { it.path !in off && it.path in present }
                    Button(onClick = { send(take, shown.filter { it.path !in handled && it.path in off && it.path in present }.map { it.path }) },
                        enabled = take.isNotEmpty() && busy == null, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.wa_import, take.size)) }
                }
            }

            if (hasKey) item {
                Section(stringResource(R.string.reader_title)) {
                    readStatus?.let { s -> Hint(stringResource(R.string.reader_last, timeText(s.at), listOfNotNull(if (s.read > 0) stringResource(R.string.reader_done, s.read) else null, s.error).joinToString(" · "))) }
                    if (reads) {
                        Hint(stringResource(R.string.reader_on))
                        TextButton(onClick = { reader.forgetKey(); reads = false }) { Text(stringResource(R.string.reader_forget), color = MaterialTheme.colorScheme.error) }
                    } else {
                        Hint(stringResource(R.string.reader_hint))
                        var text by remember { mutableStateOf("") }
                        OutlinedTextField(text, { text = it }, label = { Text(stringResource(R.string.reader_label)) }, singleLine = true,
                            visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
                        Button(onClick = { if (reader.saveKey(text)) { text = ""; reads = true; readStatus = reader.status(); ReadWorker.start(context.applicationContext) } },
                            enabled = Gemini.parseKey(text) != null, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.reader_save)) }
                    }
                }
            }
            item {
                val people = remember { PeopleSettings(context.applicationContext) }
                var on by remember { mutableStateOf(people.on) }
                var presses by remember { mutableStateOf(WaBackupService.on) }
                LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { presses = WaBackupService.on }
                Section(stringResource(R.string.people_title), trailing = {
                    Switch(checked = on, enabled = on || (hasKey && reads), onCheckedChange = { on = it; people.on = it; WhatsAppDailyWorker.schedule(context); PeopleWorker.start(context.applicationContext) })
                }) {
                    Hint(stringResource(R.string.people_hint))
                    if (!hasKey || !reads) Hint(stringResource(R.string.people_need_key))
                    people.status()?.let { s -> Hint(stringResource(R.string.people_last, timeText(s.at), listOfNotNull(stringResource(R.string.people_done, s.people), s.error).joinToString(" · "))) }
                    if (on) {
                        val stopped = !presses && remember(presses) { WaBackupService.allowed(context) }
                        Hint(stringResource(if (presses) R.string.backup_on else if (stopped) R.string.backup_stopped else R.string.backup_off))
                        // Xiaomi closes apps in the background, and starts a service again only for those allowed here.
                        val autostart = remember { Intent().setClassName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity") }
                        if (Build.MANUFACTURER.equals("xiaomi", true)) OutlinedButton(onClick = { runCatching { context.startActivity(autostart) } }, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.backup_autostart)) }
                        if (!presses) Button(onClick = { context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.backup_open_settings)) }
                    }
                    if (on) TextButton(onClick = { PeopleWorker.start(context.applicationContext) }) { Text(stringResource(R.string.wa_auto_run_now)) }
                }
            }
            item { Contacts(contacts) { contacts = it; wa.contacts = it } }
            item { Groups(groups, canAdd = canRead && hasKey && busy == null, onAdd = ::openGroups) { groups = it; wa.groups = it } }
            item {
                val askNotifications = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
                LaunchedEffect(ready) { if (ready && auto && Build.VERSION.SDK_INT >= 33) askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS) }
                Section(stringResource(R.string.wa_auto_title), trailing = {
                    Switch(checked = auto, onCheckedChange = { auto = it; wa.auto = it; WhatsAppDailyWorker.schedule(context) })
                }) {
                    Hint(stringResource(R.string.wa_auto_hint))
                    wa.autoStatus()?.let { a ->
                        val what = a.error ?: listOfNotNull(
                            a.imported.takeIf { it > 0 }?.let { stringResource(R.string.wa_auto_imported, it) },
                            a.pictures.takeIf { it > 0 }?.let { stringResource(R.string.wa_auto_pictures, it) },
                        ).joinToString(" · ").ifEmpty { stringResource(R.string.wa_auto_nothing) }
                        Hint(stringResource(R.string.wa_auto_last, timeText(a.at), what))
                    }
                    if (auto && ready) TextButton(onClick = { WhatsAppDailyWorker.runNow(context) }) { Text(stringResource(R.string.wa_auto_run_now)) }
                    if (hasKey) TextButton(onClick = { wa.forget(); hasKey = false; wrongKey = false; summary = null }) { Text(stringResource(R.string.wa_forget), color = MaterialTheme.colorScheme.error) }
                }
            }
            item { Box(Modifier.size(24.dp)) }
        }
    }

    groupList?.let { list ->
        GroupPicker(list.filter { g -> groups.none { it.jid == g.jid } }, onClose = { groupList = null }) { g -> groups = groups + g; wa.groups = groups; groupList = null }
    }

    viewing?.let { f ->
        val pages by produceState<Result<List<Bitmap>>?>(null, f) {
            value = withContext(Dispatchers.IO) { runCatching { Preview.decodePages(wa.file(f).readBytes(), f.mime, context.cacheDir) } }
        }
        Viewer(pages) { viewing = null }
    }
}

@Composable
private fun Hint(text: String) = Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)

@Composable
private fun Section(title: String, trailing: @Composable () -> Unit = {}, content: @Composable ColumnScope.() -> Unit) {
    Card(colors = CardDefaults.cardColors(containerColor = Color.White)) {
        Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) { Text(title, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium); trailing() }
            content()
        }
    }
}

/** Whose files are read. The phone's own picker: the app sees only the one contact picked. */
@Composable
private fun Contacts(contacts: List<WhatsAppBackup.Contact>, onChange: (List<WhatsAppBackup.Contact>) -> Unit) {
    val context = LocalContext.current
    var error by remember { mutableStateOf<String?>(null) }
    val noNumber = stringResource(R.string.wa_no_number)
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val uri = result.data?.data ?: return@rememberLauncherForActivityResult
        val picked = runCatching {
            context.contentResolver.query(uri, arrayOf(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER), null, null, null)?.use { c ->
                if (c.moveToFirst()) (c.getString(0) ?: "") to (c.getString(1) ?: "") else null
            }
        }.getOrNull() ?: return@rememberLauncherForActivityResult
        val phone = WaBackup.normalizePhone(picked.second)
        if (phone == null) { error = noNumber; return@rememberLauncherForActivityResult }
        error = null
        onChange(contacts.filter { it.phone != phone } + WhatsAppBackup.Contact(picked.first.ifBlank { "+$phone" }, phone))
    }
    Section(stringResource(R.string.wa_contacts_title)) {
        Hint(stringResource(R.string.wa_contacts_hint))
        if (contacts.isEmpty()) Text(stringResource(R.string.wa_contacts_none), style = MaterialTheme.typography.bodyMedium)
        for (c in contacts) Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { Text(c.name, style = MaterialTheme.typography.bodyMedium); Hint(ltr("+${c.phone}")) }
            IconButton(onClick = { onChange(contacts - c) }) { Icon(Icons.Filled.Close, contentDescription = stringResource(R.string.wa_contact_remove)) }
        }
        OutlinedButton(onClick = { pick.launch(Intent(Intent.ACTION_PICK, ContactsContract.CommonDataKinds.Phone.CONTENT_URI)) }, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.wa_contact_add)) }
        error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium) }
    }
}

/** The groups whose files are read, whoever sent them, each with its switch for sending pictures too. */
@Composable
private fun Groups(groups: List<WhatsAppBackup.Group>, canAdd: Boolean, onAdd: () -> Unit, onChange: (List<WhatsAppBackup.Group>) -> Unit) {
    Section(stringResource(R.string.wa_groups_title)) {
        Hint(stringResource(R.string.wa_groups_hint))
        if (groups.isEmpty()) Text(stringResource(R.string.wa_groups_none), style = MaterialTheme.typography.bodyMedium)
        for (g in groups) Column {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(g.name, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                IconButton(onClick = { onChange(groups - g) }) { Icon(Icons.Filled.Close, contentDescription = stringResource(R.string.wa_contact_remove)) }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) { Hint(stringResource(R.string.wa_group_pictures)) }
                // Only pictures from now on: those already there would all be read at once.
                Switch(checked = g.picturesSince > 0, onCheckedChange = { on -> onChange(groups.map { if (it.jid == g.jid) it.copy(picturesSince = if (on) System.currentTimeMillis() else 0L) else it }) })
            }
        }
        OutlinedButton(onClick = onAdd, enabled = canAdd, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.wa_group_add)) }
    }
}

@Composable
private fun GroupPicker(list: List<WhatsAppBackup.Group>, onClose: () -> Unit, onPick: (WhatsAppBackup.Group) -> Unit) {
    var search by remember { mutableStateOf("") }
    val shown = list.filter { it.name.contains(search.trim(), ignoreCase = true) }
    AlertDialog(
        onDismissRequest = onClose,
        confirmButton = { TextButton(onClick = onClose) { Text(stringResource(R.string.close)) } },
        title = { Text(stringResource(R.string.wa_group_add)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(search, { search = it }, label = { Text(stringResource(R.string.wa_group_search)) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                if (shown.isEmpty()) Hint(stringResource(R.string.wa_group_not_found))
                LazyColumn(Modifier.heightIn(max = 380.dp)) {
                    items(shown, key = { it.jid }) { g -> Text(g.name, Modifier.fillMaxWidth().clickable { onPick(g) }.padding(vertical = 14.dp), style = MaterialTheme.typography.bodyLarge) }
                }
            }
        },
    )
}

/** A few pictures made at a time, so a long list does not choke the phone. */
private val thumbs = Dispatchers.IO.limitedParallelism(3)

@Composable
private fun Thumb(file: File, mime: String, onClick: () -> Unit) {
    val bitmap by produceState<Bitmap?>(null, file.path) { value = withContext(thumbs) { Preview.thumbnail(file, mime) } }
    Box(Modifier.size(60.dp).clip(RoundedCornerShape(8.dp)).background(MaterialTheme.colorScheme.surfaceVariant).clickable(onClick = onClick)) {
        bitmap?.let { Image(it.asImageBitmap(), contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.size(60.dp)) }
    }
}
