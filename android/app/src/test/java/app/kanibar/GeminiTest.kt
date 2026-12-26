package app.kanibar

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class GeminiTest {
    private val ask = Ask(1, listOf("a", "b"), "read", JSONObject())
    private fun good(json: String = """{"is_invoice":true,"total":12.5}""", finish: String = "STOP") =
        Gemini.Reply(200, JSONObject().put("candidates", listOf(JSONObject().put("finishReason", finish).put("content",
            JSONObject().put("parts", listOf(JSONObject().put("thought", true).put("text", "hmm"), JSONObject().put("text", json)))))).toString())

    /** Runs a reading against these answers; gives the models asked and the waits. */
    private fun read(vararg replies: Gemini.Reply): Triple<Result<JSONObject>, List<String>, List<Long>> {
        val asked = ArrayList<String>(); val waits = ArrayList<Long>(); val left = replies.toMutableList()
        val g = Gemini(ask, { m, _ -> asked += m; if (left.size > 1) left.removeAt(0) else left[0] }) { waits += it }
        return Triple(runCatching { runBlocking { g.read("application/pdf", byteArrayOf(1)) } }, asked, waits)
    }

    @Test fun readsTheAnswerWithoutItsThoughts() = assertEquals(12.5, read(good()).first.getOrThrow().getDouble("total"), 0.0)

    @Test fun writesDownEachRecordingInItsPlace() {
        fun hear(json: String, n: Int) = runCatching { runBlocking { Gemini(ask, { _, _ -> good(json) }) {}.hear(List(n) { "audio/ogg" to byteArrayOf(1) }) } }
        assertEquals(listOf("א", ""), hear("""{"recordings":[{"number":2,"text":""},{"number":1,"text":" א "}]}""", 2).getOrThrow())
        assertTrue(hear("""{"recordings":[{"number":1,"text":"א"}]}""", 2).exceptionOrNull() is Gemini.Unread)
    }

    @Test fun looksAtEachPicture() {
        val r = runBlocking { Gemini(ask, { _, _ -> good("""{"files":[{"number":1,"text":" רשימה ","private":true}]}""") }) {}.look(listOf("image/jpeg" to byteArrayOf(1))) }
        assertEquals(listOf(Gemini.Seen("רשימה", true)), r)
    }

    @Test fun readsAnAnswerInACodeFence() = assertFalse(read(good("```json\n{\"is_invoice\":false}\n```")).first.getOrThrow().getBoolean("is_invoice"))

    @Test fun waitsLongerEachTimeOn429() {
        val (r, asked, waits) = read(Gemini.Reply(429, "quota"), Gemini.Reply(503, ""), good())
        assertTrue(r.isSuccess); assertEquals(listOf("a", "a", "a"), asked); assertEquals(listOf(5000L, 10000L), waits)
    }

    @Test fun slowOnEveryModelIsForLater() {
        val (r, asked, _) = read(Gemini.Reply(429, "quota"))
        assertTrue(r.exceptionOrNull() is Gemini.Later); assertEquals(8, asked.size)
    }

    @Test fun theFreeQuotasOwnMessageIsNotAPaidProject() =
        assertEquals(Gemini.Kind.SLOW, Gemini.kind(429, "You exceeded your current quota, please check your plan and billing details."))

    @Test fun aPaidProjectIsRefusedAtOnce() {
        for (reply in listOf(Gemini.Reply(429, "Your prepayment credits are depleted."), Gemini.Reply(402, ""), Gemini.Reply(403, "enable billing"))) {
            val (r, asked, _) = read(reply)
            assertTrue((r.exceptionOrNull() as Gemini.BadKey).paid); assertEquals(1, asked.size)
        }
    }

    @Test fun aWrongKeyIsSaid() = assertFalse((read(Gemini.Reply(400, "API key not valid.")).first.exceptionOrNull() as Gemini.BadKey).paid)

    @Test fun aModelThatIsNotThereIsPassedOver() = assertEquals(listOf("a", "b"), read(Gemini.Reply(404, ""), good()).second)

    @Test fun noModelOpen() = assertTrue(read(Gemini.Reply(403, "no")).first.exceptionOrNull() is Gemini.Denied)

    @Test fun aFileThatCannotBeReadIsLeftToTheSite() {
        for (reply in listOf(good(finish = "MAX_TOKENS"), good("not json"), good("{}"), Gemini.Reply(400, "bad image"), Gemini.Reply(200, "{}")))
            assertTrue(read(reply).first.exceptionOrNull() is Gemini.Unread)
    }

    @Test fun keysLookLikeKeys() {
        assertEquals("AQ.abcdefghijklmnopqrst-_1", Gemini.parseKey(" AQ.abcdefghijklmnopqrst-_1\n"))
        for (bad in listOf("", "short", "two words that are long enough", "http://x.y/abcdefghijklmnopqrstuv")) assertNull(Gemini.parseKey(bad))
    }

    /** The site's own files make a whole question here too. */
    @Test fun theSitesPromptIsRead() {
        val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "reading.json").exists() }
        val a = Ask.parse(File(root, "reading.json").readText(), File(root, "cloud/prompt.json").readText())
        assertTrue(a.models.isNotEmpty() && "platform_lines" in a.prompt && a.prompt.startsWith("You read Israeli"))
        assertTrue(a.schema.getJSONObject("properties").has("lines"))
    }

    // --- whose turn a file is ---
    private val now = 1_800_000_000_000L
    private fun open(vararg p: Pair<String, String>) = Inbox.open(mapOf("role" to "wa-inbox") + p, "phone-1", now)

    @Test fun aFileIsReadOnce() {
        assertTrue(open())
        assertFalse(open("reading" to "id"))
        assertFalse(open("role" to "file"))
        assertFalse(Inbox.open(emptyMap(), "phone-1", now))
    }

    @Test fun aClaimOfAnotherDeviceHoldsForADay() {
        assertFalse(open("claim" to "pc", "claimAt" to "${now - 3600_000}"))
        assertTrue(open("claim" to "pc", "claimAt" to "${now - 25 * 3600_000}"))
        assertTrue(open("claim" to "phone-1", "claimAt" to "$now"))
    }

    @Test fun afterThreeTriesItIsLeftToTheSite() { assertTrue(open("tries" to "2")); assertFalse(open("tries" to "3")) }
}
