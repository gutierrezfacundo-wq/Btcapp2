package com.iptv.player.ui.stremio

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.outlined.Bolt
import androidx.compose.material.icons.outlined.ChildCare
import androidx.compose.material.icons.outlined.FavoriteBorder
import androidx.compose.material.icons.outlined.Block
import androidx.compose.material.icons.outlined.CloudDownload
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Extension
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.iptv.player.data.stremio.AccountInfo
import com.iptv.player.data.stremio.Addon
import com.iptv.player.data.stremio.Catalog
import com.iptv.player.data.stremio.DebridCreds
import com.iptv.player.data.stremio.DebridKind
import com.iptv.player.data.stremio.Meta
import com.iptv.player.data.stremio.MetaPreview
import com.iptv.player.data.stremio.RdDeviceCode
import com.iptv.player.data.stremio.Stremio
import com.iptv.player.data.stremio.Stream
import com.iptv.player.data.stremio.Video
import com.iptv.player.di.AppContainer
import com.iptv.player.ui.components.PosterCard
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit

// Complementos de Stremio + TorBox / Real-Debrid en el teléfono (misma lógica
// que la app de la TV). La app no trae complementos: se agregan por URL.

private val TYPE_LABEL = mapOf("movie" to "Películas", "series" to "Series", "tv" to "TV", "channel" to "Canales")
private const val MAX_ROWS = 16

private data class Row(val key: String, val title: String, val items: List<MetaPreview>?)

/** Búsqueda que se conserva al volver de una ficha (por pantalla: todo / películas / series). */
private val lastQuery = HashMap<String, String>()

// ===================== Explorar =====================

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ExploreScreen(
    container: AppContainer,
    onOpenMeta: (type: String, id: String, name: String) -> Unit,
    onOpenAddons: () -> Unit,
    onBack: () -> Unit,
) {
    val kids by container.preferencesStore.kidsMode.collectAsState(initial = false)
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Explorar") },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Volver") } },
                actions = { if (!kids) IconButton(onClick = onOpenAddons) { Icon(Icons.Outlined.Extension, "Complementos") } },
            )
        },
    ) { pad ->
        Box(Modifier.fillMaxSize().padding(pad)) { ExploreContent(container, null, onOpenMeta, onOpenAddons) }
    }
}

/**
 * Filas de los catálogos de los complementos + buscador. `only` ("movie" /
 * "series") la limita a un tipo: así se usa también como sección Películas o
 * Series cuando salen de Explorar (opción en Complementos).
 */
