package com.iptv.player.data.stremio

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject

/**
 * Complementos instalados y cuentas de TorBox / Real-Debrid, guardados en el
 * teléfono (SharedPreferences, privado de la app).
 */
class StremioStore(context: Context) {
    private val prefs = context.getSharedPreferences("stremio", Context.MODE_PRIVATE)

    private val _addons = MutableStateFlow(loadAddons())
    /** Complementos, en el orden en que se consultan. */
    val addons = _addons.asStateFlow()

    private val _debrid = MutableStateFlow(loadDebrid())
    val debrid = _debrid.asStateFlow()

    private val _main = MutableStateFlow(prefs.getString("debrid_main", null)?.let { runCatching { DebridKind.valueOf(it) }.getOrNull() })
    /** Cuenta que se usa para reproducir. */
    val main = _main.asStateFlow()

    fun mainCreds(): DebridCreds? = _main.value?.let { _debrid.value[it] }

    // Si el usuario no eligió: Explorar apenas hay un complemento con catálogos
    // de películas o series.
    private val _vodSource = MutableStateFlow(
        when (prefs.getString("vod_source", null)) {
            "explore" -> "explore"
            "iptv" -> "iptv"
            else -> if (hasVodCatalogs(_addons.value)) "explore" else "iptv"
        },
    )

    private fun hasVodCatalogs(list: List<Addon>) = list.any { a -> a.catalogs.any { it.type == "movie" || it.type == "series" } }
    /** De dónde salen las pestañas Películas y Series: "iptv" (la lista) o "explore" (complementos). */
    val vodSource = _vodSource.asStateFlow()

    fun setVodSource(v: String) {
        val x = if (v == "explore") "explore" else "iptv"
        prefs.edit().putString("vod_source", x).apply()
        _vodSource.value = x
    }

    /** Título de Explorar guardado (para Felix). */
    data class Title(val type: String, val id: String, val name: String, val poster: String?)

    private val _kids = MutableStateFlow(loadKids())
    /** Títulos de Explorar que Felix puede ver (en modo Felix, Explorar muestra solo estos). */
    val kidsTitles = _kids.asStateFlow()

    private fun loadKids(): List<Title> = runCatching {
        val arr = JSONArray(prefs.getString("kids_titles", "[]"))
        (0 until arr.length()).map { i ->
            val o = arr.getJSONObject(i)
            Title(o.getString("type"), o.getString("id"), o.getString("name"), o.optString("poster").ifEmpty { null })
        }
    }.getOrDefault(emptyList())

    fun toggleKids(t: Title) {
        val cur = _kids.value
        val next = if (cur.any { it.type == t.type && it.id == t.id }) cur.filterNot { it.type == t.type && it.id == t.id } else cur + t
        val arr = JSONArray()
        next.forEach { arr.put(JSONObject().put("type", it.type).put("id", it.id).put("name", it.name).put("poster", it.poster ?: "")) }
        prefs.edit().putString("kids_titles", arr.toString()).apply()
        _kids.value = next
    }

    companion object {
        /** Id de favorito de un título de Explorar (no choca con los de la lista IPTV). */
        fun favId(type: String, id: String) = "stremio:$type:$id"
        private val FAV = Regex("^stremio:([^:]+):(.+)$")
        /** (tipo, id) de un favorito de Explorar, o null si es de la lista IPTV. */
        fun parseFavId(favId: String): Pair<String, String>? = FAV.find(favId)?.let { it.groupValues[1] to it.groupValues[2] }
    }

    private fun loadAddons(): List<Addon> {
        val raw = prefs.getString("addons", null) ?: return emptyList()
        return runCatching {
            val arr = JSONArray(raw)
            (0 until arr.length()).mapNotNull { i ->
                val o = arr.getJSONObject(i)
                runCatching { Stremio.parseManifest(o.getString("base"), o.getString("manifest")) }.getOrNull()
            }
        }.getOrDefault(emptyList())
    }

    private fun saveAddons(list: List<Addon>) {
        val arr = JSONArray()
        list.forEach { arr.put(JSONObject().put("base", it.base).put("manifest", it.raw)) }
        prefs.edit().putString("addons", arr.toString()).apply()
        _addons.value = list
    }

    /** Agrega (o reemplaza en su lugar, si ya estaba por dirección o id). */
    fun addAddon(a: Addon) {
        val cur = _addons.value
        val i = cur.indexOfFirst { it.base == a.base || it.id == a.id }
        saveAddons(if (i >= 0) cur.mapIndexed { j, x -> if (j == i) a else x } else cur + a)
        // Primer complemento con catálogos y el usuario no eligió: pasar a Explorar.
        if (prefs.getString("vod_source", null) == null && hasVodCatalogs(_addons.value)) _vodSource.value = "explore"
    }

    fun removeAddon(base: String) = saveAddons(_addons.value.filter { it.base != base })

    private fun loadDebrid(): Map<DebridKind, DebridCreds> {
        val raw = prefs.getString("debrid", null) ?: return emptyMap()
        return runCatching {
            val o = JSONObject(raw)
            DebridKind.entries.mapNotNull { k ->
                val c = o.optJSONObject(k.name) ?: return@mapNotNull null
                k to DebridCreds(
                    k, c.getString("token"),
                    c.optString("refreshToken").ifEmpty { null },
                    c.optString("clientId").ifEmpty { null },
                    c.optString("clientSecret").ifEmpty { null },
                )
            }.toMap()
        }.getOrDefault(emptyMap())
    }

    private fun saveDebrid(map: Map<DebridKind, DebridCreds>, main: DebridKind?) {
        val o = JSONObject()
        map.forEach { (k, c) ->
            o.put(k.name, JSONObject().put("token", c.token).put("refreshToken", c.refreshToken ?: "")
                .put("clientId", c.clientId ?: "").put("clientSecret", c.clientSecret ?: ""))
        }
        prefs.edit().putString("debrid", o.toString()).putString("debrid_main", main?.name).apply()
        _debrid.value = map
        _main.value = main
    }

    fun setDebrid(c: DebridCreds) {
        val map = _debrid.value + (c.kind to c)
        val main = _main.value?.takeIf { it in map } ?: c.kind
        saveDebrid(map, main)
    }

    fun removeDebrid(k: DebridKind) {
        val map = _debrid.value - k
        val main = if (_main.value == k) map.keys.firstOrNull() else _main.value
        saveDebrid(map, main)
    }

    fun setMain(k: DebridKind) {
        if (k in _debrid.value) saveDebrid(_debrid.value, k)
    }
}
