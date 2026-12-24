package org.dodiet.mobile

import android.content.Context
import android.content.pm.PackageManager
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.HealthConnectFeatures
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.*
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.metadata.DataOrigin
import androidx.health.connect.client.request.*
import androidx.health.connect.client.time.TimeRangeFilter
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject
import java.time.*
import java.security.MessageDigest
import kotlin.reflect.KClass

object Access {
    const val history = HealthPermission.PERMISSION_READ_HEALTH_DATA_HISTORY
    const val background = HealthPermission.PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND
    fun status(c: Context) = runCatching { HealthConnectClient.getSdkStatus(c) }.getOrDefault(HealthConnectClient.SDK_UNAVAILABLE)
    fun client(c: Context): HealthConnectClient? = runCatching {
        if(status(c)==HealthConnectClient.SDK_AVAILABLE) HealthConnectClient.getOrCreate(c) else null
    }.getOrNull()
    fun available(h: HealthConnectClient?, feature: Int) = runCatching {
        h?.features?.getFeatureStatus(feature)==HealthConnectFeatures.FEATURE_STATUS_AVAILABLE
    }.getOrDefault(false)
    fun request(s: JSONObject,h: HealthConnectClient?,periodic: Boolean): Set<String> = buildSet {
        s.strings("read").forEach { add(HealthRecords.permission(it,false)) }
        s.strings("write").forEach { add(HealthRecords.permission(it,true)) }
        if(s.strings("read").isNotEmpty()) {
            if(periodic && available(h,HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_IN_BACKGROUND)) add(background)
            if(s.getInt("days")>30 && available(h,HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_HISTORY)) add(history)
        }
    }
}

fun digest(text: String) = MessageDigest.getInstance("SHA-256").digest(text.toByteArray())
    .joinToString("") { "%02x".format(it) }

/** A change invalidates a bounded snapshot, including removed IDs. Advance only after every
 * page has been read and each replacement acknowledged. Manual refresh also handles priority edits. */
