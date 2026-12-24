package org.dodiet.mobile

import android.webkit.CookieManager
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.io.IOException
import java.io.OutputStream

class Denied(val status: Int): Exception()
class DiaryApi(private val pair: JSONObject) {
    private val cookie = currentCookie().ifEmpty { throw Denied(401) }
    private var nonce = ""
    init {
        val session = request("/api/session")
        if (!session.optBoolean("signedIn")) throw Denied(401)
        nonce = session.getString("nonce")
    }
    fun checkSession() { if (cookie != currentCookie()) throw Denied(401) }
    private fun request(path: String, body: JSONObject? = null, output: OutputStream? = null): JSONObject {
        checkSession()
        val con = URL(BuildConfig.ORIGIN+path).openConnection() as HttpURLConnection
        try {
            con.instanceFollowRedirects = false
            con.useCaches = false
            con.connectTimeout = 12000
            con.readTimeout = 25000
            con.setRequestProperty("Cookie",cookie)
            con.setRequestProperty("X-DoDiet-Session",nonce)
            if (body != null) {
                con.doOutput = true
                con.requestMethod = "POST"
                con.setRequestProperty("Content-Type","application/json")
                con.setRequestProperty("Origin",BuildConfig.ORIGIN)
                val payload = body.toString().toByteArray()
                require(payload.size <= 524288)
                con.setFixedLengthStreamingMode(payload.size)
                con.outputStream.use { it.write(payload) }
            }
            if (con.responseCode >= 500 || con.responseCode == 429) throw IOException()
            if (con.responseCode != 200) throw Denied(con.responseCode)
            checkSession()
            con.inputStream.use {
                if (output == null) return JSONObject(it.bufferedReader().readText())
                it.copyTo(output)
                return JSONObject()
            }
        } finally { con.disconnect() }
    }
    fun export(path: String, stream: OutputStream) {
        require(path.startsWith("/api/export?"))
        request(path,output=stream)
    }
    private var generation = 0
    fun call(op: String, vararg fields: Pair<String,Any?>): JSONObject {
        val body = obj("op" to op,"generation" to generation)
        for (k in listOf("id","token","revision")) if(pair.has(k)) body.put(k,pair.get(k))
        for ((key,value) in fields) body.put(key,value)
        val response = request("/api/native",body)
        if (op == "start") generation = response.getInt("generation")
        return response
    }
    companion object {
        fun currentCookie(): String = CookieManager.getInstance().getCookie(BuildConfig.ORIGIN).orEmpty()
    }
}
