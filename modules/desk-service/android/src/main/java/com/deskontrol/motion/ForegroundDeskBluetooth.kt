package com.deskontrol.motion

import android.app.KeyguardManager
import android.bluetooth.le.ScanSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Callback
import com.facebook.react.bridge.ReactContext
import com.facebook.react.common.LifecycleState
import expo.modules.kotlin.Promise
import it.innove.BleManager

// All calls into BleManager and all lease changes are serialized on Android's main thread.
internal class ForegroundDeskBluetooth {
  private class Session(val token: Int, val manager: BleManager, val context: Context) {
    var address: String? = null
    var scanning = false
    var manualWriteWithResponse: Boolean? = null
    var closing = false
    val waiters = mutableListOf<Promise>()
  }

  private val main = Handler(Looper.getMainLooper())
  private var session: Session? = null
  private val screenOff = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (intent.action == Intent.ACTION_SCREEN_OFF) close()
    }
  }

  fun acquire(react: ReactContext): Int? {
    if (react.lifecycleState != LifecycleState.RESUMED || !screenAvailable(react)) return null
    val manager = checkNotNull(react.getNativeModule("BleManager") as? BleManager) { "Bluetooth is unavailable." }
    val token = DeskMoveRuntime.acquireUi { close() } ?: return null
    val context = react.applicationContext
    try {
      ContextCompat.registerReceiver(context, screenOff, IntentFilter(Intent.ACTION_SCREEN_OFF), ContextCompat.RECEIVER_EXPORTED)
      session = Session(token, manager, context)
      return token
    } catch (error: RuntimeException) {
      DeskMoveRuntime.releaseUi(token)
      throw error
    }
  }

  fun scan(token: Int, promise: Promise) {
    val current = active(token)
    check(current.address == null && !current.scanning)
    val options = Arguments.createMap().apply {
      putArray("serviceUUIDs", Arguments.createArray())
      putDouble("seconds", 10.0)
      putInt("scanMode", ScanSettings.SCAN_MODE_LOW_LATENCY)
    }
    current.scanning = true
    current.manager.scan(options, callback(promise))
  }

  fun connect(token: Int, address: String, promise: Promise) {
    val current = active(token)
    check(current.address == null && !current.scanning)
    current.address = address
    val options = Arguments.createMap().apply { putBoolean("autoconnect", false) }
    current.manager.connect(address, options, callback(promise))
  }

  fun writeManual(token: Int, opcode: Int, withResponse: Boolean, promise: Promise) {
    val current = active(token)
    check(opcode == STOP || opcode == 0x46 || opcode == 0x47)
    if (opcode != STOP) current.manualWriteWithResponse = withResponse
    write(current, opcode, withResponse) { args ->
      if (opcode == STOP && args.firstOrNull() == null) current.manualWriteWithResponse = null
      settle(promise, args)
    }
  }

  fun close(token: Int? = null, promise: Promise? = null) {
    val current = session
    if (current == null || (token != null && current.token != token)) {
      promise?.resolve()
      return
    }
    if (promise != null) current.waiters.add(promise)
    if (current.closing) return
    current.closing = true
    val address = current.address
    if (address == null) {
      if (current.scanning) runCatching { current.manager.stopScan {} }
      finishClose(current)
      return
    }

    var disconnecting = false
    val disconnect = Runnable {
      if (session !== current || disconnecting) return@Runnable
      disconnecting = true
      val deadline = Runnable { finishClose(current) }
      main.postDelayed(deadline, 1_000)
      runCatching {
        current.manager.disconnect(address, true) {
          main.removeCallbacks(deadline)
          finishClose(current)
        }
      }.onFailure {
        main.removeCallbacks(deadline)
        finishClose(current)
      }
    }
    val manual = current.manualWriteWithResponse
    if (manual == null) {
      disconnect.run()
    } else {
      main.postDelayed(disconnect, 400)
      runCatching {
        write(current, STOP, manual) {
          main.removeCallbacks(disconnect)
          disconnect.run()
        }
      }
    }
  }

  private fun finishClose(current: Session) {
    if (session !== current) return
    session = null
    runCatching { current.context.unregisterReceiver(screenOff) }
    DeskMoveRuntime.releaseUi(current.token)
    current.waiters.forEach { runCatching { it.resolve() } }
    current.waiters.clear()
  }

  private fun active(token: Int): Session {
    val current = session
    check(current != null && current.token == token && !current.closing && screenAvailable(current.context)) {
      "The foreground Bluetooth session ended."
    }
    return current
  }

  private fun write(current: Session, opcode: Int, withResponse: Boolean, done: (Array<out Any?>) -> Unit) {
    val address = checkNotNull(current.address)
    val bytes = Arguments.createArray().apply {
      pushInt(opcode)
      pushInt(0)
    }
    val callback = Callback { args -> main.post { done(args) } }
    if (withResponse) current.manager.write(address, CONTROL_SERVICE, CONTROL_CHARACTERISTIC, bytes, 20.0, callback)
    else current.manager.writeWithoutResponse(address, CONTROL_SERVICE, CONTROL_CHARACTERISTIC, bytes, 20.0, 10.0, callback)
  }

  private fun callback(promise: Promise) = Callback { args -> settle(promise, args) }

  private fun settle(promise: Promise, args: Array<out Any?>) {
    val error = args.firstOrNull()
    if (error == null) promise.resolve() else promise.reject("DESK_BLUETOOTH", error.toString(), null)
  }

  private fun screenAvailable(context: Context): Boolean =
    context.getSystemService(PowerManager::class.java).isInteractive &&
      !context.getSystemService(KeyguardManager::class.java).isDeviceLocked

  private companion object {
    const val STOP = 0xff
    const val CONTROL_SERVICE = "99fa0001-338a-1024-8a49-009c0215f78a"
    const val CONTROL_CHARACTERISTIC = "99fa0002-338a-1024-8a49-009c0215f78a"
  }
}
