package com.iptv.player.ui.player

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.SkipNext
import androidx.compose.material.icons.outlined.SkipPrevious
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import coil.compose.AsyncImage
import com.iptv.player.data.model.Episode
import com.iptv.player.playback.PlaybackQueue
import kotlinx.coroutines.delay

/** Segundos finales en los que aparece la tarjeta "Siguiente episodio". */
private const val UP_NEXT_SECONDS = 10

/**
 * Nombre que vale la pena mostrar: "Serie - S01E03 - El regreso" → "El regreso";
 * "Episode 3", "S01E03" o el nombre de la serie no dicen nada (null).
 */
internal fun usefulEpisodeTitle(raw: String?, series: String): String? {
    val x = raw?.trim().orEmpty()
    if (x.isEmpty()) return null
    if (Regex("^(episod(e|io)|cap[ií]tulo|ep\\.?)\\s*\\d+$", RegexOption.IGNORE_CASE).matches(x)) return null
    if (Regex("^s\\d+\\s*e\\d+$", RegexOption.IGNORE_CASE).matches(x)) return null
    Regex("s\\d+\\s*e\\d+\\s*[-–:·]\\s*(.+)$", RegexOption.IGNORE_CASE).find(x)?.let {
        return usefulEpisodeTitle(it.groupValues[1], series)
    }
    if (x.equals(series.trim(), ignoreCase = true)) return null
    if (Regex("s\\d+\\s*e\\d+", RegexOption.IGNORE_CASE).containsMatchIn(x)) return null
    return x
}

internal fun episodeLabel(ep: Episode, series: String): String {
    val base = "T${ep.seasonNumber} · E${ep.episodeNumber}"
    return usefulEpisodeTitle(ep.title, series)?.let { "$base · $it" } ?: base
}

/**
 * Tarjeta de los últimos 10 segundos (como Netflix): miniatura y nombre del
 * siguiente episodio. Al terminar pasa solo, salvo que se elija "Ver créditos".
 */
@Composable
internal fun UpNextOverlay(
    player: ExoPlayer,
    episodes: PlaybackQueue.Episodes?,
    onNext: () -> Unit,
    modifier: Modifier = Modifier,
    cardWidth: Dp = 340.dp,
) {
    val next = episodes?.nextEpisode
    val activeId = episodes?.active?.id
    var remainingMs by remember { mutableLongStateOf(Long.MAX_VALUE) }
    var durationMs by remember { mutableLongStateOf(0L) }
    // "Ver créditos" vale para este episodio; si vuelve atrás en la barra, se rearma.
    var dismissed by remember(activeId) { mutableStateOf(false) }
    val nextRef by rememberUpdatedState(next)
    val dismissedRef by rememberUpdatedState(dismissed)
    val onNextRef by rememberUpdatedState(onNext)

    LaunchedEffect(player, activeId) {
        while (true) {
            val d = player.duration
            durationMs = if (d > 0) d else 0L
            remainingMs = if (d > 0) (d - player.currentPosition).coerceAtLeast(0L) else Long.MAX_VALUE
            if (dismissed && remainingMs > (UP_NEXT_SECONDS + 5) * 1000L) dismissed = false
            delay(250)
        }
    }
    DisposableEffect(player) {
        val l = object : Player.Listener {
            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_ENDED && nextRef != null && !dismissedRef) onNextRef()
            }
        }
        player.addListener(l)
        onDispose { player.removeListener(l) }
    }

    val visible = next != null && !dismissed && durationMs > 60_000 &&
        remainingMs in 1..UP_NEXT_SECONDS * 1000L
    AnimatedVisibility(visible = visible, enter = fadeIn(), exit = fadeOut(), modifier = modifier) {
        val ep = next ?: return@AnimatedVisibility
        val secs = ((remainingMs + 999) / 1000).toInt()
        val progress = (1f - remainingMs / (UP_NEXT_SECONDS * 1000f)).coerceIn(0f, 1f)
        Surface(
            modifier = Modifier.width(cardWidth),
            shape = RoundedCornerShape(16.dp),
            color = Color(0xF00E0E12),
            tonalElevation = 6.dp,
            shadowElevation = 12.dp,
        ) {
            Column {
                val thumb = ep.thumbUrl ?: episodes.poster
                Box(
                    Modifier.fillMaxWidth().aspectRatio(16f / 9f).background(Color(0xFF111111)),
                    contentAlignment = Alignment.Center,
                ) {
                    if (thumb != null) {
                        AsyncImage(
                            model = thumb,
                            contentDescription = null,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxWidth().aspectRatio(16f / 9f),
                        )
                    } else {
                        Icon(Icons.Outlined.SkipNext, null, tint = Color.Gray, modifier = Modifier.size(48.dp))
                    }
                }
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        "SIGUIENTE EPISODIO",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.primary,
                        fontWeight = FontWeight.Bold,
                    )
                    Text(
                        episodeLabel(ep, episodes.seriesTitle),
                        style = MaterialTheme.typography.titleSmall,
                        color = Color.White,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.clip(RoundedCornerShape(50))) {
                            Button(onClick = onNext) {
                                Icon(Icons.Outlined.PlayArrow, null)
                                Text("Reproducir · ${secs}s", maxLines = 1)
                            }
                            // Relleno que avanza con la cuenta regresiva.
                            Box(
                                Modifier.matchParentSize().padding(end = 0.dp),
                            ) {
                                Box(
                                    Modifier.fillMaxHeight().fillMaxWidth(progress)
                                        .background(Color.White.copy(alpha = 0.18f)),
                                )
                            }
                        }
                        TextButton(onClick = { dismissed = true }) {
                            Text("Ver créditos", color = Color.White, maxLines = 1)
                        }
                    }
                }
            }
        }
    }
}

/** Barra bajo el video (vertical): episodio actual con Anterior / Siguiente. */
@Composable
internal fun EpisodeNavRow(
    episodes: PlaybackQueue.Episodes,
    onPrev: () -> Unit,
    onNext: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            episodeLabel(episodes.active, episodes.seriesTitle),
            style = MaterialTheme.typography.titleSmall,
            modifier = Modifier.weight(1f),
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        OutlinedButton(onClick = onPrev, enabled = episodes.hasPrevious) {
            Icon(Icons.Outlined.SkipPrevious, null)
            Text("Anterior")
        }
        OutlinedButton(onClick = onNext, enabled = episodes.nextEpisode != null) {
            Icon(Icons.Outlined.SkipNext, null)
            Text("Siguiente")
        }
    }
}