@Composable
fun ExploreContent(
    container: AppContainer,
    only: String?,
    onOpenMeta: (type: String, id: String, name: String) -> Unit,
    onOpenAddons: () -> Unit,
) {
    val addons by container.stremioStore.addons.collectAsState()
    val kids by container.preferencesStore.kidsMode.collectAsState(initial = false)
    val kidsTitles by container.stremioStore.kidsTitles.collectAsState()
    val qKey = only ?: "all"
    var query by rememberSaveable(qKey) { mutableStateOf(lastQuery[qKey].orEmpty()) }
    var debounced by remember(qKey) { mutableStateOf(lastQuery[qKey].orEmpty().trim()) }
    LaunchedEffect(query) {
        lastQuery[qKey] = query
        delay(500)
        debounced = query.trim()
    }
    val searching = debounced.length >= 2
    val defs: List<Triple<String, String, Pair<Addon, Catalog>>> = remember(addons, debounced, kids, only) {
        if (kids) emptyList()
        else if (searching) addons.flatMap { a ->
            Stremio.searchable(a).filter { only == null || it.type == only }
                .map { c -> Triple("s|${a.base}|${c.type}|${c.id}", "${TYPE_LABEL[c.type] ?: c.type} · ${a.name}", a to c) }
        } else addons.flatMap { a ->
            Stremio.browsable(a).filter { only == null || it.type == only }
                .map { c -> Triple("${a.base}|${c.type}|${c.id}", "${c.name ?: c.id} · ${TYPE_LABEL[c.type] ?: c.type}", a to c) }
        }.take(MAX_ROWS)
    }
    val rows = remember(defs) { mutableStateListOf<Row>().apply { addAll(defs.map { Row(it.first, it.second, null) }) } }
    LaunchedEffect(defs) {
        val sem = Semaphore(4)
        defs.forEachIndexed { i, (key, _, ac) ->
            launch {
                val items = sem.withPermit {
                    runCatching {
                        container.stremio.catalog(ac.first, ac.second, if (searching) mapOf("search" to debounced) else emptyMap()).take(40)
                    }.getOrDefault(emptyList())
                }
                if (i < rows.size && rows[i].key == key) rows[i] = rows[i].copy(items = items)
            }
        }
    }
    // Modo Felix: solo lo marcado como apto, sin buscador ni complementos.
    val shown = if (kids) listOf("movie", "series").filter { only == null || it == only }.map { t ->
        Row("kids|$t", "Para Felix · ${TYPE_LABEL[t]}", kidsTitles.filter { it.type == t }.map { MetaPreview(it.id, it.type, it.name, it.poster, null, null) })
    }.filter { it.items!!.isNotEmpty() } else rows.filter { it.items == null || it.items.isNotEmpty() }

    Column(Modifier.fillMaxSize()) {
        if (kids && shown.isEmpty()) {
            Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
                Text("Todavía no hay películas ni series de Explorar marcadas para Felix.")
            }
            return@Column
        }
        if (addons.isEmpty() && !kids) {
            Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                Text("Todavía no agregaste complementos.", style = MaterialTheme.typography.titleMedium)
                Text("Sumá catálogos y fuentes desde Complementos.", Modifier.padding(top = 8.dp))
                Button(onClick = onOpenAddons, modifier = Modifier.padding(top = 16.dp)) { Text("Complementos") }
            }
            return@Column
        }
        if (!kids) OutlinedTextField(
            value = query, onValueChange = { query = it }, singleLine = true,
            leadingIcon = { Icon(Icons.Outlined.Search, null) },
            placeholder = { Text(when (only) { "movie" -> "Buscar películas…"; "series" -> "Buscar series…"; else -> "Buscar películas y series…" }) },
            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
        )
        if (shown.isEmpty()) {
            Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
                Text(if (searching) "Sin resultados para «$debounced»" else "Tus complementos no traen catálogos para mostrar.")
            }
        } else LazyColumn(Modifier.fillMaxSize()) {
            items(shown, key = { it.key }) { r ->
                Text(r.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold,
                    modifier = Modifier.padding(start = 16.dp, top = 12.dp))
                val items = r.items
                if (items == null) {
                    Box(Modifier.fillMaxWidth().height(80.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(28.dp)) }
                } else LazyRow(contentPadding = PaddingValues(horizontal = 8.dp)) {
                    items(items, key = { it.id }) { m ->
                        PosterCard(
                            title = m.name + (m.releaseInfo?.let { " ($it)" } ?: ""),
                            posterUrl = m.poster,
                            badge = m.imdbRating?.let { "★ $it" },
                            onClick = { onOpenMeta(m.type, m.id, m.name) },
                        )
                    }
                }
            }
        }
    }
}

// ===================== Ficha =====================

private val LANG_BADGE = mapOf("lat" to "LATINO", "cast" to "CASTELLANO", "es" to "ESPAÑOL", "multi" to "MULTI")
private val KIND_BADGE = mapOf(Stream.Kind.DIRECT to "DIRECTO", Stream.Kind.TORRENT to "TORRENT", Stream.Kind.EXTERNAL to "WEB", Stream.Kind.UNSUPPORTED to "—")

