package home.wall.dashboard

import android.graphics.Bitmap
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import home.wall.dashboard.ui.rememberPoster
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayOutputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * A poster slot whose item changes (a song, then an episode on the same player session) must show
 * the new item's poster, or the icon, never the previous item's art. Each test uses fresh ids because the
 * app's poster cache is process-wide.
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE) // real PNG decoding
@Config(sdk = [35])
class PosterTest {
    @get:Rule val rule = createComposeRule()

    private fun newId() = UUID.randomUUID().toString().replace("-", "")

    /** A PNG [w] px wide, so a test can tell which poster it got by its width. */
    private fun png(w: Int): ByteArray {
        val bmp = Bitmap.createBitmap(w, 3, Bitmap.Config.ARGB_8888)
        return ByteArrayOutputStream().also { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    }

    /** Fake server: [widths] says which ids have a poster; [gates] hold a fetch until released; counts every fetch. */
    private class Fake(val widths: Map<String, ByteArray>) : PosterSource {
        val gates = ConcurrentHashMap<String, CountDownLatch>()
        val calls = ConcurrentHashMap<String, AtomicInteger>()
        override fun fetch(id: String): ByteArray? {
            calls.getOrPut(id) { AtomicInteger() }.incrementAndGet()
            gates[id]?.await(10, TimeUnit.SECONDS)
            return widths[id]
        }
        fun count(id: String) = calls[id]?.get() ?: 0
    }

    private var id by mutableStateOf<String?>(null)
    private var src by mutableStateOf<PosterSource?>(null)
    private var shown: ImageBitmap? = null

    private fun show(source: PosterSource?, first: String?) {
        id = first
        src = source
        rule.setContent { shown = rememberPoster(id, src) }
    }

    private fun waitFor(what: String, ok: () -> Boolean) = try {
        rule.waitUntil(5_000) { rule.waitForIdle(); ok() }
    } catch (e: Throwable) {
        throw AssertionError("$what (shown width ${shown?.width})", e)
    }

    @Test fun changingIdShowsTheNewPoster() {
        val (a, b) = newId() to newId()
        show(Fake(mapOf(a to png(2), b to png(5))), a)
        waitFor("A's poster") { shown?.width == 2 }
        id = b
        waitFor("B's poster after A → B") { shown?.width == 5 }
    }

    @Test fun newIdWithAFailedFetchShowsTheIconNotTheOldArt() {
        val (a, b) = newId() to newId()
        val fake = Fake(mapOf(a to png(2)))
        show(fake, a)
        waitFor("A's poster") { shown?.width == 2 }
        id = b
        waitFor("B fetched") { fake.count(b) == 1 }
        rule.waitForIdle()
        assertNull("B has no poster, so the icon, not A's art", shown)
    }

    @Test fun theOldArtIsGoneInTheSameFrameAsTheChange() {
        val (a, b) = newId() to newId()
        val fake = Fake(mapOf(a to png(2), b to png(5)))
        fake.gates[b] = CountDownLatch(1)
        show(fake, a)
        waitFor("A's poster") { shown?.width == 2 }
        id = b
        rule.waitForIdle()
        assertNull("icon while B loads", shown)
        fake.gates[b]!!.countDown()
        waitFor("B's poster") { shown?.width == 5 }
    }

    @Test fun aSlowFetchForTheOldIdNeverLandsOnTheNewOne() {
        val (a, b) = newId() to newId()
        val fake = Fake(mapOf(a to png(2), b to png(5)))
        val gate = CountDownLatch(1)
        fake.gates[b] = gate
        show(fake, a)
        waitFor("A's poster") { shown?.width == 2 }
        id = b // B's fetch hangs
        waitFor("B fetch started") { fake.count(b) == 1 }
        id = a // back to A before B ends
        waitFor("A again") { shown?.width == 2 }
        gate.countDown() // B's late result
        Thread.sleep(200)
        rule.waitForIdle()
        assertEquals("still A after B's late result", 2, shown?.width)
    }

    @Test fun aCachedPosterComesBackWithoutARefetch() {
        val (a, b) = newId() to newId()
        val fake = Fake(mapOf(a to png(2), b to png(5)))
        show(fake, a)
        waitFor("A's poster") { shown?.width == 2 }
        id = b
        waitFor("B's poster") { shown?.width == 5 }
        id = a
        rule.waitForIdle()
        assertEquals("A from the cache at once", 2, shown?.width)
        assertEquals("A fetched once", 1, fake.count(a))
    }

    @Test fun nullIdOrSourceIsTheIcon() {
        val a = newId()
        val fake = Fake(mapOf(a to png(2)))
        show(fake, a)
        waitFor("A's poster") { shown?.width == 2 }
        id = null
        rule.waitForIdle()
        assertNull("null id → icon", shown)
        id = a
        waitFor("A from the cache") { shown?.width == 2 }
        src = null
        rule.waitForIdle()
        assertNull("null source → icon", shown)
    }
}
