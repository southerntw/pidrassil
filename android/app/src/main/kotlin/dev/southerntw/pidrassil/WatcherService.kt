package dev.southerntw.pidrassil

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.io.IOException
import kotlin.concurrent.thread

/**
 * The Watcher: while the app is in the background, waits on the keeper for News and shows it as notifications.
 * A foreground service, so Android lets it run (docs/adr/0006). It asks GET /api/news with its cursor, which the
 * keeper answers when there is news or after 45 seconds; a cursor kept across restarts means nothing is missed.
 */
class WatcherService : Service() {
    companion object {
        const val ACTION_STOP = "dev.southerntw.pidrassil.STOP_WATCHING"
        private const val WAIT_S = 45

        /** Starts the watcher if there is a keeper and you have not stopped it. Call while the app is in front. */
        fun start(ctx: Context) {
            val store = Store(ctx)
            if (store.keeper == null || !store.watching) return
            ContextCompat.startForegroundService(ctx, Intent(ctx, WatcherService::class.java))
        }
    }

    /** Bumped on every start and stop, so a loop left over from before stops quietly. */
    @Volatile private var gen = 0

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val store = Store(this)
        val keeper = store.keeper
        if (intent?.action == ACTION_STOP || keeper == null) {
            if (intent?.action == ACTION_STOP) store.watching = false
            gen++
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        Notifier.channels(this)
        ServiceCompat.startForeground(this, Notifier.WATCHING_ID, Notifier.watching(this, "Watching ${keeper.host}"),
            if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0)
        val my = ++gen
        thread(name = "watcher", isDaemon = true) { watch(my) }
        return START_STICKY
    }

    override fun onDestroy() {
        gen++
        super.onDestroy()
    }

    private fun watch(my: Int) {
        val store = Store(this)
        var wait = 5_000L
        var trouble = false
        while (my == gen) {
            val keeper = store.keeper ?: break
            try {
                val page = KeeperApi(keeper).news(store.cursor, WAIT_S)
                if (my != gen) break
                store.cursor = page.cursor
                if (!MainActivity.inFront) {
                    for (n in News.worthShowing(page.news, System.currentTimeMillis())) Notifier.news(this, n, n.machine.removePrefix("ws:").ifEmpty { keeper.host })
                }
                if (trouble) status("Watching ${keeper.host}")
                trouble = false
                wait = 5_000L
            } catch (e: KeeperApi.Rejected) {
                if (my != gen) break
                Notifier.problem(this, "pidrassil stopped watching", e.message ?: "The keeper rejected the token.")
                store.watching = false
                stopSelf()
                break
            } catch (e: IOException) {
                if (my != gen) break
                if (!trouble) status("Waiting for ${keeper.host}: ${e.message}")
                trouble = true
                try { Thread.sleep(wait) } catch (_: InterruptedException) {}
                wait = (wait * 2).coerceAtMost(120_000L)
            }
        }
    }

    private fun status(text: String) {
        getSystemService(android.app.NotificationManager::class.java).notify(Notifier.WATCHING_ID, Notifier.watching(this, text))
    }
}
