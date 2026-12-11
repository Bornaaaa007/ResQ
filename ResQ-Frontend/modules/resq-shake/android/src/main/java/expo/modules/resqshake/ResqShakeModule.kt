package expo.modules.resqshake

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.PowerManager
import android.os.SystemClock
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlin.math.sqrt

class ShakeOptions : Record {
  @Field val threshold: Double = 2.3
  @Field val count: Int = 3
  @Field val windowMs: Double = 1800.0
  @Field val gapMs: Double = 220.0
  @Field val cooldownMs: Double = 4000.0
}

/**
 * Accelerometer shake detector that is NOT paused when the app goes to the background (expo-sensors is).
 * It runs only while protection mode / an SOS / a journey keeps ResQ's foreground service alive, and holds a
 * partial wake lock so the phone keeps reading the sensor with the screen off. Emits "onShake" once per burst.
 */
class ResqShakeModule : Module(), SensorEventListener {
  private var sensorManager: SensorManager? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private var running = false
  private var o = ShakeOptions()
  private val peaks = ArrayList<Long>()
  private var last = Long.MIN_VALUE / 2
  private var quietUntil = Long.MIN_VALUE / 2

  override fun definition() = ModuleDefinition {
    Name("ResqShake")
    Events("onShake")

    Function("isAvailable") {
      val ctx = appContext.reactContext ?: return@Function false
      (ctx.getSystemService(Context.SENSOR_SERVICE) as? SensorManager)?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) != null
    }

    Function("start") { opts: ShakeOptions -> startListening(opts) }
    Function("stop") { stopListening() }
    Function("isRunning") { running }

    OnDestroy { stopListening() }
  }

  private fun startListening(opts: ShakeOptions) {
    val ctx = appContext.reactContext ?: return
    o = opts
    if (running) return
    val sm = ctx.getSystemService(Context.SENSOR_SERVICE) as? SensorManager ?: return
    val acc = sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) ?: return
    sensorManager = sm
    sm.registerListener(this, acc, SensorManager.SENSOR_DELAY_GAME)
    val pm = ctx.getSystemService(Context.POWER_SERVICE) as? PowerManager
    wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ResQ:ShakeToSos")?.apply {
      setReferenceCounted(false)
      acquire(12 * 60 * 60 * 1000L)
    }
    peaks.clear(); last = Long.MIN_VALUE / 2; quietUntil = Long.MIN_VALUE / 2
    running = true
  }

  private fun stopListening() {
    sensorManager?.unregisterListener(this)
    sensorManager = null
    try { if (wakeLock?.isHeld == true) wakeLock?.release() } catch (_: Exception) {}
    wakeLock = null
    running = false
    peaks.clear()
  }

  override fun onSensorChanged(event: SensorEvent) {
    val t = SystemClock.elapsedRealtime()
    if (t < quietUntil) return
    val x = event.values[0] / SensorManager.GRAVITY_EARTH
    val y = event.values[1] / SensorManager.GRAVITY_EARTH
    val z = event.values[2] / SensorManager.GRAVITY_EARTH
    val g = sqrt((x * x + y * y + z * z).toDouble())
    peaks.removeAll { t - it > o.windowMs }
    if (g >= o.threshold && t - last >= o.gapMs) { peaks.add(t); last = t }
    if (peaks.size >= o.count) {
      peaks.clear()
      quietUntil = t + o.cooldownMs.toLong()
      sendEvent("onShake", mapOf("at" to System.currentTimeMillis()))
    }
  }

  override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
}
