package com.deskontrol.motion

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NativePresetMoveTest {
  @Test fun writesSavedHeightAsLinakTravel() {
    assertArrayEquals(byteArrayOf(0xa0.toByte(), 0x05), NativePresetMove.encode(76.4))
    assertArrayEquals(byteArrayOf(0, 0), NativePresetMove.encode(62.0))
    assertArrayEquals(byteArrayOf(0x64, 0x19), NativePresetMove.encode(127.0))
  }

  @Test fun decodesSignedSpeedAndAbsoluteHeight() {
    val position = NativePresetMove.decode(byteArrayOf(0xd8.toByte(), 0x0e, 0x2c, 0xff.toByte()))
    assertEquals(100.0, position.heightCm, 0.0)
    assertEquals(-2.12, position.speedCmPerSecond, 0.0)
  }

  @Test fun waitsForDeskToSettleAtTheSavedDisplayHeight() {
    assertTrue(NativePresetMove.atTarget(NativePresetMove.Position(76.41, 0.0), 76.4))
    assertFalse(NativePresetMove.atTarget(NativePresetMove.Position(76.4, -0.5), 76.4))
    assertFalse(NativePresetMove.atTarget(NativePresetMove.Position(76.7, 0.0), 76.4))
  }
}
