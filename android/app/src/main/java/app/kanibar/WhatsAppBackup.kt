package app.kanibar

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.os.Build
import android.os.Environment
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Invoices from chosen WhatsApp contacts (owner, 2026-12-15) and groups (2026-12-26), read from WhatsApp's own encrypted
 * backup on the phone, which says who sent each file. Rules in [WaBackup].
 *
 * The owner picks the contacts first (from the phone's contacts, one at a time); only the PDFs and
 * pictures those contacts sent are kept (when, who, where the file is), nothing of anyone else.
 * From a chosen group everyone's are kept, the owner's own too.
 * The decrypted database, with every chat's messages, is deleted as soon as it was read. The
 * 64-digit key stays in the phone, sealed by the Android keystore.
 */
class WhatsAppBackup(private val context: Context) {

    /** A contact chosen by the owner: [phone] as WhatsApp keeps it (digits with the country code). */
    data class Contact(val name: String, val phone: String)
    /** A group chosen by the owner. [picturesSince]: its pictures from then on are sent by themselves; 0 when they are not. */
    data class Group(val jid: String, val name: String, val picturesSince: Long = 0)
    /**
     * A file [phone] sent, in a chat with the owner or in [group] ([groupJid]). In a chosen group [phone]
     * may be [WaBackup.ME], or empty when the number is not known.
     */
    data class WaFile(val phone: String, val group: String?, val at: Long, val path: String, val mime: String, val name: String, val size: Long, val groupJid: String? = null)
    /**
     * What was read: for the contacts [phones] and the groups [groups] (jids) at the time. [missed]: the times of nightly additions
     * that could not be read (their files are not in [files]).
     */
    data class Summary(val backupAt: Long, val readAt: Long, val phones: Set<String>, val files: List<WaFile>, val missed: List<Long> = emptyList(), val groups: Set<String> = emptySet())

    private val prefs = context.getSharedPreferences("whatsapp", Context.MODE_PRIVATE)
    private val summaryFile get() = File(context.filesDir, "whatsapp.json")

    // The chats chosen before contacts were (a first test build, 2026-12-15): not used any more.
    init { if (prefs.contains("chats")) prefs.edit().remove("chats").apply() }

    // --- the key ---------------------------------------------------------------------------

    val hasKey: Boolean get() = prefs.contains("key")

    /** Keeps the 64 digits sealed by the keystore. False when they are not a key. */
    fun saveKey(text: String): Boolean {
        val root = WaBackup.parseKey(text) ?: return false
        prefs.edit().putString("key", Sealed(ALIAS).seal(root)).apply()
        return true
    }

    /** Forgets the key and all that was read with it (the contacts chosen stay). */
    fun forget() {
        prefs.edit().remove("key").remove("chats").remove("handled")
            .remove("auto_at").remove("auto_imported").remove("auto_pictures").remove("auto_error").remove("auto_seen").apply()
        summaryFile.delete()
        synchronized(LOCK) { File(context.cacheDir, "wa").deleteRecursively() }
    }

    private fun root(): ByteArray = Sealed(ALIAS).open(prefs.getString("key", null) ?: throw IllegalStateException("no key"))

    // --- access and the contacts chosen -----------------------------------------------------------

    /** Reading another app's files needs "all files" access (Android 11 on). */
    val canRead: Boolean get() = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Environment.isExternalStorageManager() else true

    val folder: File get() = File(Environment.getExternalStorageDirectory(), "Android/media/com.whatsapp/WhatsApp")

    var contacts: List<Contact>
        get() = runCatching {
            JSONArray(prefs.getString("contacts", "[]")).let { a -> (0 until a.length()).map { a.getJSONObject(it).let { o -> Contact(o.getString("name"), o.getString("phone")) } } }
        }.getOrDefault(emptyList())
        set(v) {
            prefs.edit().putString("contacts", JSONArray(v.map { JSONObject().put("name", it.name).put("phone", it.phone) }).toString()).apply()
        }

    var groups: List<Group>
        get() = runCatching {
            JSONArray(prefs.getString("groups", "[]")).let { a -> (0 until a.length()).map { a.getJSONObject(it).let { o -> Group(o.getString("jid"), o.getString("name"), o.optLong("picturesSince")) } } }
        }.getOrDefault(emptyList())
        set(v) {
            prefs.edit().putString("groups", JSONArray(v.map { JSONObject().put("jid", it.jid).put("name", it.name).put("picturesSince", it.picturesSince) }).toString()).apply()
        }

    // --- what the owner already did with each file ------------------------------------------------

    /**
     * Files already dealt with (owner, 2026-12-15): path -> [IMPORTED] (sent to the import card) or
     * [SKIPPED] (left out when the others were). The next time only the others are offered.
     */
    fun handled(): Map<String, String> = runCatching {
        JSONObject(prefs.getString("handled", "{}")!!).let { o -> o.keys().asSequence().associateWith { o.getString(it) } }
    }.getOrDefault(emptyMap())

    fun markHandled(imported: Collection<String>, skipped: Collection<String>) {
        val all = handled().toMutableMap()
        skipped.forEach { all[it] = SKIPPED }
        imported.forEach { all[it] = IMPORTED }
        prefs.edit().putString("handled", JSONObject(all as Map<*, *>).toString()).apply()
    }

    /**
     * The newest backup's time: its full copy or the last nightly addition after it, whichever is
     * newer. Null when there is no crypt15 backup.
     */
    fun backupAt(): Long? = backupFiles()?.let { (full, adds) -> maxOf(full.lastModified(), adds.maxOfOrNull { it.lastModified() } ?: 0L) }

    /** A backup made after [after] is there and whole: its size stood still between two looks. */
    fun madeAfter(after: Long, sizeBefore: Long): Pair<Boolean, Long> {
        val size = backupFiles()?.let { (full, adds) -> (adds + full).filter { it.lastModified() > after }.sumOf { it.length() } } ?: 0L
        return (size > 0 && size == sizeBefore) to size
    }

    /** The full copy and the nightly additions made after it (oldest first), or null with no backup. */
    private fun backupFiles(): Pair<File, List<File>>? {
        val dbs = File(folder, "Databases")
        val full = File(dbs, "msgstore.db.crypt15").takeIf { it.exists() } ?: return null
        val adds = dbs.listFiles().orEmpty().filter { INCREMENT.matches(it.name) && it.lastModified() >= full.lastModified() }.sortedBy { it.lastModified() }
        return full to adds
    }

    // --- reading -----------------------------------------------------------------------------------

    /** The last reading; one in an older form (every chat's files, before 2026-12-15) is deleted. */
    fun summary(): Summary? {
        if (!summaryFile.exists()) return null
        return runCatching { fromJson(JSONObject(summaryFile.readText())) }.getOrElse { summaryFile.delete(); null }
    }

    /**
     * Decrypts the backup (the full copy and the nightly additions after it) and keeps the files the
     * chosen contacts sent in the last 13 months. [WaBackup.WrongKey] when the key is not this backup's.
     *
     * One reading at a time (2026-12-21): the morning run and the screen's button both decrypt into
     * cache/wa, and each clears it, so one running beside the other lost its database ("ENOENT").
     * The second waits for the first.
     */
    fun read(progress: (step: Int, of: Int) -> Unit = { _, _ -> }): Summary = synchronized(LOCK) { readNow(progress) }

    /**
     * The groups in the backup's full copy, the last used first (to choose from; not kept). A group
     * opened since that copy was made is not there yet.
     */
    fun listGroups(): List<Group> = synchronized(LOCK) {
        val root = root()
        val (full, _) = backupFiles() ?: throw IllegalStateException("no backup")
        val work = File(context.cacheDir, "wa").apply { deleteRecursively(); mkdirs() }
        try {
            openDb(full, root, work, ::groupsIn)
        } finally {
            work.deleteRecursively()
        }
    }

    /** The groups in a full copy, the last used first. */
    private fun groupsIn(db: SQLiteDatabase): List<Group> {
        val order = if ("sort_timestamp" in columns(db, "chat")) "c.sort_timestamp DESC" else "c._id DESC"
        return db.rawQuery("SELECT j.raw_string, c.subject FROM chat c JOIN jid j ON j._id = c.jid_row_id WHERE j.raw_string LIKE '%@g.us' AND c.subject IS NOT NULL ORDER BY $order", null).use { c ->
            buildList { while (c.moveToNext()) c.getString(1).trim().ifBlank { null }?.let { add(Group(c.getString(0), it)) } }
        }.distinctBy { it.jid }
    }

    /** [messages]: what was read; [missed]: a nightly addition could not be, and nothing after it was; [unknownGroups]: those not found; [groups]: all there are. */
    class Said(val messages: List<People.Message>, val missed: Boolean, val unknownGroups: Set<String>, val groups: List<Group>)

    /**
     * The words of the chats with [names] (phone -> name) and in the groups [groupNames] (each a jid or a name), the owner's own too, each chat
     * from its time in [since] ([People.ofPhone], [People.ofGroup]). For the people tab; nothing of it is kept on the phone.
     */
    fun messages(names: Map<String, String>, groupNames: Set<String>, since: Map<String, Long>): Said = synchronized(LOCK) {
        val people = names.map { Contact(it.value, it.key) }
        val wanted = groupNames.associateBy(People::groupKey)
        val root = root()
        val (full, adds) = backupFiles() ?: throw IllegalStateException("no backup")
        val work = File(context.cacheDir, "wa").apply { deleteRecursively(); mkdirs() }
        try {
            val out = LinkedHashMap<List<Any>, People.Message>()
            fun add(source: String, at: Long, fromMe: Boolean, who: String?, text: String?, voice: Boolean, path: String?, mime: String?) {
                val visual = !voice && path != null && People.look(mime) != null
                if (at <= (since[source] ?: return) || (text.isNullOrBlank() && !voice && !visual)) return
                // The same message may be in the full copy (to the millisecond) and in an addition (to the second).
                // Pictures sent together have the same second, and are told apart by their files.
                out.putIfAbsent(listOf(source, at / 1000, fromMe, text.orEmpty(), if (visual) path!!.substringAfterLast('/') else ""), People.Message(source, at, if (fromMe) People.OWNER else who ?: "?", text.orEmpty(), voice && text.isNullOrBlank(), if (voice || visual) path else null, if (voice || visual) mime else null))
            }
            fun nameOf(phone: String?) = phone?.let { names[it] ?: "…${it.takeLast(4)}" }
            val known = Known()
            /** Group jid -> its source. */
            val groupOf = HashMap<String, String>()
            var groups = emptyList<Group>()
            openDb(full, root, work) { db ->
                val tables = tables(db)
                if ("jid" !in tables || "chat" !in tables || "message" !in tables) throw WaBackup.BadFile("tables")
                val media = "message_media" in tables
                groups = groupsIn(db)
                for (g in groups) listOf(People.groupKey(g.jid), People.groupKey(g.name)).firstOrNull { it in wanted }?.let { groupOf[g.jid] = People.ofGroup(it) }
                who(db, tables, people, groupOf.keys, known)
                val chats = HashMap<Long, String>()
                for ((row, chat) in known.chats) (known.groupChats[row]?.let(groupOf::get) ?: known.ids[chat.first]?.let(People::ofPhone))?.let { chats[row] = it }
                if (chats.isEmpty()) return@openDb
                val phones = HashMap<Long, String?>()
                fun sender(row: Long) = phones.getOrPut(row) {
                    known.ids[row] ?: db.rawQuery("SELECT raw_string FROM jid WHERE _id = $row", null).use { c -> if (c.moveToFirst()) c.getString(0)?.let(known::phone) else null }
                }
                // Type 2 is a voice message (or a sound file), 7 WhatsApp's own notices, 13 a moving GIF.
                db.rawQuery("SELECT m.chat_row_id, m.sender_jid_row_id, m.timestamp, m.from_me, m.text_data, m.message_type, ${if (media) "mm.file_path, mm.mime_type" else "NULL, NULL"} FROM message m " +
                    (if (media) "LEFT JOIN message_media mm ON mm.message_row_id = m._id " else "") + "WHERE m.chat_row_id IN (${chats.keys.joinToString()}) AND m.timestamp > ? AND m.message_type != 7",
                    arrayOf((since.values.minOrNull() ?: 0L).toString())).use { c ->
                    while (c.moveToNext()) {
                        val source = chats.getValue(c.getLong(0))
                        val phone = if (source.startsWith("p:")) source.drop(2) else if (c.isNull(1)) null else sender(c.getLong(1))
                        add(source, c.getLong(2), c.getInt(3) == 1, nameOf(phone), c.getString(4), c.getInt(5) == 2, c.getString(6), if (c.getInt(5) == 13) null else c.getString(7))
                    }
                }
            }
            var missed = false
            for (f in adds) {
                // One that does not open: the ones after it wait too, so that no message is passed over as read.
                val list = runCatching { additionMessages(f, root, work) }.onFailure { android.util.Log.w(TAG, "${f.name} not read") }.getOrNull()
                if (list == null) { missed = true; break }
                for (m in list) {
                    val source = groupOf[m.chat] ?: known.jids[m.chat]?.let(People::ofPhone) ?: continue
                    val phone = if (source.startsWith("p:")) source.drop(2) else m.sender?.let { known.jids[it] ?: known.phone(it) }
                    add(source, m.at, m.fromMe, nameOf(phone), m.text, m.voice, m.path, m.mime)
                }
            }
            val found = groupOf.values.toSet()
            return Said(out.values.sortedBy { it.at }, missed, wanted.filterKeys { People.ofGroup(it) !in found }.values.toSet(), groups)
        } finally {
            work.deleteRecursively()
        }
    }

    private fun readNow(progress: (step: Int, of: Int) -> Unit): Summary {
        val people = contacts
        val chosen = groups.map { it.jid }.toSet()
        if (people.isEmpty() && chosen.isEmpty()) throw IllegalStateException("nothing chosen")
        val root = root()
        val (full, adds) = backupFiles() ?: throw IllegalStateException("no backup")
        val work = File(context.cacheDir, "wa").apply { deleteRecursively(); mkdirs() }
        try {
            val since = System.currentTimeMillis() - 400L * 24 * 3600 * 1000
            val files = LinkedHashMap<String, WaFile>()
            val missed = ArrayList<Long>()
            val known = Known()
            for ((i, f) in (listOf(full) + adds).withIndex()) {
                progress(i + 1, adds.size + 1)
                // The full copy must open; a nightly addition that does not is left out, and said.
                val read = runCatching {
                    if (f == full) openDb(f, root, work) { media(it, since, people, chosen, known) }
                    else additions(f, root, work, since, chosen, known)
                }
                if (f == full) read.getOrThrow()
                read.onFailure { android.util.Log.w(TAG, "${f.name} not read", it); missed += f.lastModified() }
                read.getOrNull()?.forEach { files[it.path] = it }
            }
            val newest = maxOf(full.lastModified(), adds.maxOfOrNull { it.lastModified() } ?: 0L)
            val summary = Summary(newest, System.currentTimeMillis(), people.map { it.phone }.toSet(), files.values.sortedByDescending { it.at }, missed, chosen)
            summaryFile.writeText(toJson(summary).toString())
            return summary
        } finally {
            work.deleteRecursively()
        }
    }

    /** Decrypts the full copy (one SQLite file) into [work], reads it with [use], and deletes it. */
    private fun <T> openDb(file: File, root: ByteArray, work: File, use: (SQLiteDatabase) -> T): T {
        val db = File(work, "msgstore.db")
        try {
            decryptTo(file, root, db)
            if (!head(db).startsWith(SQLITE)) throw WaBackup.BadFile("${file.name} is not a database")
            return SQLiteDatabase.openDatabase(db.path, null, SQLiteDatabase.OPEN_READONLY or SQLiteDatabase.NO_LOCALIZED_COLLATORS).use(use)
        } finally {
            work.listFiles().orEmpty().forEach { if (it.name.startsWith("msgstore.db")) it.delete() } // and its -journal and the like
        }
    }

    /**
     * A nightly addition (seen 2026-12-17): a ZIP of what changed since the full copy - JSON files
     * of changed rows, and messages.bin with the new messages ([WaBackup.incrementMessages]). The
     * files [Known]'s contacts sent are taken from the messages; who is who comes from the full copy.
     */
    private fun additions(file: File, root: ByteArray, work: File, since: Long, chosen: Set<String>, known: Known): List<WaFile> {
        val messages = additionMessages(file, root, work)
        val out = ArrayList<WaFile>()
        for (m in messages) {
            if (m.at < since || m.path == null) continue
            val mime = m.mime ?: continue
            if (mime != "application/pdf" && mime !in setOf("image/jpeg", "image/png", "image/heic")) continue
            val sender = m.sender?.let(known.jids::get)
            val inChat = known.jids[m.chat]
            val phone = WaBackup.from(m.fromMe, sender ?: inChat, m.chat in chosen, m.sender?.let(known::phone)) ?: continue
            val inGroup = m.chat.endsWith("@g.us")
            val group = if (inGroup) known.groups[m.chat] else null
            val size = runCatching { file(WaFile(phone, null, 0, m.path, mime, "", 0)).length() }.getOrDefault(0L)
            out += WaFile(phone, group, m.at, m.path, mime, m.name?.ifBlank { null } ?: m.path.substringAfterLast('/'), size, if (inGroup) m.chat else null)
        }
        android.util.Log.i(TAG, "${file.name}: ${messages.size} messages, ${messages.count { it.mime != null }} with a file, ${out.size} from those chosen")
        return out
    }

    /** The messages of a nightly addition; none when nothing new was said. */
    private fun additionMessages(file: File, root: ByteArray, work: File): List<WaBackup.IncMessage> {
        val plain = File(work, "addition")
        try {
            decryptTo(file, root, plain)
            if (!head(plain).startsWith(ZIP)) throw WaBackup.BadFile("${file.name} is not a ZIP")
            val bin = java.util.zip.ZipInputStream(plain.inputStream().buffered(1 shl 16)).use { zip ->
                generateSequence { zip.nextEntry }.firstOrNull { it.name == "messages.bin" }?.let { zip.readBytes() }
            } ?: return emptyList()
            return WaBackup.incrementMessages(bin)
        } finally {
            plain.delete()
        }
    }

    private fun decryptTo(file: File, root: ByteArray, to: File) =
        file.inputStream().buffered(1 shl 16).use { input -> to.outputStream().buffered(1 shl 16).use { WaBackup.decrypt(input, file.length(), root, it) } }

    private fun head(f: File): String = ByteArray(16).let { b -> val n = f.inputStream().use { it.read(b) }; String(b, 0, maxOf(n, 0), Charsets.ISO_8859_1) }

    /**
     * Who is who, gathered from the full copy and kept for the nightly additions, which name people
     * and chats by their jid text: jid row -> phone of a chosen contact, chat row -> (its jid row,
     * its name), jid text -> phone ("…@s.whatsapp.net" and "…@lid"), group jid text -> its name.
     * [lids]: hidden id -> phone of everyone, only while groups are chosen (to say who sent a file).
     */
    private class Known {
        val ids = HashMap<Long, String>()
        val chats = HashMap<Long, Pair<Long, String?>>()
        val jids = HashMap<String, String>()
        val groups = HashMap<String, String>()
        val lids = HashMap<String, String>()
        /** The chosen groups: chat row -> group jid. */
        val groupChats = HashMap<Long, String>()
        fun phone(jid: String): String? = WaBackup.phoneOf(jid) ?: lids[jid]
    }

    /**
     * The PDFs and pictures [people] sent since [since], in their chat with the owner or in a group,
     * and everyone's in the [chosen] groups.
     * WhatsApp now often knows a person by a hidden id ("…@lid") instead of the number; jid_map
     * ties it to the number, so both count as that person. Tables missing in [db] are skipped.
     */
    private fun media(db: SQLiteDatabase, since: Long, people: List<Contact>, chosen: Set<String>, known: Known): List<WaFile> {
        val tables = tables(db)
        who(db, tables, people, chosen, known)
        val ids = known.ids
        val groupChats = known.groupChats
        val senders = HashMap<Long, String?>()
        fun senderPhone(row: Long): String? = senders.getOrPut(row) {
            db.rawQuery("SELECT raw_string FROM jid WHERE _id = $row", null).use { c -> if (c.moveToFirst()) c.getString(0)?.let(known::phone) else null }
        }
        if ((ids.isEmpty() && groupChats.isEmpty()) || "message" !in tables || "message_media" !in tables) return emptyList()
        val mm = columns(db, "message_media")
        val nameCol = if ("media_name" in mm) "mm.media_name" else "NULL"
        val sql = """
            SELECT m.chat_row_id, m.sender_jid_row_id, m.timestamp, mm.file_path, mm.mime_type, $nameCol, mm.file_size, m.from_me
            FROM message m
            JOIN message_media mm ON mm.message_row_id = m._id
            WHERE (m.from_me = 0 OR m.chat_row_id IN (${groupChats.keys.joinToString()})) AND m.timestamp >= ? AND mm.file_path IS NOT NULL
              AND (mm.mime_type = 'application/pdf' OR mm.mime_type IN ('image/jpeg', 'image/png', 'image/heic'))
            ORDER BY m.timestamp DESC
        """.trimIndent()
        val out = ArrayList<WaFile>()
        db.rawQuery(sql, arrayOf(since.toString())).use { c ->
            while (c.moveToNext()) {
                val chat = known.chats[c.getLong(0)]
                val sender = if (c.isNull(1)) null else ids[c.getLong(1)]
                val inChat = chat?.first?.let(ids::get)
                val fromMe = c.getInt(7) == 1
                val groupJid = groupChats[c.getLong(0)]
                val phone = WaBackup.from(fromMe, sender ?: inChat, groupJid != null, if (groupJid == null || fromMe || c.isNull(1)) null else senderPhone(c.getLong(1))) ?: continue
                // A group's name only when it came in a group (a chat with the person has none).
                val group = if (inChat == null) chat?.second?.trim()?.ifBlank { null } else null
                val path = c.getString(3)
                out += WaFile(phone, group, c.getLong(2), path, c.getString(4).orEmpty(), c.getString(5)?.ifBlank { null } ?: path.substringAfterLast('/'), c.getLong(6), groupJid)
            }
        }
        return out
    }

    private fun tables(db: SQLiteDatabase): Set<String> =
        db.rawQuery("SELECT name FROM sqlite_master WHERE type = 'table'", null).use { c -> buildSet { while (c.moveToNext()) add(c.getString(0)) } }

    /**
     * Fills [known] from the full copy: who [people] are in it, its chats, and the [chosen] groups.
     */
    private fun who(db: SQLiteDatabase, tables: Set<String>, people: List<Contact>, chosen: Set<String>, known: Known) {
        val byJid = people.associate { "${it.phone}@s.whatsapp.net" to it.phone }
        val ids = known.ids
        if ("jid" in tables) {
            db.rawQuery("SELECT _id, raw_string FROM jid WHERE raw_string IN (${byJid.keys.joinToString { "?" }})", byJid.keys.toTypedArray()).use { c ->
                while (c.moveToNext()) byJid[c.getString(1)]?.let { ids[c.getLong(0)] = it }
            }
        }
        if ("jid_map" in tables && ids.isNotEmpty()) {
            val map = columns(db, "jid_map")
            if ("lid_row_id" in map && "jid_row_id" in map) {
                db.rawQuery("SELECT lid_row_id, jid_row_id FROM jid_map WHERE jid_row_id IN (${ids.keys.joinToString()})", null).use { c ->
                    while (c.moveToNext()) ids[c.getLong(1)]?.let { ids[c.getLong(0)] = it }
                }
            }
        }
        if ("chat" in tables) {
            db.rawQuery("SELECT _id, jid_row_id, subject FROM chat", null).use { c ->
                while (c.moveToNext()) known.chats[c.getLong(0)] = c.getLong(1) to c.getString(2)
            }
        }
        // The same as text, for the nightly additions.
        if ("jid" in tables) {
            if (ids.isNotEmpty()) db.rawQuery("SELECT _id, raw_string FROM jid WHERE _id IN (${ids.keys.joinToString()})", null).use { c ->
                while (c.moveToNext()) ids[c.getLong(0)]?.let { phone -> c.getString(1)?.let { known.jids[it] = phone } }
            }
            if ("chat" in tables) db.rawQuery("SELECT j.raw_string, c.subject FROM chat c JOIN jid j ON j._id = c.jid_row_id WHERE c.subject IS NOT NULL", null).use { c ->
                while (c.moveToNext()) c.getString(0)?.let { jid -> c.getString(1)?.trim()?.ifBlank { null }?.let { known.groups[jid] = it } }
            }
        }
        val groupChats = known.groupChats
        if (chosen.isNotEmpty() && "jid" in tables && "chat" in tables) {
            db.rawQuery("SELECT c._id, j.raw_string FROM chat c JOIN jid j ON j._id = c.jid_row_id WHERE j.raw_string LIKE '%@g.us'", null).use { c ->
                while (c.moveToNext()) if (c.getString(1) in chosen) groupChats[c.getLong(0)] = c.getString(1)
            }
            if ("jid_map" in tables && columns(db, "jid_map").containsAll(listOf("lid_row_id", "jid_row_id"))) {
                db.rawQuery("SELECT l.raw_string, p.raw_string FROM jid_map m JOIN jid l ON l._id = m.lid_row_id JOIN jid p ON p._id = m.jid_row_id", null).use { c ->
                    while (c.moveToNext()) { val phone = c.getString(1)?.let(WaBackup::phoneOf) ?: continue; c.getString(0)?.let { known.lids[it] = phone } }
                }
            }
        }
    }

    private fun columns(db: SQLiteDatabase, table: String): Set<String> =
        db.rawQuery("PRAGMA table_info($table)", null).use { c -> buildSet { while (c.moveToNext()) add(c.getString(1)) } }

    /** The file on the phone ([WaFile.path] is relative to WhatsApp's folder, or whole in old backups). */
    fun file(f: WaFile): File = if (f.path.startsWith("/")) File(f.path) else File(folder, f.path)

    /** A voice message's recording, by the path WhatsApp keeps. */
    fun recording(path: String): File = if (path.startsWith("/")) File(path) else File(folder, path)

    private fun toJson(s: Summary) = JSONObject()
        .put("form", 3)
        .put("backupAt", s.backupAt).put("readAt", s.readAt)
        .put("phones", JSONArray(s.phones.toList()))
        .put("missed", JSONArray(s.missed)).put("groups", JSONArray(s.groups.toList()))
        .put("files", JSONArray(s.files.map {
            JSONObject().put("phone", it.phone).put("group", it.group ?: JSONObject.NULL).put("groupJid", it.groupJid ?: JSONObject.NULL).put("at", it.at).put("path", it.path).put("mime", it.mime).put("name", it.name).put("size", it.size)
        }))

    private fun fromJson(o: JSONObject): Summary {
        if (o.optInt("form") != 3) throw IllegalStateException("old form")
        fun arr(k: String) = o.getJSONArray(k).let { a -> (0 until a.length()).map(a::getJSONObject) }
        val phones = o.getJSONArray("phones").let { a -> (0 until a.length()).map(a::getString).toSet() }
        return Summary(
            o.getLong("backupAt"), o.getLong("readAt"), phones,
            arr("files").map { WaFile(it.getString("phone"), if (it.isNull("group")) null else it.getString("group"), it.getLong("at"), it.getString("path"), it.getString("mime"), it.getString("name"), it.getLong("size"), if (it.isNull("groupJid")) null else it.getString("groupJid")) },
            o.optJSONArray("missed")?.let { a -> (0 until a.length()).map(a::getLong) }.orEmpty(),
            o.getJSONArray("groups").let { a -> (0 until a.length()).map(a::getString).toSet() },
        )
    }

    // --- the morning run (owner, 2026-12-17) -------------------------------------------------------

    /** The backup is read by itself every morning, and new PDFs imported (on unless turned off). */
    var auto: Boolean
        get() = prefs.getBoolean("auto", true)
        set(v) { prefs.edit().putBoolean("auto", v).apply() }

    /** Everything the morning run needs is there: access, the key, a contact or a group. */
    val ready: Boolean get() = canRead && hasKey && (contacts.isNotEmpty() || groups.isNotEmpty())

    /** The last morning run: when, PDFs sent to upload, new pictures left to choose, or what failed. */
    data class AutoStatus(val at: Long, val imported: Int, val pictures: Int, val error: String?)

    fun autoStatus(): AutoStatus? {
        val at = prefs.getLong("auto_at", 0L).takeIf { it > 0 } ?: return null
        return AutoStatus(at, prefs.getInt("auto_imported", 0), prefs.getInt("auto_pictures", 0), prefs.getString("auto_error", null))
    }

    fun saveAutoStatus(imported: Int = 0, pictures: Int = 0, error: String? = null) {
        prefs.edit().putLong("auto_at", System.currentTimeMillis()).putInt("auto_imported", imported)
            .putInt("auto_pictures", pictures).putString("auto_error", error).apply()
    }

    /** The newest message time the morning run already looked at (pictures newer than it are news). */
    var autoSeen: Long
        get() = prefs.getLong("auto_seen", 0L)
        set(v) { prefs.edit().putLong("auto_seen", v).apply() }

    companion object {
        const val IMPORTED = "imported"
        const val SKIPPED = "skipped"
        private const val ALIAS = "whatsapp_backup_key"
        /** Held while the backup is decrypted into cache/wa (one app process: the screen and the worker). */
        private val LOCK = Any()
        private const val TAG = "WhatsApp"
        private const val ZIP = "PK\u0003\u0004"
        private const val SQLITE = "SQLite format 3"
        /** The nightly additions to the last full copy (the dated ones are older, kept aside). */
        private val INCREMENT = Regex("""^msgstore-increment-\d+\.db\.crypt15$""")
    }
}
