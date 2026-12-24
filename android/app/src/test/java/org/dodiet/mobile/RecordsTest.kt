package org.dodiet.mobile

import org.junit.Assert.*
import org.junit.Test
import org.json.JSONArray
import androidx.health.connect.client.records.*
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.units.*
import java.time.*

class RecordsTest {
    private val date=LocalDate.of(2026,3,8)
    @Test fun metricAndUnits() {
        val meal=HealthRecords.export(obj("kind" to "nutrition","time" to "12:00","kcal" to 235,
            "protein" to 20,"carbs" to 32,"fat" to 5,"micros" to obj("a" to 550,"sodium" to 349,"b12" to 0,"fiber" to 6)),
            date,"example",4) as NutritionRecord
        assertEquals(550.0,meal.vitaminA!!.inMicrograms,.0001)
        assertEquals(349.0,meal.sodium!!.inMilligrams,.0001)
        assertEquals(6.0,meal.dietaryFiber!!.inGrams,.0001)
        assertEquals(0.0,meal.vitaminB12!!.inMicrograms,.0001)
        assertNull(meal.iron)
        assertEquals(4L,meal.metadata.clientRecordVersion)
        val water=HealthRecords.export(obj("time" to "13:00","kind" to "water","value" to 375),date,"water",1) as HydrationRecord
        assertEquals(.375,water.volume.inLiters,.0001)
    }
    @Test fun recordsAndDates() {
        val t=Instant.parse("2026-03-07T17:05:00Z")
        val m=Metadata.manualEntry()
        val z=ZoneOffset.ofHours(8)
        val rr=HealthRecords.encode(WeightRecord(t,z,Mass.grams(68400.0),m))
        assertEquals(date,HealthRecords.day(rr))
        assertEquals(68.4,rr.getDouble("value"),.00001)
        val pressure=HealthRecords.encode(HealthRecords.export(obj("time" to "12:30","kind" to "pressure","value" to 110,"second" to 71),date,"bp",3))
        assertEquals(71,pressure.getInt("second"))
        val sleep=HealthRecords.encode(SleepSessionRecord(t.minusSeconds(7200),z,t,z,m,
            stages=listOf(SleepSessionRecord.Stage(t.minusSeconds(3600),t,4))))
        assertEquals(2.0,sleep.getDouble("value"),.0001)
        assertEquals(4,sleep.getJSONArray("stages").getJSONArray(0).getInt(2))
        assertEquals(listOf(5L to 20L,30L to 40L),HealthSync.merge(listOf(30L to 40L,5L to 12L,8L to 20L)))
    }
    @Test fun permissionScope() {
        assertEquals(emptySet<String>(), Access.request(obj(),null,false))
        val request=Access.request(obj("read" to JSONArray(listOf("weight","sleep")),"days" to 7),null,false)
        assertEquals(setOf("android.permission.health.READ_WEIGHT","android.permission.health.READ_SLEEP"),request)
        assertEquals(15,HealthRecords.imports.size)
        assertEquals(8,HealthRecords.exports.size)
    }
    @Test fun strictAuthority() {
        val origin=BuildConfig.ORIGIN
        assertTrue(MainActivity.trusted(origin+"/#quick-weight"))
        for(u in listOf(origin+"@invalid.example/","file:///a","javascript:alert(1)",origin+".example","content://local","https://evil.example/#"+origin))
            assertFalse(MainActivity.trusted(u))
    }
}
