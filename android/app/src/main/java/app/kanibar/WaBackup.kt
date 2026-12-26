package app.kanibar

import java.io.InputStream
import java.io.OutputStream
import java.util.zip.DataFormatException
import java.util.zip.Inflater
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * WhatsApp's local backup (owner, 2026-12-15: invoices from chosen chats, with who sent them).
 * The phone keeps the backup in Android/media/com.whatsapp/WhatsApp/Databases as "crypt15" once
 * the owner turned on the end-to-end encrypted backup with a 64-digit key: AES-256-GCM over a
 * zlib-compressed SQLite file, the key derived from those 64 digits. Read here as a stream
 * (the file is ~100 MB) without checking GCM's tag: zlib's own checksum says if the key was wrong.
 */
object WaBackup {

    class WrongKey : Exception("wrong key")
    class BadFile(message: String) : Exception(message)

    /** The key as written down (64 hex digits, spaces and dashes allowed), or null if it is not one. */
    fun parseKey(text: String): ByteArray? {
        val hex = text.filter { !it.isWhitespace() && it != '-' }.lowercase()
        if (hex.length != 64 || hex.any { it !in "0123456789abcdef" }) return null
        return ByteArray(32) { hex.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
    }

    /**
     * A phone number as WhatsApp keeps it: digits with the country code, no plus. A local number
     * (leading 0) gets [country]; "00" and "+" mean it already has one. Null if it is not a number.
     */
    fun normalizePhone(text: String, country: String = "972"): String? {
        val t = text.trim()
        var d = t.filter(Char::isDigit)
        if (!t.startsWith("+")) {
            if (d.startsWith("00")) d = d.drop(2) else if (d.startsWith("0")) d = country + d.drop(1)
        }
        return d.takeIf { it.length in 8..15 }
    }

    /** The number in a person's jid ("9725…@s.whatsapp.net", maybe with a device after ":" or "."), or null for any other. */
    fun phoneOf(jid: String): String? =
        if (!jid.endsWith("@s.whatsapp.net")) null else jid.substringBefore('@').substringBefore(':').substringBefore('.').takeIf { it.length in 8..15 && it.all(Char::isDigit) }

    /** [from] of a file the owner sent. */
    const val ME = "me"

    /**
     * Who a file is from, or null when it is not to be taken: a file a chosen [contact] sent, anywhere,
     * or any file in a chosen group, the owner's own too. "" when the sender's number is not known.
     */
    fun from(fromMe: Boolean, contact: String?, groupChosen: Boolean, sender: String?): String? = when {
        !fromMe && contact != null -> contact
        !groupChosen -> null
        fromMe -> ME
        else -> sender.orEmpty()
    }

    /**
     * Whether the morning run sends a file without asking: every PDF, and in a group set to send its
     * pictures, those that came after that was turned on ([picturesSince], 0 when it is off).
     */
    fun goesByItself(mime: String, at: Long, picturesSince: Long): Boolean = mime == "application/pdf" || (picturesSince > 0 && at >= picturesSince)

    /** The AES key of the backup from the 64-digit root key (HKDF-SHA256, empty salt, "backup encryption"). */
    fun encryptionKey(root: ByteArray): ByteArray {
        val prk = hmac(ByteArray(32), root)
        return hmac(prk, "backup encryption".toByteArray() + byteArrayOf(1))
    }

    private fun hmac(key: ByteArray, data: ByteArray): ByteArray =
        Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(key, "HmacSHA256")) }.doFinal(data)

    /**
     * The header: a byte with the size of a protobuf, maybe a 0x01 (the file lists features),
     * then the protobuf, whose field 3 holds the IV in its field 1. Returns the IV and the
     * header's length (where the ciphertext starts).
     */
    fun header(head: ByteArray): Pair<ByteArray, Int> {
        if (head.size < 2) throw BadFile("too short")
        val size = head[0].toInt() and 0xff
        var start = 1
        if (head[1].toInt() == 1) start = 2
        if (start + size > head.size) throw BadFile("header")
        val proto = head.copyOfRange(start, start + size)
        val iv = field(proto, 3)?.let { field(it, 1) } ?: throw BadFile("no iv")
        if (iv.size != 16 && iv.size != 12) throw BadFile("iv ${iv.size}")
        return iv to start + size
    }

    // --- the nightly additions (seen 2026-12-17) ----------------------------------------------------

    /**
     * A message from a nightly addition's messages.bin: [chat] and [sender] are jids as text
     * ("…@s.whatsapp.net", "…@lid", "…@g.us"); [sender] is set in groups only. [at] in ms.
     */
    data class IncMessage(val chat: String, val fromMe: Boolean, val at: Long, val sender: String?, val path: String?, val mime: String?, val name: String?, val text: String? = null, val voice: Boolean = false)

    /**
     * The messages of a nightly addition's messages.bin: length-prefixed records of protobuf, the
     * messages inside in WhatsApp's WebMessageInfo form - 1 key {1 chat jid, 2 from me, 3 id},
     * 2 the message (3 image, 7 document, ... each with 2 its mime type, a document 8 its name),
     * its words in [words], 3 the time in seconds, 5 the sender in a group, 38 the file on the phone. Found wherever
     * they sit in a record; what does not parse is left out.
     */
    fun incrementMessages(bin: ByteArray): List<IncMessage> {
        val out = ArrayList<IncMessage>()
        var i = 0
        while (i < bin.size) {
            val at = intArrayOf(i)
            val len = runCatching { varint(bin, at) }.getOrNull()?.toInt() ?: break
            if (len <= 0 || at[0] + len > bin.size) break
            parse(bin, at[0], at[0] + len)?.let { findMessages(it, out) }
            i = at[0] + len
        }
        return out
    }

    /** A protobuf field: a number (varint or fixed) or bytes (maybe a message, maybe text). */
    private class PbField(val n: Int, val num: Long?, val bytes: ByteArray?) {
        val sub: List<PbField>? by lazy { bytes?.let { parse(it, 0, it.size) } }
        /** Text a person wrote: it may have several lines. */
        val said: String? get() = bytes?.toString(Charsets.UTF_8)?.takeIf { s -> s.isNotBlank() && s.none { (it < ' ' && it !in "\n\r\t") || it == '\uFFFD' } }
        val text: String? get() = bytes?.toString(Charsets.UTF_8)?.takeIf { s -> s.isNotEmpty() && s.none { it < ' ' || it == '�' } }
    }

    private fun varint(b: ByteArray, at: IntArray): Long {
        var shift = 0; var out = 0L
        while (true) {
            if (at[0] >= b.size || shift > 63) throw BadFile("protobuf")
            val x = b[at[0]++].toInt() and 0xff
            out = out or ((x and 0x7f).toLong() shl shift)
            if (x < 0x80) return out
            shift += 7
        }
    }

    /** [b] from..to as a protobuf message, or null when it is not one. */
    private fun parse(b: ByteArray, from: Int, to: Int): List<PbField>? {
        val out = ArrayList<PbField>()
        val at = intArrayOf(from)
        try {
            while (at[0] < to) {
                val tag = varint(b, at)
                val n = (tag ushr 3).toInt()
                if (n <= 0) return null
                when ((tag and 7).toInt()) {
                    0 -> out += PbField(n, varint(b, at), null)
                    1 -> { if (at[0] + 8 > to) return null; at[0] += 8; out += PbField(n, 0, null) }
                    5 -> { if (at[0] + 4 > to) return null; at[0] += 4; out += PbField(n, 0, null) }
                    2 -> {
                        val len = varint(b, at)
                        if (len < 0 || at[0] + len > to) return null
                        out += PbField(n, null, b.copyOfRange(at[0], at[0] + len.toInt()))
                        at[0] += len.toInt()
                    }
                    else -> return null
                }
            }
        } catch (e: BadFile) {
            return null
        }
        return if (at[0] == to) out else null
    }

    private fun findMessages(fields: List<PbField>, out: MutableList<IncMessage>) {
        asMessage(fields)?.let { out += it; return }
        for (f in fields) if (f.bytes != null && f.bytes.size > 4 && f.text == null) f.sub?.let { findMessages(it, out) }
    }

    /** [fields] as a message (a key with a chat jid, and a time), or null. */
    private fun asMessage(fields: List<PbField>): IncMessage? {
        val key = fields.firstOrNull { it.n == 1 }?.takeIf { it.bytes != null }?.sub ?: return null
        val chat = key.firstOrNull { it.n == 1 }?.text?.takeIf { '@' in it } ?: return null
        val seconds = fields.firstOrNull { it.n == 3 }?.num?.takeIf { it in 1_000_000_000L..9_999_999_999L } ?: return null
        val fromMe = key.firstOrNull { it.n == 2 }?.num == 1L
        val sender = fields.firstOrNull { it.n == 5 }?.text?.takeIf { '@' in it }
        // The file on the phone: 38 as text, or (documents, pictures) its field 1.
        val path = fields.firstOrNull { it.n == 38 }?.let { p -> p.text ?: p.sub?.firstOrNull { it.n == 1 }?.text }
        // The media part of the message: its mime type (2) and a document's name (8).
        val media = fields.firstOrNull { it.n == 2 }?.sub?.firstNotNullOfOrNull { m -> m.sub?.takeIf { s -> s.any { it.n == 2 && it.text?.contains('/') == true } } }
        val mime = media?.firstOrNull { it.n == 2 }?.text
        val name = media?.firstOrNull { it.n == 8 }?.text
        val body = fields.firstOrNull { it.n == 2 }?.sub?.let(::unwrap)
        return IncMessage(chat, fromMe, seconds * 1000, sender, path, mime, name, body?.let(::words), body?.any { it.n == 8 } == true)
    }

    /** The message inside a disappearing one (40), one shown once (37) or a document with a caption (53): each holds it in its field 1. */
    private fun unwrap(message: List<PbField>): List<PbField> =
        message.firstOrNull { it.n == 40 || it.n == 37 || it.n == 53 }?.sub?.firstOrNull { it.n == 1 }?.sub ?: message

    /** What was written: a text (1, or 6 with it in its field 1), or the caption of a picture (3: 3), a document (7: 20) or a video (9: 7). */
    private fun words(message: List<PbField>): String? {
        message.firstOrNull { it.n == 1 }?.said?.let { return it }
        for ((kind, at) in listOf(6 to 1, 3 to 3, 7 to 20, 9 to 7))
            message.firstOrNull { it.n == kind }?.sub?.firstOrNull { it.n == at }?.said?.let { return it }
        return null
    }

    /** The first length-delimited [number] field of a protobuf message, or null. */
    private fun field(msg: ByteArray, number: Int): ByteArray? {
        var i = 0
        fun varint(): Long {
            var shift = 0; var out = 0L
            while (true) {
                if (i >= msg.size) throw BadFile("protobuf")
                val b = msg[i++].toInt() and 0xff
                out = out or ((b and 0x7f).toLong() shl shift)
                if (b < 0x80) return out
                shift += 7
            }
        }
        while (i < msg.size) {
            val tag = varint()
            val n = (tag ushr 3).toInt()
            when ((tag and 7).toInt()) {
                0 -> varint()
                1 -> i += 8
                5 -> i += 4
                2 -> {
                    val len = varint().toInt()
                    if (len < 0 || i + len > msg.size) throw BadFile("protobuf")
                    if (n == number) return msg.copyOfRange(i, i + len)
                    i += len
                }
                else -> throw BadFile("protobuf")
            }
        }
        return null
    }

    /**
     * Decrypts and inflates a crypt15 file from [input] (all of it, [length] bytes) into [out]:
     * the SQLite database. [WrongKey] when the 64 digits are not this backup's.
     */
    fun decrypt(input: InputStream, length: Long, root: ByteArray, out: OutputStream) {
        val head = ByteArray(minOf(length, 512L).toInt())
        input.readNBytesCompat(head)
        val (iv, start) = header(head)
        val ctr = GcmCtr(encryptionKey(root), iv)
        val inflater = Inflater()
        val plain = ByteArray(64 * 1024)
        val inflated = ByteArray(256 * 1024)
        var first = true
        fun feed(cipher: ByteArray, from: Int, n: Int) {
            if (n <= 0 || inflater.finished()) return
            ctr.apply(cipher, from, n, plain)
            if (first) {
                first = false
                // zlib's header: 0x78 and a check; anything else is the wrong key.
                val cmf = plain[0].toInt() and 0xff
                val flg = plain[1].toInt() and 0xff
                if (n < 2 || cmf and 0x0f != 8 || (cmf * 256 + flg) % 31 != 0) throw WrongKey()
            }
            inflater.setInput(plain, 0, n)
            try {
                while (!inflater.needsInput() && !inflater.finished()) {
                    val k = inflater.inflate(inflated)
                    if (k > 0) out.write(inflated, 0, k)
                    else if (inflater.needsDictionary()) throw BadFile("zlib dictionary")
                }
            } catch (e: DataFormatException) {
                throw WrongKey()
            }
        }
        // The rest of the first read, then the file in pieces; GCM's tag (and an MD5) at the end
        // decrypt to noise after zlib's end, which the inflater does not read.
        feed(head, start, head.size - start)
        val buf = ByteArray(plain.size)
        var left = length - head.size
        while (left > 0 && !inflater.finished()) {
            val n = input.read(buf, 0, minOf(buf.size.toLong(), left).toInt())
            if (n < 0) break
            left -= n
            feed(buf, 0, n)
        }
        val done = inflater.finished()
        inflater.end()
        if (!done) throw BadFile("cut short")
    }

    private fun InputStream.readNBytesCompat(into: ByteArray) {
        var off = 0
        while (off < into.size) {
            val n = read(into, off, into.size - off)
            if (n < 0) throw BadFile("too short")
            off += n
        }
    }

    /**
     * AES-GCM's counter mode (decrypting without the tag): the first block's counter is J0 + 1,
     * J0 from a 16-byte IV by GHASH; only its last 32 bits count up (wrapping), as GCM does.
     */
    class GcmCtr(key: ByteArray, iv: ByteArray) {
        private val aes = Cipher.getInstance("AES/ECB/NoPadding").apply { init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES")) }
        private val counter: ByteArray
        private var stream = ByteArray(0)
        private var used = 0

        init {
            counter = if (iv.size == 12) iv + byteArrayOf(0, 0, 0, 1) else {
                val h = aes.doFinal(ByteArray(16))
                val lenBlock = ByteArray(16).also { b -> val bits = iv.size.toLong() * 8; for (k in 0 until 8) b[15 - k] = (bits ushr (8 * k)).toByte() }
                var y = ByteArray(16)
                for (block in listOf(iv.copyOf(16), lenBlock)) y = gfMul(xor(y, block), h)
                y
            }
            inc32()
        }

        private fun inc32() {
            for (k in 15 downTo 12) {
                counter[k] = (counter[k] + 1).toByte()
                if (counter[k].toInt() != 0) return
            }
        }

        /** XORs [n] bytes of [src] from [from] with the key stream into [dst] from 0. */
        fun apply(src: ByteArray, from: Int, n: Int, dst: ByteArray) {
            for (k in 0 until n) {
                if (used == stream.size) refill()
                dst[k] = (src[from + k].toInt() xor stream[used++].toInt()).toByte()
            }
        }

        private fun refill() {
            val blocks = 4096
            val ctrs = ByteArray(blocks * 16)
            for (b in 0 until blocks) { counter.copyInto(ctrs, b * 16); inc32() }
            stream = aes.doFinal(ctrs)
            used = 0
        }

        private companion object {
            fun xor(a: ByteArray, b: ByteArray) = ByteArray(16) { (a[it].toInt() xor b[it].toInt()).toByte() }

            /** Multiplication in GCM's GF(2^128). */
            fun gfMul(x: ByteArray, y: ByteArray): ByteArray {
                val z = ByteArray(16)
                val v = y.copyOf()
                for (i in 0 until 128) {
                    if ((x[i / 8].toInt() shr (7 - i % 8)) and 1 == 1) for (k in 0 until 16) z[k] = (z[k].toInt() xor v[k].toInt()).toByte()
                    val lsb = v[15].toInt() and 1
                    for (k in 15 downTo 1) v[k] = (((v[k].toInt() and 0xff) ushr 1) or ((v[k - 1].toInt() and 1) shl 7)).toByte()
                    v[0] = ((v[0].toInt() and 0xff) ushr 1).toByte()
                    if (lsb == 1) v[0] = (v[0].toInt() xor 0xe1).toByte()
                }
                return z
            }
        }
    }
}
