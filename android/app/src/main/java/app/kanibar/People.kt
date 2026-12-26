package app.kanibar

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId

/**
 * The people tab (owner, 2026-12-26): a summary of what mattered in the chat with each person picked on the site. The rules
 * alone, with no Android in them; [PeopleWorker] runs them. The words of the chats go to Gemini; what is kept in Drive is the
 * notes, each with the messages it was taken from (owner, 2026-12-26), and for a few days the messages no note was taken from.
 */
object People {
    /** Someone picked on the site (people.js): [phones] as WhatsApp keeps them, [groups] by jid (picked from the phone's list) or by name (typed), [done] the notes the owner ticked off. */
    data class Person(val id: String, val name: String, val kind: String, val phones: Set<String>, val groups: Set<String>, val done: Set<String>)

    /** A message of a chat with someone picked. [source]: [ofPhone] or [ofGroup]. [who]: the writer's name, [OWNER] for the owner.
     *  [voice]: a voice message; [text] is then what was heard in it, empty until it was written down. [file], [mime]: the recording, picture or video.
     *  [seen]: what Gemini wrote down from a picture or a video. [hidden]: it shows something private, so the file itself is not kept. */
    data class Message(val source: String, val at: Long, val who: String, val text: String, val voice: Boolean = false, val file: String? = null, val mime: String? = null, val seen: String = "", val hidden: Boolean = false) {
        val unheard: Boolean get() = voice && text.isBlank()
        val visual: Boolean get() = !voice && look(mime) != null
        /** Has a picture or a video to be looked at. */
        val unseen: Boolean get() = visual && file != null && seen.isBlank()
        /** All its words, also those from the picture. */
        val words: String get() = if (seen.isBlank()) text else "$text $seen"
    }

    const val OWNER = "אני"
    /** Before the words of a voice message; [VOICE] stands for one whose words are not known. */
    const val HEARD = "[הקלטה]"
    const val VOICE = "[הודעה קולית]"
    /** Before the caption of a picture or a video, and before what was seen in it. */
    const val PICTURE = "[תמונה]"
    const val VIDEO = "[וידאו]"
    const val SEEN = "נראה בה:"
    /** Pictures and videos older than this are not looked at in the first reading: there may be hundreds. */
    const val LOOK_DAYS = 14
    /** How far back the first reading of a chat goes. */
    const val FIRST_DAYS = 90
    private const val CHUNK = 40_000
    private const val LONGEST = 6_000
    /** A portion's room for a voice message, picture or video not written down yet, and how many of them it may have: each takes time. */
    private const val VOICE_ROOM = 1_500
    private const val VOICES = 24
    /** Recordings sent together, by count and bytes: a request may have 20 MB, and base64 adds a third. */
    private const val TOGETHER = 6
    private const val BYTES = 9_000_000L
    /** The summary's form. 2: a note keeps the messages it was taken from ([upgrade]). */
    const val FORM = 2
    /** The most messages kept with one note. */
    private const val SOURCES = 6
    /** The most products kept with one note. */
    private const val PRODUCTS = 200
    /** For how long, and how many, messages that no note was taken from are shown: so that nothing is passed over unseen. */
    private const val PASSED_DAYS = 7
    private const val PASSED = 100
    /** How far back an older summary is read again, for what the prompt of that time passed over. */
    private const val AGAIN_DAYS = 7

    fun ofPhone(phone: String) = "p:$phone"
    fun ofGroup(name: String) = "g:" + groupKey(name)
    /** A group is found by its jid or by its name, as kept on the site. */
    fun groupKey(name: String) = name.replace(Regex("[\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]"), "").trim().replace(Regex("\\s+"), " ").lowercase()
    fun sources(p: Person): Set<String> = p.phones.map(::ofPhone).toSet() + p.groups.map(::ofGroup)

    fun parse(list: JSONObject): List<Person> = list.getJSONArray("people").let { a ->
        (0 until a.length()).map { a.getJSONObject(it) }.map { o ->
            Person(o.getString("id"), o.getString("name"), o.optString("kind"), strings(o, "phones"), strings(o, "groups").filter { groupKey(it).isNotEmpty() }.toSet(), strings(o, "done"))
        }
    }
    private fun strings(o: JSONObject, k: String): Set<String> = o.optJSONArray(k)?.let { a -> (0 until a.length()).map(a::getString).toSet() }.orEmpty()

