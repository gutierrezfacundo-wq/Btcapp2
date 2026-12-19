package com.iptv.player.playback

import android.content.Context
import org.json.JSONObject

/**
 * Qué pista de audio poner al empezar a ver algo (misma lógica que la app de
 * la TV, webos/src/screens/Player.tsx: initialAudioIndex).
 *
 * Orden: modo Felix (español latino) → lo que el usuario eligió para ese
 * título (película o serie entera) → idioma preferido general. En español,
 * si hay dos pistas, la latina: ExoPlayer las ve iguales ("es") y elegía la
 * primera, que muchas veces es la de España.
 */
object AudioChoice {

    /** Lo que sabemos de cada pista: idioma y el nombre que trae el archivo ("Latino"). */
    data class Track(val lang: String?, val label: String?)

    /** Elección guardada para un título. */
    data class Saved(val lang: String, val index: Int, val variant: String?)

    private val ALIASES = mapOf(
        "es" to listOf("es", "spa", "esp", "spanish", "español", "espanol", "castellano", "latino", "lat", "la", "es-419"),
        "en" to listOf("en", "eng", "english", "ingles", "inglés"),
        "pt" to listOf("pt", "por", "portuguese", "portugues", "português", "pt-br", "brazil"),
    )
    private val WORDS = Regex("[^a-z0-9ñáéíóúü]+")
    private val REGION = Regex("^(?:es|spa)[-_]([a-z0-9]+)$")
    private val LAT_NAME = Regex("latin|\\blat\\b|latam|m[eé]xic|neutro|hispanoam")
    private val CAST_NAME = Regex("castellano|castilian|españa|espana|spain|europe|ib[eé]ric|\\bcast\\b|\\besp\\b")

    /** ¿El texto es de ese idioma? Por palabras: "French" no es "en". */
    fun langMatches(value: String?, pref: String): Boolean {
        if (value.isNullOrBlank() || pref.isEmpty()) return false
        val v = value.lowercase().trim()
        val words = v.split(WORDS).filter { it.isNotEmpty() }
        return (ALIASES[pref] ?: listOf(pref)).any { v == it || it in words }
    }

    /** Variante de una pista en español: "lat", "es" (España) o null si no se sabe. */
    fun spanishVariant(lang: String?, name: String?): String? {
        val l = (lang ?: "").lowercase().trim()
        val n = (name ?: "").lowercase()
        if (!langMatches(l, "es") && !langMatches(n, "es")) return null
        REGION.find(l)?.let { return if (it.groupValues[1] == "es") "es" else "lat" }
        if (LAT_NAME.containsMatchIn(n)) return "lat"
        if (CAST_NAME.containsMatchIn(n)) return "es"
        return null
    }

    private fun isSpanish(t: Track) = langMatches(t.lang, "es") || langMatches(t.label, "es")

    /** Entre varias pistas en español, la latina; si no se sabe cuál es, la que no es de España. */
    private fun pickSpanish(tracks: List<Track>): Int {
        val idx = tracks.indices.filter { isSpanish(tracks[it]) }
        if (idx.isEmpty()) return -1
        val v = idx.map { spanishVariant(tracks[it].lang, tracks[it].label) }
        v.indexOf("lat").takeIf { it >= 0 }?.let { return idx[it] }
        v.indexOfFirst { it != "es" }.takeIf { it >= 0 }?.let { return idx[it] }
        return idx[0]
    }

    /** Índice de la pista a poner, o -1 para dejar la que eligió el reproductor. */
    fun initialIndex(tracks: List<Track>, saved: Saved?, prefer: String, kids: Boolean): Int {
        if (kids) return pickSpanish(tracks)
        if (saved != null) {
            val want = saved.lang.lowercase().trim()
            if (want.isNotEmpty() && !want.startsWith("und")) {
                var cands = tracks.indices.filter { (tracks[it].lang ?: "").lowercase().trim() == want }
                if (saved.variant != null) {
                    val same = cands.filter { spanishVariant(tracks[it].lang, tracks[it].label) == saved.variant }
                    if (same.isNotEmpty()) cands = same
                }
                if (saved.index in cands) return saved.index
                if (cands.isNotEmpty()) return cands[0]
            } else if (saved.index < tracks.size) {
                return saved.index
            }
        }
        if (prefer == "es") return pickSpanish(tracks)
        if (prefer.isEmpty()) return -1
        return tracks.indexOfFirst { langMatches(it.lang, prefer) || langMatches(it.label, prefer) }
    }
}

/**
 * Audio elegido a mano en cada título (película, o serie entera). Pocos datos:
 * SharedPreferences con un JSON por título y tope de entradas.
 */
class TitleAudioStore(context: Context) {
    private val prefs = context.getSharedPreferences("title_audio", Context.MODE_PRIVATE)

    fun get(key: String?): AudioChoice.Saved? {
        if (key.isNullOrEmpty()) return null
        val raw = prefs.getString(key, null) ?: return null
        return runCatching {
            val o = JSONObject(raw)
            AudioChoice.Saved(o.optString("lang"), o.optInt("index"), o.optString("variant").ifEmpty { null })
        }.getOrNull()
    }

    fun save(key: String?, track: AudioChoice.Track, index: Int) {
        if (key.isNullOrEmpty()) return
        val o = JSONObject()
            .put("lang", track.lang ?: "")
            .put("index", index)
            .put("variant", AudioChoice.spanishVariant(track.lang, track.label) ?: "")
            .put("t", System.currentTimeMillis())
        val edit = prefs.edit().putString(key, o.toString())
        // Tope: se olvidan los más viejos.
        val all = prefs.all
        if (all.size > MAX) {
            all.entries
                .sortedBy { e -> runCatching { JSONObject(e.value as String).optLong("t") }.getOrDefault(0L) }
                .take(all.size - MAX)
                .forEach { edit.remove(it.key) }
        }
        edit.apply()
    }

    private companion object { const val MAX = 500 }
}

/** Clave para recordar el audio: la película, o la serie entera (no el episodio). */
val PlaybackQueue.titleKey: String?
    get() = when (this) {
        is PlaybackQueue.Single -> titleKey
        is PlaybackQueue.Episodes -> "series:${active.seriesId}"
        is PlaybackQueue.Live -> null
    }
