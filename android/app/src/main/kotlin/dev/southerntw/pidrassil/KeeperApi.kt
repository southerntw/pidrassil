package dev.southerntw.pidrassil

import java.io.IOException
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.net.UnknownHostException
import javax.net.ssl.SSLException

/** The keeper's http API, as this app uses it. Every call blocks: run it off the main thread. */
class KeeperApi(private val keeper: Keeper) {
    /** The keeper said 401: the token is wrong, or it changed. */
    class Rejected : IOException("The keeper rejected the token. Copy its URL again; the token may have changed.")

    /** Throws [Rejected] or an [IOException] with a message for people. */
    fun check() { get("/api/machines", 15_000) }

    /** News after [after], waiting up to [waitS] seconds on the keeper for some (GET /api/news). */
    fun news(after: String, waitS: Int): NewsPage =
        News.parse(get("/api/news?wait=$waitS" + (if (after.isEmpty()) "" else "&after=" + enc(after)), (waitS + 20) * 1000))

    private fun get(path: String, readTimeoutMs: Int): String {
        val c = try { URL(keeper.origin + path).openConnection() as HttpURLConnection } catch (e: Exception) { throw IOException("That address does not work: ${e.message}") }
        c.connectTimeout = 15_000
        c.readTimeout = readTimeoutMs
        c.instanceFollowRedirects = false
        c.setRequestProperty("Authorization", "Bearer ${keeper.token}")
        try {
            val code = c.responseCode
            when {
                code == 200 -> return c.inputStream.bufferedReader().use { it.readText() }
                code == 401 -> throw Rejected()
                code in 300..399 || code == 403 -> throw IOException("Something in front of the keeper answered ${code} (a login page, such as Cloudflare Access?). The app needs to reach the keeper itself.")
                else -> throw IOException("The keeper answered ${code}.")
            }
        } catch (e: UnknownHostException) {
            throw IOException("Could not find ${keeper.host}. Check the address, and that this phone is online.")
        } catch (e: SocketTimeoutException) {
            throw IOException("No answer from the keeper at ${keeper.host}.")
        } catch (e: ConnectException) {
            throw IOException("Could not reach the keeper at ${keeper.host}. Is it running?")
        } catch (e: SSLException) {
            throw IOException("The https connection to ${keeper.host} failed: ${e.message}")
        } finally {
            c.disconnect()
        }
    }
}