    /** Up to when each chat was already read, as written in the person's summary. */
    fun through(state: JSONObject?, source: String): Long = state?.optJSONObject("through")?.optLong(source) ?: 0L

    /** The messages not read yet, the oldest first. */
    fun unread(p: Person, state: JSONObject?, all: List<Message>): List<Message> {
        val mine = sources(p)
        return all.filter { it.source in mine && it.at > through(state, it.source) }.sortedBy { it.at }
    }

    /**
     * Long numbers are taken out before anything is sent: bank accounts, cards, IDs, phones. A date and an amount stay.
     * An invoice's number goes too; it is in the invoice.
     */
    fun scrub(text: String): String = LONG_NUMBER.replace(text) { m ->
        if (m.value.count(Char::isDigit) >= 9 || Regex("\\d{6,}").containsMatchIn(m.value)) "[מספר]" else m.value
    }
    private val LONG_NUMBER = Regex("\\d(?:[ \\-]?\\d){5,}")

    private fun line(m: Message, zone: ZoneId): String {
        val t = Instant.ofEpochMilli(m.at).atZone(zone)
        fun one(s: String) = scrub(s).replace(Regex("\\s*\\n\\s*"), " / ").take(LONGEST)
        val said = when {
            m.unheard -> VOICE
            m.voice -> "$HEARD " + one(m.text)
            m.visual -> listOf(if (isVideo(m.mime)) VIDEO else PICTURE, one(m.text), if (m.seen.isBlank()) "" else "($SEEN ${one(m.seen)})").filter { it.isNotEmpty() }.joinToString(" ")
            else -> one(m.text)
        }
        return "[%s %02d:%02d] %s: %s".format(java.util.Locale.ROOT, t.toLocalDate(), t.hour, t.minute, m.who, said)
    }

    /** [line] with the message's number in the request, which Gemini names as a note's source. */
    private fun numbered(portion: List<Message>, zone: ZoneId) = portion.withIndex().joinToString("\n") { (i, m) -> "#${i + 1} ${line(m, zone)}" }

    /** The messages in portions one request can hold. */
    fun portions(messages: List<Message>, zone: ZoneId = ZoneId.systemDefault()): List<List<Message>> {
        val out = ArrayList<MutableList<Message>>()
        var size = CHUNK; var voices = 0
        for (m in messages) {
            val n = line(m, zone).length + 6 + if (m.unheard || m.unseen) VOICE_ROOM else 0
            if (size + n > CHUNK || ((m.unheard || m.unseen) && voices == VOICES)) { out += ArrayList<Message>(); size = 0; voices = 0 }
            out.last() += m; size += n; if (m.unheard || m.unseen) voices++
        }
        return out
    }

    /** Recordings ([size] in bytes, 0 when the file is not there) in groups that go in one request; one too large is left out. */
    fun <T> together(recordings: List<T>, size: (T) -> Long): List<List<T>> {
        val out = ArrayList<MutableList<T>>()
        var sum = 0L
        for (r in recordings) {
            val n = size(r)
            if (n <= 0 || n > BYTES) continue
            if (out.isEmpty() || sum + n > BYTES || out.last().size == TOGETHER) { out += ArrayList<T>(); sum = 0 }
            out.last() += r; sum += n
        }
        return out
    }

    /** The type Gemini knows a recording by, without its codecs; null for one it does not take. */
    fun audio(mime: String?): String? = when (val m = mime?.substringBefore(';')?.trim()?.lowercase()) {
        "audio/ogg", "audio/opus", "audio/aac", "audio/mpeg", "audio/mp3", "audio/wav", "audio/flac", "audio/m4a" -> m
        "audio/mp4", "audio/x-m4a" -> "audio/m4a"
        else -> null
    }

    /** The type Gemini knows a picture or a video by; null for what is not one, a sticker too. */
    fun look(mime: String?): String? = when (val m = mime?.substringBefore(';')?.trim()?.lowercase()) {
        "image/jpeg", "image/png", "image/heic", "image/heif", "video/mp4", "video/3gpp" -> m
        "image/jpg" -> "image/jpeg"
        else -> null
    }
    fun isVideo(mime: String?) = look(mime)?.startsWith("video/") == true

