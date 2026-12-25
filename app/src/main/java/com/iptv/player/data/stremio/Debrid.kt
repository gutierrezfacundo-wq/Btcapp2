package com.iptv.player.data.stremio

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull
import okhttp3.FormBody
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import java.util.concurrent.TimeUnit
import kotlin.coroutines.coroutineContext

/**
 * TorBox y Real-Debrid (misma lógica que la app de la TV, webos/src/data/debrid.ts):
 * reciben un torrent (magnet), lo bajan en SUS servidores y devuelven un
 * enlace HTTPS directo al archivo. El teléfono no hace P2P.
 *
 * Sin dependencias de Android (se prueba en la JVM).
 */
enum class DebridKind(val label: String) { TORBOX("TorBox"), REALDEBRID("Real-Debrid") }

data class DebridCreds(
    val kind: DebridKind,
    /** TorBox: clave de API. Real-Debrid: token de acceso. */
    val token: String,
    /** Real-Debrid vinculado con código: para renovar el token cuando vence. */
    val refreshToken: String? = null,
    val clientId: String? = null,
    val clientSecret: String? = null,
)

data class AccountInfo(val name: String, val premium: Boolean, val until: String?)

data class RdDeviceCode(val deviceCode: String, val userCode: String, val verificationUrl: String, val interval: Int, val expiresIn: Int)

class DebridException(msg: String) : Exception(msg)

