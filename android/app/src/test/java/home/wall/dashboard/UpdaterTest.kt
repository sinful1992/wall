package home.wall.dashboard

import home.wall.dashboard.ui.UPDATE_EVERY_MS
import home.wall.dashboard.ui.Updater
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import kotlin.coroutines.EmptyCoroutineContext

class FakeInstaller(var allowed: Boolean = true, var silentOk: Boolean = false, var throwOnInstall: Boolean = false, var reopen: Boolean = true) : Installer {
    var reopenAsked = 0
    override fun canReopen() = reopen
    override fun askReopen() {
        reopenAsked++
    }
    val installed = mutableListOf<ByteArray>()
    var asked = 0
    override fun canInstall() = allowed
    override fun askPermission() {
        asked++
    }
    override fun silent() = silentOk
    override fun install(file: File) {
        if (throwOnInstall) throw IOException("session refused")
        installed += file.readBytes()
    }
}

class UpdaterTest {
    @get:Rule val tmp = TemporaryFolder()

    private val apk = ByteArray(5000) { it.toByte() }
    private var now = 1_000_000L
    private var serverCode = 1042L
    private var versionStatus = 200
    private var apkBytes = apk
    private var downloads = 0
    private val store = MapStore()
    private val installer = FakeInstaller()

    private fun updater(installed: Long = 1041) = Updater(
        http = {
            Http { _, p, _, _ ->
                assertEquals("/api/app/version", p)
                HttpResult(versionStatus, versionJson(serverCode, sha(apk), apk.size.toLong()))
            }
        },
        opener = { Opener { downloads++; 200 to ByteArrayInputStream(apkBytes) } },
        installedCode = installed,
        dir = tmp.root,
        installer = installer,
        store = store,
        clock = { now },
        io = EmptyCoroutineContext,
    )

    @Test fun checkOffersAndTapInstalls() = runBlocking {
        val u = updater()
        u.check()
        assertEquals(1042L, u.offer?.versionCode)
        assertEquals("", u.message) // background check stays quiet
        assertTrue(installer.installed.isEmpty()) // not silent: waits for a tap
        u.install()
        assertEquals(1, installer.installed.size)
        assertTrue(installer.installed[0].contentEquals(apk))
        assertTrue(u.busy) // until Android answers
        u.finished(true, "Updated")
        assertFalse(u.busy)
        assertFalse(File(tmp.root, "update.apk").exists())
    }

    @Test fun manualCheckReportsEveryOutcome() = runBlocking {
        val u = updater()
        u.check(manual = true)
        assertEquals("Update 0.3.0 ready", u.message)
        serverCode = 1041
        u.check(manual = true)
        assertEquals("This is the latest app", u.message)
        assertNull(u.offer)
        versionStatus = 503
        u.check(manual = true)
        assertTrue(u.message, u.message.startsWith("Update check failed"))
    }

    @Test fun noInstallPermissionAsksAndDoesNotDownload() = runBlocking {
        installer.allowed = false
        val u = updater()
        u.check()
        u.install()
        assertEquals(1, installer.asked)
        assertEquals(0, downloads)
        assertFalse(u.busy)
        assertTrue(u.message.contains("Install unknown apps"))
    }

    @Test fun damagedDownloadIsNotInstalledAndNotRetriedSilently() = runBlocking {
        installer.silentOk = true
        apkBytes = apk.copyOf().also { it[0] = 9 }
        val u = updater()
        u.check()
        assertEquals(0, downloads) // a check alone never installs
        u.autoInstall(quiet = true) // silent at night: tries by itself once
        assertEquals(1, downloads)
        assertTrue(installer.installed.isEmpty())
        assertFalse(u.busy)
        assertTrue(u.message.contains("checksum"))
        assertEquals("1042", store.get("update-failed"))
        now += UPDATE_EVERY_MS
        u.check()
        u.autoInstall(quiet = true) // same version failed before: no silent retry
        assertEquals(1, downloads)
        u.install() // a tap still tries
        assertEquals(2, downloads)
    }

    @Test fun silentInstallWaitsForTheNightScreen() = runBlocking {
        installer.silentOk = true
        val u = updater()
        u.check()
        u.autoInstall(quiet = false)
        assertEquals(0, installer.installed.size)
        u.autoInstall(quiet = true)
        assertEquals(1, installer.installed.size)
        u.autoInstall(quiet = true) // busy until Android answers: no second install
        assertEquals(1, downloads)
    }

    @Test fun autoInstallNeedsSilentAndAnOffer() = runBlocking {
        val u = updater()
        u.autoInstall(quiet = true) // no offer yet
        u.check()
        u.autoInstall(quiet = true) // offer, but Android would ask: wait for a tap
        assertEquals(0, downloads)
    }

    @Test fun reopenPermissionIsPassedThrough() {
        val u = updater()
        assertTrue(u.canReopen())
        installer.reopen = false
        assertFalse(u.canReopen())
        u.askReopen()
        assertEquals(1, installer.reopenAsked)
    }

    @Test fun silentNeedsPermissionToo() = runBlocking {
        installer.silentOk = true
        installer.allowed = false
        val u = updater()
        u.check()
        u.autoInstall(quiet = true)
        assertEquals(0, downloads)
        assertEquals(0, installer.asked) // a background check never opens Settings over the wall
    }

    @Test fun failedInstallOutcomeMarksVersion() = runBlocking {
        val u = updater()
        u.check()
        u.install()
        u.finished(false, "Update not installed: it is signed with a different key")
        assertEquals("1042", store.get("update-failed"))
        assertFalse(u.busy)
        assertEquals(1042L, u.offer?.versionCode) // still offered for a tap
    }

    @Test fun installerThatThrowsFreesTheUpdater() = runBlocking {
        installer.throwOnInstall = true
        val u = updater()
        u.check()
        u.install()
        assertFalse(u.busy)
        assertTrue(u.message.contains("refused"))
    }

    @Test fun secondTapWhileBusyDoesNothingAndStuckClearsAfterTenMinutes() = runBlocking {
        val u = updater()
        u.check()
        u.install()
        u.install()
        assertEquals(1, downloads)
        u.check() // busy: no check
        now += 11 * 60_000L
        u.install() // outcome never came: free again
        assertEquals(2, downloads)
    }

    @Test fun dueEverySixHours() {
        val u = updater()
        assertTrue(u.due(now))
        runBlocking { u.check() }
        assertFalse(u.due(now + UPDATE_EVERY_MS - 1))
        assertTrue(u.due(now + UPDATE_EVERY_MS))
    }

    @Test fun installWithoutOfferDoesNothing() = runBlocking {
        val u = updater()
        u.install()
        assertEquals(0, downloads)
    }

    @Test fun brokenStoreDoesNotBreakUpdates() = runBlocking {
        installer.silentOk = true
        apkBytes = ByteArray(1)
        val u = Updater(
            http = { Http { _, _, _, _ -> HttpResult(200, versionJson(1042, sha(apk), apk.size.toLong())) } },
            opener = { Opener { 200 to ByteArrayInputStream(apkBytes) } },
            installedCode = 1,
            dir = tmp.root,
            installer = installer,
            store = ThrowingStore,
            clock = { now },
            io = EmptyCoroutineContext,
        )
        u.check()
        u.autoInstall(quiet = true)
        assertFalse(u.busy)
    }
}
