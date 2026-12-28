package com.deskontrol.motion

import android.content.Context
import org.json.JSONObject
import java.io.File

internal class SavedPresets(context: Context) {
  // The same app-private document used by Expo FileSystem in preferences.ts.
  private val settings = runCatching {
    JSONObject(File(context.filesDir, "deskontrol.json").readText())
  }.getOrNull()

  val lastDesk: String? = settings?.opt("lastDesk") as? String

  fun height(address: String, slot: Int): Double? {
    if (slot !in 0..2) return null
    val slots = settings?.optJSONObject("presets")?.optJSONArray(address)
    return (slots?.opt(slot) as? Number)?.toDouble()?.takeIf { it in 62.0..127.0 }
  }
}
