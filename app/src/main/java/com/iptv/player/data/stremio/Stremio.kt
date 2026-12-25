package com.iptv.player.data.stremio

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import okhttp3.OkHttpClient
import okhttp3.Request
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

/**
 * Cliente del protocolo de complementos de Stremio (misma lógica que la app
 * de la TV, webos/src/data/stremio.ts). Un complemento es una dirección web
 * con un manifest.json; cada recurso se pide como /{recurso}/{tipo}/{id}.json.
 * La app no trae complementos: el usuario agrega los que quiera por URL.
 *
 * Sin dependencias de Android (se prueba en la JVM).
 */

data class Catalog(val type: String, val id: String, val name: String?, val extras: List<Pair<String, Boolean>>)

data class Addon(
    /** Dirección base (sin /manifest.json). */
    val base: String,
    val id: String,
    val name: String,
    val description: String?,
    val version: String?,
    val logo: String?,
    val types: List<String>,
    val catalogs: List<Catalog>,
    /** recurso → (tipos, prefijos de id) ; tipos/prefijos null = los del manifest. */
    val resources: List<Triple<String, List<String>?, List<String>?>>,
    val idPrefixes: List<String>?,
    /** Manifest original, para guardarlo. */
    val raw: String,
)

data class MetaPreview(
    val id: String,
    val type: String,
    val name: String,
    val poster: String?,
    val releaseInfo: String?,
    val imdbRating: String?,
)

data class Video(
    val id: String,
    val title: String?,
    val season: Int?,
    val episode: Int?,
    val thumbnail: String?,
    val overview: String?,
) {
    val label: String
        get() {
            val se = if (season != null && episode != null) "T$season · E$episode" else ""
            return listOf(se, title.orEmpty()).filter { it.isNotEmpty() }.joinToString(" — ").ifEmpty { id }
        }
}

data class Meta(
    val id: String,
    val type: String,
    val name: String,
    val poster: String?,
    val background: String?,
    val description: String?,
    val releaseInfo: String?,
    val imdbRating: String?,
    val runtime: String?,
    val genres: List<String>,
    val cast: List<String>,
    val videos: List<Video>,
)

data class Stream(
    val addonName: String,
    val name: String?,
    val title: String?,
    val url: String?,
    val infoHash: String?,
    val fileIdx: Int?,
    val ytId: String?,
    val externalUrl: String?,
    val sources: List<String>,
    val filename: String?,
    val videoSize: Long?,
) {
    enum class Kind { DIRECT, TORRENT, EXTERNAL, UNSUPPORTED }

    val kind: Kind
        get() = when {
            url != null && Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(url) -> Kind.DIRECT
            infoHash != null && Regex("^[a-fA-F0-9]{40}$").matches(infoHash) -> Kind.TORRENT
            externalUrl != null || ytId != null -> Kind.EXTERNAL
            else -> Kind.UNSUPPORTED
        }

    val text: String get() = listOfNotNull(name, title, filename).joinToString("\n")

    /** Magnet a partir del hash y los trackers que manda el complemento. */
    val magnet: String
        get() {
            val tr = sources.filter { it.startsWith("tracker:") }
                .joinToString("") { "&tr=" + URLEncoder.encode(it.removePrefix("tracker:"), "UTF-8") }
            return "magnet:?xt=urn:btih:${infoHash!!.lowercase()}$tr"
        }
}

object Stremio {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    // ===================== JSON tolerante =====================

