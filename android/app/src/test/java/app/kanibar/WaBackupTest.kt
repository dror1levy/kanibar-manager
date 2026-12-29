package app.kanibar

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.util.zip.Deflater
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlin.random.Random

class WaBackupTest {

    private val keyText = "0123 4567 89ab cdef 0123 4567 89ab cdef 0123 4567 89ab cdef 0123 4567 89AB CDEF"

    /** A crypt15 file as WhatsApp writes it: header, AES-GCM of zlib, tag, then a 16-byte MD5. */
    private fun crypt15(plain: ByteArray, root: ByteArray, iv: ByteArray, features: Boolean = true): ByteArray {
        val deflater = Deflater().apply { setInput(plain); finish() }
        val z = ByteArrayOutputStream()
        val buf = ByteArray(8192)
        while (!deflater.finished()) z.write(buf, 0, deflater.deflate(buf))
        val gcm = Cipher.getInstance("AES/GCM/NoPadding")
        gcm.init(Cipher.ENCRYPT_MODE, SecretKeySpec(WaBackup.encryptionKey(root), "AES"), GCMParameterSpec(128, iv))
        val sealed = gcm.doFinal(z.toByteArray())
        val ivField = byteArrayOf(0x0a, iv.size.toByte()) + iv
        val proto = byteArrayOf(0x08, 0x01) + byteArrayOf(0x1a, ivField.size.toByte()) + ivField + byteArrayOf(0x22, 0x02, 0x08, 0x01)
        val head = byteArrayOf(proto.size.toByte()) + (if (features) byteArrayOf(1) else byteArrayOf()) + proto
        return head + sealed + Random(3).nextBytes(16)
    }

    private fun roundTrip(plain: ByteArray, iv: ByteArray, features: Boolean = true) {
        val root = WaBackup.parseKey(keyText)!!
        val file = crypt15(plain, root, iv, features)
        val out = ByteArrayOutputStream()
        WaBackup.decrypt(ByteArrayInputStream(file), file.size.toLong(), root, out)
        assertArrayEquals(plain, out.toByteArray())
    }

    @Test fun keyIs64HexDigits() {
        assertEquals(32, WaBackup.parseKey(keyText)!!.size)
        assertEquals(0x01, WaBackup.parseKey(keyText)!![0].toInt())
        assertNull(WaBackup.parseKey("1234"))
        assertNull(WaBackup.parseKey(keyText.replace('a', 'x')))
    }

    @Test fun phonesAsWhatsAppKeepsThem() {
        assertEquals("972500000000", WaBackup.normalizePhone("050-000-0000"))
        assertEquals("972500000000", WaBackup.normalizePhone("+972 50-000-0000"))
        assertEquals("972500000000", WaBackup.normalizePhone("00972500000000"))
        assertEquals("12025550123", WaBackup.normalizePhone("+1 (202) 555-0123"))
        assertNull(WaBackup.normalizePhone("*3"))
        assertNull(WaBackup.normalizePhone(""))
    }

    @Test fun decryptsWithSixteenByteIv() {
        // Large enough for many key-stream refills, random so zlib does not shrink it away.
        roundTrip(Random(1).nextBytes(700_000), Random(2).nextBytes(16))
    }

    @Test fun decryptsWithoutFeaturesByte() {
        roundTrip("SQLite format 3\u0000".toByteArray() + ByteArray(5000) { (it % 7).toByte() }, Random(5).nextBytes(16), features = false)
    }

    @Test fun decryptsWithTwelveByteIv() {
        roundTrip(Random(4).nextBytes(100_000), Random(6).nextBytes(12))
    }

    @Test(expected = WaBackup.WrongKey::class)
    fun wrongKeySaysSo() {
        val root = WaBackup.parseKey(keyText)!!
        val file = crypt15(Random(1).nextBytes(10_000), root, Random(2).nextBytes(16))
        val other = WaBackup.parseKey(keyText.replace('0', '1'))!!
        WaBackup.decrypt(ByteArrayInputStream(file), file.size.toLong(), other, ByteArrayOutputStream())
    }

    // --- messages.bin of a nightly addition: protobuf as WhatsApp writes it (seen 2026-12-17) ---

    private fun varint(v: Long): ByteArray { val o = ByteArrayOutputStream(); var x = v; while (x >= 0x80) { o.write(((x and 0x7f) or 0x80).toInt()); x = x ushr 7 }; o.write(x.toInt()); return o.toByteArray() }
    private fun num(n: Int, v: Long) = varint((n shl 3).toLong()) + varint(v)
    private fun bytes(n: Int, b: ByteArray) = varint(((n shl 3) or 2).toLong()) + varint(b.size.toLong()) + b
    private fun text(n: Int, s: String) = bytes(n, s.toByteArray())
    private fun msg(vararg parts: ByteArray) = parts.fold(ByteArray(0)) { a, b -> a + b }
    private fun record(r: ByteArray) = varint(r.size.toLong()) + r

    private fun info(chat: String, fromMe: Boolean, seconds: Long, sender: String?, media: ByteArray?, path: String?) = msg(
        bytes(1, msg(text(1, chat), num(2, if (fromMe) 1 else 0), text(3, "3EB0ABCDEF"))),
        bytes(2, media ?: text(1, "hello")),
        num(3, seconds),
        if (sender != null) text(5, sender) else ByteArray(0),
        if (path != null) (if (path.endsWith(".pdf")) bytes(38, text(1, path)) else text(38, path)) else ByteArray(0),
        bytes(49, Random(3).nextBytes(32)),
    )

