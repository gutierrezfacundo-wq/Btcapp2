package com.iptv.player.data.remote

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

@Serializable
data class XtreamCategoryDto(
    @SerialName("category_id") val categoryId: String,
    @SerialName("category_name") val categoryName: String,
)

@Serializable
data class XtreamLiveStreamDto(
    @SerialName("stream_id") val streamId: Int,
    val name: String,
    @SerialName("stream_icon") val streamIcon: String? = null,
    @SerialName("epg_channel_id") val epgChannelId: String? = null,
    @SerialName("category_id") val categoryId: String? = null,
    @SerialName("tv_archive") val tvArchive: Int = 0,
    @SerialName("tv_archive_duration") val tvArchiveDuration: Int = 0,
)

@Serializable
data class XtreamMovieDto(
    @SerialName("stream_id") val streamId: Int,
    val name: String,
    @SerialName("stream_icon") val streamIcon: String? = null,
    @SerialName("container_extension") val containerExtension: String? = null,
    @SerialName("category_id") val categoryId: String? = null,
    val rating: String? = null,
    @SerialName("plot") val plot: String? = null,
    @SerialName("releaseDate") val releaseDate: String? = null,
    // Estos tres llegan como texto o como número según el panel: JsonElement
    // acepta los dos sin romper el parseo de toda la lista.
    val added: JsonElement? = null,
    val tmdb: JsonElement? = null,
    @SerialName("tmdb_id") val tmdbId: JsonElement? = null,
)

@Serializable
data class XtreamSeriesDto(
    @SerialName("series_id") val seriesId: Int,
    val name: String,
    val cover: String? = null,
    @SerialName("category_id") val categoryId: String? = null,
    val plot: String? = null,
    @SerialName("releaseDate") val releaseDate: String? = null,
    @SerialName("last_modified") val lastModified: JsonElement? = null,
    val tmdb: JsonElement? = null,
    @SerialName("tmdb_id") val tmdbId: JsonElement? = null,
)

/** Texto de un campo que puede venir como string, número o null. */
internal fun JsonElement?.text(): String? = (this as? JsonPrimitive)?.contentOrNull?.trim()?.takeIf { it.isNotEmpty() }

/** Número de TMDB si parece válido ("0", "", "null" no cuentan). */
internal fun tmdbOf(a: JsonElement?, b: JsonElement?): String? =
    (a.text() ?: b.text())?.takeIf { Regex("^[1-9][0-9]{0,9}$").matches(it) }

@Serializable
data class XtreamSeriesInfoDto(
    val info: XtreamSeriesInfoInfo? = null,
    val episodes: Map<String, List<XtreamEpisodeDto>> = emptyMap(),
)

@Serializable
data class XtreamSeriesInfoInfo(
    val name: String? = null,
    val cover: String? = null,
    val plot: String? = null,
)

@Serializable
data class XtreamEpisodeDto(
    val id: String,
    val title: String,
    @SerialName("container_extension") val containerExtension: String? = null,
    @SerialName("episode_num") val episodeNum: Int? = null,
    val season: Int? = null,
    /** Objeto con movie_image, duration... (algunos paneles mandan [] vacío). */
    val info: JsonElement? = null,
) {
    val movieImage: String?
        get() = ((info as? kotlinx.serialization.json.JsonObject)?.get("movie_image") as? kotlinx.serialization.json.JsonPrimitive)
            ?.takeIf { it.isString }?.content?.takeIf { it.startsWith("http") }
}
