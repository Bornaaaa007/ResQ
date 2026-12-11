package expo.modules.resqdirectsms

import android.Manifest
import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.telephony.SmsManager
import androidx.core.content.ContextCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Sends SMS from the phone's own SIM without opening the messaging app (free for the project).
 * Every number gets its own "sent" PendingIntent, so the result per number is what Android reported,
 * not a guess. Numbers that report nothing within TIMEOUT_MS count as failed.
 */
class ResqDirectSmsModule : Module() {
  private val TIMEOUT_MS = 20_000L

  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("React context is not available")

  override fun definition() = ModuleDefinition {
    Name("ResqDirectSms")

    Function("isAvailable") {
      val ctx = appContext.reactContext ?: return@Function false
      ctx.packageManager.hasSystemFeature(PackageManager.FEATURE_TELEPHONY) && smsManager(ctx) != null
    }

    AsyncFunction("sendSms") { phones: List<String>, message: String, promise: Promise ->
      val ctx = context
      if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
        promise.reject("E_PERMISSION", "SEND_SMS permission is not granted", null)
        return@AsyncFunction
      }
      val sms = smsManager(ctx)
      if (sms == null) {
        promise.reject("E_UNAVAILABLE", "This phone cannot send SMS", null)
        return@AsyncFunction
      }
      val targets = phones.map { it.trim() }.filter { it.isNotEmpty() }.distinct()
      if (targets.isEmpty()) {
        promise.resolve(emptyList<Map<String, Any?>>())
        return@AsyncFunction
      }
      sendAll(ctx, sms, targets, message, promise)
    }
  }

  @Suppress("DEPRECATION")
  private fun smsManager(ctx: Context): SmsManager? = try {
    if (Build.VERSION.SDK_INT >= 31) ctx.getSystemService(SmsManager::class.java) else SmsManager.getDefault()
  } catch (e: Exception) {
    null
  }

  private fun sendAll(ctx: Context, sms: SmsManager, phones: List<String>, message: String, promise: Promise) {
    val main = Handler(Looper.getMainLooper())
    val batch = UUID.randomUUID().toString()
    val results = arrayOfNulls<Map<String, Any?>>(phones.size)
    val receivers = mutableListOf<BroadcastReceiver>()
    val finished = AtomicBoolean(false)

    fun finish() {
      if (!finished.compareAndSet(false, true)) return
      receivers.forEach { r -> try { ctx.unregisterReceiver(r) } catch (_: Exception) {} }
      val out = phones.indices.map { i -> results[i] ?: mapOf("phone" to phones[i], "ok" to false, "error" to "timeout") }
      promise.resolve(out)
    }
    fun record(i: Int, ok: Boolean, error: String?) {
      synchronized(results) {
        if (results[i] != null) return
        results[i] = if (ok) mapOf("phone" to phones[i], "ok" to true) else mapOf("phone" to phones[i], "ok" to false, "error" to error)
        if (results.all { it != null }) main.post { finish() }
      }
    }

    phones.forEachIndexed { i, phone ->
      try {
        val parts = sms.divideMessage(message)
        val action = "${ctx.packageName}.RESQ_SMS_SENT.$batch.$i"
        var pending = parts.size
        var failure: String? = null
        val receiver = object : BroadcastReceiver() {
          override fun onReceive(c: Context?, intent: Intent?) {
            if (resultCode != Activity.RESULT_OK && failure == null) failure = errorName(resultCode)
            pending -= 1
            if (pending <= 0) record(i, failure == null, failure)
          }
        }
        ContextCompat.registerReceiver(ctx, receiver, IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED)
        receivers.add(receiver)
        val flags = PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE
        val sent = ArrayList<PendingIntent>(parts.size)
        parts.indices.forEach { p ->
          val intent = Intent(action).setPackage(ctx.packageName)
          sent.add(PendingIntent.getBroadcast(ctx, (batch.hashCode() + i * 100 + p), intent, flags))
        }
        if (parts.size > 1) sms.sendMultipartTextMessage(phone, null, parts, sent, null)
        else sms.sendTextMessage(phone, null, message, sent[0], null)
      } catch (e: Exception) {
        record(i, false, e.message ?: "send failed")
      }
    }
    main.postDelayed({ finish() }, TIMEOUT_MS)
  }

  private fun errorName(code: Int): String = when (code) {
    SmsManager.RESULT_ERROR_GENERIC_FAILURE -> "generic failure"
    SmsManager.RESULT_ERROR_NO_SERVICE -> "no service"
    SmsManager.RESULT_ERROR_NULL_PDU -> "null pdu"
    SmsManager.RESULT_ERROR_RADIO_OFF -> "radio off (airplane mode?)"
    else -> "error $code"
  }
}
