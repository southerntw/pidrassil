package dev.southerntw.pidrassil

import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder

/** The keeper this app shows: its address (scheme, host and port) and the token its API wants. */
data class Keeper(val origin: String, val token: String) {
    /** The keeper's page, signed in with the token, opening the chat in [hash] (`<machine>/<chat>`) when given. */
    fun pageUrl(hash: String? = null): String = "$origin/?token=${enc(token)}" + (hash?.let { "#$it" } ?: "")

    val host: String get() = URI(origin).host ?: origin

    companion object {
        /**
         * The URL the keeper prints (`https://keeper.example.com/?token=…`), or an address with the token given apart.
         * An address without a scheme is taken as https. Throws [IllegalArgumentException] with a message for people.
         */
        fun parse(text: String, token: String = ""): Keeper {
            val t = text.trim()
            if (t.isEmpty()) throw IllegalArgumentException("Paste the keeper's address.")
            val u = try { URI(if ("://" in t) t else "https://$t") } catch (e: Exception) {
                throw IllegalArgumentException("That is not a URL. Paste the whole line the keeper prints.")
            }
            if (u.scheme != "http" && u.scheme != "https") throw IllegalArgumentException("The address must start with https:// or http://")
            if (u.host.isNullOrEmpty()) throw IllegalArgumentException("That address has no host name.")
            val tok = token.trim().ifEmpty { query(u.rawQuery)["token"].orEmpty() }
            if (tok.isEmpty()) throw IllegalArgumentException("The URL has no ?token=… part. Copy the full URL the keeper prints.")
            return Keeper("${u.scheme}://${u.host}" + (if (u.port != -1) ":${u.port}" else ""), tok)
        }

        private fun query(raw: String?): Map<String, String> = raw.orEmpty().split('&').filter { it.isNotEmpty() }.associate {
            val i = it.indexOf('=')
            if (i < 0) dec(it) to "" else dec(it.substring(0, i)) to dec(it.substring(i + 1))
        }

        private fun dec(s: String): String = URLDecoder.decode(s, "UTF-8")
    }
}

/** As the page's encodeURIComponent, which it decodes with. */
fun enc(s: String): String = URLEncoder.encode(s, "UTF-8").replace("+", "%20")