private data class Resolving(val progress: Double?, val error: String? = null, val started: Boolean = false)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MetaScreen(
    container: AppContainer,
    type: String,
    id: String,
    name: String,
    onPlay: (url: String, title: String) -> Unit,
    onOpenAddons: () -> Unit,
    onBack: () -> Unit,
) {
    val addons by container.stremioStore.addons.collectAsState()
    val debridMap by container.stremioStore.debrid.collectAsState()
    val debridMain by container.stremioStore.main.collectAsState()
    val creds: DebridCreds? = debridMain?.let { debridMap[it] }
    val prefAudio by container.preferencesStore.prefAudioLang.collectAsState(initial = "")
    val kids by container.preferencesStore.kidsMode.collectAsState(initial = false)
    val prefer = if (kids) "es" else prefAudio.lowercase().take(2)
    val scope = rememberCoroutineScope()
    val kidsTitles by container.stremioStore.kidsTitles.collectAsState()
    val isKidsOk = kidsTitles.any { it.type == type && it.id == id }
    // Modo Felix: solo lo marcado como apto.
    LaunchedEffect(kids, isKidsOk) { if (kids && !isKidsOk) onBack() }
    val favId = com.iptv.player.data.stremio.StremioStore.favId(type, id)
    val isFav by container.database.favoriteDao().isFavorite(favId).collectAsState(initial = false)

    var meta by remember { mutableStateOf<Meta?>(null) }
    var metaDone by remember { mutableStateOf(false) }
    LaunchedEffect(addons, type, id) {
        meta = runCatching { container.stremio.meta(addons, type, id) }.getOrNull()
        metaDone = true
    }
    val title = meta?.name ?: name
    val isSeries = type == "series" || (meta?.videos?.isNotEmpty() == true)
    val videos = meta?.videos.orEmpty()
    val seasons = remember(videos) { videos.map { it.season ?: 0 }.distinct().sortedWith(compareBy<Int>({ it == 0 }, { it })) }
    var season by rememberSaveable { mutableStateOf<Int?>(null) }
    LaunchedEffect(seasons) { if (season == null && seasons.isNotEmpty()) season = seasons[0] }
    var episodeId by rememberSaveable { mutableStateOf<String?>(null) }
    val episode: Video? = videos.firstOrNull { it.id == episodeId }

    // Enlaces de la película o del episodio elegido.
    val streamId = if (isSeries) episode?.id else id
    var streams by remember { mutableStateOf<List<Stream>?>(null) }
    var ready by remember { mutableStateOf<Set<String>>(emptySet()) }
    LaunchedEffect(streamId, metaDone, addons) {
        streams = null; ready = emptySet()
        if (streamId == null || !metaDone) return@LaunchedEffect
        val list = runCatching { container.stremio.streams(addons, if (isSeries) "series" else type, streamId) }.getOrDefault(emptyList())
        streams = list
        creds?.let { c -> ready = container.debrid.readyHashes(c, list.mapNotNull { it.infoHash }) }
    }
    val runtimeMin = Stremio.runtimeMinutes(meta?.runtime)
    val isHeavy: (Stream) -> Boolean = { s -> Stremio.heavy(s, if (isSeries) null else runtimeMin, isSeries) }
    val sorted = remember(streams, prefer, ready, runtimeMin) {
        Stremio.sort(streams.orEmpty(), prefer, isHeavy) { s -> s.infoHash?.lowercase() in ready }
    }

    // Preparar un torrent en el servicio y reproducir.
    var resolving by remember { mutableStateOf<Resolving?>(null) }
    var job by remember { mutableStateOf<Job?>(null) }
    fun play(url: String) {
        val epTitle = if (isSeries && episode != null) "$title · ${episode.label}" else title
        container.playbackController.setSingle(epTitle, url, meta?.poster, "stremio:$id")
        onPlay(url, epTitle)
    }
    fun pick(s: Stream) {
        when (s.kind) {
            Stream.Kind.DIRECT -> play(s.url!!)
            Stream.Kind.TORRENT -> {
                val c = creds
                if (c == null) { resolving = Resolving(null, "Para ver este enlace vinculá TorBox o Real-Debrid en Complementos."); return }
                resolving = Resolving(null)
                job = scope.launch {
                    try {
                        val url = container.debrid.resolve(c, s.magnet, s.filename, s.fileIdx) { p ->
                            resolving = Resolving(p, started = true)
                        }
                        resolving = null
                        play(url)
                    } catch (e: kotlinx.coroutines.CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        resolving = Resolving(null, e.message ?: "No se pudo reproducir.")
                    }
                }
            }
            else -> resolving = Resolving(null, "Este enlace se abre fuera de la app (YouTube o una web).")
        }
    }
    fun cancel() { job?.cancel(); job = null; resolving = null }

    BackHandler {
        when {
            resolving != null -> cancel()
            isSeries && episodeId != null -> episodeId = null
            else -> onBack()
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = {
                    IconButton(onClick = { if (isSeries && episodeId != null) episodeId = null else onBack() }) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Volver")
                    }
                },
            )
        },
    ) { pad ->
        if (!metaDone) {
            Box(Modifier.fillMaxSize().padding(pad), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
            return@Scaffold
        }
        LazyColumn(Modifier.fillMaxSize().padding(pad), contentPadding = PaddingValues(bottom = 24.dp)) {
            item {
                Row(Modifier.padding(16.dp)) {
                    Box(Modifier.width(110.dp).aspectRatio(2f / 3f).clip(RoundedCornerShape(10.dp)).background(Color(0xFF222226))) {
                        meta?.poster?.let { AsyncImage(it, null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize()) }
                    }
                    Column(Modifier.padding(start = 14.dp)) {
                        Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                        Text(
                            listOfNotNull(meta?.imdbRating?.let { "★ $it" }, meta?.releaseInfo, meta?.runtime, meta?.genres?.take(3)?.joinToString(", ")?.ifEmpty { null },
                                creds?.let { "⚡ ${it.kind.label}" }).joinToString(" · "),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.7f),
                            modifier = Modifier.padding(top = 4.dp),
                        )
                        meta?.description?.let { Text(it, style = MaterialTheme.typography.bodyMedium, maxLines = 6, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 8.dp)) }
                    }
                }
                Row(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(
                        selected = isFav,
                        onClick = {
                            scope.launch {
                                val dao = container.database.favoriteDao()
                                if (isFav) dao.remove(favId)
                                else dao.upsert(com.iptv.player.data.local.FavoriteEntity(
                                    favId, title, favId, meta?.poster,
                                    (if (isSeries) com.iptv.player.data.model.MediaKind.SERIES_EPISODE else com.iptv.player.data.model.MediaKind.MOVIE).ordinal,
                                ))
                            }
                        },
                        leadingIcon = { Icon(if (isFav) Icons.Filled.Favorite else Icons.Outlined.FavoriteBorder, null) },
                        label = { Text(if (isFav) "En favoritos" else "Favorito") },
                    )
                    if (!kids) FilterChip(
                        selected = isKidsOk,
                        onClick = { container.stremioStore.toggleKids(com.iptv.player.data.stremio.StremioStore.Title(type, id, title, meta?.poster)) },
                        leadingIcon = { Icon(Icons.Outlined.ChildCare, null) },
                        label = { Text(if (isKidsOk) "Apto para Felix ✓" else "Apto para Felix") },
                    )
                }
            }
            if (isSeries && episode == null) {
                if (seasons.size > 1) item {
                    LazyRow(contentPadding = PaddingValues(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        items(seasons) { s ->
                            FilterChip(selected = s == season, onClick = { season = s }, label = { Text(if (s == 0) "Especiales" else "Temporada $s") })
                        }
                    }
                }
                val eps = videos.filter { (it.season ?: 0) == season }.sortedBy { it.episode ?: 0 }
                if (eps.isEmpty()) item { Text("Sin episodios", Modifier.padding(16.dp)) }
                items(eps, key = { it.id }) { v ->
                    Row(
                        Modifier.fillMaxWidth().clickable { episodeId = v.id }.padding(horizontal = 16.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("E${(v.episode ?: 0).toString().padStart(2, '0')}", fontWeight = FontWeight.Bold, modifier = Modifier.width(48.dp))
                        Column(Modifier.weight(1f)) {
                            Text(v.title ?: "Episodio ${v.episode ?: ""}", maxLines = 1, overflow = TextOverflow.Ellipsis)
                            v.overview?.let { Text(it, style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.6f)) }
                        }
                        Icon(Icons.Outlined.PlayArrow, null)
                    }
                    HorizontalDivider()
                }
            } else {
                if (isSeries && episode != null) item {
                    Text("${episode.label} — elegí un enlace", fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
                }
                val list = streams
                when {
                    list == null -> item {
                        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                            CircularProgressIndicator(Modifier.size(22.dp)); Spacer(Modifier.width(10.dp)); Text("Buscando enlaces en tus complementos…")
                        }
                    }
                    sorted.isEmpty() -> item { Text("Tus complementos no tienen enlaces para ${if (isSeries) "este episodio" else "este título"}.", Modifier.padding(16.dp)) }
                    else -> items(sorted.size) { i -> StreamRow(sorted[i], sorted[i].infoHash?.lowercase() in ready, isHeavy(sorted[i])) { pick(sorted[i]) } }
                }
            }
        }
    }

    resolving?.let { r ->
        AlertDialog(
            onDismissRequest = { cancel() },
            title = {
                Text(when {
                    r.error != null -> "No se pudo reproducir"
                    r.started -> "Preparando en ${creds?.kind?.label ?: "el servicio"}…" + (r.progress?.let { " ${(it * 100).toInt()}%" } ?: "")
                    else -> "Pidiéndolo a ${creds?.kind?.label ?: "el servicio"}…"
                })
            },
            text = {
                Column {
                    if (r.error == null) {
                        if (r.progress != null) LinearProgressIndicator(progress = { r.progress.toFloat() }, modifier = Modifier.fillMaxWidth())
                        else LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                        Spacer(Modifier.height(12.dp))
                    }
                    Text(r.error ?: if (r.started)
                        "El servicio todavía no lo tenía: lo está bajando en sus servidores. Podés esperar o elegir otro enlace (los marcados ⚡ arrancan enseguida)."
                    else "Si el servicio ya lo tiene, arranca en unos segundos.")
                }
            },
            confirmButton = { TextButton(onClick = { cancel() }) { Text(if (r.error != null) "Volver a los enlaces" else "Cancelar") } },
            dismissButton = {
                if (r.error != null && creds == null) TextButton(onClick = { cancel(); onOpenAddons() }) { Text("Complementos") }
            },
        )
    }
}

