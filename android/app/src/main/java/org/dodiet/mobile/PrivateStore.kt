package org.dodiet.mobile

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties.*
import android.util.Base64
import org.json.JSONObject
import java.security.KeyStore
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

object PrivateStore {
    private const val alias = "diary-pairing-1"
    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        return store.getKey(alias,null) as? SecretKey ?:
            KeyGenerator.getInstance(KEY_ALGORITHM_AES,"AndroidKeyStore").apply {
                init(KeyGenParameterSpec.Builder(alias,PURPOSE_ENCRYPT or PURPOSE_DECRYPT)
                    .setBlockModes(BLOCK_MODE_GCM).setEncryptionPaddings(ENCRYPTION_PADDING_NONE)
                    .setKeySize(256).build())
            }.generateKey()
    }
    private fun prefs(c: Context) = c.getSharedPreferences("pair", Context.MODE_PRIVATE)
    @Synchronized fun read(c: Context): JSONObject {
        val bytes = Base64.decode(prefs(c).getString("data",null) ?: return JSONObject(),Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE,key(),GCMParameterSpec(128,bytes,0,12))
        return JSONObject(String(cipher.doFinal(bytes,12,bytes.size-12),Charsets.UTF_8))
    }
    @Synchronized fun change(c: Context, edit: (JSONObject)->Unit) {
        val data = read(c)
        edit(data)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE,key())
        check(cipher.iv.size == 12)
        val bytes = cipher.iv + cipher.doFinal(data.toString().toByteArray())
        check(prefs(c).edit().putString("data",Base64.encodeToString(bytes,Base64.NO_WRAP)).commit())
    }
    fun token() = ByteArray(32).apply { SecureRandom().nextBytes(this) }.joinToString("") { "%02x".format(it) }
}
fun JSONObject.strings(k: String): List<String> {
    val a = optJSONArray(k) ?: return emptyList()
    return List(a.length()) { a.getString(it) }
}
fun obj(vararg fields: Pair<String,Any?>) = JSONObject().apply { fields.forEach { (k,v)->put(k,v) } }