    @Test
    fun readsTheMessagesOfANightlyAddition() {
        val pdf = bytes(7, msg(text(1, "https://mmg.whatsapp.net/x"), text(2, "application/pdf"), bytes(4, Random(4).nextBytes(32)), text(8, "חשבונית 12.pdf")))
        val photo = bytes(3, msg(text(1, "https://mmg.whatsapp.net/y"), text(2, "image/jpeg"), num(4, 12345)))
        // Records as seen: 1 a number, 2 a chat block {1 the chat, 2 per message {1 the message, 2 a row}}.
        fun chat(jid: String, vararg messages: ByteArray) = record(msg(num(1, 2), bytes(2, msg(text(1, jid), *messages.map { bytes(2, msg(bytes(1, it), num(2, 777))) }.toTypedArray()))))
        val bin = chat("972501234567@s.whatsapp.net",
            info("972501234567@s.whatsapp.net", false, 1_797_400_000, null, pdf, "Media/WhatsApp Documents/חשבונית 12.pdf"),
            info("972501234567@s.whatsapp.net", true, 1_797_400_100, null, null, null),
        ) + chat("972520000000-1521397439@g.us",
            info("972520000000-1521397439@g.us", false, 1_797_400_200, "123456789@lid", photo, "Media/WhatsApp Images/IMG-1.jpg"),
        )
        val m = WaBackup.incrementMessages(bin)
        assertEquals(3, m.size)
        assertEquals(WaBackup.IncMessage("972501234567@s.whatsapp.net", false, 1_797_400_000_000, null, "Media/WhatsApp Documents/חשבונית 12.pdf", "application/pdf", "חשבונית 12.pdf"), m[0])
        assertEquals(true, m[1].fromMe)
        assertNull(m[1].mime)
        assertEquals(WaBackup.IncMessage("972520000000-1521397439@g.us", false, 1_797_400_200_000, "123456789@lid", "Media/WhatsApp Images/IMG-1.jpg", "image/jpeg", null), m[2])
    }

    @Test
    fun readsWhatWasWrittenInANightlyAddition() {
        fun one(vararg message: ByteArray) = WaBackup.incrementMessages(record(msg(bytes(1, text(1, "972501234567@s.whatsapp.net")), bytes(2, msg(*message)), num(3, 1_797_400_000)))).single()
        assertEquals("שורה\nשנייה", one(text(1, "שורה\nשנייה")).text)
        assertEquals("עם קישור", one(bytes(6, text(1, "עם קישור"))).text)
        assertEquals("כיתוב", one(bytes(3, msg(text(2, "image/jpeg"), text(3, "כיתוב")))).text)
        assertEquals("נעלמת", one(bytes(40, bytes(1, text(1, "נעלמת")))).text)
        val voice = one(bytes(8, msg(text(2, "audio/ogg; codecs=opus"))))
        assertEquals(null, voice.text); assertEquals(true, voice.voice)
    }

    @Test
    fun aPersonsNumberFromTheJid() {
        assertEquals("972501234567", WaBackup.phoneOf("972501234567@s.whatsapp.net"))
        assertEquals("972501234567", WaBackup.phoneOf("972501234567:12@s.whatsapp.net"))
        assertEquals("972501234567", WaBackup.phoneOf("972501234567.0:3@s.whatsapp.net"))
        assertNull(WaBackup.phoneOf("123456789@lid"))
        assertNull(WaBackup.phoneOf("972501234567-1521397439@g.us"))
        assertNull(WaBackup.phoneOf("status_me@s.whatsapp.net"))
    }

    @Test
    fun whoseFilesAreTaken() {
        // A chosen contact, anywhere; nobody else outside a chosen group, the owner neither.
        assertEquals("972501234567", WaBackup.from(false, "972501234567", false, null))
        assertNull(WaBackup.from(false, null, false, "972509999999"))
        assertNull(WaBackup.from(true, "972501234567", false, null))
        // A chosen group: everyone, the owner too, and a sender not known.
        assertEquals("972501234567", WaBackup.from(false, "972501234567", true, "972501234567"))
        assertEquals("972509999999", WaBackup.from(false, null, true, "972509999999"))
        assertEquals(WaBackup.ME, WaBackup.from(true, null, true, null))
        assertEquals("", WaBackup.from(false, null, true, null))
    }

    @Test
    fun whatGoesByItself() {
        assertEquals(true, WaBackup.goesByItself("application/pdf", 5, 0))
        assertEquals(false, WaBackup.goesByItself("image/jpeg", 5, 0))
        assertEquals(false, WaBackup.goesByItself("image/jpeg", 5, 6))
        assertEquals(true, WaBackup.goesByItself("image/jpeg", 6, 6))
    }

    @Test
    fun aBrokenRecordStopsTheReadingWithoutAnError() {
        assertEquals(emptyList<WaBackup.IncMessage>(), WaBackup.incrementMessages(byteArrayOf(0x7f, 1, 2)))
    }
}
