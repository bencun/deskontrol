package com.deskontrol.motion

import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

internal class PresetDeadline {
  private val executor = ScheduledThreadPoolExecutor(1).apply {
    setExecuteExistingDelayedTasksAfterShutdownPolicy(false)
  }
  private val completed = AtomicBoolean(false)
  val isFinished: Boolean get() = completed.get()

  fun start(timeoutMs: Long, onTimeout: () -> Unit) {
    executor.schedule(onTimeout, timeoutMs, TimeUnit.MILLISECONDS)
  }

  fun finish(): Boolean {
    if (!completed.compareAndSet(false, true)) return false
    executor.shutdown()
    return true
  }
}
