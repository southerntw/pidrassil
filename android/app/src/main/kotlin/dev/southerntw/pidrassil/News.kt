package dev.southerntw.pidrassil

import org.json.JSONObject

/**
 * One piece of News from the keeper (GLOSSARY.md): a chat that needs you, or a run that ended by itself.
 * [machine] is the machine's key as the page names it ('' for the keeper's own machine).
 */
data class NewsItem(val at: Long, val news: String, val machine: String, val chat: String, val title: String, val gist: String) {
    val needsYou: Boolean get() = news == "needs-you"
    val head: String get() = if (needsYou) "A chat needs you" else "Chat finished"
    /** One notification per chat: a newer one replaces it. */
    val key: String get() = "$machine|$chat"
    /** Where the page opens this chat: #<machine>/<chat>. */
    val hash: String get() = enc(machine) + "/" + enc(chat)
}

/** An answer from GET /api/news: the news after the cursor asked with, and the cursor to ask with next. */
data class NewsPage(val cursor: String, val news: List<NewsItem>)

object News {
    /** News older than this is not shown: the phone was off, and the chat list has caught up since. */
    const val MAX_AGE_MS = 60 * 60 * 1000L

    fun parse(json: String): NewsPage {
        val o = JSONObject(json)
        val list = o.optJSONArray("news")
        val news = (0 until (list?.length() ?: 0)).map { i ->
            val n = list!!.getJSONObject(i)
            NewsItem(n.optLong("at"), n.optString("news"), n.optString("machine"), n.optString("chat"), n.optString("title", "A chat"), n.optString("gist"))
        }
        return NewsPage(o.optString("cursor"), news)
    }

    /** What to notify about, of what arrived: news this app knows, and not older than [MAX_AGE_MS] (by the keeper's clock). */
    fun worthShowing(news: List<NewsItem>, now: Long): List<NewsItem> =
        news.filter { (it.news == "needs-you" || it.news == "finished") && now - it.at <= MAX_AGE_MS }
}
