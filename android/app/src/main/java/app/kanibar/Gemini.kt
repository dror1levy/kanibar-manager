package app.kanibar

import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64

/** What is asked and the answer's shape, from the site's own files: reading.json after cloud/prompt.json. [v]: its version. */
data class Ask(val v: Int, val models: List<String>, val prompt: String, val schema: JSONObject) {
    companion object {
        fun parse(reading: String, prompt: String): Ask {
            val r = JSONObject(reading)
            return Ask(r.getInt("v"), r.getJSONArray("models").strings(), JSONObject(prompt).getString("prompt") + r.getJSONArray("more").strings().joinToString("\n"), r.getJSONObject("schema"))
        }
        /** The people tab's own file (people.json), the prompt in it. */
        fun people(text: String): Ask = JSONObject(text).let { r -> Ask(r.getInt("v"), r.getJSONArray("models").strings(), r.getJSONArray("prompt").strings().joinToString("\n"), r.getJSONObject("schema")) }
        /** The same file's second half: writing down voice messages. */
        fun voice(text: String): Ask = JSONObject(text).let { r -> Ask(r.getInt("v"), r.getJSONArray("models").strings(), r.getJSONArray("voice_prompt").strings().joinToString("\n"), r.getJSONObject("voice_schema")) }
        /** And its third: what is seen in pictures and videos. */
        fun look(text: String): Ask = JSONObject(text).let { r -> Ask(r.getInt("v"), r.getJSONArray("models").strings(), r.getJSONArray("look_prompt").strings().joinToString("\n"), r.getJSONObject("look_schema")) }
        private fun JSONArray.strings() = (0 until length()).map { getString(it) }
    }
}

/**
 * Reads one file with Gemini, by the same rules as the site's reader.js: AI Studio's free tier only, and a key of a
 * paid project is refused. [post] sends a body to a model and gives back the status (0: no connection) and the text.
 */
class Gemini(private val ask: Ask, private val post: (model: String, body: String) -> Reply, private val wait: suspend (ms: Long) -> Unit) {
    data class Reply(val status: Int, val text: String)

    /** The key itself is refused: it is forgotten, and nothing is read until there is another. */
    class BadKey(val paid: Boolean, why: String) : Exception(why)
    /** Nothing wrong with the file: Google asked to slow down, or did not answer. Tried again later. */
    class Later(message: String) : Exception(message)
    /** No model is open to this key. */
    class Denied(message: String) : Exception(message)
    /** This file was not read; the site tries it by itself. */
    class Unread(message: String) : Exception(message)

    suspend fun read(mime: String, bytes: ByteArray): JSONObject = send("is_invoice", JSONArray()
        .put(JSONObject().put("text", ask.prompt))
        .put(JSONObject().put("inlineData", JSONObject().put("mimeType", mime).put("data", Base64.getEncoder().encodeToString(bytes)))))

    /** The prompt with [text] after it. [needs]: a field the answer must have. */
    suspend fun ask(text: String, needs: String): JSONObject = send(needs, JSONArray().put(JSONObject().put("text", ask.prompt + text)))

    /** What is said in each of [recordings] (mime type and bytes), in their order; "" where nothing could be made out. */
    suspend fun hear(recordings: List<Pair<String, ByteArray>>): List<String> = each(recordings, "Recording", "recordings").map { it.optString("text").trim() }

    /** What is seen in a picture or a video, and whether it shows something private. */
    data class Seen(val text: String, val private: Boolean)
    /** The same for pictures and videos. */
    suspend fun look(files: List<Pair<String, ByteArray>>): List<Seen> = each(files, "File", "files").map { Seen(it.optString("text").trim(), it.optBoolean("private")) }

    /** One answer for each of [files], in their order. */
    private suspend fun each(files: List<Pair<String, ByteArray>>, name: String, field: String): List<JSONObject> {
        val parts = JSONArray().put(JSONObject().put("text", ask.prompt))
        for ((i, r) in files.withIndex()) parts.put(JSONObject().put("text", "$name ${i + 1}:"))
            .put(JSONObject().put("inlineData", JSONObject().put("mimeType", r.first).put("data", Base64.getEncoder().encodeToString(r.second))))
        val said = send(field, parts).optJSONArray(field) ?: throw Unread("not the shape asked for")
        val by = (0 until said.length()).mapNotNull(said::optJSONObject).associate { it.optInt("number") to it }
        // Another count of answers than of files: which is whose cannot be trusted.
        if (by.keys != (1..files.size).toSet() || said.length() != files.size) throw Unread("not one answer for each file")
        return files.indices.map { by.getValue(it + 1) }
    }

