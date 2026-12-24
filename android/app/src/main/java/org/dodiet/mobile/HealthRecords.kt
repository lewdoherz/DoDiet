package org.dodiet.mobile

import androidx.health.connect.client.records.*
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.units.*
import androidx.health.connect.client.permission.HealthPermission
import org.json.JSONArray
import org.json.JSONObject
import java.time.*

object HealthRecords {
    val types = linkedMapOf(
        "weight" to WeightRecord::class, "fat" to BodyFatRecord::class,
        "steps" to StepsRecord::class, "active" to ActiveCaloriesBurnedRecord::class,
        "exercise" to ExerciseSessionRecord::class, "sleep" to SleepSessionRecord::class,
        "pulse" to RestingHeartRateRecord::class, "hrv" to HeartRateVariabilityRmssdRecord::class,
        "pressure" to BloodPressureRecord::class, "distance" to DistanceRecord::class,
        "glucose" to BloodGlucoseRecord::class, "temperature" to BodyTemperatureRecord::class,
        "oxygen" to OxygenSaturationRecord::class, "respiration" to RespiratoryRateRecord::class,
        "heart" to HeartRateRecord::class, "nutrition" to NutritionRecord::class, "water" to HydrationRecord::class)
    val labels = listOf("Weight","Body fat","Steps","Active energy","Exercise sessions","Sleep & stages",
        "Resting heart rate","HRV · RMSSD","Blood pressure","Distance","Blood glucose",
        "Body temperature","Oxygen saturation","Respiratory rate","Heart rate · session averages",
        "Food energy, macros & nutrients","Hydration").let { types.keys.zip(it).toMap() }
    val imports = types.keys.take(15)
    val exports = listOf("nutrition","water","weight","fat","pulse","pressure","glucose","temperature")
    fun permission(k: String, write: Boolean) = if (write) HealthPermission.getWritePermission(types.getValue(k))
        else HealthPermission.getReadPermission(types.getValue(k))

    fun encode(r: Record): JSONObject {
        val row = obj("id" to r.metadata.id,"origin" to r.metadata.dataOrigin.packageName)
        fun timed(end: Instant, zone: ZoneOffset?, value: Number, start: Instant = end): JSONObject {
            val offset = zone ?: ZoneId.systemDefault().rules.getOffset(end)
            return row.put("start",start.toEpochMilli()).put("end",end.toEpochMilli())
                .put("offset",offset.totalSeconds/60).put("value",value)
        }
        return when(r) {
            is WeightRecord -> timed(r.time,r.zoneOffset,r.weight.inKilograms)
            is BodyFatRecord -> timed(r.time,r.zoneOffset,r.percentage.value)
            is StepsRecord -> timed(r.endTime,r.endZoneOffset,r.count,r.startTime)
            is ActiveCaloriesBurnedRecord -> timed(r.endTime,r.endZoneOffset,r.energy.inKilocalories,r.startTime)
            is ExerciseSessionRecord -> timed(r.endTime,r.endZoneOffset,r.exerciseType,r.startTime)
            is SleepSessionRecord -> timed(r.endTime,r.endZoneOffset,
                Duration.between(r.startTime,r.endTime).toMillis()/3600000.0,r.startTime)
                .put("stages",JSONArray(r.stages.map { listOf(it.startTime.toEpochMilli(),it.endTime.toEpochMilli(),it.stage) }))
            is RestingHeartRateRecord -> timed(r.time,r.zoneOffset,r.beatsPerMinute)
            is HeartRateVariabilityRmssdRecord -> timed(r.time,r.zoneOffset,r.heartRateVariabilityMillis)
            is BloodPressureRecord -> timed(r.time,r.zoneOffset,r.systolic.inMillimetersOfMercury)
                .put("second",r.diastolic.inMillimetersOfMercury)
            is DistanceRecord -> timed(r.endTime,r.endZoneOffset,r.distance.inKilometers,r.startTime)
            is BloodGlucoseRecord -> timed(r.time,r.zoneOffset,r.level.inMillimolesPerLiter)
            is BodyTemperatureRecord -> timed(r.time,r.zoneOffset,r.temperature.inCelsius)
            is OxygenSaturationRecord -> timed(r.time,r.zoneOffset,r.percentage.value)
            is RespiratoryRateRecord -> timed(r.time,r.zoneOffset,r.rate)
            is HeartRateRecord -> timed(r.endTime,r.endZoneOffset,r.samples.map { it.beatsPerMinute }.average(),r.startTime)
                .put("samples",r.samples.size)
            else -> error("Unsupported type")
        }
    }

    fun day(row: JSONObject) = Instant.ofEpochMilli(row.getLong("end"))
        .atOffset(ZoneOffset.ofTotalSeconds(row.getInt("offset")*60)).toLocalDate()

    fun export(row: JSONObject, date: LocalDate, id: String, version: Long): Record {
        val time = date.atTime(LocalTime.parse(row.getString("time"))).atZone(ZoneId.systemDefault())
        val t = time.toInstant()
        val z = time.offset
        val meta = Metadata.manualEntry(clientRecordId=id,clientRecordVersion=version)
        val n = row.optDouble("value")
        return when(row.getString("kind")) {
            "weight" -> WeightRecord(t,z,Mass.kilograms(n),meta)
            "fat" -> BodyFatRecord(t,z,Percentage(n),meta)
            "water" -> HydrationRecord(t,z,t.plusSeconds(1),z,Volume.liters(n/1000),meta)
            "pulse" -> RestingHeartRateRecord(t,z,n.toLong(),meta)
            "temperature" -> BodyTemperatureRecord(t,z,meta,Temperature.celsius(n))
            "glucose" -> BloodGlucoseRecord(t,z,meta,BloodGlucose.millimolesPerLiter(n))
            "pressure" -> BloodPressureRecord(t,z,meta,Pressure.millimetersOfMercury(n),
                Pressure.millimetersOfMercury(row.getDouble("second")))
            "nutrition" -> {
                val m = row.optJSONObject("micros") ?: JSONObject()
                fun grams(k:String, scale:Double=1.0) = if(m.isNull(k)) null else Mass.grams(m.getDouble(k)/scale)
                fun mg(k:String) = grams(k,1000.0)
                fun micro(k:String) = grams(k,1000000.0)
                NutritionRecord(t,z,t.plusSeconds(1),z,meta,
                    energy=Energy.kilocalories(row.getDouble("kcal")),
                    protein=Mass.grams(row.getDouble("protein")), totalFat=Mass.grams(row.getDouble("fat")),
                    totalCarbohydrate=Mass.grams(row.getDouble("carbs")), dietaryFiber=grams("fiber"),
                    sugar=grams("sugar"), calcium=mg("calcium"),copper=mg("copper"),iron=mg("iron"),
                    magnesium=mg("magnesium"),manganese=mg("manganese"),phosphorus=mg("phosphorus"),
                    potassium=mg("potassium"),selenium=micro("selenium"),sodium=mg("sodium"),zinc=mg("zinc"),
                    vitaminA=micro("a"),thiamin=mg("b1"),riboflavin=mg("b2"),niacin=mg("b3"),
                    pantothenicAcid=mg("b5"),vitaminB6=mg("b6"),vitaminB12=micro("b12"),folate=micro("folate"),
                    vitaminC=mg("c"),vitaminD=micro("d"),vitaminE=mg("e"),vitaminK=micro("k"),
                    iodine=micro("iodine"),biotin=micro("biotin"))
            }
            else -> error("Unsupported type")
        }
    }
}
