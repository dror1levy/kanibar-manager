package app.kanibar

import app.kanibar.BackupPath.Step
import org.junit.Assert.assertEquals
import org.junit.Test

class BackupPathTest {
    private fun BackupPath.see(vararg ids: String, label: String? = null) = next({ it in ids }, label)

    @Test fun `goes through the screens and presses each once`() {
        val p = BackupPath()
        assertEquals(Step.Wait, p.see())
        assertEquals(Step.Press("menuitem_overflow"), p.see("menuitem_overflow"))
        assertEquals(Step.Wait, p.see("menuitem_overflow"))
        assertEquals(Step.Press("menuitem_settings"), p.see("menuitem_overflow", "menuitem_settings"))
        assertEquals(Step.Press("settings_chat"), p.see("settings_chat"))
        assertEquals(Step.Scroll, p.see())
        assertEquals(Step.Press("chat_backup_preference"), p.see("chat_backup_preference"))
        assertEquals(Step.Wait, p.see())
        assertEquals(Step.Start, p.see(BackupPath.BUTTON, label = "\u200Fלגיבוי"))
    }

    @Test fun `the main screen is never scrolled`() {
        val p = BackupPath()
        p.see("menuitem_overflow")
        assertEquals(Step.Wait, p.see())
    }

    @Test fun `a backup that is going on is not cancelled`() {
        assertEquals(Step.Busy, BackupPath().see(BackupPath.BUTTON, label = "\u200Fביטול"))
        assertEquals(Step.Busy, BackupPath().see(BackupPath.BUTTON, BackupPath.PROGRESS, label = "לגיבוי"))
    }

    @Test fun `a button with other words is not pressed`() {
        assertEquals(Step.Wait, BackupPath().see(BackupPath.BUTTON, label = "מחיקה"))
        assertEquals(Step.Wait, BackupPath().see(BackupPath.BUTTON))
    }
}
