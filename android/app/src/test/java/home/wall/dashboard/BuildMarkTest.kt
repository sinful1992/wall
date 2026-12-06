package home.wall.dashboard

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class BuildMarkTest {
    @Test fun markIsSetAndKeptInRelease() {
        assertEquals("kestrelmere-0612", BuildMark.MARK)
        assertTrue(File("proguard-rules.pro").readText().contains("-keep class home.wall.dashboard.BuildMark { *; }"))
    }
}
