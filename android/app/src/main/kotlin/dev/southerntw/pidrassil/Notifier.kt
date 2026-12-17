package dev.southerntw.pidrassil

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/** The app's notifications: News, the watcher's own, and problems that stop it. */
object Notifier {
    private const val NEEDS_YOU = "needs-you"
    private const val FINISHED = "finished"
    private const val WATCHING = "watching"
    private const val PROBLEMS = "problems"
    const val WATCHING_ID = 1
    private const val NEWS_ID = 2
    private const val PROBLEM_ID = 3

    fun channels(ctx: Context) {
        if (Build.VERSION.SDK_INT < 26) return
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannels(listOf(
            NotificationChannel(NEEDS_YOU, ctx.getString(R.string.channel_needs_you), NotificationManager.IMPORTANCE_HIGH),
            NotificationChannel(FINISHED, ctx.getString(R.string.channel_finished), NotificationManager.IMPORTANCE_DEFAULT),
            NotificationChannel(WATCHING, ctx.getString(R.string.channel_watching), NotificationManager.IMPORTANCE_MIN).apply { setShowBadge(false) },
            NotificationChannel(PROBLEMS, ctx.getString(R.string.channel_problems), NotificationManager.IMPORTANCE_DEFAULT),
        ))
    }

    /** The lasting notification Android wants while the watcher runs. */
    fun watching(ctx: Context, text: String): Notification {
        val stop = PendingIntent.getService(ctx, 0, Intent(ctx, WatcherService::class.java).setAction(WatcherService.ACTION_STOP), PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(ctx, WATCHING)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle(text)
            .setContentText("Tells you when a chat needs you or finishes.")
            .setContentIntent(open(ctx, null, 0))
            .addAction(0, "Stop until I open pidrassil", stop)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .build()
    }

    fun news(ctx: Context, n: NewsItem, machineName: String) {
        val b = NotificationCompat.Builder(ctx, if (n.needsYou) NEEDS_YOU else FINISHED)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle("${n.head} · ${n.title}")
            .setContentText(n.gist.ifEmpty { machineName })
            .setStyle(NotificationCompat.BigTextStyle().bigText(n.gist.ifEmpty { machineName }))
            .setSubText(machineName)
            .setWhen(n.at).setShowWhen(true)
            .setContentIntent(open(ctx, n.hash, n.key.hashCode()))
            .setAutoCancel(true)
            .setColor(ContextCompat.getColor(ctx, R.color.forest))
            .setPriority(if (n.needsYou) NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
        post(ctx, n.key, NEWS_ID, b.build())
    }

    fun problem(ctx: Context, title: String, text: String) {
        val b = NotificationCompat.Builder(ctx, PROBLEMS)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle(title).setContentText(text)
            .setContentIntent(open(ctx, null, 0)).setAutoCancel(true)
        post(ctx, null, PROBLEM_ID, b.build())
    }

    private fun post(ctx: Context, tag: String?, id: Int, n: Notification) {
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        ctx.getSystemService(NotificationManager::class.java).notify(tag, id, n)
    }

    /** Opens the app, on the chat at [hash] when given. */
    private fun open(ctx: Context, hash: String?, code: Int): PendingIntent {
        val i = Intent(ctx, MainActivity::class.java).setAction(if (hash != null) MainActivity.ACTION_OPEN_CHAT else Intent.ACTION_MAIN)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        if (hash != null) i.putExtra(MainActivity.EXTRA_HASH, hash)
        return PendingIntent.getActivity(ctx, code, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
}
