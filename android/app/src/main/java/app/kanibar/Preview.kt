package app.kanibar

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import java.io.File

/** Turns a downloaded invoice (image or PDF) into a bitmap small enough to show on screen. */
object Preview {
    private const val MAX_SIDE = 1600
    private const val VIEWER_SIDE = 2600

    fun decode(bytes: ByteArray, mimeType: String, cacheDir: File): Bitmap? =
        if (mimeType == "application/pdf") renderPdf(bytes, cacheDir, MAX_SIDE).firstOrNull() else decodeImage(bytes, MAX_SIDE)

    /** Every page, sharper, for the full-screen viewer. */
    fun decodePages(bytes: ByteArray, mimeType: String, cacheDir: File): List<Bitmap> =
        if (mimeType == "application/pdf") renderPdf(bytes, cacheDir, VIEWER_SIDE, allPages = true)
        else listOfNotNull(decodeImage(bytes, VIEWER_SIDE))

    /** A small picture of a file on the phone (an image, or a PDF's first page), read straight from it. */
    fun thumbnail(file: File, mimeType: String, side: Int = 240): Bitmap? = runCatching {
        if (mimeType == "application/pdf") {
            ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use { fd ->
                PdfRenderer(fd).use { renderer ->
                    if (renderer.pageCount == 0) return@runCatching null
                    renderer.openPage(0).use { page ->
                        val scale = side.toFloat() / maxOf(page.width, page.height)
                        Bitmap.createBitmap(maxOf(1, (page.width * scale).toInt()), maxOf(1, (page.height * scale).toInt()), Bitmap.Config.ARGB_8888).also {
                            it.eraseColor(Color.WHITE)
                            page.render(it, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                        }
                    }
                }
            }
        } else {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.path, bounds)
            var sample = 1
            while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= side) sample *= 2
            BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })
        }
    }.getOrNull()

    private fun decodeImage(bytes: ByteArray, maxSide: Int): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxSide) sample *= 2
        val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
        // Shown as the camera noted it was held, as a picture is turned by hand (PageImages.turned).
        val turn = when (runCatching { android.media.ExifInterface(bytes.inputStream()).getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION, 1) }.getOrNull()) {
            android.media.ExifInterface.ORIENTATION_ROTATE_90 -> 90f
            android.media.ExifInterface.ORIENTATION_ROTATE_180 -> 180f
            android.media.ExifInterface.ORIENTATION_ROTATE_270 -> 270f
            else -> return bmp
        }
        return Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, android.graphics.Matrix().apply { postRotate(turn) }, true)
    }

    private fun renderPdf(bytes: ByteArray, cacheDir: File, maxSide: Int, allPages: Boolean = false): List<Bitmap> {
        val file = File.createTempFile("preview", ".pdf", cacheDir)
        try {
            file.writeBytes(bytes)
            ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use { fd ->
                PdfRenderer(fd).use { renderer ->
                    val count = if (allPages) minOf(renderer.pageCount, 20) else minOf(renderer.pageCount, 1)
                    return (0 until count).map { index -> renderer.openPage(index).use { page ->
                        val scale = maxSide.toFloat() / maxOf(page.width, page.height)
                        val bitmap = Bitmap.createBitmap(
                            (page.width * scale).toInt(), (page.height * scale).toInt(), Bitmap.Config.ARGB_8888,
                        )
                        bitmap.eraseColor(Color.WHITE)
                        page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                        bitmap
                    } }
                }
            }
        } finally {
            file.delete()
        }
    }
}
