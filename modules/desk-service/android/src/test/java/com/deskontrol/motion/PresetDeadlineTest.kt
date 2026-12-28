package com.deskontrol.motion

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PresetDeadlineTest {
  @Test fun deadlineRunsWithoutTheCallerAndFinishesOnlyOnce() {
    val deadline = PresetDeadline()
    val timedOut = CountDownLatch(1)
    deadline.start(10) {
      if (deadline.finish()) timedOut.countDown()
    }
    try {
      assertTrue(timedOut.await(2, TimeUnit.SECONDS))
      assertFalse(deadline.finish())
    } finally {
      deadline.finish()
    }
  }

  @Test fun completedMoveCancelsItsScheduledTimeout() {
    val deadline = PresetDeadline()
    val timedOut = CountDownLatch(1)
    deadline.start(150) { timedOut.countDown() }
    assertTrue(deadline.finish())
    assertFalse(timedOut.await(300, TimeUnit.MILLISECONDS))
  }
}
