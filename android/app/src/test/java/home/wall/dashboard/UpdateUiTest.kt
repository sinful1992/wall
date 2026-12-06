package home.wall.dashboard

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import home.wall.dashboard.ui.DashModel
import home.wall.dashboard.ui.Shell
import home.wall.dashboard.ui.Updater
import home.wall.dashboard.ui.WallApp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import java.io.ByteArrayInputStream
import kotlin.coroutines.EmptyCoroutineContext

@RunWith(AndroidJUnit4::class)
@Config(sdk = [35], qualifiers = "w1280dp-h800dp-land-mdpi")
class UpdateUiTest {
    @get:Rule val rule = createComposeRule()
    @get:Rule val tmp = TemporaryFolder()

    private var now = isoMs("2026-12-05T10:15:00Z")
    private val apk = ByteArray(3000) { (it % 7).toByte() }
    private var serverCode = 1042L
    private var versionCalls = 0
    private lateinit var model: DashModel
    private lateinit var updater: Updater
    private val installer = FakeInstaller()

    private fun start(state: String = snapshot("2026-12-05T10:14:50Z"), offline: Boolean = false) {
        val server = FakeServer(state).also { it.offline = offline }
        val http = Http { m, p, h, b ->
            if (p == "/api/app/version") {
                versionCalls++
                if (offline) throw java.io.IOException("offline")
                HttpResult(200, versionJson(serverCode, sha(apk), apk.size.toLong()))
            } else {
                server.request(m, p, h, b)
            }
        }
        model = DashModel({ http }, MapStore(), { "tok" }, { now }, EmptyCoroutineContext)
        updater = Updater({ http }, { Opener { 200 to ByteArrayInputStream(apk) } }, 1041, tmp.root, installer, MapStore(), { now }, EmptyCoroutineContext)
        rule.mainClock.autoAdvance = false
        rule.setContent {
            WallApp(model, Shell({ "http://192.0.2.10:8226" }, { true }, "0.3.0 (1041)", { _, _ -> }, {}, {}), updater = updater)
        }
        advance(500)
    }

    private fun advance(ms: Long) {
        var left = ms
        while (left > 0) {
            val step = minOf(left, if (left > 120_000) 60_000L else 1000L)
            now += step
            rule.mainClock.advanceTimeBy(step)
            left -= step
        }
        rule.waitForIdle()
    }

    private fun text(s: String) = rule.onNodeWithText(s, substring = false, useUnmergedTree = true)

    @Test fun bannerOffersUpdateAndTapInstalls() {
        start()
        assertEquals(1, versionCalls)
        text("Update 0.3.0 ready · Install").assertIsDisplayed()
        rule.onNodeWithTag("update-banner").performClick()
        advance(200)
        assertEquals(1, installer.installed.size)
        text("Installing update 0.3.0…").assertIsDisplayed()
        rule.runOnIdle { updater.finished(false, "Update cancelled") }
        // a change made outside a frame must be announced, as the broadcast's runOnUiThread is in the app
        androidx.compose.runtime.snapshots.Snapshot.sendApplyNotifications()
        advance(200)
        rule.onNodeWithTag("toast").assertIsDisplayed()
        text("Update cancelled").assertIsDisplayed()
        text("Update 0.3.0 ready · Install").assertIsDisplayed() // still offered
    }

    @Test fun manifestAsksForEverythingSelfUpdateNeeds() {
        val ctx = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
        @Suppress("DEPRECATION")
        val perms = ctx.packageManager.getPackageInfo(ctx.packageName, android.content.pm.PackageManager.GET_PERMISSIONS).requestedPermissions!!.toSet()
        // install at all; skip the confirm on Android 12+; reopen after the update
        for (p in listOf("REQUEST_INSTALL_PACKAGES", "UPDATE_PACKAGES_WITHOUT_USER_ACTION", "SYSTEM_ALERT_WINDOW")) {
            assertTrue(p, "android.permission.$p" in perms)
        }
    }

    @Test fun noBannerWhenCurrent() {
        serverCode = 1041
        start()
        rule.onNodeWithTag("update-banner").assertDoesNotExist()
    }

    @Test fun checksAgainAfterSixHoursNotBefore() {
        serverCode = 1041
        start()
        assertEquals(1, versionCalls)
        advance(60 * 60_000L)
        assertEquals(1, versionCalls)
        serverCode = 1050
        advance(5 * 60 * 60_000L + 60_000)
        assertEquals(2, versionCalls)
        rule.onNodeWithTag("update-banner").assertIsDisplayed()
    }

    @Test fun offlineShowsOfflineBannerNotUpdate() {
        start(offline = true)
        rule.onNodeWithTag("update-banner").assertDoesNotExist()
    }

    @Test fun setupShowsVersionsAndCheckButNoServerUpdateLine() {
        val state = withExtras(snapshot("2026-12-05T10:14:50Z"), server = """{"version":"0.2.0","image":"sha-6bbed24","latest":"sha-abc1234","updateAvailable":true}""")
        serverCode = 1041
        start(state)
        rule.onNodeWithTag("clock").performTouchInput { longClick() }
        advance(1000)
        rule.onNodeWithTag("versions").performScrollTo()
        text("App 0.3.0 (1041) · Server 0.2.0").assertIsDisplayed()
        // the dead "Server update available" line is gone (releases are deploys)
        rule.onNodeWithTag("server-update").assertDoesNotExist()
        rule.onNodeWithTag("check-update").performScrollTo().performClick()
        advance(200)
        assertEquals(2, versionCalls)
        text("This is the latest app").assertIsDisplayed()
        serverCode = 1043
        rule.onNodeWithTag("check-update").performClick()
        advance(200)
        rule.onNodeWithTag("install-update").performScrollTo().performClick()
        advance(200)
        assertEquals(1, installer.installed.size)
        assertTrue(updater.busy)
    }

    @Test fun setupAsksForReopenPermissionOnlyWhenMissing() {
        serverCode = 1041
        installer.reopen = false
        start()
        rule.onNodeWithTag("clock").performTouchInput { longClick() }
        advance(1000)
        rule.onNodeWithTag("allow-reopen").performScrollTo().performClick()
        assertEquals(1, installer.reopenAsked)
    }

    @Test fun noReopenButtonWhenAllowed() {
        serverCode = 1041
        start()
        rule.onNodeWithTag("clock").performTouchInput { longClick() }
        advance(1000)
        rule.onNodeWithTag("allow-reopen").assertDoesNotExist()
    }

    @Test fun setupWithoutServerInfoShowsAppOnly() {
        serverCode = 1041
        start()
        rule.onNodeWithTag("clock").performTouchInput { longClick() }
        advance(1000)
        rule.onNodeWithTag("versions").performScrollTo()
        text("App 0.3.0 (1041)").assertIsDisplayed()
        rule.onNodeWithTag("server-update").assertDoesNotExist()
    }
}