class HealthSync(private val c: Context, private val h: HealthConnectClient, private val api: DiaryApi,
                 private val pair: JSONObject, private val today: LocalDate) {
    private val settings = pair.getJSONObject("settings")
    private val source = settings.optString("source")
    private val origins = if(source.isEmpty()) emptySet() else setOf(DataOrigin(source))
    private val id = pair.getString("id")
    private fun save(key: String,value: Any) {
        api.checkSession()
        PrivateStore.change(c) {
            check(it.getString("id")==id && it.optInt("revision")==pair.optInt("revision"))
            it.put(key,value)
        }
    }
    private suspend fun unchanged(old: String, key: String): Boolean {
        var token = old
        for(page in 1..30) {
            val change = h.getChanges(token)
            if(change.changesTokenExpired || change.changes.isNotEmpty()) return false
            token = change.nextChangesToken
            if(!change.hasMore) {
                save(key,token)
                return true
            }
        }
        return false
    }
    private suspend fun totals(k: String, from: LocalDate, to: LocalDate): Map<LocalDate,Number?> {
        val metric = when(k) {
            "steps" -> StepsRecord.COUNT_TOTAL
            "active" -> ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL
            "distance" -> DistanceRecord.DISTANCE_TOTAL
            else -> return emptyMap()
        }
        val request = AggregateGroupByPeriodRequest(setOf(metric),
            TimeRangeFilter.between(from.atStartOfDay(),to.plusDays(1).atStartOfDay()),Period.ofDays(1),origins)
        return h.aggregateGroupByPeriod(request).associate {
            it.startTime.toLocalDate() to when(k) {
                "steps" -> it.result[StepsRecord.COUNT_TOTAL]
                "active" -> it.result[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]?.inKilocalories
                else -> it.result[DistanceRecord.DISTANCE_TOTAL]?.inKilometers
            }
        }
    }
    private suspend fun sleep(rows: List<JSONObject>): Double {
        var sum = 0.0
        // Combine overlapping windows before asking Health Connect to prioritize sources.
        for ((a,b) in merge(rows.map { it.getLong("start") to it.getLong("end") })) {
            val metric = SleepSessionRecord.SLEEP_DURATION_TOTAL
            val request = AggregateRequest(setOf(metric),
                TimeRangeFilter.between(Instant.ofEpochMilli(a),Instant.ofEpochMilli(b)),origins)
            sum += checkNotNull(h.aggregate(request)[metric]).toMillis()/3600000.0
        }
        return sum
    }

    private suspend fun pull(k: String, days: Int, manual: Boolean) {
        val type = HealthRecords.types.getValue(k)
        val key = "cursor-$k"
        val cursor = pair.optString(key)
        if(!manual && cursor.isNotEmpty() && pair.optString("range-$k")=="$today/$days") {
            try { if(unchanged(cursor,key)) return }
            catch(e: IllegalArgumentException) { /* expired cursor, take a fresh one */ }
        }
        val token = h.getChangesToken(ChangesTokenRequest(setOf(type),origins))
        val first = today.minusDays(days-1L)
        var last = today
        while(!last.isBefore(first)) {
            val from = maxOf(first,last.minusDays(if(k=="heart") 0 else 6))
            val range = TimeRangeFilter.between(from.minusDays(if(k=="sleep" || k=="exercise") 1 else 0).atStartOfDay(),
                last.plusDays(1).atStartOfDay())
            val groups = mutableMapOf<LocalDate,MutableList<JSONObject>>()
            var tokenPage: String? = null
            do {
                val page = h.readRecords(ReadRecordsRequest(type,range,origins,pageToken=tokenPage))
                for(r in page.records) {
                    if(r.metadata.dataOrigin.packageName==c.packageName) continue
                    val row = HealthRecords.encode(r)
                    val day = HealthRecords.day(row)
                    if(day in from..last) {
                        val rows = groups.getOrPut(day) { mutableListOf() }
                        check(rows.size<2000)
                        rows.add(row)
                    }
                }
                tokenPage = page.pageToken
            } while(tokenPage!=null)
            val sums = if(groups.isEmpty()) emptyMap() else totals(k,from,last)
            val packet = JSONArray()
            suspend fun send(batch: JSONArray) {
                check(HealthRecords.permission(k,false) in h.permissionController.getGrantedPermissions())
                api.call("sync","kind" to k,"today" to today.toString(),"days" to batch)
            }
            for(n in 0..(last.toEpochDay()-from.toEpochDay())) {
                val date = from.plusDays(n)
                val rows = groups[date].orEmpty()
                val entry = obj("day" to date.toString(),"records" to JSONArray(rows))
                if(rows.isNotEmpty()) {
                    if(k=="sleep") entry.put("total",sleep(rows))
                    if(k in listOf("steps","active","distance")) entry.put("total",checkNotNull(sums[date]))
                }
                if(entry.toString().toByteArray().size>62000) send(JSONArray().put(entry)) else packet.put(entry)
            }
            if(packet.length()>0) send(packet)
            last = from.minusDays(1)
        }
        save(key,token)
        save("range-$k","$today/$days")
    }

    private suspend fun publish(types: List<String>, days: Int) {
        val index = pair.optJSONObject("published") ?: JSONObject()
        var version = maxOf(System.currentTimeMillis(),pair.optLong("version")+1)
        save("version",version)
        for (n in 0 until days) {
            val day = today.minusDays(n.toLong())
            val rows = api.call("publish","day" to day.toString()).getJSONArray("rows")
            for(k in types) {
                val bucket = "$day:$k"
                val old = index.optJSONObject(bucket) ?: JSONObject()
                val current = JSONObject()
                val changed = mutableListOf<Record>()
                for(i in 0 until rows.length()) {
                    val row = rows.getJSONObject(i)
                    if(row.getString("kind")!=k) continue
                    val ref = "dd:$id:$bucket:"+row.getString("id")
                    val hash = digest(row.toString())
                    current.put(ref,hash)
                    if(hash != old.optString(ref)) changed.add(HealthRecords.export(row,day,ref,version))
                }
                val removed = old.keys().asSequence().filter { !current.has(it) && it.startsWith("dd:$id:$bucket:") }.toList()
                api.checkSession()
                for(batch in changed.chunked(200)) h.insertRecords(batch)
                for(batch in removed.chunked(200)) h.deleteRecords(HealthRecords.types.getValue(k),emptyList(),batch)
                if(changed.isNotEmpty() || removed.isNotEmpty()) {
                    index.put(bucket,current)
                    save("published",index)
                }
            }
        }
    }
    suspend fun run(manual: Boolean, background: Boolean): List<String> {
        val grants = h.permissionController.getGrantedPermissions()
        val errors = mutableListOf<String>()
        val days = settings.getInt("days")
        val lookback = if(days>30 && Access.history !in grants) 30 else days
        if(lookback<days && settings.strings("read").isNotEmpty()) errors.add("history limited to 30 days")
        suspend fun attempt(label:String, block:suspend ()->Unit) {
            try { block() } catch(e:CancellationException) { throw e }
            catch(e:Denied) { if(e.status==400 || e.status==413) errors.add(label) else throw e }
            catch(e:java.io.IOException) { throw e }
            catch(e:Exception) { errors.add(label) }
        }
        for(k in settings.strings("read")) {
            val label = HealthRecords.labels.getValue(k)
            if(HealthRecords.permission(k,false) !in grants || (background && Access.background !in grants)) {
                errors.add(label)
                continue
            }
            attempt(label) { pull(k,lookback,manual) }
        }
        val writes = settings.strings("write").filter {
            (HealthRecords.permission(it,true) in grants).also { ok->if(!ok) errors.add("write "+HealthRecords.labels[it]) }
        }
        if(writes.isNotEmpty()) attempt("exports") { publish(writes,if(manual) days else 2) }
        return errors
    }
    companion object {
        fun merge(ranges: List<Pair<Long,Long>>): List<Pair<Long,Long>> {
            val output = mutableListOf<Pair<Long,Long>>()
            for ((a,b) in ranges.sortedBy { it.first }) {
                val prev=output.lastOrNull()
                if(prev==null || a>prev.second) output += a to b
                else output[output.lastIndex]=prev.first to maxOf(b,prev.second)
            }
            return output
        }
    }
}