    /** What Gemini is asked, after the prompt of people.json. */
    fun request(p: Person, state: JSONObject?, portion: List<Message>, zone: ZoneId = ZoneId.systemDefault()): String {
        val items = items(state)
        val open = JSONArray(items.filter { isOpen(it, p) }.map { JSONObject().put("id", it.getString("id")).put("text", it.getString("text")) })
        val rest = JSONArray(items.filter { !isOpen(it, p) }.takeLast(60).map { it.getString("text") })
        val notes = JSONObject().put("name", p.name).put("kind", p.kind).put("open", open).put("agreed_or_done", rest)
        return "\n\nThe notes so far:\n$notes\n\nThe new messages:\n" + numbered(portion, zone)
    }

    private fun items(state: JSONObject?): List<JSONObject> = state?.optJSONArray("items")?.let { a -> (0 until a.length()).map(a::getJSONObject) }.orEmpty()
    private fun isOpen(i: JSONObject, p: Person) = i.optString("type") == "open" && !i.has("closed") && i.getString("id") !in p.done

    /** A message as kept with a note. [Message.file] stays as `path` until [PeopleWorker] puts the recording in Drive. */
    private fun kept(m: Message) = JSONObject().put("at", m.at).put("who", m.who).put("text", scrub(m.text).take(1500)).apply {
        if (m.voice) { put("voice", true); if (m.file != null && audio(m.mime) != null) put("path", m.file).put("mime", audio(m.mime)) }
        if (m.visual) {
            put(if (isVideo(m.mime)) "video" else "image", true)
            if (m.seen.isNotBlank()) put("seen", scrub(m.seen).take(1500))
            if (m.file != null && !m.hidden) put("path", m.file).put("mime", look(m.mime))
        }
        if (m.source.startsWith("g:")) put("group", true)
    }

    /** The recordings, pictures and videos of the notes that still have to go to Drive: the objects inside [state], to be changed in place. */
    fun recordings(state: JSONObject): List<JSONObject> =
        items(state).flatMap { i -> i.optJSONArray("from")?.let { a -> (0 until a.length()).map(a::getJSONObject) }.orEmpty() }.filter { it.has("path") }

    /** Whether the summary is of an older form, and needs messages from before it was read to. */
    fun old(state: JSONObject?) = state != null && state.optInt("v") < FORM

    /**
     * An older summary brought to this form: its notes get the messages their quotes are in, and the last days are read again.
     * [all]: this person's messages, from as far back as the notes go.
     */
    fun upgrade(p: Person, state: JSONObject, all: List<Message>, now: Long, zone: ZoneId = ZoneId.systemDefault()): JSONObject {
        val mine = sources(p).let { s -> all.filter { it.source in s } }
        val out = JSONObject(state.toString()).put("v", FORM).put("voice", 0)
        out.remove("now"); out.remove("heard")
        for (i in items(out)) {
            if (i.has("from")) continue
            val q = plain(i.optString("quote"))
            val sameDay = mine.filter { Instant.ofEpochMilli(it.at).atZone(zone).toLocalDate().toString() == i.optString("date") }
            // The words of a recording were not kept: it is known only when it was the one of that day.
            val found = if (i.optBoolean("voice")) sameDay.filter { it.voice }.singleOrNull()
                else if (q.isEmpty()) null
                else (sameDay.firstOrNull { q in plain(scrub(it.text)) } ?: mine.lastOrNull { q in plain(scrub(it.text)) })
            if (found != null) i.put("from", JSONArray().put(kept(found)))
        }
        val through = out.optJSONObject("through") ?: JSONObject()
        val again = now - AGAIN_DAYS * 24L * 3600 * 1000
        for (k in through.keys().asSequence().toList()) through.put(k, minOf(through.getLong(k), again))
        return out.put("through", through)
    }

