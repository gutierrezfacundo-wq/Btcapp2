package com.iptv.player.ui.home

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Favorite
import androidx.compose.material.icons.outlined.LiveTv
import androidx.compose.material.icons.outlined.ChildCare
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Movie
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Translate
import androidx.compose.material.icons.outlined.Explore
import androidx.compose.material.icons.outlined.Tv
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import coil.compose.AsyncImage
import com.iptv.player.R
import com.iptv.player.data.local.RecentEntity
import com.iptv.player.data.model.Category
import com.iptv.player.data.model.Channel
import com.iptv.player.data.model.MediaKind
import com.iptv.player.data.model.Movie
import com.iptv.player.data.model.SeriesInfo
import com.iptv.player.di.AppContainer
import androidx.media3.common.util.UnstableApi
import com.iptv.player.ui.components.ChannelRow
import com.iptv.player.ui.components.ChannelSearchBar
import com.iptv.player.ui.components.ConfirmDeleteDialog
import com.iptv.player.ui.components.KidsMarkDialog
import com.iptv.player.ui.components.LanguageSettingsDialog
import com.iptv.player.ui.components.MovieOptionsDialog
import com.iptv.player.ui.downloads.DownloadsTab
import com.iptv.player.ui.components.MiniPlayer
import com.iptv.player.ui.components.PinDialog
import com.iptv.player.ui.components.MultiSelectChipRow
import com.iptv.player.ui.components.PosterCard

/** ¿Hay red utilizable? Se usa para abrir la app en Descargas cuando no la hay. */
private fun isOnline(context: android.content.Context): Boolean = runCatching {
    val cm = context.getSystemService(android.net.ConnectivityManager::class.java)
    val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return false
    caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET)
}.getOrDefault(true)

private enum class HomeTab(val labelRes: Int, val icon: @Composable () -> Unit) {
    Live(R.string.nav_live, { Icon(Icons.Outlined.Tv, null) }),
    Movies(R.string.nav_movies, { Icon(Icons.Outlined.Movie, null) }),
    Series(R.string.nav_series, { Icon(Icons.Outlined.LiveTv, null) }),
    Favorites(R.string.nav_favorites, { Icon(Icons.Outlined.Favorite, null) }),
    Downloads(R.string.nav_downloads, { Icon(Icons.Outlined.Download, null) }),
}

