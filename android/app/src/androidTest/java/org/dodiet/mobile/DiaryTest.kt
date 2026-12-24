package org.dodiet.mobile

import android.view.View
import android.view.ViewGroup
import android.widget.*
import android.webkit.WebView
import android.os.SystemClock
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.health.connect.client.testing.*
import androidx.health.connect.client.records.*
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.units.Mass
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import kotlinx.coroutines.runBlocking
import org.json.*
import org.junit.*
import org.junit.Assert.*
import org.junit.runner.RunWith
import java.time.*
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.net.URL

/** Only the dedicated sandbox AVD, loopback fixture and in-memory fake provider. */
@RunWith(AndroidJUnit4::class)
class DiaryTest {
    private val c=InstrumentationRegistry.getInstrumentation().targetContext
    private lateinit var scenario:ActivityScenario<MainActivity>
    private fun views(v:View):List<View> = listOf(v)+if(v is ViewGroup) (0 until v.childCount).flatMap {views(v.getChildAt(it))} else emptyList()
    private fun js(src:String):String {
        var value=""
        val latch=CountDownLatch(1)
        scenario.onActivity { a->
            views(a.window.decorView).filterIsInstance<WebView>().single().evaluateJavascript(src) { value=it;latch.countDown() }
        }
        check(latch.await(6,TimeUnit.SECONDS))
        return value
    }
    private fun waitFor(label:String,fn:()->Boolean) {
        for(i in 0 until 80) {
            if(fn())return
            SystemClock.sleep(200)
        }
        fail("Did not reach "+label)
    }
    private fun click(name:String) {
        waitFor(name) {
            var found=false
            scenario.onActivity { a->
                val button=views(a.window.decorView).filterIsInstance<Button>().firstOrNull { it.isShown && it.text.toString()==name }
                if(button!=null) { button.performClick();found=true }
            }
            found
        }
    }
    private fun browser(op:String):JSONObject {
        js("""window.result=null;fetch('/api/session').then(x=>x.json()).then(s=>fetch('/api/devices',{method:'POST',
            headers:{'Content-Type':'application/json','X-DoDiet-Session':s.nonce},body:JSON.stringify($op)})).then(x=>x.json()).then(x=>window.result=x);true""")
        waitFor("approved web response") { js("!!window.result")=="true" }
        return JSONObject(js("window.result"))
    }
    @Test fun syntheticDiary() {
        check(BuildConfig.DEBUG && BuildConfig.ORIGIN=="http://127.0.0.1:43981" &&
            c.packageName.endsWith(".sandbox") && android.os.Build.MODEL.contains("sdk_gphone"))
        val password=URL(BuildConfig.ORIGIN+"/test-secret").readText()
        require(Regex("[0-9a-f]{48}").matches(password))
        PrivateStore.change(c) { p->p.keys().asSequence().toList().forEach { p.remove(it) } }
        val clear=CountDownLatch(1)
        InstrumentationRegistry.getInstrumentation().runOnMainSync {
            android.webkit.CookieManager.getInstance().removeAllCookies { clear.countDown() }
        }
        check(clear.await(5,TimeUnit.SECONDS))
        scenario=ActivityScenario.launch(MainActivity::class.java)
        try {
            waitFor("sign-in form") { js("!!document.querySelector('input[name=password]')")=="true" }
            js("document.querySelector('input[name=password]').value='$password';document.querySelector('form').requestSubmit();true")
            waitFor("diary") { js("!!document.querySelector('[data-sources]')")=="true" }
            val devices=browser("{op:'list'}").getJSONArray("devices")
            for(i in 0 until devices.length()){
                val old=devices.getJSONObject(i)
                if(old.getString("state")=="live") browser(obj("op" to "purge","id" to old.getString("id"),
                    "revision" to old.getInt("revision"),"confirm" to true).toString())
                browser(obj("op" to "revoke","id" to old.getString("id"),"revision" to
                    old.getInt("revision")+(if(old.getString("state")=="live") 1 else 0)).toString())
            }
            val code=browser("{op:'issue'}").getString("code")
            click("Device")
            scenario.onActivity { a->views(a.window.decorView).filterIsInstance<EditText>().first { it.isShown }.setText(code) }
            click("Pair phone")
            waitFor("confirmation") { PrivateStore.read(c).has("challenge") }
            val pair=PrivateStore.read(c)
            click("Diary")
            assertTrue(browser(obj("op" to "approve","id" to pair.getString("id"),"challenge" to pair.getString("challenge"),
                "revision" to 1).toString()).getBoolean("confirmed"))
            click("Device")
            click("Check approval")
            click("Back to device")
            val status=DiaryApi(pair).call("status")
            val selected=status.getJSONObject("settings")
            assertEquals(0,selected.getJSONArray("read").length())
            assertEquals(0,selected.getJSONArray("write").length())
            selected.put("read",JSONArray(listOf("weight"))).put("write",JSONArray(listOf("water")))
            val api=DiaryApi(PrivateStore.read(c))
            val response=api.call("configure","settings" to selected)
            PrivateStore.change(c) { it.put("revision",response.getInt("revision")).put("settings",selected) }
            val controller=FakePermissionController(false)
            val hc=FakeHealthConnectClient(packageName="org.test.scale",permissionController=controller)
            // alpha03 advances its synthetic token by a full page even on an empty response.
            hc.pageSizeGetChanges=1
            val date=LocalDate.now()
            val t=Instant.now().minusSeconds(5)
            val sample=WeightRecord(t,ZoneId.systemDefault().rules.getOffset(t),Mass.kilograms(67.5),Metadata.manualEntry())
            fun sync(manual:Boolean) = runBlocking {
                val p=PrivateStore.read(c)
                val current=DiaryApi(p)
                current.call("start")
                val failed=HealthSync(c,hc,current,p,date).run(manual,false)
                current.call("finish","partial" to failed.isNotEmpty())
                failed
            }
            assertEquals(2,sync(true).size)
            controller.grantPermission(HealthRecords.permission("weight",false))
            controller.grantPermission(HealthRecords.permission("water",true))
            val ref=runBlocking { hc.insertRecords(listOf(sample)).recordIdsList.single() }
            hc.setPackageName(c.packageName)
            assertEquals(emptyList<String>(),sync(true))
            assertTrue(PrivateStore.read(c).has("cursor-weight"))
            assertEquals(emptyList<String>(),sync(false))
            val water=runBlocking { hc.readRecords(ReadRecordsRequest(HydrationRecord::class,
                TimeRangeFilter.between(date.minusDays(2).atStartOfDay(),date.plusDays(1).atStartOfDay()))) }.records
            assertEquals(1,water.size)
            assertEquals(.65,water.single().volume.inLiters,.0001)
            click("Diary")
            fun verify(count:Int) {
                js("""window.received=null;fetch('/api/session').then(x=>x.json()).then(s=>fetch('/api/measurements?day=$date',
                    {headers:{'X-DoDiet-Session':s.nonce}})).then(x=>x.json()).then(x=>window.received=x.sensors?.weight?.rows.length??0);true""")
                waitFor("reading count $count") { js("window.received")=="$count" }
            }
            verify(1)
            hc.setPackageName("org.test.scale")
            runBlocking { hc.deleteRecords(WeightRecord::class,listOf(ref),emptyList()) }
            val removed=runBlocking { hc.readRecords(ReadRecordsRequest(WeightRecord::class,
                TimeRangeFilter.between(date.minusDays(2).atStartOfDay(),date.plusDays(1).atStartOfDay()))) }.records
            assertEquals(0,removed.size)
            controller.revokePermission(HealthRecords.permission("weight",false))
            assertEquals(1,sync(true).size)
            verify(1)
            controller.grantPermission(HealthRecords.permission("weight",false))
            assertEquals(emptyList<String>(),sync(false))
            verify(0)
            val current=PrivateStore.read(c)
            val revoke=obj("op" to "revoke","id" to pair.getString("id"),"revision" to current.getInt("revision"))
            assertTrue(browser(revoke.toString()).getBoolean("revoked"))
            assertThrows(Denied::class.java) { DiaryApi(current).call("status") }
            PrivateStore.change(c) { p->p.keys().asSequence().toList().forEach { p.remove(it) } }
            click("Device")
            waitFor("discreet card") { Home.detail(0,null).contains("privately") }
        } finally { scenario.close() }
    }
}