@Composable
private fun StreamRow(s: Stream, isReady: Boolean, heavy: Boolean, onClick: () -> Unit) {
    val lang = Stremio.lang(s)
    val q = Stremio.quality(s)
    val gb = Stremio.sizeGb(s)
    val lines = listOfNotNull(s.title).flatMap { it.split("\n") }.map { it.trim() }.filter { it.isNotEmpty() }
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            lang?.let { LANG_BADGE[it] } ?: KIND_BADGE[s.kind].orEmpty(),
            style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold,
            color = if (lang != null) Color(0xFF1A1407) else MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.width(92.dp).clip(RoundedCornerShape(6.dp))
                .background(if (lang != null) Color(0xFFD8B46A) else MaterialTheme.colorScheme.surfaceVariant)
                .padding(horizontal = 6.dp, vertical = 3.dp),
            maxLines = 1,
        )
        Spacer(Modifier.width(10.dp))
        Icon(
            when { s.kind == Stream.Kind.DIRECT -> Icons.Outlined.PlayArrow; isReady -> Icons.Outlined.Bolt; s.kind == Stream.Kind.TORRENT -> Icons.Outlined.CloudDownload; else -> Icons.Outlined.Block },
            null,
        )
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text(listOfNotNull(q, s.name?.lineSequence()?.firstOrNull()).joinToString(" · "), fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                (listOfNotNull(if (heavy) "⚠ Muy pesado: puede trabarse" else null, if (isReady) "Listo al instante" else null) + lines.take(2)).joinToString(" · "),
                style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis,
                color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.65f),
            )
        }
        gb?.let { Text(if (it >= 1) "%.1f GB".format(it) else "${(it * 1000).toInt()} MB", style = MaterialTheme.typography.bodySmall) }
    }
    HorizontalDivider()
}

