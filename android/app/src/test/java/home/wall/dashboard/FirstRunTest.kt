package home.wall.dashboard

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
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
import java.io.File
import kotlin.coroutines.EmptyCoroutineContext

/**
 * The app ships with no server address. A fresh install opens Setup and stays there (no Cancel,
 * Back does nothing), polls nothing and asks for no update until an address is saved; then it starts.
 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [35], qualifiers = "w1280dp-h800dp-land-mdpi")
class FirstRunTest {
    @get:Rule val rule = createComposeRule()
    @get:Rule val tmp = TemporaryFolder()

    private var now = isoMs("2026-12-05T10:15:00Z")
    private val fake = FakeServer(snapshot("2026-12-05T10:14:50Z"))
    private var versionCalls = 0
    private val http = Http { m, p, h, b ->
        if (p == "/api/app/version") { versionCalls++; HttpResult(404, "{}") } else fake.request(m, p, h, b)
    }
    private var server by mutableStateOf("")
    private val saved = mutableListOf<Pair<String, String?>>()

    private fun start(initial: String) {
        server = initial
        val model = DashModel({ http }, MapStore(), { "tok" }, { now }, EmptyCoroutineContext)
        val updater = Updater({ http }, { Opener { 200 to ByteArrayInputStream(ByteArray(0)) } }, 1041, tmp.root, FakeInstaller(), MapStore(), { now }, EmptyCoroutineContext)
        rule.mainClock.autoAdvance = false
        rule.setContent {
            WallApp(
                model,
                Shell({ server }, { false }, "test", { s, t -> saved += s to t; server = s }, {}, {}),
                pollKey = server,
                updater = updater,
            )
        }
        advance(500)
    }

    private fun advance(ms: Long) {
        var left = ms
        while (left > 0) {
            val step = minOf(left, 1000L)
            now += step
            rule.mainClock.advanceTimeBy(step)
            left -= step
        }
        rule.waitForIdle()
    }

    @Test fun freshInstallOpensSetupAndPollsNothing() {
        start("")
        rule.onNodeWithTag("setup").assertIsDisplayed()
        rule.onNodeWithTag("first-run").assertIsDisplayed()
        // the hint names no real address
        rule.onNodeWithText("Use the form http://<server-ip>:8226").assertIsDisplayed()
        assertEquals(0, rule.onAllNodes(androidx.compose.ui.test.hasTestTag("cancel")).fetchSemanticsNodes().size)
        advance(5 * 60_000)
        assertTrue("no /api/state before a server is saved: ${fake.calls}", fake.calls.isEmpty())
        assertEquals(0, versionCalls)
        rule.onNodeWithTag("setup").assertIsDisplayed()
    }

    @Test fun saveOnFirstRunStartsTheWall() {
        start("")
        rule.onNodeWithTag("server-field").performTextInput("http://192.0.2.10:8226")
        rule.onNodeWithTag("save").performClick()
        advance(2000)
        assertEquals(listOf("http://192.0.2.10:8226" to null), saved)
        assertTrue(fake.calls.any { it.path == "/api/state" })
        assertEquals(1, versionCalls)
        assertEquals(0, rule.onAllNodes(androidx.compose.ui.test.hasTestTag("setup")).fetchSemanticsNodes().size)
    }

    @Test fun badAddressCannotBeSavedOnFirstRun() {
        start("")
        rule.onNodeWithTag("server-field").performTextInput("192.0.2.10:8226") // no scheme
        rule.onNodeWithTag("save").performClick()
        advance(1000)
        assertTrue(saved.isEmpty())
        rule.onNodeWithTag("setup").assertIsDisplayed()
    }

    @Test fun savedServerSkipsSetupAndKeepsCancel() {
        // an updated house tablet keeps its saved address: straight to the wall, Setup still has Cancel
        start("http://192.0.2.10:8226")
        assertTrue(fake.calls.any { it.path == "/api/state" })
        assertEquals(0, rule.onAllNodes(androidx.compose.ui.test.hasTestTag("setup")).fetchSemanticsNodes().size)
    }

    @Test fun shippedDefaultsNameNoHouse() {
        assertEquals("", BuildConfig.DEFAULT_SERVER)
        assertEquals("UTC", DashConfig().timezone)
        // the network config allows cleartext to any host (a self-hoster's own LAN address), not a fixed list
        val xml = File("src/main/res/xml/network_security_config.xml").readText()
        assertTrue(xml.contains("<base-config cleartextTrafficPermitted=\"true\""))
        assertTrue(!xml.contains("domain-config"))
    }
}
