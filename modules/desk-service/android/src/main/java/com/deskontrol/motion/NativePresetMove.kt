package com.deskontrol.motion

import android.bluetooth.BluetoothGattCharacteristic
import android.os.SystemClock
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.util.UUID
import kotlin.math.abs
import kotlin.math.roundToInt

internal object NativePresetMove {
  private fun linak(prefix: String) = UUID.fromString("${prefix}-338a-1024-8a49-009c0215f78a")

  private val heightService = linak("99fa0020")
  private val heightCharacteristic = linak("99fa0021")
  private val controlService = linak("99fa0001")
  private val controlCharacteristic = linak("99fa0002")
  private val referenceService = linak("99fa0030")
  private val referenceCharacteristic = linak("99fa0031")

  internal data class Position(val heightCm: Double, val speedCmPerSecond: Double)

  internal fun decode(bytes: ByteArray): Position {
    require(bytes.size == 4) { "The desk returned an invalid height reading." }
    fun word(offset: Int) = (bytes[offset].toInt() and 0xff) or ((bytes[offset + 1].toInt() and 0xff) shl 8)
    return Position(62.0 + word(0) / 100.0, word(2).toShort() / 100.0)
  }

  internal fun encode(height: Double): ByteArray {
    require(height in 62.0..127.0) { "This preset is outside the IDÅSEN height range." }
    val unit = ((height - 62.0) * 100).roundToInt()
    return byteArrayOf(unit.toByte(), (unit ushr 8).toByte())
  }

  internal fun atTarget(position: Position, target: Double) =
    abs(position.speedCmPerSecond) <= 0.1 && (position.heightCm * 10).roundToInt() == (target * 10).roundToInt()

  suspend fun execute(gatt: DeskGatt, target: Double, report: (Double) -> Unit): String? {
    val targetBytes = encode(target)
    var control: BluetoothGattCharacteristic? = null
    var reference: BluetoothGattCharacteristic? = null
    var issuedTarget = false
    var cleanupFailure = false
    var result: String? = null
    try {
      gatt.open()
      val height = gatt.characteristic(heightService, heightCharacteristic)
      val command = gatt.characteristic(controlService, controlCharacteristic)
      val targetInput = gatt.characteristic(referenceService, referenceCharacteristic)
      control = command
      reference = targetInput
      val initial = decode(gatt.read(height))
      currentCoroutineContext().ensureActive()
      report(initial.heightCm)
      check(abs(initial.speedCmPerSecond) <= 0.1) { "Wait for the desk to stop before starting a preset." }

      if (initial.heightCm != target) {
        gatt.write(command, byteArrayOf(0xfe.toByte(), 0), preferResponse = false)
        currentCoroutineContext().ensureActive()
        gatt.write(command, byteArrayOf(0xff.toByte(), 0), preferResponse = false)
        result = drive(gatt, height, targetInput, target, targetBytes, initial, report) { issuedTarget = true }
      }
    } finally {
      withContext(NonCancellable) {
        if (issuedTarget) {
          cleanupFailure = runCatching {
            gatt.write(checkNotNull(reference), byteArrayOf(0x01, 0x80.toByte()), preferResponse = true)
          }.isFailure
          cleanupFailure = runCatching {
            gatt.write(checkNotNull(control), byteArrayOf(0xff.toByte(), 0), preferResponse = false)
          }.isFailure || cleanupFailure
        }
        gatt.close()
      }
    }
    return result ?: if (cleanupFailure) "Bluetooth closed before the desk confirmed Stop." else null
  }

  private suspend fun drive(
    gatt: DeskGatt,
    height: BluetoothGattCharacteristic,
    targetInput: BluetoothGattCharacteristic,
    target: Double,
    bytes: ByteArray,
    initial: Position,
    report: (Double) -> Unit,
    beforeWrite: () -> Unit,
  ): String? {
    val sign = if (target > initial.heightCm) 1 else -1
    val began = SystemClock.elapsedRealtime()
    var progressAt = began
    var bestHeight = initial.heightCm
    var position = initial
    var readAt = began
    while (true) {
      currentCoroutineContext().ensureActive()
      val now = SystemClock.elapsedRealtime()
      val progress = sign * (position.heightCm - bestHeight)
      if (progress >= 0.15) {
        bestHeight = position.heightCm
        progressAt = now
      }
      if (progress < -0.5 || now - progressAt >= 1_800 || now - began >= 35_000) {
        return "Preset movement stopped before reaching the saved height."
      }

      beforeWrite()
      gatt.write(targetInput, bytes, preferResponse = true)
      currentCoroutineContext().ensureActive()
      if (now - readAt >= 200) {
        position = decode(gatt.read(height))
        currentCoroutineContext().ensureActive()
        report(position.heightCm)
        if (atTarget(position, target)) return null
        readAt = SystemClock.elapsedRealtime()
      }
      delay((100 - (SystemClock.elapsedRealtime() - now)).coerceAtLeast(1))
    }
  }
}