// ===================== Complementos y cuentas =====================

private const val CINEMETA = "https://v3-cinemeta.strem.io/manifest.json"

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AddonsScreen(container: AppContainer, onBack: () -> Unit) {
    val store = container.stremioStore
    val addons by store.addons.collectAsState()
    val debridMap by store.debrid.collectAsState()
    val main by store.main.collectAsState()
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    val kids by container.preferencesStore.kidsMode.collectAsState(initial = false)
    LaunchedEffect(kids) { if (kids) onBack() }

    var url by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var msg by remember { mutableStateOf<Pair<Boolean, String>?>(null) }
    fun add(u: String) {
        if (u.isBlank()) return
        busy = true; msg = null
        scope.launch {
            msg = try {
                val a = container.stremio.manifest(u)
                store.addAddon(a); url = ""
                true to "Agregado: ${a.name}"
            } catch (e: Exception) { false to (e.message ?: "No se pudo agregar.") }
            busy = false
        }
    }

    val info = remember { mutableStateOf<Map<DebridKind, Any>>(emptyMap()) }
    LaunchedEffect(debridMap.keys) {
        for ((k, c) in debridMap) launch {
            val r: Any = runCatching { container.debrid.accountInfo(c) }.getOrElse { it.message ?: "Error" }
            info.value = info.value + (k to r)
        }
    }
    var tbKey by rememberSaveable { mutableStateOf("") }
    var rdToken by rememberSaveable { mutableStateOf("") }
    var linkMsg by remember { mutableStateOf<Map<DebridKind, String>>(emptyMap()) }
    fun link(c: DebridCreds) {
        linkMsg = linkMsg + (c.kind to "Verificando…")
        scope.launch {
            try {
                val i = container.debrid.accountInfo(c)
                store.setDebrid(c)
                info.value = info.value + (c.kind to i)
                linkMsg = linkMsg + (c.kind to if (i.premium) "" else "Vinculada, pero la cuenta no tiene un plan activo.")
                if (c.kind == DebridKind.TORBOX) tbKey = "" else rdToken = ""
            } catch (e: Exception) {
                linkMsg = linkMsg + (c.kind to (e.message ?: "No se pudo vincular."))
            }
        }
    }
    var rdCode by remember { mutableStateOf<RdDeviceCode?>(null) }
    var rdJob by remember { mutableStateOf<Job?>(null) }
    fun startRd() {
        rdJob?.cancel()
        linkMsg = linkMsg + (DebridKind.REALDEBRID to "Pidiendo código…")
        rdJob = scope.launch {
            try {
                val code = container.debrid.rdDeviceStart()
                rdCode = code
                linkMsg = linkMsg + (DebridKind.REALDEBRID to "")
                val c = container.debrid.rdDeviceWait(code)
                rdCode = null
                link(c)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                rdCode = null
                linkMsg = linkMsg + (DebridKind.REALDEBRID to (e.message ?: "No se pudo vincular."))
            }
        }
    }
    BackHandler { if (rdCode != null) { rdJob?.cancel(); rdCode = null } else onBack() }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Complementos") },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Volver") } },
            )
        },
    ) { pad ->
        LazyColumn(Modifier.fillMaxSize().padding(pad), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item {
                Text("Agregá complementos de Stremio pegando su dirección (la que termina en manifest.json).", style = MaterialTheme.typography.bodyMedium)
            }
            item {
                OutlinedTextField(value = url, onValueChange = { url = it }, singleLine = true, placeholder = { Text("https://…/manifest.json") }, modifier = Modifier.fillMaxWidth())
                Button(onClick = { add(url) }, enabled = !busy, modifier = Modifier.padding(top = 8.dp)) { Text(if (busy) "Agregando…" else "Agregar") }
                msg?.let { (ok, t) -> Text(t, color = if (ok) Color(0xFF7FD18B) else MaterialTheme.colorScheme.error, modifier = Modifier.padding(top = 6.dp)) }
            }
            if (addons.none { it.base == Stremio.addonBase(CINEMETA) }) item {
                OutlinedButton(onClick = { add(CINEMETA) }, modifier = Modifier.fillMaxWidth()) {
                    Text("Sugerido: Cinemeta (catálogo oficial de películas y series)")
                }
            }
            items(addons, key = { it.base }) { a ->
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Outlined.Extension, null)
                    Column(Modifier.weight(1f).padding(horizontal = 10.dp)) {
                        Text(a.name + (a.version?.let { " · v$it" } ?: ""), fontWeight = FontWeight.SemiBold)
                        Text(a.description ?: a.base, style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                    IconButton(onClick = { store.removeAddon(a.base) }) { Icon(Icons.Outlined.Delete, "Quitar") }
                }
            }
            item { HorizontalDivider(Modifier.padding(vertical = 8.dp)) }
            item {
                val vodSource by store.vodSource.collectAsState()
                Text("Películas y Series", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                Text(
                    "De dónde salen las pestañas Películas y Series: de tu lista IPTV, o de Explorar (los catálogos de tus complementos, reproducidos con TorBox o Real-Debrid). En vivo sigue con la lista IPTV.",
                    style = MaterialTheme.typography.bodySmall,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 6.dp)) {
                    FilterChip(selected = vodSource == "iptv", onClick = { store.setVodSource("iptv") }, label = { Text("Lista IPTV") })
                    FilterChip(selected = vodSource == "explore", onClick = { store.setVodSource("explore") }, label = { Text("Explorar (complementos)") })
                }
            }
            item { HorizontalDivider(Modifier.padding(vertical = 8.dp)) }
            item {
                Text("TorBox y Real-Debrid", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                Text(
                    "Los enlaces de torrent se reproducen a través de tu cuenta: el servicio lo baja en sus servidores y el teléfono lo ve como cualquier película.",
                    style = MaterialTheme.typography.bodySmall,
                )
            }
            for (k in DebridKind.entries) item(key = "debrid-${k.name}") {
                val c = debridMap[k]
                Text(k.label + if (main == k && c != null) " · se usa para reproducir" else "", fontWeight = FontWeight.SemiBold)
                if (c != null) {
                    val i = info.value[k]
                    Text(
                        when (i) {
                            is AccountInfo -> "${i.name}${if (i.premium) " · plan activo" else " · sin plan activo"}${i.until?.let { " hasta ${it.take(10)}" } ?: ""}"
                            is String -> i
                            else -> "Verificando…"
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = if (i is String) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 6.dp)) {
                        if (main != k) OutlinedButton(onClick = { store.setMain(k) }) { Text("Usar para reproducir") }
                        TextButton(onClick = { store.removeDebrid(k) }) { Text("Desvincular") }
                    }
                } else if (k == DebridKind.TORBOX) {
                    OutlinedTextField(value = tbKey, onValueChange = { tbKey = it }, singleLine = true, placeholder = { Text("Clave de API (torbox.app/settings)") }, modifier = Modifier.fillMaxWidth())
                    Button(onClick = { if (tbKey.isNotBlank()) link(DebridCreds(k, tbKey.trim())) }, modifier = Modifier.padding(top = 6.dp)) { Text("Vincular TorBox") }
                } else {
                    val code = rdCode
                    if (code != null) {
                        Text("1. Abrí ${code.verificationUrl.removePrefix("https://")}", modifier = Modifier.padding(top = 6.dp))
                        Text("2. Escribí este código:")
                        Text(code.userCode, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = { runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(code.verificationUrl))) } }) { Text("Abrir la página") }
                            TextButton(onClick = { rdJob?.cancel(); rdCode = null }) { Text("Cancelar") }
                        }
                        Text("Esperando que lo confirmes…", style = MaterialTheme.typography.bodySmall)
                    } else {
                        Button(onClick = { startRd() }) { Text("Vincular con código") }
                    }
                    OutlinedTextField(value = rdToken, onValueChange = { rdToken = it }, singleLine = true, placeholder = { Text("O el token (real-debrid.com/apitoken)") }, modifier = Modifier.fillMaxWidth().padding(top = 6.dp))
                    OutlinedButton(onClick = { if (rdToken.isNotBlank()) link(DebridCreds(k, rdToken.trim())) }, modifier = Modifier.padding(top = 6.dp)) { Text("Vincular con token") }
                }
                linkMsg[k]?.takeIf { it.isNotEmpty() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 4.dp)) }
            }
        }
    }
}