class Debrid(
    http: OkHttpClient,
    /** Direcciones de los servicios (se cambian solo para pruebas). */
    private val torboxBase: String = "https://api.torbox.app",
    private val rdBase: String = "https://api.real-debrid.com",
    /** Se llama cuando Real-Debrid renueva el token, para guardarlo. */
    private val onCreds: (DebridCreds) -> Unit = {},
) {
    private val http = http.newBuilder().callTimeout(25, TimeUnit.SECONDS).build()
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    private data class Res(val code: Int, val body: JsonElement)

    private suspend fun call(url: String, auth: String? = null, body: RequestBody? = null): Res = withContext(Dispatchers.IO) {
        val req = Request.Builder().url(url).apply {
            if (auth != null) header("Authorization", "Bearer $auth")
            if (body != null) post(body)
        }.build()
        try {
            http.newCall(req).execute().use { r ->
                val text = r.body?.string().orEmpty()
                Res(r.code, runCatching { json.parseToJsonElement(text) }.getOrDefault(JsonPrimitive(text)))
            }
        } catch (e: java.io.IOException) {
            throw DebridException("No se pudo conectar con el servicio.")
        }
    }

    private fun JsonElement?.o(): JsonObject? = this as? JsonObject
    private fun JsonElement?.s(): String? = (this as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull
    private fun JsonElement?.b(): Boolean? = (this as? JsonPrimitive)?.booleanOrNull
    private fun JsonElement?.n(): Double? = (this as? JsonPrimitive)?.doubleOrNull
    private fun JsonElement?.l(): Long? = (this as? JsonPrimitive)?.longOrNull ?: (this as? JsonPrimitive)?.doubleOrNull?.toLong()

    // ===================== Cuenta =====================

    suspend fun accountInfo(c: DebridCreds): AccountInfo = when (c.kind) {
        DebridKind.TORBOX -> {
            val r = call("$torboxBase/v1/api/user/me", c.token)
            if (r.code == 401 || r.code == 403 || r.body.o()?.get("success").b() != true) {
                throw DebridException("TorBox no aceptó la clave. Revisala en torbox.app/settings.")
            }
            val d = r.body.o()?.get("data").o()
            AccountInfo(d?.get("email").s() ?: "Cuenta TorBox", (d?.get("plan").n() ?: 0.0) > 0, d?.get("premium_expires_at").s())
        }
        DebridKind.REALDEBRID -> {
            val d = rd(c, "/user").o()
            AccountInfo(d?.get("username").s() ?: "Cuenta Real-Debrid", d?.get("type").s() == "premium", d?.get("expiration").s())
        }
    }

    // ===================== Real-Debrid =====================

    private var rdCreds: DebridCreds? = null

    private suspend fun rdRefresh(c: DebridCreds): DebridCreds {
        if (c.refreshToken == null || c.clientId == null || c.clientSecret == null) {
            throw DebridException("Real-Debrid venció el acceso: volvé a vincular la cuenta.")
        }
        val r = call("$rdBase/oauth/v2/token", body = FormBody.Builder()
            .add("client_id", c.clientId).add("client_secret", c.clientSecret)
            .add("code", c.refreshToken).add("grant_type", "http://oauth.net/grant_type/device/1.0").build())
        val tok = r.body.o()?.get("access_token").s() ?: throw DebridException("Real-Debrid venció el acceso: volvé a vincular la cuenta.")
        return c.copy(token = tok, refreshToken = r.body.o()?.get("refresh_token").s() ?: c.refreshToken)
    }

    /** Llamada autenticada a Real-Debrid; si el token venció, lo renueva una vez. */
    private suspend fun rd(c0: DebridCreds, path: String, body: RequestBody? = null): JsonElement {
        var c = rdCreds?.takeIf { it.kind == c0.kind && it.refreshToken == c0.refreshToken } ?: c0
        for (attempt in 0..1) {
            val r = call("$rdBase/rest/1.0$path", c.token, body)
            if (r.code == 401 && attempt == 0 && c.refreshToken != null) {
                c = rdRefresh(c); rdCreds = c; onCreds(c); continue
            }
            if (r.code == 401) throw DebridException("Real-Debrid no aceptó el acceso: volvé a vincular la cuenta.")
            if (r.code == 403) throw DebridException("Real-Debrid no permite esta acción (¿cuenta sin premium?).")
            if (r.code >= 400) throw DebridException("Real-Debrid: ${r.body.o()?.get("error").s() ?: "error ${r.code}"}")
            return r.body
        }
        throw DebridException("Real-Debrid no respondió.")
    }

    /** Paso 1 del vínculo con código: el código que se muestra en pantalla. */
    suspend fun rdDeviceStart(): RdDeviceCode {
        val b = call("$rdBase/oauth/v2/device/code?client_id=$RD_CLIENT_ID&new_credentials=yes").body.o()
            ?: throw DebridException("Real-Debrid no dio un código. Probá de nuevo.")
        val dc = b["device_code"].s()
        val uc = b["user_code"].s()
        if (dc == null || uc == null) throw DebridException("Real-Debrid no dio un código. Probá de nuevo.")
        return RdDeviceCode(dc, uc, b["verification_url"].s() ?: "https://real-debrid.com/device",
            maxOf(2, b["interval"].l()?.toInt() ?: 5), b["expires_in"].l()?.toInt() ?: 600)
    }

    /** Paso 2: esperar a que el usuario cargue el código en real-debrid.com/device. */
    suspend fun rdDeviceWait(code: RdDeviceCode): DebridCreds {
        val until = System.currentTimeMillis() + code.expiresIn * 1000L
        while (System.currentTimeMillis() < until) {
            delay(code.interval * 1000L)
            val b = call("$rdBase/oauth/v2/device/credentials?client_id=$RD_CLIENT_ID&code=${code.deviceCode}").body.o() ?: continue
            val id = b["client_id"].s() ?: continue
            val secret = b["client_secret"].s() ?: continue
            val t = call("$rdBase/oauth/v2/token", body = FormBody.Builder()
                .add("client_id", id).add("client_secret", secret)
                .add("code", code.deviceCode).add("grant_type", "http://oauth.net/grant_type/device/1.0").build()).body.o()
                ?: throw DebridException("Real-Debrid no terminó el vínculo. Probá de nuevo.")
            val tok = t["access_token"].s() ?: throw DebridException("Real-Debrid no terminó el vínculo. Probá de nuevo.")
            return DebridCreds(DebridKind.REALDEBRID, tok, t["refresh_token"].s(), id, secret)
        }
        throw DebridException("El código venció. Pedí uno nuevo.")
    }

    private suspend fun rdResolve(c: DebridCreds, magnet: String, fileName: String?, fileIdx: Int?, onProgress: (Double?) -> Unit): String {
        val id = rd(c, "/torrents/addMagnet", FormBody.Builder().add("magnet", magnet).build()).o()?.get("id").s()
            ?: throw DebridException("Real-Debrid no aceptó el torrent.")
        var selected = false
        while (true) {
            coroutineContext.ensureActive()
            val info = rd(c, "/torrents/info/$id").o() ?: throw DebridException("Real-Debrid no respondió.")
            val status = info["status"].s().orEmpty()
            if (status in setOf("magnet_error", "error", "virus", "dead")) throw DebridException("Real-Debrid no pudo bajar este torrent.")
            if (status == "waiting_files_selection" && !selected) {
                val files = (info["files"] as? JsonArray).orEmpty().mapNotNull { it.o() }
                val f = pickFile(files, { it["path"].s().orEmpty() }, { it["bytes"].l() ?: 0 }, { it["id"].l()?.toInt() ?: -1 }, fileName, fileIdx, 1)
                    ?: throw DebridException("El torrent no tiene archivos.")
                rd(c, "/torrents/selectFiles/$id", FormBody.Builder().add("files", f["id"].l().toString()).build())
                selected = true
                continue
            }
            val links = (info["links"] as? JsonArray).orEmpty().mapNotNull { it.s() }
            if (status == "downloaded" && links.isNotEmpty()) {
                // Solo se eligió un archivo: su enlace es el primero.
                return rd(c, "/unrestrict/link", FormBody.Builder().add("link", links[0]).build()).o()?.get("download").s()
                    ?: throw DebridException("Real-Debrid no dio el enlace del archivo.")
            }
            onProgress((info["progress"].n() ?: 0.0) / 100)
            delay(2500)
        }
    }

    // ===================== TorBox =====================

    private suspend fun tb(c: DebridCreds, path: String, body: RequestBody? = null): JsonElement? {
        val r = call("$torboxBase/v1/api$path", c.token, body)
        if (r.code == 401 || r.code == 403) throw DebridException("TorBox no aceptó la clave. Revisala en torbox.app/settings.")
        val o = r.body.o()
        if (o == null || o["success"].b() != true) throw DebridException("TorBox: ${o?.get("detail").s() ?: o?.get("error").s() ?: "error ${r.code}"}")
        return o["data"]
    }

    private suspend fun tbResolve(c: DebridCreds, magnet: String, fileName: String?, fileIdx: Int?, onProgress: (Double?) -> Unit): String {
        val body = MultipartBody.Builder().setType(MultipartBody.FORM)
            .addFormDataPart("magnet", magnet).addFormDataPart("allow_zip", "false").build()
        val created = tb(c, "/torrents/createtorrent", body).o()
        val id = created?.get("torrent_id").l() ?: created?.get("id").l() ?: throw DebridException("TorBox no aceptó el torrent.")
        while (true) {
            coroutineContext.ensureActive()
            val t = tb(c, "/torrents/mylist?id=$id&bypass_cache=true").o()
            val files = (t?.get("files") as? JsonArray).orEmpty().mapNotNull { it.o() }
            if (t != null && (t["download_present"].b() == true || t["download_finished"].b() == true) && files.isNotEmpty()) {
                val f = pickFile(files, { (it["short_name"].s() ?: it["name"].s()).orEmpty() }, { it["size"].l() ?: 0 }, { it["id"].l()?.toInt() ?: -1 }, fileName, fileIdx, 0)
                    ?: throw DebridException("El torrent no tiene archivos.")
                val tok = java.net.URLEncoder.encode(c.token, "UTF-8")
                return tb(c, "/torrents/requestdl?token=$tok&torrent_id=$id&file_id=${f["id"].l()}&redirect=false").s()
                    ?: throw DebridException("TorBox no dio el enlace del archivo.")
            }
            val state = t?.get("download_state").s().orEmpty()
            if (Regex("error|failed|stalled \\(no seeds\\)", RegexOption.IGNORE_CASE).containsMatchIn(state)) {
                throw DebridException("TorBox no pudo bajar este torrent (sin fuentes).")
            }
            onProgress(t?.get("progress").n())
            delay(2500)
        }
    }

    /** Cuáles de estos torrents ya están listos en TorBox (Real-Debrid ya no lo informa). */
    suspend fun readyHashes(c: DebridCreds, hashes: List<String>): Set<String> {
        if (c.kind != DebridKind.TORBOX || hashes.isEmpty()) return emptySet()
        val out = HashSet<String>()
        runCatching {
            for (chunk in hashes.map { it.lowercase() }.distinct().chunked(50)) {
                tb(c, "/torrents/checkcached?hash=${chunk.joinToString(",")}&format=object").o()?.keys?.forEach { out.add(it.lowercase()) }
            }
        }
        return out
    }

    /**
     * Pasa el torrent al servicio y espera el enlace directo al archivo. Si el
     * servicio ya lo tenía, es casi inmediato; si no, informa el progreso
     * (0..1, o null si no se sabe). Se cancela cancelando la corrutina.
     */
    suspend fun resolve(c: DebridCreds, magnet: String, fileName: String?, fileIdx: Int?, onProgress: (Double?) -> Unit): String =
        when (c.kind) {
            DebridKind.TORBOX -> tbResolve(c, magnet, fileName, fileIdx, onProgress)
            DebridKind.REALDEBRID -> rdResolve(c, magnet, fileName, fileIdx, onProgress)
        }

    companion object {
        /** Cliente público de Real-Debrid para apps de código abierto (flujo con código). */
        const val RD_CLIENT_ID = "X245A4XAIBGVM"
        private val VIDEO_EXT = Regex("\\.(mkv|mp4|m4v|avi|mov|ts|m2ts|webm|wmv|mpg|mpeg)$", RegexOption.IGNORE_CASE)

        /** Archivo a reproducir: el que dice el complemento, si no el de esa posición, si no el video más grande. */
        fun <F> pickFile(
            files: List<F>, name: (F) -> String, size: (F) -> Long, idOf: (F) -> Int,
            wantName: String?, wantIdx: Int?, idOffset: Int,
        ): F? {
            if (files.isEmpty()) return null
            if (!wantName.isNullOrEmpty()) {
                val w = wantName.lowercase()
                files.firstOrNull { name(it).lowercase().substringAfterLast('/') == w }?.let { return it }
                files.firstOrNull { name(it).lowercase().endsWith(w) }?.let { return it }
            }
            if (wantIdx != null && wantIdx >= 0) {
                files.firstOrNull { idOf(it) == wantIdx + idOffset && VIDEO_EXT.containsMatchIn(name(it)) }?.let { return it }
            }
            val videos = files.filter { VIDEO_EXT.containsMatchIn(name(it)) }
            return (videos.ifEmpty { files }).maxByOrNull(size)
        }
    }
}
