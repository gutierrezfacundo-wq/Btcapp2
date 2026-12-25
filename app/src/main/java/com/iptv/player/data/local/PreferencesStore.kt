package com.iptv.player.data.local

import android.content.Context
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.core.stringSetPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.iptv.player.data.model.SourceConfig
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map

private val Context.dataStore by preferencesDataStore(name = "iptv_prefs")

class PreferencesStore(private val context: Context) {

    private object Keys {
        val SourceKind = stringPreferencesKey("source_kind")
        val M3uUrl = stringPreferencesKey("m3u_url")
        val EpgUrl = stringPreferencesKey("epg_url")
        val XServer = stringPreferencesKey("xtream_server")
        val XUser = stringPreferencesKey("xtream_user")
        val XPass = stringPreferencesKey("xtream_pass")
        val ActivePlaylistId = longPreferencesKey("active_playlist_id")

        // Dónde guardar las descargas: "internal" o "sd"
        val DownloadVolume = stringPreferencesKey("download_volume")

        // Idioma preferido de las pistas al reproducir
        val PrefAudioLang = stringPreferencesKey("pref_audio_lang")
        val PrefSubLang = stringPreferencesKey("pref_sub_lang")
        val SubtitleSize = androidx.datastore.preferences.core.intPreferencesKey("subtitle_size")

        // Modo Felix (niños)
        val KidsMode = booleanPreferencesKey("kids_mode")
        val ParentalPin = stringPreferencesKey("parental_pin")
        val KidsCategories = stringSetPreferencesKey("kids_categories")
        val KidsItems = stringSetPreferencesKey("kids_items")
    }

    // ===== Destino de las descargas =====
    /** "internal" (por defecto) o "sd" si hay tarjeta y el usuario la eligió. */
    val downloadVolume: Flow<String> = context.dataStore.data.map {
        it[Keys.DownloadVolume] ?: "internal"
    }

    suspend fun setDownloadVolume(v: String) {
        context.dataStore.edit { it[Keys.DownloadVolume] = v }
    }

    /** Lectura directa: el servicio de descarga la necesita sin observar. */
    suspend fun downloadVolumeOnce(): String = downloadVolume.first()

    // ===== Idioma preferido de las pistas =====
    /** Código de idioma para el audio ("" = el que venga). */
    val prefAudioLang: Flow<String> = context.dataStore.data.map { it[Keys.PrefAudioLang].orEmpty() }

    /** "" sin preferencia, "off" sin subtítulos, o código de idioma. */
    val prefSubLang: Flow<String> = context.dataStore.data.map { it[Keys.PrefSubLang].orEmpty() }

    suspend fun setPrefAudioLang(v: String) {
        context.dataStore.edit { it[Keys.PrefAudioLang] = v }
    }

    suspend fun setPrefSubLang(v: String) {
        context.dataStore.edit { it[Keys.PrefSubLang] = v }
    }

    /** Tamaño de los subtítulos: 0 (chico) … 4 (muy grande). Por defecto 1, algo menor que el estándar. */
    val subtitleSize: Flow<Int> = context.dataStore.data.map { (it[Keys.SubtitleSize] ?: 1).coerceIn(0, 4) }

    suspend fun setSubtitleSize(v: Int) {
        context.dataStore.edit { it[Keys.SubtitleSize] = v.coerceIn(0, 4) }
    }

    // ===== Modo Felix (niños) =====
    /** Modo niños activo: la app queda restringida al contenido apto. */
    val kidsMode: Flow<Boolean> = context.dataStore.data.map { it[Keys.KidsMode] ?: false }

    /** PIN parental (4 dígitos); "" = sin PIN. */
    val parentalPin: Flow<String> = context.dataStore.data.map { it[Keys.ParentalPin].orEmpty() }

    /** Nombres de categorías aptas para niños (en vivo, pelis y series). */
    val kidsCategories: Flow<Set<String>> = context.dataStore.data.map { it[Keys.KidsCategories] ?: emptySet() }

    /** Ids de contenido suelto marcado como apto. */
    val kidsItems: Flow<Set<String>> = context.dataStore.data.map { it[Keys.KidsItems] ?: emptySet() }

    suspend fun setKidsMode(on: Boolean) {
        context.dataStore.edit { it[Keys.KidsMode] = on }
    }

    suspend fun setParentalPin(pin: String) {
        context.dataStore.edit { it[Keys.ParentalPin] = pin }
    }

    suspend fun toggleKidsCategory(name: String) {
        context.dataStore.edit { prefs ->
            val cur = prefs[Keys.KidsCategories] ?: emptySet()
            prefs[Keys.KidsCategories] = if (name in cur) cur - name else cur + name
        }
    }

    suspend fun toggleKidsItem(id: String) {
        context.dataStore.edit { prefs ->
            val cur = prefs[Keys.KidsItems] ?: emptySet()
            prefs[Keys.KidsItems] = if (id in cur) cur - id else cur + id
        }
    }

    /** Id de la lista activa; null si no hay ninguna seleccionada. */
    val activePlaylistId: Flow<Long?> = context.dataStore.data.map { prefs ->
        prefs[Keys.ActivePlaylistId]
    }

    suspend fun setActivePlaylistId(id: Long) {
        context.dataStore.edit { it[Keys.ActivePlaylistId] = id }
    }

    /** Fuente legacy (config unica anterior a las multilistas); usada solo para migrar. */
    val source: Flow<SourceConfig?> = context.dataStore.data.map { prefs -> readSource(prefs) }

    suspend fun readLegacySourceOnce(): SourceConfig? =
        readSource(context.dataStore.data.first())

    suspend fun clearLegacySource() {
        context.dataStore.edit { prefs ->
            prefs.remove(Keys.SourceKind)
            prefs.remove(Keys.M3uUrl)
            prefs.remove(Keys.EpgUrl)
            prefs.remove(Keys.XServer)
            prefs.remove(Keys.XUser)
            prefs.remove(Keys.XPass)
        }
    }

    private fun readSource(prefs: Preferences): SourceConfig? {
        return when (prefs[Keys.SourceKind]) {
            "m3u" -> {
                val url = prefs[Keys.M3uUrl].orEmpty()
                if (url.isBlank()) null
                else SourceConfig.M3u(url, prefs[Keys.EpgUrl]?.takeIf { it.isNotBlank() })
            }
            "xtream" -> {
                val s = prefs[Keys.XServer].orEmpty()
                val u = prefs[Keys.XUser].orEmpty()
                val p = prefs[Keys.XPass].orEmpty()
                if (s.isBlank() || u.isBlank() || p.isBlank()) null
                else SourceConfig.Xtream(s, u, p)
            }
            else -> null
        }
    }

    suspend fun saveM3u(url: String, epgUrl: String?) {
        context.dataStore.edit { prefs ->
            prefs[Keys.SourceKind] = "m3u"
            prefs[Keys.M3uUrl] = url
            if (epgUrl.isNullOrBlank()) prefs.remove(Keys.EpgUrl) else prefs[Keys.EpgUrl] = epgUrl
        }
    }

    suspend fun saveXtream(server: String, user: String, pass: String) {
        context.dataStore.edit { prefs ->
            prefs[Keys.SourceKind] = "xtream"
            prefs[Keys.XServer] = server
            prefs[Keys.XUser] = user
            prefs[Keys.XPass] = pass
        }
    }

    suspend fun clear() {
        context.dataStore.edit { it.clear() }
    }
}
