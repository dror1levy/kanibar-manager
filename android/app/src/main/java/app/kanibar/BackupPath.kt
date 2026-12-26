package app.kanibar

/**
 * The way through WhatsApp's screens to its own "back up" button, decided from what is on the screen now. Alone, with no Android
 * in it; [WaBackupService] looks and presses. The ids were read on the owner's phone (WhatsApp 2.26.49, 2026-12-26).
 */
class BackupPath {
    sealed interface Step {
        /** Press the view with this id. */
        data class Press(val id: String) : Step
        /** What is looked for is further down this screen. */
        data object Scroll : Step
        data object Wait : Step
        /** The button that starts the backup. */
        data object Start : Step
        /** WhatsApp is backing up already, and the same button would cancel it. */
        data object Busy : Step
    }

    private var last: String? = null

    /** [seen]: is a view with this id on the screen; [label]: the words of the backup button. */
    fun next(seen: (String) -> Boolean, label: String?): Step {
        if (seen(BUTTON)) return when {
            seen(PROGRESS) || isCancel(label) -> Step.Busy
            isBackup(label) -> Step.Start
            else -> Step.Wait
        }
        val i = WAY.indexOfLast(seen)
        if (i >= 0 && WAY[i] != last) { last = WAY[i]; return Step.Press(WAY[i]) }
        // Pressed and still there: the next screen is on its way.
        if (i >= 0) return Step.Wait
        return if (last in LISTS) Step.Scroll else Step.Wait
    }

    companion object {
        const val BUTTON = "backup_info_card_primary_button"
        const val PROGRESS = "backup_info_card_progress_text"
        /** Main screen, its menu, settings, chats. */
        private val WAY = listOf("menuitem_overflow", "menuitem_settings", "settings_chat", "chat_backup_preference")
        /** After these comes a list that may need scrolling. */
        private val LISTS = setOf("menuitem_settings", "settings_chat")

        // WhatsApp puts hidden direction marks in its texts.
        private fun letters(label: String?) = label.orEmpty().filter { it.isLetter() }.lowercase()
        /** Only words known to start a backup are ever pressed. */
        fun isBackup(label: String?) = letters(label) in setOf("לגיבוי", "גיבוי", "גיבויעכשיו", "backup", "backupnow")
        fun isCancel(label: String?) = letters(label) in setOf("ביטול", "cancel")
    }
}
