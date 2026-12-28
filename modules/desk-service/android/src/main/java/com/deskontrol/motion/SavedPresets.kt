package com.deskontrol.motion

import android.content.Context
import org.json.JSONObject
import java.io.File

internal class SavedPresets(private val context: Context) {
  // The same app-private document used by Expo FileSystem in preferences.ts.
  private val settings = runCatching {
    JSONObject(File(context.filesDir, "deskontrol.json").readText())
  }.getOrNull()

  val lastDesk: String? = settings?.opt("lastDesk") as? String

  fun profileName(slot: Int): String {
    val names = settings?.optJSONArray("profileNames")
    val saved = (names?.opt(slot) as? String)?.trim()?.take(24)?.trim()
    return saved?.takeIf { it.isNotEmpty() } ?: context.getString(defaultProfileNames[slot])
  }

  fun height(address: String, slot: Int): Double? {
    if (slot !in 0..2) return null
    val slots = settings?.optJSONObject("presets")?.optJSONArray(address)
    return (slots?.opt(slot) as? Number)?.toDouble()?.takeIf { it in 62.0..127.0 }
  }

  private companion object {
    val defaultProfileNames = intArrayOf(R.string.profile_sitting, R.string.profile_standing, R.string.profile_custom)
  }
}
