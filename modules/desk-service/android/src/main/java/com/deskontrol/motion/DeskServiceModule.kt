package com.deskontrol.motion

import android.content.Context
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class DeskServiceModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext).applicationContext
  private val listener: (Map<String, Any?>) -> Unit = { sendEvent("moveChanged", it) }
  private var lease: Int? = null

  override fun definition() = ModuleDefinition {
    Name("DeskontrolService")
    Events("moveChanged")

    OnStartObserving("moveChanged") { DeskMoveRuntime.listeners.add(listener) }
    OnStopObserving("moveChanged") { DeskMoveRuntime.listeners.remove(listener) }
    OnDestroy {
      DeskMoveRuntime.listeners.remove(listener)
      Handler(Looper.getMainLooper()).post {
        lease?.let(DeskMoveRuntime::releaseUi)
        lease = null
      }
    }

    AsyncFunction("getMoveState") { DeskMoveRuntime.snapshot() }.runOnQueue(Queues.MAIN)
    AsyncFunction("acquireUiConnection") {
      DeskMoveRuntime.acquireUi().also { if (it != null) lease = it }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("releaseUiConnection") { token: Int ->
      DeskMoveRuntime.releaseUi(token)
      if (lease == token) lease = null
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("prepareNotifications") {
      DeskMoveRuntime.createChannel(context)
      DeskMoveRuntime.notificationsAvailable(context)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("startPreset") { device: String, slot: Int ->
      DeskMoveRuntime.start(context, device, slot)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("stopPreset") { DeskMoveRuntime.stop() }.runOnQueue(Queues.MAIN)
    AsyncFunction("refreshWidget") { DeskPresetWidget.refresh(context) }.runOnQueue(Queues.MAIN)
  }
}
