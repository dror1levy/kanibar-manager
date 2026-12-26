package app.kanibar

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.ZoneOffset

class PeopleTest {
    private val dani = People.Person("a1", "דני", "supplier", setOf("972501234567"), setOf("קניבר  הזמנות"), setOf("done1"))
    private val chat = People.ofPhone("972501234567")
    private val t0 = 1_797_400_000_000L
    private fun m(at: Long, text: String, who: String = "דני", source: String = chat, voice: Boolean = false) = People.Message(source, at, who, text, voice)
    private fun item(type: String, text: String, quote: String = "", due: String = "", date: String = "2026-12-15") =
        JSONObject().put("type", type).put("text", text).put("who", "דני").put("due", due).put("date", date).put("quote", quote)
    private fun answer(now: String, items: List<JSONObject>, closed: List<String> = emptyList()) =
        JSONObject().put("now", now).put("new_items", JSONArray(items)).put("closed", JSONArray(closed))
    private fun items(s: JSONObject) = s.getJSONArray("items").let { a -> (0 until a.length()).map(a::getJSONObject) }

    @Test fun takesTheSitesList() {
        val p = People.parse(JSONObject("""{"v":1,"people":[{"id":"x","name":"רונה","kind":"employee","phones":["972521111111"],"groups":[" "],"done":["n1"]}]}""")).single()
        assertEquals(setOf(People.ofPhone("972521111111")), People.sources(p)); assertEquals(setOf("n1"), p.done)
    }

    @Test fun aGroupIsFoundByItsNameWhateverTheSpaces() = assertTrue(People.ofGroup("\u200fקניבר הזמנות ") in People.sources(dani))

    @Test fun aGroupPickedFromTheListIsKnownByItsJid() {
        val p = People.parse(JSONObject("""{"people":[{"id":"x","name":"רונה","groups":["972501234567-160@g.us"]}]}""")).single()
        assertEquals(setOf(People.ofGroup("972501234567-160@g.us")), People.sources(p))
    }

    @Test fun longNumbersAreTakenOut() {
        assertEquals("חשבון [מספר] סניף 123", People.scrub("חשבון 12-345-678901 סניף 123"))
        assertEquals("ת.ז [מספר]", People.scrub("ת.ז 123456789"))
        assertEquals("תתקשר [מספר]", People.scrub("תתקשר 050-1234567"))
        assertEquals("[מספר]", People.scrub("4580 1234 5678 9012"))
        for (kept in listOf("ב-12-12-2026 בשעה 10:30", "2026-12-15", "45,000 ש\"ח", "38.5 לקילו", "100 200 בקבוקים")) assertEquals(kept, People.scrub(kept))
    }

    @Test fun onlyWhatWasNotReadOfTheirOwnChats() {
        val state = JSONObject().put("through", JSONObject().put(chat, t0))
        val group = People.ofGroup("קניבר הזמנות")
        val all = listOf(m(t0 + 5, "ג"), m(t0, "ישן"), m(t0 - 9, "בקבוצה שנוספה", source = group), m(t0 + 1, "זר", source = "p:1"))
        assertEquals(listOf("בקבוצה שנוספה", "ג"), People.unread(dani, state, all).map { it.text })
    }

    @Test fun portionsKeepEveryMessageInOrder() {
        val many = (0 until 300).map { m(t0 + it, "$it " + "א".repeat(500)) }
        val p = People.portions(many)
        assertTrue(p.size > 1); assertEquals(many, p.flatten()); assertEquals(emptyList<Any>(), People.portions(emptyList()))
    }

    @Test fun asksWithTheOpenNotesAndNoLongNumbers() {
        val state = JSONObject().put("now", "מחכה").put("items", JSONArray(listOf(item("open", "לשלוח זיכוי").put("id", "n1"), item("open", "כבר טופל").put("id", "done1"))))
        val r = People.request(dani, state, listOf(m(t0, "שורה\nשנייה 050-1234567"), m(t0 + 60_000, "", voice = true)), ZoneOffset.UTC)
        assertTrue("שורה / שנייה [מספר]" in r); assertTrue(People.VOICE in r); assertFalse("1234567" in r)
        val notes = JSONObject(r.substringAfter("The notes so far:\n").substringBefore("\n\nThe new"))
        assertEquals("n1", notes.getJSONArray("open").getJSONObject(0).getString("id")); assertEquals(1, notes.getJSONArray("open").length())
        assertEquals("כבר טופל", notes.getJSONArray("agreed_or_done").getString(0))
    }

