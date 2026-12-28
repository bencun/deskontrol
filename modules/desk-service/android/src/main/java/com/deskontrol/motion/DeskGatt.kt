package com.deskontrol.motion

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.content.Context
import android.os.Build
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import java.util.UUID

@SuppressLint("MissingPermission")
internal class DeskGatt(
  private val context: Context,
  private val device: BluetoothDevice,
  dispatcher: CoroutineDispatcher,
) {
  private enum class Operation { CONNECT, DISCOVER, READ, WRITE }
  private data class Pending(
    val operation: Operation,
    val characteristic: UUID?,
    val result: CompletableDeferred<ByteArray> = CompletableDeferred(),
  )

  private val callbacks = CoroutineScope(dispatcher)
  private val clientLock = Any()
  @Volatile private var gatt: BluetoothGatt? = null
  private var closingClient: BluetoothGatt? = null
  private var closed = false
  private var disconnected = false
  private var timedOut = false
  private var pending: Pending? = null

  private val callback = object : BluetoothGattCallback() {
    override fun onConnectionStateChange(client: BluetoothGatt, status: Int, newState: Int) {
      callbacks.launch {
        if (client !== gatt) return@launch
        if (status != BluetoothGatt.GATT_SUCCESS || newState == BluetoothProfile.STATE_DISCONNECTED) {
          disconnected = true
          pending?.result?.completeExceptionally(IllegalStateException("The desk's Bluetooth connection closed."))
        } else if (newState == BluetoothProfile.STATE_CONNECTED) {
          complete(Operation.CONNECT, null, status)
        }
      }
    }

    override fun onServicesDiscovered(client: BluetoothGatt, status: Int) {
      callbacks.launch { if (client === gatt) complete(Operation.DISCOVER, null, status) }
    }

    override fun onCharacteristicRead(
      client: BluetoothGatt, characteristic: BluetoothGattCharacteristic, value: ByteArray, status: Int,
    ) {
      val bytes = value.copyOf()
      callbacks.launch { if (client === gatt) complete(Operation.READ, characteristic.uuid, status, bytes) }
    }

    @Suppress("OVERRIDE_DEPRECATION", "DEPRECATION")
    override fun onCharacteristicRead(client: BluetoothGatt, characteristic: BluetoothGattCharacteristic, status: Int) {
      if (Build.VERSION.SDK_INT < 33) onCharacteristicRead(client, characteristic, characteristic.value ?: byteArrayOf(), status)
    }

    override fun onCharacteristicWrite(client: BluetoothGatt, characteristic: BluetoothGattCharacteristic, status: Int) {
      callbacks.launch { if (client === gatt) complete(Operation.WRITE, characteristic.uuid, status) }
    }
  }

  @Suppress("DEPRECATION")
  suspend fun open() {
    perform(Operation.CONNECT, timeout = 9_000) {
      val client = device.connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE)
        ?: return@perform false
      val accepted = synchronized(clientLock) {
        if (closed) false else {
          gatt = client
          true
        }
      }
      if (!accepted) runCatching { client.close() }
      accepted
    }
    perform(Operation.DISCOVER, timeout = 4_000) { gatt?.discoverServices() == true }
  }

  fun characteristic(service: UUID, characteristic: UUID): BluetoothGattCharacteristic =
    checkNotNull(gatt?.getService(service)?.getCharacteristic(characteristic)) {
      "The desk does not expose a required LINAK Bluetooth characteristic."
    }

  suspend fun read(characteristic: BluetoothGattCharacteristic): ByteArray =
    withContext(NonCancellable) {
      perform(Operation.READ, characteristic.uuid) { gatt?.readCharacteristic(characteristic) == true }
    }

  @Suppress("DEPRECATION")
  suspend fun write(characteristic: BluetoothGattCharacteristic, bytes: ByteArray, preferResponse: Boolean) {
    val properties = characteristic.properties
    val hasResponse = properties and BluetoothGattCharacteristic.PROPERTY_WRITE != 0
    val hasNoResponse = properties and BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE != 0
    check(hasResponse || hasNoResponse) { "A required LINAK Bluetooth characteristic is read-only." }
    val writeType = if (hasResponse && (preferResponse || !hasNoResponse))
      BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT else BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE

    // Let a submitted operation finish or time out before sending Stop on cancellation.
    withContext(NonCancellable) {
      perform(Operation.WRITE, characteristic.uuid) {
        val client = checkNotNull(gatt)
        if (Build.VERSION.SDK_INT >= 33) {
          client.writeCharacteristic(characteristic, bytes, writeType) == BluetoothStatusCodes.SUCCESS
        } else {
          characteristic.writeType = writeType
          characteristic.value = bytes
          client.writeCharacteristic(characteristic)
        }
      }
    }
  }

  fun close() {
    val client = synchronized(clientLock) {
      closed = true
      gatt.also {
        gatt = null
        closingClient = it
      }
    } ?: return
    try {
      runCatching { client.disconnect() }
      runCatching { client.close() }
    } finally {
      synchronized(clientLock) { closingClient = null }
    }
  }

  // The watchdog may use this from outside the Bluetooth dispatcher.
  fun detach(): BluetoothGatt? = synchronized(clientLock) {
    closed = true
    (gatt ?: closingClient).also {
      gatt = null
      closingClient = null
    }
  }

  private suspend fun perform(
    operation: Operation, characteristic: UUID? = null, timeout: Long = 650, send: () -> Boolean,
  ): ByteArray {
    check(!disconnected && !timedOut && pending == null) { "The desk's Bluetooth connection is unavailable." }
    val next = Pending(operation, characteristic)
    pending = next
    try {
      check(send()) { "Android could not send the Bluetooth request." }
      return withTimeout(timeout) { next.result.await() }
    } catch (error: TimeoutCancellationException) {
      // A late GATT callback cannot safely be matched to another operation on this link.
      timedOut = true
      throw IllegalStateException("The desk did not reply over Bluetooth.", error)
    } finally {
      pending = null
    }
  }

  private fun complete(operation: Operation, characteristic: UUID?, status: Int, bytes: ByteArray = byteArrayOf()) {
    val next = pending ?: return
    if (next.operation != operation || next.characteristic != characteristic) return
    if (status == BluetoothGatt.GATT_SUCCESS) next.result.complete(bytes)
    else next.result.completeExceptionally(IllegalStateException("The desk rejected the Bluetooth request (code ${status})."))
  }
}
