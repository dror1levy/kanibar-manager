package app.kanibar

import android.app.Application

class KanibarApp : Application() {
    override fun onCreate() {
        super.onCreate()
        // The morning run stays scheduled; it does nothing until WhatsApp is set up.
        WhatsAppDailyWorker.schedule(this)
    }
}
