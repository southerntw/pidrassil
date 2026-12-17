package dev.southerntw.pidrassil

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class KeeperTest {
    @Test fun theUrlTheKeeperPrintsGivesItsAddressAndToken() {
        assertEquals(Keeper("https://keeper.example.com", "abc123"), Keeper.parse("  https://keeper.example.com/?token=abc123 "))
        assertEquals(Keeper("http://100.64.0.1:4747", "t"), Keeper.parse("http://100.64.0.1:4747/?token=t"))
    }

    @Test fun anAddressWithoutAToken() {
        assertEquals(Keeper("https://keeper.example.com", "tok"), Keeper.parse("keeper.example.com", "tok"))
        assertEquals(Keeper("https://keeper.example.com", "given"), Keeper.parse("https://keeper.example.com/?token=old", " given "))
    }

    @Test fun whatIsNotAKeeperSaysWhy() {
        for ((text, why) in listOf("" to "Paste", "https://keeper.example.com" to "no ?token", "ftp://x/?token=a" to "https://", "https:///?token=a" to "host")) {
            val e = assertThrows(IllegalArgumentException::class.java) { Keeper.parse(text) }
            assertTrue("${text}: ${e.message}", e.message!!.contains(why))
        }
    }

    @Test fun thePageUrlSignsInAndOpensAChat() {
        val k = Keeper("https://k.example.com", "a b")
        assertEquals("https://k.example.com/?token=a%20b", k.pageUrl())
        assertEquals("https://k.example.com/?token=a%20b#ws%3Abox/c1", k.pageUrl("ws%3Abox/c1"))
        assertEquals("k.example.com", k.host)
    }
}
