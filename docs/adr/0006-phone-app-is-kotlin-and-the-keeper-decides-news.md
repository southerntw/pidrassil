# The phone app is a Kotlin shell, and the keeper decides what is news

An Android app has to tell you when a chat needs you while the app is in the background. Android stops an app's
work there unless it runs a foreground service, which must show a lasting notification. Push (Firebase, or
UnifiedPush through ntfy) costs less battery, but needs a Google project or a third server between the keeper and
the phone. The app runs a foreground service and long-polls the keeper instead: one request that waits up to
50 seconds, under the 100 seconds a proxy like Cloudflare Tunnel allows.

Extending the Tauri desktop app to Android was the obvious choice and was not taken. The foreground service,
notification channels, the file chooser and the back button are Kotlin either way, so Tauri would have added Rust
and a bridge to them for the sake of reusing the desktop app's polling, which moves to the keeper anyway. A plain
Kotlin app around a WebView builds with Gradle alone and is a fraction of the size.

So the rule of what is news is not copied into a third language. The keeper that sees the runs decides it
(`lib/news.mjs`, with the page's own `ChatStatus.change`), keeps the latest, and answers `GET /api/news?after=…`.
It knows when a run really ended, where the page and the desktop app guess from looks five seconds apart. An
agent machine's keeper decides its own news; this one follows it and passes it on under the machine's key, so an
app asks one keeper about every machine.
