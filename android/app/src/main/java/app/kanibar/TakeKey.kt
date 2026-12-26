package app.kanibar

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager

/**
 * Taking the WhatsApp backup's key from the owner's other app, Puff and Go, which holds the same one
 * (owner, 2026-12-26). That app checks that this one is signed with the same key, and asks the owner;
 * here the same check, so another app under its name is not trusted.
 */
object TakeKey {
    private const val FROM = "app.invoicecollector"
    const val EXTRA_KEY = "key"
    const val RESULT_NO_KEY = 1 // Activity.RESULT_FIRST_USER

    /** Whether that app is on the phone, and really the owner's. */
    fun possible(context: Context): Boolean = context.packageManager.checkSignatures(context.packageName, FROM) == PackageManager.SIGNATURE_MATCH

    fun intent(): Intent = Intent().setClassName(FROM, "$FROM.ui.GiveWaKeyActivity")
}
