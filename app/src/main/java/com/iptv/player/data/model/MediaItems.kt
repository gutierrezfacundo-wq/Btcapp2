package com.iptv.player.data.model

import kotlinx.serialization.Serializable

@Serializable
enum class MediaKind { LIVE, MOVIE, SERIES_EPISODE }

@Serializable
data class Channel(
    val id: String,
    val name: String,
    val streamUrl: String,
    val logoUrl: String?,
    val groupTitle: String?,
    val tvgId: String?,
    val kind: MediaKind = MediaKind.LIVE,
    /** Dias de catch-up (tv_archive) que ofrece el proveedor; 0 = sin archivo. */
    val archiveDays: Int = 0,
    /** Id numerico del stream Xtream (para armar URLs de timeshift); null en M3U. */
    val xtreamStreamId: Int? = null,
)

@Serializable
data class Movie(
    val id: String,
    val name: String,
    val streamUrl: String,
    val posterUrl: String?,
    val category: String?,
    val plot: String? = null,
    val rating: String? = null,
    val year: String? = null,
    /** Unix (segundos) de cuando el proveedor lo agregó: orden "Recientes". */
    val addedAt: Long? = null,
    /** Número de TMDB, si el proveedor lo manda: une versiones con el nombre traducido. */
    val tmdb: String? = null,
)

@Serializable
data class SeriesInfo(
    val id: String,
    val name: String,
    val posterUrl: String?,
    val category: String?,
    val plot: String? = null,
    val year: String? = null,
    val addedAt: Long? = null,
    val tmdb: String? = null,
)

data class Episode(
    val id: String,
    val seriesId: String,
    val seasonNumber: Int,
    val episodeNumber: Int,
    val title: String,
    val streamUrl: String,
    val plot: String? = null,
    /** Miniatura 16:9 del episodio (info.movie_image), si el panel la trae. */
    val thumbUrl: String? = null,
)

@Serializable
data class Category(
    val id: String,
    val name: String,
)

data class EpgProgram(
    val channelTvgId: String,
    val title: String,
    val description: String?,
    val startEpochMs: Long,
    val stopEpochMs: Long,
)
