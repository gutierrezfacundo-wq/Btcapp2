package com.iptv.player.playback

import android.content.Context
import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import okhttp3.OkHttpClient

@UnstableApi
class PlaybackManager(
    private val appContext: Context,
    private val httpClient: OkHttpClient,
) {

    private var _player: ExoPlayer? = null
    private var currentUrl: String? = null

    val player: ExoPlayer
        get() = _player ?: createPlayer().also { _player = it }

    private fun createPlayer(): ExoPlayer {
        val httpFactory = OkHttpDataSource.Factory(httpClient)
        val dataSourceFactory = DefaultDataSource.Factory(appContext, httpFactory)
        // Buffers grandes para poder pausar el vivo (~3 min) y volver atras (~90s)
        // sin re-descargar. Tope en bytes para no agotar la RAM en equipos chicos.
        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(15_000, 180_000, 1_500, 3_000)
            .setBackBuffer(90_000, true)
            .setTargetBufferBytes(96 * 1024 * 1024)
            .build()
        return ExoPlayer.Builder(appContext)
            .setMediaSourceFactory(DefaultMediaSourceFactory(dataSourceFactory))
            .setLoadControl(loadControl)
            .build()
            .also { p ->
                p.addListener(object : androidx.media3.common.Player.Listener {
                    override fun onTracksChanged(tracks: androidx.media3.common.Tracks) {
                        applyAudioChoice(p, tracks)
                    }
                    override fun onPlayerError(error: androidx.media3.common.PlaybackException) {
                        recover(p, error)
                    }
                })
            }
    }

    // ===== Reconexión automática =====
    // Los paneles IPTV a veces cortan la conexión a mitad del video: ExoPlayer
    // reintenta unas pocas veces y después se queda parado (pantalla negra).
    // Se vuelve a abrir desde donde iba, hasta 4 veces en 2 minutos.
    private val recoverTimes = ArrayDeque<Long>()
    private val mainHandler = android.os.Handler(android.os.Looper.getMainLooper())

    private fun recover(p: ExoPlayer, error: androidx.media3.common.PlaybackException) {
        val url = currentUrl ?: return
        val now = android.os.SystemClock.elapsedRealtime()
        while (recoverTimes.isNotEmpty() && now - recoverTimes.first() > 120_000) recoverTimes.removeFirst()
        if (recoverTimes.size >= 4) return // se rinde: queda el error a la vista
        recoverTimes.addLast(now)
        val behindLive = error.errorCode == androidx.media3.common.PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW
        val pos = p.currentPosition
        val wasLive = p.isCurrentMediaItemLive || p.duration == androidx.media3.common.C.TIME_UNSET
        // Un respiro antes de reconectar (el panel suele liberar la conexión vieja).
        val delayMs = 1500L * recoverTimes.size
        mainHandler.postDelayed({
            if (currentUrl != url || _player !== p) return@postDelayed
            if (behindLive || wasLive) p.seekToDefaultPosition()
            else p.seekTo((pos - 3_000).coerceAtLeast(0L))
            p.prepare()
            p.playWhenReady = true
        }, delayMs)
    }

    /** Decide la pista de audio inicial del contenido actual (ver AudioChoice). */
    private var audioDecider: ((List<AudioChoice.Track>) -> Int)? = null
    private var audioApplied = false

    /** Pistas de audio en el mismo orden que las muestra el selector de pistas. */
    internal fun audioTracksOf(tracks: androidx.media3.common.Tracks): List<Pair<androidx.media3.common.Tracks.Group, Int>> =
        tracks.groups.filter { it.type == androidx.media3.common.C.TRACK_TYPE_AUDIO }
            .flatMap { g -> (0 until g.length).map { g to it } }

    private fun applyAudioChoice(p: ExoPlayer, tracks: androidx.media3.common.Tracks) {
        if (audioApplied) return
        val flat = audioTracksOf(tracks)
        if (flat.isEmpty()) return // todavía no se conocen las pistas
        audioApplied = true
        if (flat.size < 2) return
        val choice = audioDecider?.invoke(flat.map { (g, i) ->
            val f = g.getTrackFormat(i)
            AudioChoice.Track(f.language, f.label)
        }) ?: -1
        if (choice !in flat.indices) return
        val (group, track) = flat[choice]
        if (group.isTrackSelected(track)) return
        p.trackSelectionParameters = p.trackSelectionParameters.buildUpon()
            .setOverrideForType(androidx.media3.common.TrackSelectionOverride(group.mediaTrackGroup, track))
            .build()
    }

    fun play(
        url: String,
        startPositionMs: Long = 0L,
        /** Elige la pista de audio inicial (ver AudioChoice); null = la del reproductor. */
        decideAudio: ((List<AudioChoice.Track>) -> Int)? = null,
    ) {
        if (url == currentUrl) {
            _player?.playWhenReady = true
            return
        }
        currentUrl = url
        recoverTimes.clear()
        val p = player
        audioDecider = decideAudio
        audioApplied = false
        // La pista elegida para el contenido anterior no aplica a este.
        p.trackSelectionParameters = p.trackSelectionParameters.buildUpon()
            .clearOverridesOfType(androidx.media3.common.C.TRACK_TYPE_AUDIO)
            .build()
        // Una descarga local llega como ruta absoluta ("/storage/…"): la
        // convertimos a file:// para que ExoPlayer use el lector de archivos.
        val uri = if (url.startsWith("/")) android.net.Uri.fromFile(java.io.File(url))
        else android.net.Uri.parse(url)
        p.setMediaItem(MediaItem.fromUri(uri))
        p.prepare()
        if (startPositionMs > 0L) p.seekTo(startPositionMs)
        p.playWhenReady = true
    }

    /**
     * Idioma preferido de audio/subtítulos. ExoPlayer elige esa pista si el
     * contenido la trae (vale igual para streams y para descargas locales).
     * `subLang` puede ser "off" para no mostrar subtítulos.
     */
    fun setPreferredLanguages(audioLang: String, subLang: String) {
        val p = _player ?: return
        p.trackSelectionParameters = p.trackSelectionParameters.buildUpon().apply {
            if (audioLang.isNotBlank()) setPreferredAudioLanguage(audioLang)
            when {
                subLang == "off" -> setTrackTypeDisabled(androidx.media3.common.C.TRACK_TYPE_TEXT, true)
                subLang.isNotBlank() -> {
                    setTrackTypeDisabled(androidx.media3.common.C.TRACK_TYPE_TEXT, false)
                    setPreferredTextLanguage(subLang)
                }
            }
        }.build()
    }

    fun pause() { _player?.pause() }
    fun stop() {
        _player?.stop()
        _player?.clearMediaItems()
        currentUrl = null
    }

    val currentPosition: Long get() = _player?.currentPosition ?: 0L
    val duration: Long get() = _player?.duration?.takeIf { it > 0 } ?: 0L
    val isPlaying: Boolean get() = _player?.isPlaying == true

    fun release() {
        _player?.release()
        _player = null
        currentUrl = null
    }
}