@OptIn(ExperimentalMaterial3Api::class, UnstableApi::class)
@Composable
fun HomeScreen(
    container: AppContainer,
    onPlay: (url: String, title: String) -> Unit,
    onOpenSeries: (id: String, title: String) -> Unit,
    onOpenPlaylists: () -> Unit,
    onOpenExplore: () -> Unit = {},
    onOpenMeta: (type: String, id: String, name: String) -> Unit = { _, _, _ -> },
) {
    val vm: HomeViewModel = viewModel(factory = HomeViewModel.Factory(container))
    val state by vm.state.collectAsState()
    val favorites by vm.favorites.collectAsState()
    val recents by vm.recents.collectAsState()
    val activePlaylistName by vm.activePlaylistName.collectAsState()
    val activeQueue by container.playbackController.queue.collectAsState()
    val playerVisible by container.playbackController.playerVisible.collectAsState()
    val displayLiveChannels by vm.displayLiveChannels.collectAsState()
    val displayLiveCategories by vm.displayLiveCategories.collectAsState()
    val channelPrefs by vm.channelPrefs.collectAsState()
    val hiddenCategories by vm.hiddenCategories.collectAsState()
    val epgMap by vm.epgMap.collectAsState()
    var tab by rememberSaveable { mutableStateOf(HomeTab.Live) }
    var showGuide by rememberSaveable { mutableStateOf(false) }
    var channelForOptions by remember { mutableStateOf<Channel?>(null) }
    var channelForCollection by remember { mutableStateOf<Channel?>(null) }
    var showHiddenManager by remember { mutableStateOf(false) }

    // Modo Felix (niños)
    val kids by vm.kidsState.collectAsState()
    val parentalPin by vm.parentalPin.collectAsState()
    val displayMovies by vm.displayMovies.collectAsState()
    val displaySeries by vm.displaySeries.collectAsState()
    val displayMovieCategories by vm.displayMovieCategories.collectAsState()
    val displaySeriesCategories by vm.displaySeriesCategories.collectAsState()
    val movieIndex by vm.movieIndex.collectAsState()
    val seriesIndex by vm.seriesIndex.collectAsState()
    val preferLang by vm.preferLang.collectAsState()
    val vodSource by container.stremioStore.vodSource.collectAsState()
    var seriesForVersions by remember { mutableStateOf<com.iptv.player.data.model.SeriesInfo?>(null) }
    var showPinSetup by remember { mutableStateOf(false) }
    var showPinVerify by remember { mutableStateOf(false) }
    var channelForKids by remember { mutableStateOf<Channel?>(null) }
    var movieForKids by remember { mutableStateOf<Movie?>(null) }
    var seriesForKids by remember { mutableStateOf<com.iptv.player.data.model.SeriesInfo?>(null) }
    val visibleTabs = if (kids.on) listOf(HomeTab.Live, HomeTab.Movies, HomeTab.Series) else HomeTab.entries.toList()
    LaunchedEffect(kids.on) { if (kids.on && tab !in visibleTabs) tab = HomeTab.Live }
    // Menú de opciones de una película (descarga + Felix)
    var movieForOptions by remember { mutableStateOf<Movie?>(null) }
    val downloadsById by vm.downloadsById.collectAsState()
    var showLanguageSettings by remember { mutableStateOf(false) }
    var confirmDeleteMovie by remember { mutableStateOf<Movie?>(null) }
    val prefAudioLang by vm.prefAudioLang.collectAsState()
    val prefSubLang by vm.prefSubLang.collectAsState()
    val subtitleSize by vm.subtitleSize.collectAsState()

    // Arranque sin conexión: si hay contenido descargado, abrimos directamente
    // Descargas (es lo único reproducible). Solo la primera composición.
    var offlineChecked by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(downloadsById.isNotEmpty()) {
        if (offlineChecked || kids.on) return@LaunchedEffect
        val hasDownloads = downloadsById.values.any { it.isComplete }
        if (hasDownloads && !isOnline(container.appContext)) {
            tab = HomeTab.Downloads
        }
        if (downloadsById.isNotEmpty()) offlineChecked = true
    }

    if (showGuide) {
        val liveChannels = displayLiveChannels
        val epg by container.epgRepository.cache.collectAsState()
        BackHandler { showGuide = false }
        EpgGuide(
            channels = liveChannels,
            epg = epg,
            epgIdOf = { ch -> epgMap[ch.id] ?: ch.tvgId },
            onPlayChannel = { idx ->
                vm.playLive(liveChannels, idx)
                val ch = liveChannels[idx]
                showGuide = false
                onPlay(ch.streamUrl, ch.name)
            },
            onPlayCatchup = { ch, program ->
                val source = state.source
                val streamId = ch.xtreamStreamId
                if (source is com.iptv.player.data.model.SourceConfig.Xtream && streamId != null) {
                    val durationMin =
                        ((program.stopEpochMs - program.startEpochMs) / 60_000L).toInt().coerceAtLeast(1)
                    val url = source.streamTimeshift(streamId, program.startEpochMs, durationMin)
                    val title = "${ch.name} — ${program.title}"
                    vm.playSingle(title, url, ch.logoUrl)
                    showGuide = false
                    onPlay(url, title)
                }
            },
            onBack = { showGuide = false },
        )
        return
    }

    val isLandscape = androidx.compose.ui.platform.LocalConfiguration.current.orientation ==
        android.content.res.Configuration.ORIENTATION_LANDSCAPE

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(activePlaylistName ?: stringResource(R.string.app_name)) },
                actions = {
                    IconButton(onClick = { showGuide = true }) {
                        Icon(Icons.Filled.DateRange, contentDescription = "Guía")
                    }
                    if (kids.on) {
                        // Salir del modo Felix: pide el PIN (si hay).
                        IconButton(onClick = {
                            if (parentalPin.isEmpty()) vm.setKidsMode(false) else showPinVerify = true
                        }) {
                            Icon(Icons.Outlined.Lock, contentDescription = "Salir del modo Felix")
                        }
                        // En modo Felix, Explorar muestra solo lo marcado como apto.
                        IconButton(onClick = onOpenExplore) {
                            Icon(Icons.Outlined.Explore, contentDescription = "Explorar")
                        }
                    } else {
                        IconButton(onClick = {
                            if (parentalPin.isEmpty()) showPinSetup = true else vm.setKidsMode(true)
                        }) {
                            Icon(Icons.Outlined.ChildCare, contentDescription = "Modo Felix")
                        }
                        IconButton(onClick = onOpenExplore) {
                            Icon(Icons.Outlined.Explore, contentDescription = "Explorar (complementos)")
                        }
                        IconButton(onClick = { showLanguageSettings = true }) {
                            Icon(Icons.Outlined.Translate, contentDescription = "Idioma preferido")
                        }
                        IconButton(onClick = vm::refresh) {
                            Icon(Icons.Outlined.Refresh, contentDescription = "Recargar")
                        }
                        IconButton(onClick = onOpenPlaylists) {
                            Icon(Icons.AutoMirrored.Filled.List, contentDescription = "Mis listas")
                        }
                    }
                },
            )
        },
        bottomBar = {
            Column {
                val q = activeQueue
                if (q != null && !playerVisible) {
                    MiniPlayer(
                        player = container.playbackManager.player,
                        title = q.title,
                        onExpand = { onPlay(q.streamUrl, q.title) },
                        onClose = {
                            container.playbackManager.stop()
                            container.playbackController.clear()
                        },
                    )
                }
                if (!isLandscape) {
                    NavigationBar {
                        visibleTabs.forEach { entry ->
                            NavigationBarItem(
                                selected = tab == entry,
                                onClick = { tab = entry },
                                icon = entry.icon,
                                label = { Text(stringResource(entry.labelRes)) },
                            )
                        }
                    }
                }
            }
        },
    ) { padding ->
        Row(modifier = Modifier.fillMaxSize().padding(padding)) {
            if (isLandscape) {
                NavigationRail {
                    visibleTabs.forEach { entry ->
                        NavigationRailItem(
                            selected = tab == entry,
                            onClick = { tab = entry },
                            icon = entry.icon,
                            label = { Text(stringResource(entry.labelRes)) },
                        )
                    }
                }
            }
            Box(modifier = Modifier.fillMaxSize().weight(1f)) {
            when {
                // Descargas va SIEMPRE primero: es lo único que funciona sin
                // internet, así que no puede quedar detrás del spinner ni del
                // cartel de error del catálogo.
                tab == HomeTab.Downloads -> DownloadsTab(
                    vm = vm,
                    onPlayLocal = { path, title ->
                        vm.playSingle(title, path, null)
                        onPlay(path, title)
                    },
                )
                state.loading -> LoadingBox()
                state.error != null -> ErrorBox(
                    msg = state.error!!,
                    downloadCount = downloadsById.values.count { it.isComplete },
                    onOpenDownloads = { tab = HomeTab.Downloads },
                )
                else -> when (tab) {
                    HomeTab.Live -> LiveTab(
                        channels = displayLiveChannels,
                        categories = displayLiveCategories,
                        recents = if (kids.on) emptyList() else recents,
                        channelQuality = state.channelQuality,
                        availableQualities = state.availableQualities,
                        isFavorite = vm::isFavorite,
                        nowPlaying = vm::nowPlayingFor,
                        onToggleFavorite = vm::toggleFavorite,
                        onPlayChannel = { filtered, idx ->
                            vm.playLive(filtered, idx)
                            val ch = filtered[idx]
                            onPlay(ch.streamUrl, ch.name)
                        },
                        onResumeRecent = { item ->
                            when (item.kindOrdinal) {
                                MediaKind.LIVE.ordinal -> vm.resumeRecentAsLive(item, displayLiveChannels)
                                else -> vm.resumeRecent(item)
                            }
                            onPlay(item.streamUrl, item.title)
                        },
                        onRemoveRecent = vm::removeRecent,
                        onLongPressChannel = { if (!kids.on) channelForOptions = it },
                        onLongPressCategory = { if (!kids.on) vm.setCategoryHidden(it, true) },
                        onOpenHidden = { if (!kids.on) showHiddenManager = true },
                        hiddenCount = if (kids.on) 0 else hiddenCategories.size +
                            channelPrefs.values.count { it.hidden },
                        compactRecents = isLandscape,
                    )
                    // Películas y Series desde Explorar (opción en Complementos).
                    HomeTab.Movies, HomeTab.Series -> if (vodSource == "explore") com.iptv.player.ui.stremio.ExploreContent(
                        container = container,
                        only = if (tab == HomeTab.Movies) "movie" else "series",
                        onOpenMeta = onOpenMeta,
                        onOpenAddons = onOpenExplore,
                    ) else if (tab == HomeTab.Movies) MoviesTab(
                        index = movieIndex,
                        total = displayMovies.size,
                        categories = displayMovieCategories,
                        prefer = preferLang,
                        onPlay = { movie ->
                            vm.playSingle(movie.name, movie.streamUrl, movie.posterUrl, movie.id)
                            onPlay(movie.streamUrl, movie.name)
                        },
                        onLongPress = { if (!kids.on) movieForOptions = it },
                        loadError = state.catalog.moviesError,
                        onRetry = vm::refresh,
                    )
                    else SeriesTab(
                        index = seriesIndex,
                        total = displaySeries.size,
                        categories = displaySeriesCategories,
                        prefer = preferLang,
                        onOpen = { onOpenSeries(it.id, it.name) },
                        onLongPress = { if (!kids.on) seriesForVersions = it },
                        loadError = state.catalog.seriesError,
                        onRetry = vm::refresh,
                    )
                    HomeTab.Favorites -> FavoritesAndCollectionsTab(vm = vm, onPlay = onPlay, onOpenMeta = onOpenMeta)
                    // Downloads ya se resolvió arriba (funciona sin internet).
                    HomeTab.Downloads -> Unit
                }
            }
            }
        }
    }

    val optionsChannel = channelForOptions
    if (optionsChannel != null) {
        val pref = channelPrefs[optionsChannel.id]
        ChannelOptionsDialog(
            channel = optionsChannel,
            currentCustomName = pref?.customName,
            currentNumber = pref?.customNumber,
            currentEpgId = epgMap[optionsChannel.id],
            availableEpgIds = vm.availableEpgIds(),
            onAddToCollection = {
                channelForCollection = optionsChannel
                channelForOptions = null
            },
            onRename = { vm.renameChannel(optionsChannel.id, it) },
            onSetNumber = { vm.setChannelNumber(optionsChannel.id, it) },
            onHide = { vm.setChannelHidden(optionsChannel.id, true) },
            onSetEpg = { vm.setEpgMapping(optionsChannel.id, it) },
            onDismiss = { channelForOptions = null },
            onKidsMark = { channelForKids = optionsChannel },
        )
    }

    // ===== Modo Felix: PIN y marcado de contenido apto =====
    if (showPinSetup) {
        PinDialog(
            mode = "set",
            title = "PIN parental",
            onSuccess = { pin ->
                vm.setParentalPin(pin)
                vm.setKidsMode(true)
                showPinSetup = false
            },
            onDismiss = { showPinSetup = false },
        )
    }
    if (showPinVerify) {
        PinDialog(
            mode = "verify",
            expected = parentalPin,
            title = "Salir del modo Felix",
            onSuccess = {
                vm.setKidsMode(false)
                showPinVerify = false
            },
            onDismiss = { showPinVerify = false },
        )
    }
    val kidsChannel = channelForKids
    if (kidsChannel != null) {
        KidsMarkDialog(
            title = kidsChannel.name,
            categoryName = kidsChannel.groupTitle,
            itemAllowed = kidsChannel.id in kids.items,
            categoryAllowed = kidsChannel.groupTitle != null && kidsChannel.groupTitle in kids.categories,
            onToggleItem = { vm.toggleKidsItem(kidsChannel.id) },
            onToggleCategory = { kidsChannel.groupTitle?.let { vm.toggleKidsCategory(it) } },
            onDismiss = { channelForKids = null },
        )
    }
    if (showLanguageSettings) {
        LanguageSettingsDialog(
            audioLang = prefAudioLang,
            subLang = prefSubLang,
            onAudioLang = vm::setPrefAudioLang,
            onSubLang = vm::setPrefSubLang,
            onDismiss = { showLanguageSettings = false },
            subSize = subtitleSize,
            onSubSize = vm::setSubtitleSize,
        )
    }

    // Serie mantenida apretada: sus versiones (otro idioma) y marcar para Felix.
    seriesForVersions?.let { s ->
        val choices = androidx.compose.runtime.produceState(
            initialValue = emptyList<Pair<String, com.iptv.player.data.model.SeriesInfo>>(),
            s.id,
            seriesIndex,
        ) {
            val idx = seriesIndex ?: return@produceState
            value = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) {
                versionChoices(idx, s, preferLang)
            }
        }.value
        VersionsDialog(
            title = s.name,
            versions = choices,
            onOpen = { v -> seriesForVersions = null; onOpenSeries(v.id, v.name) },
            onKidsMark = { seriesForVersions = null; seriesForKids = s },
            onDismiss = { seriesForVersions = null },
        )
    }

    // Opciones de película: descargar / gestionar la descarga / marcar para Felix.
    val optionsMovie = movieForOptions
    if (optionsMovie != null) {
        val ctx = androidx.compose.ui.platform.LocalContext.current
        MovieOptionsDialog(
            title = optionsMovie.name,
            download = downloadsById[optionsMovie.id],
            kidsEnabled = !kids.on,
            // Se calcula en segundo plano: recorrer el catálogo entero en el
            // hilo de la UI congelaba la app al abrir el menú (ANR).
            versions = androidx.compose.runtime.produceState(
                initialValue = emptyList<Pair<String, Movie>>(),
                optionsMovie.id,
                movieIndex,
            ) {
                val idx = movieIndex ?: return@produceState
                value = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) {
                    versionChoices(idx, optionsMovie, preferLang)
                }
            }.value,
            onDownloadVariant = { v -> vm.downloadMovie(v) },
            onPlayVariant = { v ->
                vm.playSingle(v.name, v.streamUrl, v.posterUrl, v.id)
                onPlay(v.streamUrl, v.name)
            },
            onOpenWith = {
                downloadsById[optionsMovie.id]?.localPath?.let {
                    com.iptv.player.download.openWithExternalPlayer(ctx, it, optionsMovie.name)
                }
            },
            onShare = {
                downloadsById[optionsMovie.id]?.localPath?.let {
                    com.iptv.player.download.shareDownload(ctx, it, optionsMovie.name)
                }
            },
            onDownload = { vm.downloadMovie(optionsMovie) },
            onPause = { vm.pauseDownload(optionsMovie.id) },
            onResume = { vm.resumeDownload(optionsMovie.id) },
            onRemoveDownload = { confirmDeleteMovie = optionsMovie },
            onPlayLocal = {
                downloadsById[optionsMovie.id]?.localPath?.let { path ->
                    vm.playSingle(optionsMovie.name, path, optionsMovie.posterUrl, optionsMovie.id)
                    onPlay(path, optionsMovie.name)
                }
            },
            onKidsMark = { movieForKids = optionsMovie },
            onDismiss = { movieForOptions = null },
        )
    }

    confirmDeleteMovie?.let { m ->
        val d = downloadsById[m.id]
        ConfirmDeleteDialog(
            title = "¿Borrar la descarga?",
            message = "Se va a borrar \"${m.name}\" del teléfono" +
                (d?.bytesDownloaded?.takeIf { it > 0 }
                    ?.let { " y se liberarán " + com.iptv.player.data.repository.formatBytes(it) } ?: "") +
                ". Para verla sin internet habrá que descargarla otra vez.",
            onConfirm = { vm.removeDownload(m.id) },
            onDismiss = { confirmDeleteMovie = null },
        )
    }

    val kidsMovie = movieForKids
    if (kidsMovie != null) {
        KidsMarkDialog(
            title = kidsMovie.name,
            categoryName = kidsMovie.category,
            itemAllowed = kidsMovie.id in kids.items,
            categoryAllowed = kidsMovie.category != null && kidsMovie.category in kids.categories,
            onToggleItem = { vm.toggleKidsItem(kidsMovie.id) },
            onToggleCategory = { kidsMovie.category?.let { vm.toggleKidsCategory(it) } },
            onDismiss = { movieForKids = null },
        )
    }
    val kidsSeries = seriesForKids
    if (kidsSeries != null) {
        KidsMarkDialog(
            title = kidsSeries.name,
            categoryName = kidsSeries.category,
            itemAllowed = kidsSeries.id in kids.items,
            categoryAllowed = kidsSeries.category != null && kidsSeries.category in kids.categories,
            onToggleItem = { vm.toggleKidsItem(kidsSeries.id) },
            onToggleCategory = { kidsSeries.category?.let { vm.toggleKidsCategory(it) } },
            onDismiss = { seriesForKids = null },
        )
    }

    val dialogChannel = channelForCollection
    if (dialogChannel != null) {
        val cols by vm.collections.collectAsState()
        val memberIds by vm.collectionsContaining(dialogChannel.id)
            .collectAsState(initial = emptyList())
        AddToCollectionDialog(
            channelName = dialogChannel.name,
            collections = cols,
            memberIds = memberIds.toSet(),
            onToggle = { cid, incl -> vm.setChannelInCollection(cid, dialogChannel, incl) },
            onCreateAndAdd = { name -> vm.createCollectionWith(name, dialogChannel) },
            onDismiss = { channelForCollection = null },
        )
    }

    if (showHiddenManager) {
        val hiddenChannelIds = channelPrefs.values.filter { it.hidden }.map { it.channelId }.toSet()
        val hiddenChannels = state.catalog.liveChannels.filter { it.id in hiddenChannelIds }
        HiddenItemsDialog(
            hiddenChannels = hiddenChannels,
            hiddenCategories = hiddenCategories.toList().sorted(),
            onUnhideChannel = { vm.setChannelHidden(it, false) },
            onUnhideCategory = { vm.setCategoryHidden(it, false) },
            onDismiss = { showHiddenManager = false },
        )
    }
}

