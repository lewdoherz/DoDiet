package org.dodiet.mobile

import android.Manifest
import android.app.*
import android.content.*
import android.content.pm.PackageManager
import android.graphics.Color
import android.hardware.biometrics.BiometricPrompt
import android.net.Uri
import android.os.*
import android.print.PrintManager
import android.view.*
import android.webkit.*
import android.widget.*
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.activity.result.contract.ActivityResultContracts.*
import androidx.core.view.*
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.*
import java.io.ByteArrayInputStream
import java.net.URI

class MainActivity: ComponentActivity() {
    private lateinit var root: FrameLayout
    private lateinit var screen: LinearLayout
    private lateinit var web: WebView
    private lateinit var panel: DevicePanel
    private lateinit var gate: Button
    private var loaded = false
    override fun dump(prefix: String, fd: java.io.FileDescriptor?, writer: java.io.PrintWriter, args: Array<out String>?) {
        val client=Access.client(this)
        writer.println("DoDiet diagnostics · provider="+(client!=null)+" · shell="+loaded+
            " · background="+Access.available(client,androidx.health.connect.client.HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_IN_BACKGROUND)+
            " · history="+Access.available(client,androidx.health.connect.client.HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_HISTORY))
    }
    private var ready = false
    private var started = false
    private var shielded = true
    private var quick: String? = null
    private var cameraRequest: PermissionRequest? = null
    private var chooser: ValueCallback<Array<Uri>>? = null
    private var save: Pair<String,DiaryApi>? = null
    private var challenge: CancellationSignal? = null
    private val chooseFile = registerForActivityResult(OpenDocument()) { uri ->
        val valid = uri?.takeIf { it.scheme=="content" && trusted(web.url) }
        chooser?.onReceiveValue(valid?.let { arrayOf(it) })
        chooser=null
    }
    private val camera = registerForActivityResult(RequestPermission()) { ok ->
        cameraRequest?.let { if(ok && trusted(web.url) && !shielded) it.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) else it.deny() }
        cameraRequest=null
    }
    private val destination=registerForActivityResult(CreateDocument("application/octet-stream")) { uri ->
        val job=save
        save=null
        if(uri!=null && job!=null && uri.scheme=="content") lifecycleScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    job.second.checkSession()
                    checkNotNull(contentResolver.openOutputStream(uri)).use { job.second.export(job.first,it) }
                }
                notice("File saved")
            } catch(_:Exception) { notice("Could not export. Check sign-in and storage.") }
        }
    }
    fun notice(s: String) = Toast.makeText(this,s,Toast.LENGTH_LONG).show()
    fun dp(n: Int) = (n*resources.displayMetrics.density).toInt()
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        if(!BuildConfig.DEBUG) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        WindowCompat.setDecorFitsSystemWindows(window,false)
        root=FrameLayout(this)
        ViewCompat.setOnApplyWindowInsetsListener(root) { v,ins ->
            val b=ins.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime() or WindowInsetsCompat.Type.displayCutout())
            v.setPadding(b.left,b.top,b.right,b.bottom)
            WindowInsetsCompat.CONSUMED
        }
        screen=LinearLayout(this).apply { orientation=LinearLayout.VERTICAL;visibility=View.INVISIBLE }
        root.addView(screen)
        gate=Button(this).apply {
            text="Unlock DoDiet"
            setOnClickListener { unlock() }
        }
        root.addView(gate,FrameLayout.LayoutParams(-2,-2,Gravity.CENTER))
        setContentView(root)
        panel=DevicePanel(this)
        quick=intent.getStringExtra("quick")
        onBackPressedDispatcher.addCallback(this) {
            when {
                shielded -> finish()
                panel.view.isVisible -> diary()
                web.canGoBack() -> web.goBack()
                else -> moveTaskToBack(true)
            }
        }
    }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        quick=intent.getStringExtra("quick")
        if(!shielded && quick!=null) route()
    }
    private fun route() {
        val action=quick
        quick=null
        if(action in listOf("food","water","weight","fast","barcode","diary")) diary(action!!)
    }
    override fun onStart() {
        super.onStart()
        started=true
        if(shielded) {
            if(runCatching { PrivateStore.read(this).optBoolean("lock") }.getOrDefault(true)) unlock() else enter()
        } else {
            route()
            update()
        }
    }
    override fun onStop() {
        started=false
        if(runCatching { PrivateStore.read(this).optBoolean("lock") }.getOrDefault(true)) {
            challenge?.cancel()
            shielded=true
            gate.isVisible=true
            screen.visibility=View.INVISIBLE
            if(ready) web.onPause()
        }
        super.onStop()
    }
    private fun unlock() {
        if(challenge!=null) return
        val signal=CancellationSignal()
        challenge=signal
        BiometricPrompt.Builder(this).setTitle("Unlock DoDiet").setNegativeButton("Cancel",mainExecutor) { _,_->challenge=null }
            .build().authenticate(signal,mainExecutor,object: BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    challenge=null
                    if(started) enter()
                }
                override fun onAuthenticationError(code:Int,msg:CharSequence) { challenge=null }
            })
    }
    private fun enter() {
        shielded=false
        gate.isVisible=false
        screen.isVisible=true
        if(!ready) {
            val nav=LinearLayout(this)
            fun item(label:String,fn:()->Unit) {
                nav.addView(Button(this,null,android.R.attr.borderlessButtonStyle).apply {
                    isAllCaps=false;text=label;textSize=14f;setOnClickListener { fn() }
                },LinearLayout.LayoutParams(0,dp(48),1f))
            }
            item("Diary") { diary() }
            item("Offline") { diary("offline") }
            item("Device") {
                web.isVisible=false
                panel.show()
            }
            screen.addView(nav)
            web=browser()
            screen.addView(web,LinearLayout.LayoutParams(-1,0,1f))
            screen.addView(panel.view,LinearLayout.LayoutParams(-1,0,1f))
            ready=true
            if(quick !in listOf("diary","food","water","weight","barcode","fast")) diary("diary")
        }
        web.onResume()
        route()
        update()
    }
    private fun update() {
        lifecycleScope.launch(Dispatchers.IO) {
            try {
                val p=PrivateStore.read(applicationContext)
                val s=p.optJSONObject("settings") ?: return@launch
                if(p.optBoolean("onOpen") || s.optBoolean("widgets") || s.optBoolean("alerts")) Updates.refresh(applicationContext,"open")
            } catch(_: Exception) { Home.hide(applicationContext) }
        }
    }
    fun diary(page:String="") {
        panel.view.isVisible=false
        web.isVisible=true
        if(page.isNotEmpty() || web.url==null || web.url?.contains("/offline.html")==true) {
            val path=when(page) {
                "offline" -> "/offline.html"
                "","diary" -> "/"
                else -> "/#quick-$page"
            }
            web.loadUrl(BuildConfig.ORIGIN+path)
        }
    }
    private fun nativeLink(path:String,url:Uri) {
        if(shielded || !trusted(web.url)) return
        if(path=="/android-print") {
            getSystemService(PrintManager::class.java).print("DoDiet report",web.createPrintDocumentAdapter("DoDiet report"),null)
        } else if(path=="/api/export" && url.encodedQuery!=null) {
            lifecycleScope.launch {
                try {
                    val api=withContext(Dispatchers.IO) { DiaryApi(org.json.JSONObject()) }
                    save=Pair("/api/export?"+url.encodedQuery,api)
                    destination.launch(if(url.getQueryParameter("format")=="csv") "DoDiet.csv" else "DoDiet.json")
                } catch(_:Exception) { notice("Sign in to export") }
            }
        }
    }
    @android.annotation.SuppressLint("SetJavaScriptEnabled")
    private fun browser() = WebView(this).apply {
        settings.apply {
            javaScriptEnabled=true
            domStorageEnabled=true
            allowFileAccess=false
            allowContentAccess=false
            mixedContentMode=WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setGeolocationEnabled(false)
            userAgentString +=" DoDietAndroid/1"
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(this,false)
        webViewClient=object:WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView,r:WebResourceRequest):Boolean {
                if(!trusted(r.url.toString()) || !r.isForMainFrame) return true
                val path=r.url.path.orEmpty()
                if(path in listOf("/android-print","/api/export")) {
                    nativeLink(path,r.url)
                    return true
                }
                return path !in listOf("/","/offline.html","/index.html")
            }
            override fun shouldInterceptRequest(view:WebView,r:WebResourceRequest):WebResourceResponse? {
                if(!trusted(r.url.toString())) return WebResourceResponse("text/plain","utf-8",ByteArrayInputStream(byteArrayOf()))
                if(r.url.path in listOf("/api/logout","/api/login","/api/password")) {
                    view.post { Home.hide(applicationContext) }
                }
                return null
            }
            override fun onPageFinished(view: WebView,url:String) {
                if(trusted(url)) {
                    CookieManager.getInstance().flush()
                    if(Uri.parse(url).path=="/") view.evaluateJavascript("document.title==='DoDiet' && !!document.querySelector('#app')") { loaded=it=="true" }
                }
            }
            override fun onReceivedError(view: WebView,r:WebResourceRequest,e:WebResourceError) {
                if(r.isForMainFrame && r.url.path=="/") this@MainActivity.diary("offline")
            }
        }
        webChromeClient=object:WebChromeClient() {
            override fun onPermissionRequest(request:PermissionRequest) {
                if(shielded || !trusted(request.origin.toString()) || !trusted(url) ||
                    request.resources.toList()!=listOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE) || cameraRequest!=null) {
                    request.deny()
                    return
                }
                cameraRequest=request
                camera.launch(Manifest.permission.CAMERA)
            }
            override fun onPermissionRequestCanceled(request:PermissionRequest) { if(cameraRequest==request) cameraRequest=null }
            override fun onShowFileChooser(view:WebView,value:ValueCallback<Array<Uri>>,params:FileChooserParams):Boolean {
                if(shielded || !trusted(view.url)) return false
                chooser?.onReceiveValue(null)
                chooser=value
                val photo=params.acceptTypes.any { it.startsWith("image/") }
                chooseFile.launch(if(photo) arrayOf("image/*") else arrayOf("text/*","application/csv","application/vnd.ms-excel"))
                return true
            }
        }
    }
    override fun onDestroy() {
        if(ready) {
            chooser?.onReceiveValue(null)
            screen.removeView(web)
            web.destroy()
        }
        super.onDestroy()
    }
    companion object {
        fun trusted(url: String?): Boolean = runCatching {
            val u=URI(url!!)
            val base=URI(BuildConfig.ORIGIN)
            u.scheme==base.scheme && u.rawAuthority==base.rawAuthority && u.host==base.host && u.userInfo==null
        }.getOrDefault(false)
    }
}