    @Test fun addsClosesAndNeverLoses() {
        val said = listOf(m(t0, "אשלח לך זיכוי מחר, בסדר?"), m(t0 + 10, "", voice = true))
        val one = People.merge(dani, null, answer("מחכים לזיכוי", listOf(item("open", "דני ישלח זיכוי", "אשלח לך זיכוי מחר", "2026-12-16"), item("agreed", "קילו ב-38 ש\"ח", "38 לקילו"), item("open", " "))), said, t0 + 100)
        val (a, b) = items(one)
        assertEquals(2, items(one).size)
        assertEquals("אשלח לך זיכוי מחר", a.getString("quote")); assertFalse(a.has("unsure")); assertEquals("2026-12-16", a.getString("due"))
        assertEquals("", b.getString("quote")); assertTrue(b.getBoolean("unsure"))
        assertEquals(t0 + 10, People.through(one, chat)); assertEquals(1, one.getInt("voice"))

        val two = People.merge(dani, one, answer("", listOf(item("open", "דני ישלח זיכוי!"), item("agreed", "חדש", due = "מחר")), listOf(a.getString("id"), "nope", b.getString("id"))), listOf(m(t0 + 50, "שלחתי")), t0 + 200)
        assertEquals("מחכים לזיכוי", two.getString("now"))
        assertEquals(3, items(two).size) // the same note is not added twice
        assertEquals(t0 + 50, items(two)[0].getLong("closed")); assertFalse(items(two)[1].has("closed")); assertEquals("", items(two)[2].getString("due"))
        assertEquals(3, items(two).map { it.getString("id") }.toSet().size)
    }

    @Test fun aNoteFromAVoiceMessageIsMarked() {
        val said = listOf(m(t0, "המחיר לקילו 38 שקל", voice = true), m(t0 + 1, "אשלח זיכוי מחר"), m(t0 + 2, "", voice = true))
        fun one(quote: String, flag: Boolean) = items(People.merge(dani, null, answer("", listOf(item("agreed", "משהו", quote).put("from_voice", flag))), said, t0 + 9)).single()
        assertTrue(one("לקילו 38 שקל", false).getBoolean("voice")) // where the quote is decides
        assertFalse(one("אשלח זיכוי", true).has("voice"))
        assertTrue(one("לא נאמר", true).getBoolean("voice")); assertFalse(one("לא נאמר", false).has("voice"))
        val s = People.merge(dani, null, answer("", emptyList()), said, t0 + 9)
        assertEquals(1, s.getInt("voice")); assertEquals(1, s.getInt("heard"))
        val r = People.request(dani, null, said, ZoneOffset.UTC)
        assertTrue("${People.HEARD} המחיר" in r); assertTrue(r.endsWith(People.VOICE))
    }

    @Test fun recordingsGoTogetherByCountAndSize() {
        assertEquals(listOf(6, 1), People.together(List(7) { 10L }) { it }.map { it.size })
        assertEquals(listOf(listOf(5_000_000L), listOf(5_000_000L)), People.together(listOf(5_000_000L, 0L, 99_000_000L, 5_000_000L)) { it })
        assertEquals("audio/ogg", People.audio("audio/ogg; codecs=opus")); assertEquals(null, People.audio("video/mp4")); assertEquals(null, People.audio(null))
    }

    @Test fun aPortionHasOnlySoManyRecordings() =
        assertEquals(listOf(24, 6), People.portions(List(30) { m(t0 + it, "", voice = true) }).map { it.size })

    @Test fun thePromptFileIsWhole() {
        val f = listOf(File("../../people.json"), File("../people.json"), File("people.json")).first { it.exists() }
        val ask = Ask.people(f.readText())
        assertTrue(ask.models.isNotEmpty()); assertTrue(ask.schema.getJSONObject("properties").has("new_items")); assertTrue("closed" in ask.prompt)
        assertTrue(Ask.voice(f.readText()).schema.getJSONObject("properties").has("recordings"))
    }
}