    private suspend fun send(needs: String, parts: JSONArray): JSONObject {
        val body = JSONObject()
            .put("contents", JSONArray().put(JSONObject().put("role", "user").put("parts", parts)))
            .put("generationConfig", JSONObject().put("responseMimeType", "application/json").put("responseJsonSchema", ask.schema))
            .toString()
        var denied: String? = null; var slow: String? = null; var last = "no model"
        for (model in ask.models) {
            for (attempt in 0 until TRIES) {
                val r = post(model, body)
                if (r.status in 200..299) return answer(r.text, needs)
                last = "$model: ${r.status} ${r.text.replace(Regex("\\s+"), " ").take(600)}"
                when (kind(r.status, r.text)) {
                    Kind.BAD_KEY -> throw BadKey(paid = false, last)
                    Kind.PAID -> throw BadKey(paid = true, last)
                    Kind.DENIED -> { denied = last; break }
                    Kind.NO_MODEL -> break
                    Kind.SLOW -> { slow = last; if (attempt < TRIES - 1) wait(5000L shl attempt) }
                    Kind.OTHER -> throw Unread(last)
                }
            }
        }
        slow?.let { throw Later(it) }
        throw Denied(denied ?: last)
    }

    enum class Kind { BAD_KEY, PAID, DENIED, NO_MODEL, SLOW, OTHER }

    companion object {
        private const val TRIES = 4

        fun parseKey(text: String): String? = text.trim().takeIf { Regex("""[A-Za-z0-9_.\-]{20,200}""").matches(it) }

        fun kind(status: Int, text: String): Kind {
            // The free quota's own message also says "check your plan and billing details": that alone is not a paid project.
            val detail = text.take(600).replace("check your plan and billing details", "", ignoreCase = true)
            return when {
                status == 401 || "API_KEY_INVALID" in detail || "API key not valid" in detail -> Kind.BAD_KEY
                status == 402 || Regex("prepayment|credits are depleted|billing", RegexOption.IGNORE_CASE).containsMatchIn(detail) -> Kind.PAID
                status == 403 -> Kind.DENIED
                status == 404 -> Kind.NO_MODEL
                status == 429 || status >= 500 || status == 0 -> Kind.SLOW
                else -> Kind.OTHER
            }
        }

        /** The fields of Gemini's answer. */
        fun answer(text: String, needs: String = "is_invoice"): JSONObject {
            val c = runCatching { JSONObject(text).getJSONArray("candidates").getJSONObject(0) }.getOrNull() ?: throw Unread("no answer")
            val reason = c.optString("finishReason", "STOP")
            if (reason != "STOP") throw Unread(reason)
            val parts = c.optJSONObject("content")?.optJSONArray("parts") ?: throw Unread("empty answer")
            val said = (0 until parts.length()).map { parts.getJSONObject(it) }.filter { !it.optBoolean("thought") }.joinToString("") { it.optString("text") }
                .trim().removePrefix("```json").removePrefix("```").removeSuffix("```").trim()
            return runCatching { JSONObject(said) }.getOrNull()?.takeIf { it.has(needs) } ?: throw Unread("not the shape asked for")
        }
    }
}

/** Whose turn a file of Drive's inbox is, by its app properties (the site's side: shareOut in whatsapp.js). */
object Inbox {
    /** A file that was not read in so many tries is left to the site. */
    const val MAX_TRIES = 3
    private const val DAY = 24 * 3600 * 1000L

    /** This phone ([me]) may read it now: not read, not given up, and nobody else is on it (a claim is void after a day). */
    fun open(p: Map<String, String>, me: String, now: Long): Boolean {
        if (p["role"] != "wa-inbox" || !p["reading"].isNullOrEmpty() || tries(p) >= MAX_TRIES) return false
        val claim = p["claim"]
        return claim.isNullOrEmpty() || claim == me || now - (p["claimAt"]?.toLongOrNull() ?: 0L) > DAY
    }

    fun tries(p: Map<String, String>): Int = p["tries"]?.toIntOrNull() ?: 0
}
