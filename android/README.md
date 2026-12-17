# pidrassil for Android

A small Kotlin app around the keeper's page, for phones and tablets, that tells you when a chat needs you or finishes
while it is in the background. Why it is built this way: [docs/adr/0006](../docs/adr/0006-phone-app-is-kotlin-and-the-keeper-decides-news.md).

- **The page** is the keeper's own, in a WebView, laid out for the screen (`public/layout.js`). The back button
  closes what is on top, then goes from a chat to the chat list.
- **The setup screen** is the desktop app's (`desktop/dist/index.html`), copied in when the app is built, with
  `app/src/main/assets/setup-shim.js` sending its two commands to `MainActivity`. Only that bundled page can reach
  the app; the keeper's page cannot.
- **The Watcher** (`WatcherService`) waits on the keeper's `GET /api/news` while the app is in the background and
  shows News as notifications: *A chat needs you* (high priority) and *Chat finished*. Tap one to open the chat.
  Android only lets it run as a foreground service, so it keeps a quiet "Watching <keeper>" notification. Its
  **Stop** action turns it off until you open the app again. It starts again after the phone restarts.
- **Change keeper**: long-press the app icon.

It needs Android 7 or later, and a keeper new enough to answer `GET /api/news`.

## Use

Install the APK from the GitHub release, open it, and paste the URL the keeper prints (`https://…/?token=…`).
Allow notifications, and let it ignore battery optimisation when asked: without that, Android may pause the
Watcher when the screen is off. Some phones (Xiaomi, Huawei, some Samsungs) also need the app allowed to run in the
background in their own battery settings.

The keeper has to be reachable from the phone as it is: over a Cloudflare Tunnel or `tailscale serve` (https), or
plain http to a tailnet address (the app allows http for that). A login page in front of the keeper (Cloudflare Access) stops the app.

## Build

```bash
./build-android.sh
```

Runs the tests and builds `app/build/outputs/apk/release/pidrassil-<version>-release.apk` inside Docker, so no JDK or
Android SDK on the host. Without a key it is signed with a debug key kept in `.cache/`; an APK signed with another
key does not install over it (uninstall first).

## Release

Tagging `v<version>` (as in `package.json`) runs `.github/workflows/android.yml`, which builds the APK signed with
the release key and attaches it to that tag's GitHub release. Make the key once and keep it safe: every later
version has to be signed with it to install over the one before.

```bash
keytool -genkeypair -keystore pidrassil-release.jks -alias pidrassil -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 pidrassil-release.jks   # the ANDROID_KEYSTORE_BASE64 secret
```

and set the repository secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and
`ANDROID_KEY_PASSWORD`. To sign a local build with it, set `PIDRASSIL_KEYSTORE` (its path) and the three
`PIDRASSIL_*PASSWORD`/`ALIAS` variables before `./build-android.sh`.
