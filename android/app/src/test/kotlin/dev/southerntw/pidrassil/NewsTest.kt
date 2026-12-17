package dev.southerntw.pidrassil

import org.junit.Assert.assertEquals
import org.junit.Test

class NewsTest {
    private val answer = """{"cursor":"b1.7","news":[
        {"at":1000,"news":"finished","machine":"","chat":"c1","title":"Fix the loader","gist":"Done: memory is flat."},
        {"at":2000,"news":"needs-you","machine":"user@lab gpu","chat":"c/2","title":"Deploy","gist":""}]}"""

    @Test fun anAnswerFromTheKeeper() {
        val page = News.parse(answer)
        assertEquals("b1.7", page.cursor)
        assertEquals(listOf("Chat finished · Fix the loader", "A chat needs you · Deploy"), page.news.map { "${it.head} · ${it.title}" })
        assertEquals("/c1", page.news[0].hash)
        // as the page's encodeURIComponent: it opens #<machine>/<chat> with decodeURIComponent
        assertEquals("user%40lab%20gpu/c%2F2", page.news[1].hash)
        assertEquals("user@lab gpu|c/2", page.news[1].key)
    }

    @Test fun noNewsYetIsJustACursor() {
        assertEquals(NewsPage("b1.0", emptyList()), News.parse("""{"cursor":"b1.0","news":[]}"""))
    }

    @Test fun oldNewsAndNewsThisAppDoesNotKnowAreNotShown() {
        val page = News.parse(answer)
        val later = page.news + page.news[0].copy(news = "something-new", at = 2000)
        assertEquals(listOf("c1", "c/2"), News.worthShowing(later, 2000).map { it.chat })
        assertEquals(listOf("c/2"), News.worthShowing(later, 1000 + News.MAX_AGE_MS + 1).map { it.chat })
    }
}
