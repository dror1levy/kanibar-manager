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

    @Test fun anOrderKeepsItsProductsOneByOne() {
        fun product(name: String, group: String = "", amount: String = "", note: String = "") = JSONObject().put("group", group).put("name", name).put("amount", amount).put("note", note)
        fun list(vararg p: JSONObject) = items(People.merge(dani, null, answer("", listOf(item("open", "מוצרים חסרים").put("products", JSONArray(p.toList())))), listOf(m(t0, "חסר חלב")), t0 + 9)).single().optJSONArray("list")
        val two = list(product("חסה", "ירקות", "10", "טרייה"), product(" "), product("חלב", note = "050-1234567"))!!
        assertEquals(2, two.length()); assertEquals("ירקות", two.getJSONObject(0).getString("group")); assertEquals("10", two.getJSONObject(0).getString("amount")); assertEquals("[מספר]", two.getJSONObject(1).getString("note"))
        assertEquals(null, list()); assertEquals(null, list(product("חלב")))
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
        assertEquals(1, s.getInt("voice"))
        val r = People.request(dani, null, said, ZoneOffset.UTC)
        assertTrue("${People.HEARD} המחיר" in r); assertTrue(r.endsWith(People.VOICE))
    }

    @Test fun aNoteKeepsTheMessagesItWasTakenFrom() {
        val said = listOf(m(t0, "חסר: עגבניות 3 ארגזים, חשבון 050-1234567"), m(t0 + 1, "בוקר טוב"), People.Message(chat, t0 + 2, "דני", "וגם מלפפון", true, "Media/a.opus", "audio/ogg; codecs=opus"))
        val r = People.request(dani, null, said, ZoneOffset.UTC)
        assertTrue("#1 [" in r); assertTrue("#3 [" in r)
        fun from(quote: String, vararg numbers: Int) = People.merge(dani, null, answer("", listOf(item("open", "להזמין", quote).put("from", JSONArray(numbers.toList())))), said, t0 + 9)
        val s = from("עגבניות 3 ארגזים", 3, 9, 0)
        val f = items(s).single().getJSONArray("from")
        assertEquals(2, f.length()) // the quote's own message is added, numbers that are not there are left out
        assertEquals(t0, f.getJSONObject(0).getLong("at")); assertEquals("חסר: עגבניות 3 ארגזים, חשבון [מספר]", f.getJSONObject(0).getString("text"))
        assertEquals("Media/a.opus", People.recordings(s).single().getString("path")); assertEquals("audio/ogg", f.getJSONObject(1).getString("mime"))
        assertFalse(items(from("לא נאמר")).single().has("from"))
    }

    @Test fun aPictureIsReadWithWhatIsSeenInIt() {
        fun pic(seen: String, text: String = "", mime: String = "image/jpeg", hidden: Boolean = false) = People.Message(chat, t0, "דליה", text, false, "Media/1.jpg", mime, seen, hidden)
        assertTrue(pic("").unseen); assertFalse(pic("רשימה").unseen); assertFalse(pic("", mime = "image/webp").visual)
        val r = People.request(dani, null, listOf(pic("חלב 4, חשבון 123456789", "מה שחסר"), pic("", mime = "video/mp4")), ZoneOffset.UTC)
        assertTrue("[תמונה] מה שחסר (נראה בה: חלב 4, חשבון [מספר])" in r); assertTrue(r.endsWith("דליה: [וידאו]"))
        fun note(m: People.Message) = items(People.merge(dani, null, answer("", listOf(item("open", "להזמין חלב", "חלב 4").put("from", JSONArray(listOf(1))))), listOf(m), t0 + 9)).single()
        val kept = note(pic("חסר: חלב 4"))
        assertFalse(kept.has("unsure")); assertFalse(kept.has("voice"))
        assertEquals("Media/1.jpg", kept.getJSONArray("from").getJSONObject(0).getString("path"))
        assertFalse(note(pic("חלב 4", hidden = true)).getJSONArray("from").getJSONObject(0).has("path"))
    }

    @Test fun whatWasPassedOverIsListedForAWeek() {
        val said = listOf(m(t0, "חסר חלב"), m(t0 + 1, "אוקיי", who = People.OWNER), m(t0 + 2, "ומה עם הבירה?"))
        val s = People.merge(dani, null, answer("", listOf(item("open", "להזמין חלב", "חסר חלב"))), said, t0 + 9)
        fun passed(s: JSONObject) = s.getJSONArray("passed").let { a -> (0 until a.length()).map { a.getJSONObject(it).getString("text") } }
        assertEquals(listOf("אוקיי", "ומה עם הבירה?"), passed(s))
        assertEquals("info", items(People.merge(dani, null, answer("", listOf(item("info", "המקרר תוקן"))), said, t0 + 9)).single().getString("type"))
        assertEquals(listOf("אוקיי"), passed(People.merge(dani, s, answer("", listOf(item("open", "לבדוק בירה", "עם הבירה"))), said.takeLast(1), t0 + 10)))
        assertEquals(listOf("חדש"), passed(People.merge(dani, s, answer("", emptyList()), listOf(m(t0 + 8 * 24L * 3600 * 1000, "חדש")), t0 + 8 * 24L * 3600 * 1000)))
    }

    @Test fun anOlderSummaryGetsItsMessagesAndIsReadAgain() {
        val day = 24L * 3600 * 1000
        val at = java.time.Instant.parse("2026-12-15T10:00:00Z").toEpochMilli()
        val old = JSONObject().put("v", 1).put("now", "טקסט").put("through", JSONObject().put(chat, at + 9 * day))
            .put("items", JSONArray(listOf(item("open", "זיכוי", "אשלח זיכוי").put("id", "a"), item("agreed", "מחיר").put("id", "b").put("voice", true), item("open", "אחר", "לא קיים").put("id", "c"))))
        assertTrue(People.old(old)); assertFalse(People.old(null))
        val s = People.upgrade(dani, old, listOf(m(at, "אשלח זיכוי מחר"), m(at + 5, "", voice = true), m(at, "אשלח זיכוי", source = "p:1")), at + 10 * day, ZoneOffset.UTC)
        val (a, b, c) = items(s)
        assertEquals("אשלח זיכוי מחר", a.getJSONArray("from").getJSONObject(0).getString("text")); assertEquals(at + 5, b.getJSONArray("from").getJSONObject(0).getLong("at")); assertFalse(c.has("from"))
        assertFalse(People.old(s)); assertFalse(s.has("now")); assertEquals(at + 3 * day, People.through(s, chat)); assertEquals("a", a.getString("id"))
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
        assertTrue(Ask.look(f.readText()).schema.getJSONObject("properties").has("files"))
    }
}
