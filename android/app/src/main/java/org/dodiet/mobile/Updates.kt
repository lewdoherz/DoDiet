package org.dodiet.mobile

import android.content.Context
import androidx.work.*
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject
import java.time.*
import java.time.format.DateTimeFormatter
import java.util.concurrent.TimeUnit

object Updates {
    val mutex = Mutex()
    private val constraints = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
    fun schedule(c: Context,p: JSONObject) {
        val work = WorkManager.getInstance(c)
        val s = p.optJSONObject("settings")
        work.cancelUniqueWork("retry")
        if(s!=null && (p.optBoolean("periodic") || s.optBoolean("widgets") || s.optBoolean("alerts"))) {
            work.enqueueUniquePeriodicWork("diary",ExistingPeriodicWorkPolicy.UPDATE,
                PeriodicWorkRequestBuilder<RefreshWorker>(15,TimeUnit.MINUTES)
                    .setConstraints(constraints).setInputData(workDataOf("id" to p.getString("id"))).build())
        } else work.cancelUniqueWork("diary")
    }
    fun retry(c: Context,p: JSONObject) {
        if(!p.has("settings")) return
        WorkManager.getInstance(c).enqueueUniqueWork("retry",ExistingWorkPolicy.REPLACE,
            OneTimeWorkRequestBuilder<RefreshWorker>().setConstraints(constraints)
                .setInputData(workDataOf("id" to p.getString("id"),"revision" to p.getInt("revision")))
                .setInitialDelay(30,TimeUnit.SECONDS).build())
    }
    suspend fun refresh(c: Context,reason: String,requested: String? = null,rev: Int = 0): String = mutex.withLock {
        val p = PrivateStore.read(c)
        val s = p.optJSONObject("settings") ?: return "Check pairing first"
        if((requested!=null && requested!=p.optString("id")) || (rev!=0 && rev!=p.optInt("revision"))) return "Settings changed"
        val api = DiaryApi(p)
        val today = LocalDate.now()
        val background = reason=="worker" || reason=="retry"
        val manual = reason=="manual"
        val transfer = manual || reason=="retry" || (reason=="open" && p.optBoolean("onOpen")) ||
            (reason=="worker" && p.optBoolean("periodic") && System.currentTimeMillis()-p.optLong("syncAt")>3300000)
        val status = api.call("status")
        if(!status.optBoolean("paired") || status.optInt("revision")!=p.getInt("revision")) throw Denied(409)
        if(s.getBoolean("alerts") || s.getBoolean("widgets")) {
            val reply=api.call("summary","day" to today.toString(),"time" to LocalTime.now().format(DateTimeFormatter.ofPattern("HH:mm")))
            api.checkSession()
            PrivateStore.change(c) { it.put("snapshot",reply.optJSONObject("widgets")).put("day",today.toString())
                .put("session",digest(DiaryApi.currentCookie())).put("at",System.currentTimeMillis()) }
            Home.refresh(c)
            Home.deliver(c,reply)
        }
        if(!transfer) return "Updated"
        val errors = if(s.strings("read").isNotEmpty() || s.strings("write").isNotEmpty()) {
            val hc = Access.client(c) ?: return "Health Connect unavailable here"
            api.call("start")
            val issues = HealthSync(c,hc,api,p,today).run(manual || reason=="retry",background)
            api.call("finish","partial" to issues.isNotEmpty())
            issues
        } else emptyList()
        val message = if(errors.isEmpty()) "Up to date" else "Partial · check permissions or retry in foreground · "+errors.joinToString()
        PrivateStore.change(c) { it.put("syncAt",System.currentTimeMillis()).put("last",message) }
        message
    }
}

class RefreshWorker(private val c: Context,params: WorkerParameters): CoroutineWorker(c,params) {
    override suspend fun doWork() = withContext(Dispatchers.IO) {
        try {
            Updates.refresh(c,if(inputData.getInt("revision",0)>0) "retry" else "worker",
                inputData.getString("id") ?: return@withContext Result.failure(),inputData.getInt("revision",0))
            Result.success()
        } catch(e: CancellationException) { throw e }
        catch(e: Denied) {
            Home.hide(c)
            Result.success()
        } catch(e: Exception) {
            Home.refresh(c)
            if(runAttemptCount<4) Result.retry() else Result.success()
        }
    }
}