@Composable
private fun LoadingBox() {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            CircularProgressIndicator()
            Text(stringResource(R.string.loading), modifier = Modifier.padding(top = 12.dp))
        }
    }
}

@Composable
private fun ErrorBox(
    msg: String,
    downloadCount: Int = 0,
    onOpenDownloads: () -> Unit = {},
) {
    Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(msg, color = MaterialTheme.colorScheme.error)
            // Sin internet, lo descargado sigue disponible: lo ofrecemos acá.
            if (downloadCount > 0) {
                Text(
                    "Tenés $downloadCount ${if (downloadCount == 1) "descarga" else "descargas"} " +
                        "que podés ver sin conexión.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.75f),
                    modifier = Modifier.padding(top = 16.dp),
                )
                Button(onClick = onOpenDownloads, modifier = Modifier.padding(top = 12.dp)) {
                    Icon(Icons.Outlined.Download, contentDescription = null)
                    Spacer(Modifier.width(8.dp))
                    Text("Ver mis descargas")
                }
            }
        }
    }
}

@Composable
internal fun CategoryChips(
    categories: List<Category>,
    selected: String?,
    onSelect: (String?) -> Unit,
) {
    LazyRow(
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item {
            FilterChip(
                selected = selected == null,
                onClick = { onSelect(null) },
                label = { Text(stringResource(R.string.all_categories)) },
            )
        }
        items(categories) { cat ->
            FilterChip(
                selected = selected == cat.name,
                onClick = { onSelect(cat.name) },
                label = { Text(cat.name) },
            )
        }
    }
}