    /**
     * The summary after a portion: what was there stays, the new notes are added and those that were settled are marked, so
     * nothing is lost by a bad answer. A quote that is not in the messages is dropped, and the note marked `unsure`. A note taken
     * from a voice message is marked `voice`: by where its quote is, and only without a quote by what Gemini says.
     */
    fun merge(p: Person, state: JSONObject?, answer: JSONObject, portion: List<Message>, now: Long): JSONObject {
        val kept = items(state).map { JSONObject(it.toString()) }
        val closed = answer.optJSONArray("closed")?.let { a -> (0 until a.length()).map { a.optString(it) }.toSet() }.orEmpty()
        val last = portion.maxOf { it.at }
        for (i in kept) if (i.getString("id") in closed && isOpen(i, p)) i.put("closed", last)
        val known = kept.map { plain(it.getString("text")) }.toMutableSet()
        val (heard, written) = portion.partition { it.voice }.let { (v, w) -> v.map { plain(scrub(it.words)) } to w.map { plain(scrub(it.words)) } }
        val fresh = ArrayList<JSONObject>()
        val used = HashSet<Int>()
        val plains = portion.map { plain(scrub(it.words)) }
        answer.optJSONArray("new_items")?.let { a ->
            for (n in 0 until a.length()) {
                val o = a.optJSONObject(n) ?: continue
                val text = scrub(o.optString("text").trim()).take(600)
                if (text.isEmpty() || !known.add(plain(text))) continue
                val quote = scrub(o.optString("quote").trim()).take(160)
                val q = plain(quote)
                val inVoice = q.isNotEmpty() && heard.any { q in it }; val inText = q.isNotEmpty() && written.any { q in it }
                val found = inVoice || inText
                val voice = if (inVoice != inText) inVoice else o.optBoolean("from_voice") && heard.any { it.isNotEmpty() }
                // The messages it names, and always the one its quote is in.
                val named = o.optJSONArray("from")?.let { f -> (0 until f.length()).map { f.optInt(it) - 1 } }.orEmpty().filter { it in portion.indices }
                val quoted = if (found) plains.indices.filter { q in plains[it] }.let { w -> if (w.any { it in named }) emptyList() else w.take(1) } else emptyList()
                val from = (quoted + named).distinct().take(SOURCES).sorted().onEach(used::add).map { kept(portion[it]) }
                fresh += JSONObject().put("id", now.toString(36) + "-" + n).put("type", o.optString("type").takeIf { it == "agreed" || it == "info" } ?: "open")
                    .put("text", text).put("who", o.optString("who").trim().take(60)).put("due", day(o.optString("due"))).put("date", day(o.optString("date")))
                    .put("quote", if (found) quote else "").apply { if (!found) put("unsure", true); if (voice) put("voice", true); if (from.isNotEmpty()) put("from", JSONArray(from)); products(o)?.let { put("list", it) } }
            }
        }
        val through = JSONObject(state?.optJSONObject("through")?.toString() ?: "{}")
        for ((source, ms) in portion.groupBy { it.source }) through.put(source, maxOf(through.optLong(source), ms.maxOf { it.at }))
        return JSONObject().put("v", FORM).put("person", p.id).put("at", now).put("last", maxOf(state?.optLong("last") ?: 0L, last)).put("through", through)
            .put("voice", (state?.optInt("voice") ?: 0) + portion.count { it.unheard })
            .put("items", JSONArray(kept + fresh)).put("passed", JSONArray(passed(state, portion, used, now)))
    }

    /** The products of an order, one by one, as the site shows and ticks them (orders.js); null when it is not a list. */
    private fun products(o: JSONObject): JSONArray? {
        val a = o.optJSONArray("products") ?: return null
        fun words(p: JSONObject, k: String, most: Int) = scrub(p.optString(k).trim()).take(most)
        val out = (0 until a.length()).mapNotNull(a::optJSONObject).filter { it.optString("name").isNotBlank() }.take(PRODUCTS)
            .map { p -> JSONObject().put("group", words(p, "group", 60)).put("name", words(p, "name", 120)).put("amount", words(p, "amount", 40)).put("note", words(p, "note", 160)) }
        return if (out.size < 2) null else JSONArray(out)
    }

    /** What was written lately, by the owner too, that no note was taken from, without the files. One read again and noted now leaves the list. */
    private fun passed(state: JSONObject?, portion: List<Message>, used: Set<Int>, now: Long): List<JSONObject> {
        fun key(o: JSONObject) = listOf(o.getLong("at") / 1000, o.getString("who"), o.optString("text"))
        val read = portion.map { key(kept(it)) }.toSet()
        val before = state?.optJSONArray("passed")?.let { a -> (0 until a.length()).map(a::getJSONObject) }.orEmpty().filter { key(it) !in read }
        val new = portion.filterIndexed { i, m -> i !in used }.map { kept(it).apply { remove("path"); remove("mime"); put("text", optString("text").take(500)) } }
        return (before + new).filter { it.getLong("at") >= now - PASSED_DAYS * 24L * 3600 * 1000 }.takeLast(PASSED)
    }

    private fun day(s: String): String = s.trim().takeIf { Regex("20\\d\\d-\\d\\d-\\d\\d").matches(it) }.orEmpty()
    /** Text to compare by: letters and digits alone. */
    private fun plain(s: String) = s.lowercase().filter(Char::isLetterOrDigit)
}
