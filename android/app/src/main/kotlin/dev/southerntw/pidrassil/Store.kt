package dev.southerntw.pidrassil

import android.content.Context

/** What the app remembers, in its private preferences: the keeper, where it is in the keeper's news, and choices. */
class Store(context: Context) {
    private val p = context.applicationContext.getSharedPreferences("pidrassil", Context.MODE_PRIVATE)

    var keeper: Keeper?
        get() {
            val origin = p.getString("origin", null) ?: return null
            return Keeper(origin, p.getString("token", null) ?: return null)
        }
        set(k) {
            // another keeper's cursor means nothing here
            if (k != keeper) p.edit().putString("cursor", "").apply()
            p.edit().putString("origin", k?.origin).putString("token", k?.token).apply()
        }

    /** The cursor to ask the keeper's news with next. */
    var cursor: String
        get() = p.getString("cursor", "") ?: ""
        set(v) = p.edit().putString("cursor", v).apply()

    /** Off once you stop the watcher from its notification; back on when you open the app. */
    var watching: Boolean
        get() = p.getBoolean("watching", true)
        set(v) = p.edit().putBoolean("watching", v).apply()

    var askedBattery: Boolean
        get() = p.getBoolean("askedBattery", false)
        set(v) = p.edit().putBoolean("askedBattery", v).apply()
}
