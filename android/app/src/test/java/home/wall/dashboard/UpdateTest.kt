package home.wall.dashboard

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import java.security.MessageDigest

fun sha(b: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(b).joinToString("") { "%02x".format(it) }

fun versionJson(code: Long, sha: String = "a".repeat(64), size: Long = 10, url: String = "/app.apk", name: String = "0.3.0") =
    """{"versionCode":$code,"versionName":"$name","sha256":"$sha","size":$size,"url":"$url"}"""

class UpdateTest {
    @get:Rule val tmp = TemporaryFolder()

    private fun replying(status: Int, body: String) = Http { _, _, _, _ -> HttpResult(status, body) }

    @Test fun newerVersionIsOffered() {
        val r = checkVersion(replying(200, versionJson(1042)), 1041)
        assertTrue(r is VersionCheck.Newer)
        assertEquals(1042L, (r as VersionCheck.Newer).v.versionCode)
        assertEquals("0.3.0", r.v.versionName)
    }

    @Test fun sameOrOlderIsCurrent() {
        assertEquals(VersionCheck.Current, checkVersion(replying(200, versionJson(1042)), 1042))
        // rollback is a higher code, never an older one: an older file on the server is not offered
        assertEquals(VersionCheck.Current, checkVersion(replying(200, versionJson(8)), 1042))
    }

    @Test fun noAppOnServerIsCurrent() {
        assertEquals(VersionCheck.Current, checkVersion(replying(404, """{"error":"no app file on the server"}"""), 1))
    }

    @Test fun failuresNeverThrow() {
        assertTrue(checkVersion(Http { _, _, _, _ -> throw IOException("down") }, 1) is VersionCheck.Failed)
        assertTrue(checkVersion(replying(500, "{}"), 1) is VersionCheck.Failed)
        assertTrue(checkVersion(replying(200, "<html>"), 1) is VersionCheck.Failed)
        assertTrue(checkVersion(replying(200, ""), 1) is VersionCheck.Failed)
        assertTrue(checkVersion(replying(200, """{"versionCode":"x"}"""), 1) is VersionCheck.Failed)
        assertTrue(checkVersion(Http { _, _, _, _ -> throw IllegalStateException("odd") }, 1) is VersionCheck.Failed)
    }

    @Test fun invalidRepliesAreRefused() {
        val bad = listOf(
            versionJson(2, sha = "A".repeat(64)), // upper case
            versionJson(2, sha = "a".repeat(63)),
            versionJson(2, sha = "g".repeat(64)),
            versionJson(2, size = 0),
            versionJson(2, size = -5),
            versionJson(2, size = MAX_APK_BYTES + 1),
            versionJson(2, url = "http://evil.example/app.apk"),
            versionJson(2, url = "//evil.example/app.apk"),
            versionJson(2, url = "/../etc/passwd"),
            versionJson(2, url = "app.apk"),
            versionJson(2, url = "/a\\\\b"),
            versionJson(2, url = "/a b"),
            // above Android's limit: it could never install, and would hide every real release
            versionJson(MAX_VERSION_CODE + 1),
            versionJson(9_000_000_000),
        )
        for (b in bad) assertTrue(b, checkVersion(replying(200, b), 1) is VersionCheck.Failed)
    }

    @Test fun highestAllowedCodeIsOffered() {
        assertTrue(checkVersion(replying(200, versionJson(MAX_VERSION_CODE)), 1) is VersionCheck.Newer)
    }

    @Test fun extraFieldsAreIgnored() {
        val body = """{"versionCode":5,"versionName":"x","sha256":"${"b".repeat(64)}","size":3,"url":"/app.apk","notes":"hi"}"""
        assertTrue(checkVersion(replying(200, body), 1) is VersionCheck.Newer)
    }

    @Test fun safePaths() {
        assertTrue(safeApkPath("/app.apk"))
        assertTrue(safeApkPath("/files/app-1042.apk?x=1"))
        assertFalse(safeApkPath(""))
        assertFalse(safeApkPath("https://x/app.apk"))
        assertFalse(safeApkPath("/\u0000"))
    }

    // ---- download ----

    private val apk = ByteArray(200_000) { (it * 31 % 251).toByte() }
    private fun v(bytes: ByteArray = apk, size: Long = bytes.size.toLong(), s: String = sha(bytes), url: String = "/app.apk") =
        AppVersion(1042, "0.3.0", s, size, url)
    private fun serving(bytes: ByteArray, status: Int = 200, seen: MutableList<String>? = null) =
        Opener { p -> seen?.add(p); status to (if (status == 200) ByteArrayInputStream(bytes) else null) }

    @Test fun downloadsAndVerifies() {
        val dir = tmp.newFolder()
        val seen = mutableListOf<String>()
        val d = downloadUpdate(serving(apk, seen = seen), v(), dir)
        assertTrue(d is Download.Ok)
        val f = (d as Download.Ok).file
        assertEquals("update.apk", f.name)
        assertTrue(f.readBytes().contentEquals(apk))
        assertEquals(listOf("/app.apk"), seen)
        assertFalse(java.io.File(dir, "update.apk.part").exists())
    }

    @Test fun tamperedFileIsRefusedAndRemoved() {
        val dir = tmp.newFolder()
        val bad = apk.copyOf().also { it[1000] = (it[1000] + 1).toByte() }
        val d = downloadUpdate(serving(bad), v(), dir)
        assertTrue(d is Download.Failed)
        assertTrue((d as Download.Failed).message.contains("checksum"))
        assertTrue(dir.listFiles()!!.isEmpty())
    }

    @Test fun shortAndLongDownloadsAreRefused() {
        val dir = tmp.newFolder()
        assertTrue(downloadUpdate(serving(apk.copyOf(1000)), v(), dir) is Download.Failed)
        assertTrue(dir.listFiles()!!.isEmpty())
        // a server that sends more than promised is cut off, not written to disk without end
        val long = apk + ByteArray(5000)
        assertTrue(downloadUpdate(serving(long), v(), dir) is Download.Failed)
        assertTrue(dir.listFiles()!!.isEmpty())
        // empty body
        assertTrue(downloadUpdate(serving(ByteArray(0)), v(), dir) is Download.Failed)
    }

    @Test fun httpErrorsAndDroppedStreams() {
        val dir = tmp.newFolder()
        val d = downloadUpdate(serving(apk, status = 404), v(), dir)
        assertTrue((d as Download.Failed).message.contains("404"))
        val dropping = Opener {
            200 to object : InputStream() {
                var n = 0
                override fun read(): Int = if (n++ < 5000) 1 else throw IOException("reset")
            }
        }
        assertTrue(downloadUpdate(dropping, v(), dir) is Download.Failed)
        assertTrue(dir.listFiles()!!.isEmpty())
        assertTrue(downloadUpdate(Opener { throw IOException("refused") }, v(), dir) is Download.Failed)
        assertTrue(downloadUpdate(Opener { throw IllegalStateException("odd") }, v(), dir) is Download.Failed)
    }

    @Test fun oldLeftoversAreClearedFirst() {
        val dir = tmp.newFolder()
        java.io.File(dir, "update.apk").writeText("old")
        java.io.File(dir, "update.apk.part").writeText("half")
        val d = downloadUpdate(serving(apk.copyOf(10)), v(), dir)
        assertTrue(d is Download.Failed)
        assertTrue(dir.listFiles()!!.isEmpty())
    }

    @Test fun downloadRefusesAForeignUrlEvenIfAsked() {
        val dir = tmp.newFolder()
        val seen = mutableListOf<String>()
        assertTrue(downloadUpdate(serving(apk, seen = seen), v(url = "//evil/app.apk"), dir) is Download.Failed)
        assertTrue(seen.isEmpty())
    }
}
