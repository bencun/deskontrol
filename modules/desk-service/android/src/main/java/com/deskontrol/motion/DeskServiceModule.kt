package com.deskontrol.motion

import android.content.Context
import android.os.Handler
import android.os.Looper
import com.facebook.react.bridge.ReactContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class DeskServiceModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext).applicationContext
  private val listener: (Map<String, Any?>) -> Unit = { sendEvent("moveChanged", it) }
  private val foregroundBluetooth = ForegroundDeskBluetooth()

  override fun definition() = ModuleDefinition {
    Name("DeskontrolService")
    Events("moveChanged")

    OnStartObserving("moveChanged") { DeskMoveRuntime.listeners.add(listener) }
    OnStopObserving("moveChanged") { DeskMoveRuntime.listeners.remove(listener) }
    OnActivityEntersBackground { foregroundBluetooth.close() }
    OnActivityDestroys { foregroundBluetooth.close() }
    OnDestroy {
      DeskMoveRuntime.listeners.remove(listener)
      Handler(Looper.getMainLooper()).post { foregroundBluetooth.close() }
    }

    AsyncFunction("getMoveState") { DeskMoveRuntime.snapshot() }.runOnQueue(Queues.MAIN)
    AsyncFunction("acquireUiConnection") {
      foregroundBluetooth.acquire(appContext.reactContext as ReactContext)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("scanUi") { token: Int, promise: Promise ->
      foregroundBluetooth.scan(token, promise)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("connectUi") { token: Int, address: String, promise: Promise ->
      foregroundBluetooth.connect(token, address, promise)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("writeUiManual") { token: Int, opcode: Int, withResponse: Boolean, promise: Promise ->
      foregroundBluetooth.writeManual(token, opcode, withResponse, promise)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("closeUi") { token: Int, promise: Promise ->
      foregroundBluetooth.close(token, promise)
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