    private fun JsonElement?.str(): String? = (this as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
    private fun JsonElement?.int(): Int? = (this as? JsonPrimitive)?.let { it.intOrNull ?: it.doubleOrNull?.toInt() ?: it.contentOrNull?.toIntOrNull() }
    private fun JsonElement?.strings(): List<String> = (this as? JsonArray)?.mapNotNull { it.str() } ?: emptyList()
    private fun JsonElement?.obj(): JsonObject? = this as? JsonObject
    private fun JsonElement?.arr(): JsonArray? = this as? JsonArray

    /** Normaliza lo que pega el usuario: stremio://…, con o sin /manifest.json. */
    fun addonBase(input: String): String {
        var u = input.trim()
        if (u.startsWith("stremio://", ignoreCase = true)) u = "https://" + u.substring("stremio://".length)
        u = u.replace(Regex("/manifest\\.json(\\?.*)?$", RegexOption.IGNORE_CASE), "").trimEnd('/')
        if (!Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(u)) {
            throw IllegalArgumentException("La dirección tiene que empezar con https:// (o stremio://).")
        }
        return u
    }

    fun parseManifest(base: String, raw: String): Addon {
        val m = runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull()
            ?: throw IllegalArgumentException("Esa dirección no es un complemento de Stremio (falta el manifest).")
        val id = m["id"].str()
        val resArr = m["resources"].arr()
        if (id == null || resArr == null) throw IllegalArgumentException("Esa dirección no es un complemento de Stremio (falta el manifest).")
        if (m["behaviorHints"].obj()?.get("configurationRequired")?.let { (it as? JsonPrimitive)?.booleanOrNull } == true) {
            throw IllegalArgumentException("Este complemento hay que configurarlo primero en su página; después pegá la dirección que te da.")
        }
        val resources = resArr.mapNotNull { r ->
            r.str()?.let { Triple(it, null, null) }
                ?: r.obj()?.let { o -> o["name"].str()?.let { Triple(it, o["types"].arr()?.let { a -> a.mapNotNull { x -> x.str() } }, o["idPrefixes"].arr()?.let { a -> a.mapNotNull { x -> x.str() } }) } }
        }
        val catalogs = m["catalogs"].arr()?.mapNotNull { c ->
            val o = c.obj() ?: return@mapNotNull null
            val type = o["type"].str() ?: return@mapNotNull null
            val cid = o["id"].str() ?: return@mapNotNull null
            val extras = o["extra"].arr()?.mapNotNull { e ->
                val eo = e.obj() ?: return@mapNotNull null
                val n = eo["name"].str() ?: return@mapNotNull null
                n to ((eo["isRequired"] as? JsonPrimitive)?.booleanOrNull == true)
            } ?: run {
                val req = o["extraRequired"].strings().toSet()
                o["extraSupported"].strings().map { it to (it in req) }
            }
            Catalog(type, cid, o["name"].str(), extras)
        } ?: emptyList()
        return Addon(
            base = base, id = id, name = m["name"].str() ?: id, description = m["description"].str(),
            version = m["version"].str(), logo = m["logo"].str(), types = m["types"].strings(),
            catalogs = catalogs, resources = resources, idPrefixes = m["idPrefixes"].arr()?.mapNotNull { it.str() },
            raw = raw,
        )
    }

    /** ¿El complemento ofrece este recurso para este tipo e id? */
    fun supports(a: Addon, resource: String, type: String, id: String? = null): Boolean =
        a.resources.any { (name, types, prefixes) ->
            if (name != resource) return@any false
            if (type !in (types ?: a.types)) return@any false
            val p = prefixes ?: a.idPrefixes
            id == null || p.isNullOrEmpty() || p.any { id.startsWith(it) }
        }

    /** Catálogos que se pueden mostrar como fila (sin extras obligatorios). */
    fun browsable(a: Addon): List<Catalog> = a.catalogs.filter { c -> c.extras.none { (n, req) -> req && n != "skip" } }

    /** Catálogos que aceptan búsqueda. */
    fun searchable(a: Addon): List<Catalog> = a.catalogs.filter { c -> c.extras.any { it.first == "search" } }

    // ===================== Red =====================

    class Client(http: OkHttpClient) {
        private val http = http.newBuilder().callTimeout(15, TimeUnit.SECONDS).build()

        private suspend fun get(url: String): String = withContext(Dispatchers.IO) {
            http.newCall(Request.Builder().url(url).header("Cache-Control", "no-cache").build()).execute().use { r ->
                if (!r.isSuccessful) throw IllegalStateException("HTTP ${r.code}")
                r.body?.string().orEmpty()
            }
        }

        private fun enc(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

        suspend fun manifest(input: String): Addon {
            val base = addonBase(input)
            val raw = try { get("$base/manifest.json") } catch (e: Exception) {
                throw IllegalStateException("No se pudo leer el complemento: ${e.message ?: "sin conexión"}")
            }
            return parseManifest(base, raw)
        }

        suspend fun catalog(a: Addon, c: Catalog, extra: Map<String, String> = emptyMap()): List<MetaPreview> {
            val ex = extra.filterValues { it.isNotEmpty() }.entries.joinToString("&") { "${enc(it.key)}=${enc(it.value)}" }
            val raw = get("${a.base}/catalog/${enc(c.type)}/${enc(c.id)}${if (ex.isNotEmpty()) "/$ex" else ""}.json")
            return parseMetas(raw)
        }

        /** Ficha completa: la pide al primer complemento que la ofrezca. */
        suspend fun meta(addons: List<Addon>, type: String, id: String): Meta? {
            for (a in addons) {
                if (!supports(a, "meta", type, id)) continue
                val m = runCatching { parseMeta(get("${a.base}/meta/${enc(type)}/${enc(id)}.json")) }.getOrNull()
                if (m != null) return m
            }
            return null
        }

        /** Enlaces de todos los complementos que los ofrezcan (en paralelo; los que fallan se ignoran). */
        suspend fun streams(addons: List<Addon>, type: String, id: String): List<Stream> = coroutineScope {
            addons.filter { supports(it, "stream", type, id) }.map { a ->
                async { runCatching { parseStreams(a.name, get("${a.base}/stream/${enc(type)}/${enc(id)}.json")) }.getOrDefault(emptyList()) }
            }.awaitAll().flatten()
        }
    }

    // ===================== Parseo =====================

    fun parseMetas(raw: String): List<MetaPreview> =
        runCatching { json.parseToJsonElement(raw).jsonObject["metas"].arr() }.getOrNull()?.mapNotNull { e ->
            val o = e.obj() ?: return@mapNotNull null
            val id = o["id"].str() ?: return@mapNotNull null
            val name = o["name"].str() ?: return@mapNotNull null
            MetaPreview(id, o["type"].str() ?: "movie", name, o["poster"].str(), o["releaseInfo"].str(), o["imdbRating"].str())
        } ?: emptyList()

    fun parseMeta(raw: String): Meta? {
        val o = runCatching { json.parseToJsonElement(raw).jsonObject["meta"].obj() }.getOrNull() ?: return null
        val id = o["id"].str() ?: return null
        return Meta(
            id = id, type = o["type"].str() ?: "movie", name = o["name"].str() ?: id,
            poster = o["poster"].str(), background = o["background"].str(), description = o["description"].str(),
            releaseInfo = o["releaseInfo"].str(), imdbRating = o["imdbRating"].str(), runtime = o["runtime"].str(),
            genres = o["genres"].strings(), cast = o["cast"].strings(),
            videos = o["videos"].arr()?.mapNotNull { v ->
                val vo = v.obj() ?: return@mapNotNull null
                val vid = vo["id"].str() ?: return@mapNotNull null
                Video(vid, vo["title"].str() ?: vo["name"].str(), vo["season"].int(), vo["episode"].int() ?: vo["number"].int(),
                    vo["thumbnail"].str(), vo["overview"].str() ?: vo["description"].str())
            } ?: emptyList(),
        )
    }

    fun parseStreams(addonName: String, raw: String): List<Stream> =
        runCatching { json.parseToJsonElement(raw).jsonObject["streams"].arr() }.getOrNull()?.mapNotNull { e ->
            val o = e.obj() ?: return@mapNotNull null
            val hints = o["behaviorHints"].obj()
            Stream(
                addonName = addonName, name = o["name"].str(), title = o["title"].str() ?: o["description"].str(),
                url = o["url"].str(), infoHash = o["infoHash"].str(), fileIdx = o["fileIdx"].int(),
                ytId = o["ytId"].str(), externalUrl = o["externalUrl"].str(), sources = o["sources"].strings(),
                filename = hints?.get("filename").str(), videoSize = (hints?.get("videoSize") as? JsonPrimitive)?.contentOrNull?.toLongOrNull(),
            )
        } ?: emptyList()

    // ===================== Enlaces: idioma, calidad, orden =====================

    private val LAT = Regex("latino|\\blat\\b|latam|🇲🇽|🇦🇷|🇨🇴|🇨🇱|🇵🇪|\\bes-?419\\b|\\bspanish la\\b|\\bmx\\b", RegexOption.IGNORE_CASE)
    private val CAST = Regex("castellano|🇪🇸|\\bes-es\\b|\\bspain\\b|\\bcast\\b", RegexOption.IGNORE_CASE)
    private val SPANISH = Regex("espa[ñn]ol|spanish|\\bspa\\b|\\besp\\b|🇪🇸|🇲🇽|🇦🇷|latino|castellano|\\blat\\b", RegexOption.IGNORE_CASE)
    private val MULTI = Regex("\\bmulti\\b|\\bdual\\b|🌐", RegexOption.IGNORE_CASE)
    private val SIZE = Regex("(\\d+(?:[.,]\\d+)?)\\s*(GB|MB)\\b", RegexOption.IGNORE_CASE)

    /** "lat", "cast", "es", "multi" o null. */
    fun lang(s: Stream): String? {
        val t = s.text
        return when {
            LAT.containsMatchIn(t) -> "lat"
            CAST.containsMatchIn(t) -> "cast"
            SPANISH.containsMatchIn(t) -> "es"
            MULTI.containsMatchIn(t) -> "multi"
            else -> null
        }
    }

    fun quality(s: Stream): String? {
        val t = s.text
        return when {
            Regex("\\b(2160p|4k|uhd)\\b", RegexOption.IGNORE_CASE).containsMatchIn(t) -> "4K"
            Regex("\\b1080p\\b", RegexOption.IGNORE_CASE).containsMatchIn(t) -> "1080p"
            Regex("\\b720p\\b", RegexOption.IGNORE_CASE).containsMatchIn(t) -> "720p"
            Regex("\\b(480p|sd)\\b", RegexOption.IGNORE_CASE).containsMatchIn(t) -> "SD"
            else -> null
        }
    }

    /** Tamaño en GB si el complemento lo dice. */
    fun sizeGb(s: Stream): Double? {
        s.videoSize?.let { return it / 1e9 }
        val m = SIZE.find(s.text) ?: return null
        val n = m.groupValues[1].replace(',', '.').toDoubleOrNull() ?: return null
        return if (m.groupValues[2].equals("MB", true)) n / 1000 else n
    }

    /** Con "1080p" primero: los 4K quedan después (archivos enormes que se traban). */
    private val QUALITY_RANK = mapOf("1080p" to 4, "720p" to 3, "4K" to 2, "SD" to 1)

    /** "2h 15min", "135 min", "135" → minutos. */
    fun runtimeMinutes(r: String?): Int? {
        if (r.isNullOrBlank()) return null
        val h = Regex("(\\d+)\\s*h", RegexOption.IGNORE_CASE).find(r)?.groupValues?.get(1)?.toIntOrNull()
        val m = Regex("(\\d+)\\s*m", RegexOption.IGNORE_CASE).find(r)?.groupValues?.get(1)?.toIntOrNull()
        if (h != null || m != null) return ((h ?: 0) * 60 + (m ?: 0)).takeIf { it > 0 }
        return r.trim().toIntOrNull()?.takeIf { it > 0 }
    }

    /** ¿Demasiado pesado para reproducir fluido? (REMUX, o más de ~25 Mbps de promedio). */
    fun heavy(s: Stream, runtimeMin: Int? = null, episode: Boolean = false): Boolean {
        if (Regex("\\bremux\\b", RegexOption.IGNORE_CASE).containsMatchIn(s.text)) return true
        val gb = sizeGb(s) ?: return false
        val mins = runtimeMin ?: if (episode) 45 else 120
        return gb * 8000 / (mins * 60) > 25
    }

    /**
     * Orden de los enlaces: los reproducibles primero, después el idioma (en
     * español, latino antes que castellano), los que no son demasiado pesados,
     * lo que ya está listo en el servicio y la calidad (1080p primero).
     */
    fun sort(
        list: List<Stream>,
        prefer: String,
        isHeavy: (Stream) -> Boolean = { false },
        ready: (Stream) -> Boolean,
    ): List<Stream> {
        fun langScore(s: Stream) = if (prefer != "es") 0 else when (lang(s)) {
            "lat" -> 4; "es" -> 3; "multi" -> 2; "cast" -> 1; else -> 0
        }
        fun playable(s: Stream) = if (s.kind == Stream.Kind.DIRECT || s.kind == Stream.Kind.TORRENT) 1 else 0
        return list.withIndex().sortedWith(
            compareByDescending<IndexedValue<Stream>> { playable(it.value) }
                .thenByDescending { langScore(it.value) }
                .thenBy { if (isHeavy(it.value)) 1 else 0 }
                .thenByDescending { if (ready(it.value)) 1 else 0 }
                .thenByDescending { QUALITY_RANK[quality(it.value)] ?: 0 }
                .thenBy { it.index },
        ).map { it.value }
    }
}
