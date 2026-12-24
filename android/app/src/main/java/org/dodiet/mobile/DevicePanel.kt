package org.dodiet.mobile

import android.Manifest
import android.app.*
import android.content.*
import android.content.res.Configuration
import android.graphics.Color
import android.hardware.biometrics.BiometricManager
import android.net.Uri
import android.os.*
import android.text.*
import android.view.*
import android.widget.*
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.health.connect.client.*
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.withLock
import org.json.*
import java.text.DateFormat
import java.util.Date

class DevicePanel(private val a: MainActivity) {
    private val body=LinearLayout(a).apply { orientation=LinearLayout.VERTICAL; setPadding(a.dp(20),a.dp(16),a.dp(20),a.dp(40)) }
    val view=ScrollView(a).apply { addView(body);visibility=View.GONE }
    private var busy=false
    private var pending: JSONObject?=null
    private val permission=a.registerForActivityResult(PermissionController.createRequestPermissionResultContract()) { finishAccess() }
    private val notify=a.registerForActivityResult(RequestPermission()) { run("Checking access") { checkStatus() } }
    private fun finishAccess() {
        if(Build.VERSION.SDK_INT>=33 && pending?.optBoolean("alerts")==true) notify.launch(Manifest.permission.POST_NOTIFICATIONS)
        else run("Checking access") { checkStatus() }
        pending=null
    }
    private fun note(s:String,heading:Boolean=false) {
        body.addView(TextView(a).apply {
            text=s;textSize=if(heading) 21f else 15f
            setLineSpacing(a.dp(2).toFloat(),1f)
            if(heading) {
                setTypeface(typeface,android.graphics.Typeface.BOLD)
                setTextColor(Color.parseColor(if((resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK)==Configuration.UI_MODE_NIGHT_YES) "#88E3D0" else "#086656"))
            }
            setPadding(0,a.dp(if(heading) 18 else 5),0,a.dp(7))
        })
    }
    private fun action(s:String,fn:()->Unit) {
        body.addView(Button(a).apply { isAllCaps=false;text=s;setOnClickListener { if(!busy)fn() } },-1,-2)
    }
    private fun toggle(s:String,on:Boolean) = CheckBox(a).apply {
        text=s;isChecked=on;minHeight=a.dp(48);body.addView(this,-1,-2)
    }
    private fun field(hintText:String,value:String="")=EditText(a).apply {
        hint=hintText;setText(value);inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        importantForAutofill=View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        imeOptions=android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
        isSingleLine=true;minHeight=a.dp(48);body.addView(this,-1,-2)
    }
    private fun confirm(title:String,message:String,ok:String,fn:()->Unit) {
        AlertDialog.Builder(a).setTitle(title).setMessage(message).setNegativeButton("Cancel",null)
            .setPositiveButton(ok) { _,_->fn() }.show().window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }
    private fun run(msg:String,block:suspend ()->Unit) {
        if(busy)return
        busy=true
        body.removeAllViews()
        note(msg+"…",true)
        a.lifecycleScope.launch {
            try { block() }
            catch(e:CancellationException) { throw e }
            catch(e:Exception) {
                if(e is Denied) Home.hide(a)
                show(when {
                    e is Denied && e.status==404 -> "Diary available. This server needs DoDiet 1.0 before pairing."
                    e is Denied && e.status==409 -> "Settings changed or another device handles a selected type. Check Connected devices."
                    e is Denied -> "Sign in to the paired account and check the code, approval and access."
                    e is java.io.IOException -> "Could not connect. Check the network, then try again."
                    else -> "Could not finish. Check device permissions, your selections and unlock settings."
                })
            } finally { busy=false }
        }
    }
    private suspend fun <T> safe(block:suspend (JSONObject,DiaryApi)->T):T=withContext(Dispatchers.IO) {
        Updates.mutex.withLock {
            val p=PrivateStore.read(a)
            block(p,DiaryApi(p))
        }
    }
    private suspend fun checkStatus() {
        val reply=safe { p,api->
            val r=api.call("status")
            if(r.optBoolean("paired")) {
                PrivateStore.change(a) { v->
                    if(v.optInt("revision")!=r.getInt("revision")) {
                        v.remove("settings")
                        v.remove("snapshot")
                        v.put("revision",r.getInt("revision"))
                    }
                    v.remove("challenge")
                }
            }
            r
        }
        if(reply.optBoolean("paired")) {
            val granted=withContext(Dispatchers.IO) {
                runCatching { Access.client(a)?.permissionController?.getGrantedPermissions().orEmpty() }.getOrDefault(emptySet())
            }
            configure(reply,granted)
        } else show("Waiting for approval")
    }
    private fun pair(code:String) {
        if(!Regex("[0-9A-F]{12}").matches(code)) { a.notice("Use the 12 characters from Connected devices");return }
        run("Requesting approval") {
            safe { p,api->
                check(!p.has("id"))
                val token=PrivateStore.token()
                val r=api.call("begin","name" to "Android","code" to code,"token" to token)
                PrivateStore.change(a) { it.put("id",r.getString("id")).put("token",token).put("challenge",r.getString("challenge")) }
            }
            show()
        }
    }
    private fun disconnect(local:Boolean=false) {
        confirm(if(local)"Forget locally?" else "Unlink this phone?",
            if(local)"Stops this phone only. Revoke the old entry under Connected devices when online."
            else "Existing copies remain. To delete imports, first clear them in Connected devices.","Continue") {
            run("Disconnecting") {
                withContext(Dispatchers.IO) {
                    Updates.mutex.withLock {
                        if(!local) DiaryApi(PrivateStore.read(a)).call("unlink")
                        PrivateStore.change(a) { v->v.keys().asSequence().toList().filter { it !in listOf("lock","member") }.forEach { v.remove(it) } }
                        Updates.schedule(a,JSONObject())
                        Home.hide(a)
                    }
                }
                show("Phone disconnected")
            }
        }
    }
    private fun sync() {
        run("Syncing selected data") {
            val result=withContext(Dispatchers.IO) {
                try { Updates.refresh(a,"manual") }
                catch(e:java.io.IOException) {
                    Updates.retry(a,PrivateStore.read(a))
                    return@withContext "Offline · retry scheduled. Reopen for foreground permissions."
                }
            }
            show(result)
        }
    }
    fun show(message:String="") {
        view.visibility=View.VISIBLE
        view.scrollTo(0,0)
        body.removeAllViews()
        val p=PrivateStore.read(a)
        note("This phone",true)
        if(message.isNotBlank()) note(message)
        if(!p.has("id")) {
            note("Sign in to your own diary. Generate a five-minute code in Account → Connected devices. Return here to enter it.")
            action("Open Connected devices") { a.diary("devices") }
            val code=field("Pairing code")
            action("Pair phone") { pair(code.text.toString().replace(" ","").replace("-","").uppercase()) }
        } else {
            if(p.has("challenge")) {
                note("Confirmation   "+p.getString("challenge"),true)
                note("In the diary, check for requests. Enter this number and approve only your phone.")
                action("Open Connected devices") { a.diary("devices") }
            }
            if(p.has("settings")) {
                action("Sync now") { sync() }
                if(p.has("syncAt")) note(DateFormat.getDateTimeInstance().format(Date(p.getLong("syncAt")))+" · "+p.optString("last"))
            }
            action(if(p.has("challenge"))"Check approval" else "Sync settings & history") { run("Checking connection") { checkStatus() } }
            action("Manage in diary") { a.diary("devices") }
            action("Unlink") { disconnect() }
            action("Forget locally") { disconnect(true) }
        }
        note("Health Connect",true)
        val h=Access.client(a)
        val status=Access.status(a)
        note(when {
            h!=null -> "Provider available · permissions are optional. Background reading "+(if(Access.available(h,HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_IN_BACKGROUND)) "supported" else "unavailable")+
                " · extended history "+(if(Access.available(h,HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_HISTORY)) "supported" else "unavailable")
            status==HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "An install or update is required. Check Google Play or system updates."
            else -> "Not available on this Android profile. You can still use the diary and reminders."
        })
        if(h!=null) action("Review Android permissions") {
            runCatching { a.startActivity(Intent(HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS)) }
                .onFailure { a.notice("Open Settings and search for Health Connect") }
        } else if(status==HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED) action("View on Google Play") {
            runCatching { a.startActivity(Intent(Intent.ACTION_VIEW,Uri.parse("market://details?id=com.google.android.apps.healthdata")).setPackage("com.android.vending")) }
                .onFailure { a.notice("Check Android system updates") }
        }
        note("App privacy",true)
        val locked=p.optBoolean("lock")
        val available=Build.VERSION.SDK_INT>=29 && a.getSystemService(BiometricManager::class.java).canAuthenticate()==BiometricManager.BIOMETRIC_SUCCESS
        if(locked || available) {
            val lock=toggle("Require biometrics on return",locked)
            lock.setOnCheckedChangeListener { _,v->
                PrivateStore.change(a) { it.put("lock",v) }
                Home.hide(a)
            }
            note("Use only on a phone with your own biometrics. Locking also hides widget values. If biometric enrollment is lost you may need to reinstall, losing unsynced offline entries.")
        } else note("App lock needs an enrolled biometric on Android 10 or newer.")
        action("How data is used") { a.startActivity(Intent(a,PrivacyActivity::class.java)) }
        note("DoDiet "+BuildConfig.VERSION_NAME+"   ·   Android "+Build.VERSION.RELEASE)
    }
    private fun configure(r:JSONObject,grants:Set<String>) {
        body.removeAllViews()
        view.scrollTo(0,0)
        val s=r.getJSONObject("settings")
        val p=PrivateStore.read(a)
        note("Sync settings",true)
        note("Your first health selection links this Android profile to one member, even after unlinking. Use separate Android profiles for other family members. A checkmark selects a type. Android also needs to grant access.")
        fun choices(heading:String,list:List<String>,write:Boolean): Map<String,CheckBox> {
            note(heading,true)
            return list.associateWith { key->
                val label=HealthRecords.labels.getValue(key)
                toggle(label+if(HealthRecords.permission(key,write) in grants)"  ·  granted" else "",key in s.strings(if(write)"write" else "read"))
            }
        }
        val reads=choices("Phone → diary",HealthRecords.imports,false)
        note("Source app package · optional. Leave blank for all sources. Use the package name from an imported reading to filter.")
        val source=field("All sources",s.optString("source"))
        val writes=choices("Diary → Health Connect",HealthRecords.exports,true)
        note("Only manual entries. Date-only values use noon. Other apps with Health Connect access may read them. Sync now checks this range both ways. Automatic exports check today and yesterday.")
        val ranges=listOf(7,30,90,365)
        val range=Spinner(a).apply {
            adapter=ArrayAdapter(a,android.R.layout.simple_spinner_dropdown_item,ranges.map { "Last $it days" })
            setSelection(ranges.indexOf(s.optInt("days")))
            body.addView(this,-1,a.dp(56))
        }
        note("Longer imports require history access. Changes outside this range stay as recorded.")
        note("Automation",true)
        val onOpen=toggle("Sync when opening",p.optBoolean("onOpen"))
        val periodic=toggle("Periodic sync · roughly hourly",p.optBoolean("periodic"))
        val widgets=toggle("Show numbers on home widgets",s.optBoolean("widgets"))
        val alerts=toggle("Send private reminders",s.optBoolean("alerts"))
        note("Add widgets from your launcher. Set reminder times and quiet hours in the diary. Android checks online about every 15 minutes and may delay work. Background reads need separate permission. Keep your diary signed in.")
        action("Set reminder times") { a.diary("reminders") }
        action("Review selections") {
            val read=reads.filterValues { it.isChecked }.keys
            val write=writes.filterValues { it.isChecked }.keys
            val days=ranges[range.selectedItemPosition]
            val src=source.text.toString().trim()
            if(src.isNotEmpty() && !Regex("[A-Za-z0-9_.]{1,160}").matches(src)) {a.notice("Check the source package");return@action}
            val proposed=obj("read" to JSONArray(read.toList()),"write" to JSONArray(write.toList()),"days" to days,
                "source" to src,"alerts" to alerts.isChecked,"widgets" to widgets.isChecked)
            fun names(keys:Set<String>)=keys.joinToString { HealthRecords.labels.getValue(it) }.ifEmpty { "None" }
            val msg="Last $days days · "+src.ifEmpty { "all sources" }+
                "\n\nTo your private DoDiet server and its encrypted backups, including times and source apps\n"+names(read)+
                "\n\nTo this phone’s Health Connect\n"+names(write)+
                "\n\nAutomation · "+listOfNotNull("on open".takeIf { onOpen.isChecked },"periodic".takeIf { periodic.isChecked },
                    "visible widget data".takeIf { widgets.isChecked },"notifications".takeIf { alerts.isChecked }).joinToString().ifEmpty { "off" }+
                "\n\nDisabling stops future sync. Earlier copies remain."
            confirm("Confirm private sync",msg,"Allow selected") {
                val health=read.isNotEmpty() || write.isNotEmpty()
                val member=r.getString("member")
                val on=onOpen.isChecked
                val periodicSync=periodic.isChecked
                if(health && p.has("member") && p.optString("member")!=member) {
                    a.notice("Health Connect belongs to a different paired member. Use a separate Android profile.")
                    return@confirm
                }
                run("Saving settings") {
                    safe { local,api->
                        check(local.optInt("revision")==r.getInt("revision") && local.getString("id")==p.getString("id"))
                        val result=api.call("configure","settings" to proposed)
                        PrivateStore.change(a) { v->
                            v.put("revision",result.getInt("revision")).put("settings",proposed)
                                .put("onOpen",on).put("periodic",periodicSync)
                            if(health) v.put("member",member)
                            HealthRecords.imports.forEach { v.remove("cursor-$it") }
                            v.remove("syncAt")
                        }
                    }
                    Home.hide(a)
                    Updates.schedule(a,PrivateStore.read(a))
                    pending=proposed
                    val h=Access.client(a)
                    val needed=Access.request(proposed,h,periodic.isChecked)-grants
                    show("Settings saved. Use Sync now for the full range.")
                    if(needed.isNotEmpty() && h!=null) permission.launch(needed) else finishAccess()
                }
            }
        }
        action("Back to device") { show() }
        note("Connection history",true)
        val history=r.getJSONArray("history")
        for(i in history.length()-1 downTo 0) {
            val item=history.getJSONObject(i)
            note(DateFormat.getDateTimeInstance().format(Date(item.getLong("at")))+" · "+item.getString("action"))
        }
    }
}
