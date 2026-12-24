package org.dodiet.mobile

import android.Manifest
import android.app.*
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.*
import android.content.pm.PackageManager
import android.os.Build
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject
import org.json.JSONArray
import java.time.*
import java.time.format.DateTimeFormatter
import java.util.Locale

class NutritionWidget : DiaryWidget()
class WeightWidget : DiaryWidget()
class FastWidget : DiaryWidget()
class ShortcutsWidget : DiaryWidget()

open class DiaryWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = Home.refresh(context)
}

object Home {
    private val providers = listOf(NutritionWidget::class.java,WeightWidget::class.java,FastWidget::class.java,ShortcutsWidget::class.java)
    private val titles = listOf("Nutrition","Weight","Fasting","Quick log")
    private val actions = mapOf("food" to "+ Food","water" to "Water","barcode" to "Scan","weight" to "Weight","fast" to "Review timer")
    private val cards = listOf(listOf("food","water"),listOf("weight"),listOf("fast"),listOf("barcode","food","water","weight"))
    private val ids = listOf(R.id.action0,R.id.action1,R.id.action2,R.id.action3)
    private fun open(c: Context,k: String) = PendingIntent.getActivity(c,k.hashCode(),
        Intent(c,MainActivity::class.java).putExtra("quick",k),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    fun refresh(c: Context, hidden: Boolean = false) {
        val state = if(hidden) null else runCatching { PrivateStore.read(c) }.getOrNull()
        val time = state?.optLong("at") ?: 0
        val w = state?.optJSONObject("snapshot")?.takeIf {
            System.currentTimeMillis()-time in 0..3600000 && state.optString("day")==LocalDate.now().toString()
                && !state.optBoolean("lock") && state.optString("session")==digest(DiaryApi.currentCookie())
        }
        val manager=AppWidgetManager.getInstance(c)
        for ((i,p) in providers.withIndex()) {
            val component = ComponentName(c,p)
            if(manager.getAppWidgetIds(component).isEmpty()) continue
            val v=RemoteViews(c.packageName,R.layout.card)
            val stamp = if(w==null || i==3) "" else "   ·   "+Instant.ofEpochMilli(time).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("HH:mm"))
            v.setTextViewText(R.id.title,"DoDiet   /   "+titles[i]+stamp)
            v.setTextViewText(R.id.detail,detail(i,w))
            v.setOnClickPendingIntent(R.id.card,open(c,"diary"))
            for ((n,view) in ids.withIndex()) {
                val k = cards[i].getOrNull(n)
                v.setViewVisibility(view,if(k==null) View.GONE else View.VISIBLE)
                if(k!=null) {
                    v.setTextViewText(view,if(k=="fast" && w!=null) {
                        if(w.isNull("fasting")) "Review start" else "Review stop"
                    } else actions[k])
                    v.setOnClickPendingIntent(view,open(c,k))
                }
            }
            manager.updateAppWidget(component,v)
        }
    }
    fun detail(i: Int,w: JSONObject?): String {
        if(i==3) return "Add to today’s diary"
        if(w==null) return "Open privately in DoDiet"
        val imperial = w.optBoolean("imperial")
        fun kg(n: Double) = "%.1f".format(Locale.getDefault(),if(imperial) n*2.20462262 else n) + if(imperial) " lb" else " kg"
        return when(i) {
            0 -> (if(w.isNull("kcal")) "—" else w.getInt("kcal").toString())+" / "+w.optInt("target")+" kcal"+
                (if(w.isNull("water")) "" else "   ·   "+w.optInt("water")+" ml")
            1 -> {
                val values=w.optJSONArray("trend") ?: JSONArray()
                val trend=(0 until values.length()).mapNotNull { if(values.isNull(it)) null else values.getDouble(it) }
                val diff=if(trend.size<2) "" else "  ·  7d Δ "+kg(trend.last()-trend.first())
                (if(w.isNull("kg")) "No reading" else kg(w.getDouble("kg"))+" · "+w.optString("date"))+diff+
                    (if(w.isNull("goal")) "" else "\nGoal "+kg(w.getDouble("goal")))
            }
            else -> if(w.isNull("fasting")) "Timer stopped" else {
                val mins=(System.currentTimeMillis()-w.getLong("fasting")).coerceAtLeast(0)/60000
                "Timer running   ·   ${mins/60} h ${mins%60} min"
            }
        }
    }
    fun hide(c: Context) {
        c.getSystemService(NotificationManager::class.java).cancelAll()
        runCatching { PrivateStore.change(c) { it.remove("snapshot");it.remove("session") } }
        refresh(c,true)
    }
    fun deliver(c: Context,reply: JSONObject) {
        val alerts = reply.optJSONArray("alerts") ?: return
        val manager = c.getSystemService(NotificationManager::class.java)
        val channel = "daily"
        manager.createNotificationChannel(NotificationChannel(channel,"Diary reminders",NotificationManager.IMPORTANCE_DEFAULT))
        if(!manager.areNotificationsEnabled() || manager.getNotificationChannel(channel).importance==NotificationManager.IMPORTANCE_NONE) return
        if(Build.VERSION.SDK_INT>=33 && c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED) return
        val day = reply.getString("day")
        val sent = PrivateStore.read(c).optJSONObject("sent")?.takeIf { it.optString("day")==day } ?: obj("day" to day)
        for(i in 0 until alerts.length()) {
            val r = alerts.getJSONObject(i)
            val key = r.getString("key")
            if(sent.has(key)) continue
            val target=when(r.optString("kind")) {
                "start","end" -> "fast"
                "water","weight" -> r.getString("kind")
                "meal","supplement" -> "food"
                else -> "diary"
            }
            manager.notify(83,Notification.Builder(c,channel)
                .setContentTitle("DoDiet").setContentText("Open your diary to review a reminder.")
                .setSmallIcon(R.drawable.leaf).setVisibility(Notification.VISIBILITY_SECRET)
                .setContentIntent(open(c,target)).setOnlyAlertOnce(true).setAutoCancel(true).build())
            sent.put(key,true)
        }
        PrivateStore.change(c) { it.put("sent",sent) }
    }
}