@Composable
private fun LiveTab(
    channels: List<Channel>,
    categories: List<Category>,
    recents: List<RecentEntity>,
    channelQuality: Map<String, String>,
    availableQualities: List<String>,
    isFavorite: (String) -> Boolean,
    nowPlaying: (Channel) -> String?,
    onToggleFavorite: (String, String, String, String?, MediaKind) -> Unit,
    onPlayChannel: (filtered: List<Channel>, index: Int) -> Unit,
    onResumeRecent: (RecentEntity) -> Unit,
    onRemoveRecent: (String) -> Unit,
    onLongPressChannel: (Channel) -> Unit,
    onLongPressCategory: (String) -> Unit,
    onOpenHidden: () -> Unit,
    hiddenCount: Int,
    compactRecents: Boolean = false,
) {
    var category by rememberSaveable { mutableStateOf<String?>(null) }
    var query by rememberSaveable { mutableStateOf("") }
    var selectedQualities by rememberSaveable { mutableStateOf(emptySet<String>()) }

    val filtered = remember(
        channels, category, query, selectedQualities, channelQuality,
    ) {
        val q = query.trim()
        channels.filter { ch ->
            val categoryOk = category == null || ch.groupTitle == category
            if (!categoryOk) return@filter false
            val queryOk = q.isEmpty() ||
                ch.name.contains(q, ignoreCase = true) ||
                (ch.groupTitle?.contains(q, ignoreCase = true) == true)
            if (!queryOk) return@filter false
            if (selectedQualities.isEmpty()) return@filter true
            val qy = channelQuality[ch.id]
            qy != null && qy in selectedQualities
        }
    }

    Row(Modifier.fillMaxSize()) {
        CategorySidebar(
            categories = categories,
            selected = category,
            onSelect = { category = it },
            onLongPress = onLongPressCategory,
            onOpenHidden = onOpenHidden,
            hiddenCount = hiddenCount,
            modifier = Modifier.width(if (compactRecents) 120.dp else 140.dp).fillMaxHeight(),
        )
        Column(Modifier.weight(1f).fillMaxHeight()) {
            if (recents.isNotEmpty()) {
                RecentsRow(
                    recentItems = recents,
                    onClick = onResumeRecent,
                    onRemove = onRemoveRecent,
                    compact = compactRecents,
                )
            }
            ChannelSearchBar(query = query, onQueryChange = { query = it })
            MultiSelectChipRow(
                label = "Calidad",
                options = availableQualities,
                selected = selectedQualities,
                onToggle = { q -> selectedQualities = selectedQualities.toggle(q) },
            )
            if (filtered.isEmpty()) {
                EmptyBox()
            } else {
                LazyColumn(modifier = Modifier.fillMaxSize()) {
                    itemsIndexed(filtered, key = { _, ch -> ch.id }) { idx, ch ->
                        ChannelRow(
                            name = ch.name,
                            subtitle = nowPlaying(ch) ?: ch.groupTitle,
                            logoUrl = ch.logoUrl,
                            isFavorite = isFavorite(ch.id),
                            onClick = { onPlayChannel(filtered, idx) },
                            onToggleFavorite = {
                                onToggleFavorite(ch.id, ch.name, ch.streamUrl, ch.logoUrl, ch.kind)
                            },
                            onLongClick = { onLongPressChannel(ch) },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun CategorySidebar(
    categories: List<Category>,
    selected: String?,
    onSelect: (String?) -> Unit,
    onLongPress: (String) -> Unit,
    onOpenHidden: () -> Unit,
    hiddenCount: Int,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f)),
    ) {
        Text(
            "Categorías",
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.7f),
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
        )
        LazyColumn(modifier = Modifier.fillMaxSize()) {
            item {
                CategorySidebarItem(
                    label = stringResource(R.string.all_categories),
                    isSelected = selected == null,
                    onClick = { onSelect(null) },
                )
            }
            items(categories, key = { it.id }) { cat ->
                CategorySidebarItem(
                    label = cat.name,
                    isSelected = selected == cat.name,
                    onClick = { onSelect(cat.name) },
                    onLongClick = { onLongPress(cat.name) },
                )
            }
            if (hiddenCount > 0) {
                item {
                    CategorySidebarItem(
                        label = "Ocultos ($hiddenCount)",
                        isSelected = false,
                        onClick = onOpenHidden,
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun CategorySidebarItem(
    label: String,
    isSelected: Boolean,
    onClick: () -> Unit,
    onLongClick: (() -> Unit)? = null,
) {
    val bg = if (isSelected) MaterialTheme.colorScheme.surfaceVariant else Color.Transparent
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(bg)
            .combinedClickable(onClick = onClick, onLongClick = onLongClick)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (isSelected) {
            Box(
                Modifier
                    .width(3.dp)
                    .height(18.dp)
                    .background(MaterialTheme.colorScheme.primary),
            )
            Spacer(Modifier.width(8.dp))
        } else {
            Spacer(Modifier.width(11.dp))
        }
        Text(
            label,
            style = MaterialTheme.typography.bodySmall,
            fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Normal,
            color = if (isSelected) MaterialTheme.colorScheme.onSurface
                else MaterialTheme.colorScheme.onSurface.copy(alpha = 0.75f),
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

private fun Set<String>.toggle(value: String): Set<String> =
    if (value in this) this - value else this + value

@Composable
private fun RecentsRow(
    recentItems: List<RecentEntity>,
    onClick: (RecentEntity) -> Unit,
    onRemove: (String) -> Unit,
    compact: Boolean = false,
) {
    Column(modifier = Modifier.fillMaxWidth().padding(top = if (compact) 0.dp else 4.dp)) {
        if (!compact) {
            Text(
                "Continuar viendo",
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp),
            )
        }
        LazyRow(
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            items(recentItems, key = { it.streamUrl }) { item ->
                RecentCard(
                    item = item,
                    onClick = { onClick(item) },
                    onRemove = { onRemove(item.streamUrl) },
                    compact = compact,
                )
            }
        }
    }
}

@Composable
private fun RecentCard(
    item: RecentEntity,
    onClick: () -> Unit,
    onRemove: () -> Unit,
    compact: Boolean = false,
) {
    val isLive = item.kindOrdinal == MediaKind.LIVE.ordinal
    Box(
        modifier = Modifier
            .width(if (compact) 120.dp else 160.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .clickable(onClick = onClick),
    ) {
        Column {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(if (compact) 64.dp else 90.dp)
                    .background(Color(0xFF1C1C1F)),
                contentAlignment = Alignment.Center,
            ) {
                if (!item.logoUrl.isNullOrBlank()) {
                    AsyncImage(
                        model = item.logoUrl,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize(),
                    )
                } else {
                    Icon(
                        if (isLive) Icons.Outlined.LiveTv else Icons.Outlined.Movie,
                        contentDescription = null,
                        tint = Color.White,
                    )
                }
                Icon(
                    Icons.Outlined.PlayArrow,
                    contentDescription = null,
                    tint = Color.White.copy(alpha = 0.85f),
                    modifier = Modifier.size(36.dp),
                )
            }
            if (!isLive && item.durationMs > 0 && item.positionMs > 0) {
                LinearProgressIndicator(
                    progress = {
                        (item.positionMs.toFloat() / item.durationMs.toFloat()).coerceIn(0f, 1f)
                    },
                    modifier = Modifier.fillMaxWidth().height(3.dp),
                )
            }
            Text(
                item.title,
                style = MaterialTheme.typography.bodySmall,
                fontWeight = FontWeight.Medium,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
            )
        }
        IconButton(
            onClick = onRemove,
            modifier = Modifier.align(Alignment.TopEnd).size(28.dp),
        ) {
            Icon(
                Icons.Outlined.Close,
                contentDescription = "Quitar",
                tint = Color.White,
                modifier = Modifier.size(16.dp),
            )
        }
    }
}

/**
 * Sección vacía: explica si fue un error del proveedor o si simplemente no
 * devolvió nada, y permite reintentar sin reiniciar la app.
 */
@Composable
internal fun SectionProblemBox(what: String, loadError: String?, onRetry: () -> Unit) {
    Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                if (loadError != null) "No se pudieron cargar las $what"
                else "Tu proveedor no devolvió $what",
                style = MaterialTheme.typography.titleMedium,
            )
            Text(
                loadError
                    ?: "La lista llegó vacía. Suele pasar si la cuenta está al límite de " +
                    "conexiones (cerrá lo que estés viendo en otro dispositivo) o si el " +
                    "catálogo del proveedor está caído en este momento.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.7f),
                modifier = Modifier.padding(top = 8.dp),
            )
            Button(onClick = onRetry, modifier = Modifier.padding(top = 16.dp)) {
                Icon(Icons.Outlined.Refresh, contentDescription = null)
                Spacer(Modifier.width(8.dp))
                Text("Reintentar")
            }
        }
    }
}

@Composable
internal fun EmptyBox() {
    Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
        Text(stringResource(R.string.empty))
    }
}

/** Versiones del título (otra que `item`), con su etiqueta, mejor idioma primero. */
internal fun <T> versionChoices(index: VodIndex<T>, item: T, prefer: String): List<Pair<String, T>> {
    val pos = index.items.indexOfFirst { it === item }
    if (pos < 0) return emptyList()
    val all = index.versionsOf(pos, prefer)
    if (all.size < 2) return emptyList()
    return all.mapIndexed { n, i -> (index.versionLabel(i) ?: "Versión ${n + 1}") to index.items[i] }
}

/** Lista de versiones de una serie para abrir otra, y la opción de Felix. */
@Composable
private fun <T> VersionsDialog(
    title: String,
    versions: List<Pair<String, T>>,
    onOpen: (T) -> Unit,
    onKidsMark: (() -> Unit)?,
    onDismiss: () -> Unit,
) {
    androidx.compose.material3.AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title, maxLines = 2) },
        text = {
            Column {
                if (versions.size > 1) {
                    Text(
                        "Versiones",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.primary,
                    )
                    versions.forEach { (label, v) ->
                        androidx.compose.material3.TextButton(onClick = { onOpen(v) }) {
                            Icon(Icons.Outlined.Translate, contentDescription = null)
                            Spacer(Modifier.width(8.dp))
                            Text("Abrir en $label", modifier = Modifier.weight(1f))
                        }
                    }
                }
                if (onKidsMark != null) {
                    androidx.compose.material3.TextButton(onClick = onKidsMark) {
                        Icon(Icons.Outlined.ChildCare, contentDescription = null)
                        Spacer(Modifier.width(8.dp))
                        Text("Modo Felix…", modifier = Modifier.weight(1f))
                    }
                }
            }
        },
        confirmButton = {
            androidx.compose.material3.TextButton(onClick = onDismiss) { Text("Cerrar") }
        },
    )
}
