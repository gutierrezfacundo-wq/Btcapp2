package com.iptv.player.ui.home

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.outlined.SwapVert
import androidx.compose.material.icons.outlined.Translate
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.iptv.player.data.model.Category
import com.iptv.player.data.model.Movie
import com.iptv.player.data.model.SeriesInfo
import com.iptv.player.ui.components.ChannelSearchBar
import com.iptv.player.ui.components.PosterCard
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Grilla de películas o series: una tarjeta por título (las versiones de
 * idioma/calidad van adentro), con buscador sin tildes, categorías, filtro
 * por idioma y orden. El trabajo pesado corre fuera del hilo principal.
 */
@Composable
private fun <T> VodGrid(
    index: VodIndex<T>?,
    total: Int,
    what: String,
    searchHint: String,
    categories: List<Category>,
    prefer: String,
    poster: (T) -> String?,
    key: (T) -> String,
    onOpen: (T) -> Unit,
    onLongPress: (T) -> Unit,
    loadError: String?,
    onRetry: () -> Unit,
) {
    var selected by rememberSaveable { mutableStateOf<String?>(null) }
    var query by rememberSaveable { mutableStateOf("") }
    var lang by rememberSaveable { mutableStateOf<String?>(null) }
    var sort by rememberSaveable { mutableStateOf(VodSort.DEFAULT) }
    val cards by produceState<List<VodCard>?>(null, index, selected, query, lang, sort, prefer) {
        val idx = index
        value = if (idx == null) null else withContext(Dispatchers.Default) {
            idx.collapse(idx.filter(sort, selected, lang, query), prefer)
        }
    }
    Column {
        ChannelSearchBar(query = query, onQueryChange = { query = it }, placeholder = searchHint)
        VodFilters(
            langs = index?.langOptions.orEmpty(),
            lang = lang,
            onLang = { lang = it },
            sort = sort,
            onSort = { sort = it },
        )
        CategoryChips(categories, selected) { selected = it }
        val list = cards
        // Distinguimos "el proveedor no mandó nada" de "tu filtro no encontró nada".
        when {
            total == 0 -> SectionProblemBox(what = what, loadError = loadError, onRetry = onRetry)
            index == null || list == null -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator()
            }
            list.isEmpty() -> EmptyBox()
            else -> LazyVerticalGrid(
                columns = GridCells.Adaptive(minSize = 140.dp),
                contentPadding = PaddingValues(8.dp),
            ) {
                items(list, key = { key(index.items[it.index]) }) { c ->
                    val item = index.items[c.index]
                    PosterCard(
                        title = index.v[c.index].shownTitle,
                        posterUrl = poster(item),
                        badge = if (c.versions > 1) "${c.versions} versiones" else index.versionLabel(c.index),
                        onClick = { onOpen(item) },
                        onLongClick = { onLongPress(item) },
                    )
                }
            }
        }
    }
}

/** Botones "Idioma" y "Orden", cada uno con su menú. */
@Composable
private fun VodFilters(
    langs: List<LangOption>,
    lang: String?,
    onLang: (String?) -> Unit,
    sort: VodSort,
    onSort: (VodSort) -> Unit,
) {
    var langOpen by remember { mutableStateOf(false) }
    var sortOpen by remember { mutableStateOf(false) }
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box {
            FilterChip(
                selected = lang != null,
                onClick = { langOpen = true },
                leadingIcon = { Icon(Icons.Outlined.Translate, null) },
                label = { Text(langs.firstOrNull { it.id == lang }?.label ?: "Idioma") },
            )
            DropdownMenu(expanded = langOpen, onDismissRequest = { langOpen = false }) {
                if (langs.isEmpty()) {
                    DropdownMenuItem(
                        text = { Text("Los nombres de tu proveedor no dicen el idioma, así que no se puede filtrar por idioma.") },
                        onClick = { langOpen = false },
                    )
                } else {
                    MenuOption("Todos", lang == null) { onLang(null); langOpen = false }
                    langs.forEach { o ->
                        MenuOption(o.label, lang == o.id, count = o.count) { onLang(o.id); langOpen = false }
                    }
                }
            }
        }
        Box {
            FilterChip(
                selected = sort != VodSort.DEFAULT,
                onClick = { sortOpen = true },
                leadingIcon = { Icon(Icons.Outlined.SwapVert, null) },
                label = { Text(sort.label) },
            )
            DropdownMenu(expanded = sortOpen, onDismissRequest = { sortOpen = false }) {
                VodSort.entries.forEach { o -> MenuOption(o.label, sort == o) { onSort(o); sortOpen = false } }
            }
        }
    }
}

@Composable
private fun MenuOption(label: String, checked: Boolean, count: Int? = null, onClick: () -> Unit) {
    DropdownMenuItem(
        text = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(label)
                if (count != null) {
                    Spacer(Modifier.width(12.dp))
                    Text(
                        "%,d".format(count).replace(',', '.'),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.55f),
                    )
                }
            }
        },
        leadingIcon = { Icon(Icons.Filled.Check, null, tint = if (checked) MaterialTheme.colorScheme.primary else androidx.compose.ui.graphics.Color.Transparent) },
        onClick = onClick,
    )
}

@Composable
internal fun MoviesTab(
    index: VodIndex<Movie>?,
    total: Int,
    categories: List<Category>,
    prefer: String,
    onPlay: (Movie) -> Unit,
    onLongPress: (Movie) -> Unit = {},
    loadError: String? = null,
    onRetry: () -> Unit = {},
) = VodGrid(
    index = index, total = total, what = "películas", searchHint = "Buscar película…",
    categories = categories, prefer = prefer,
    poster = { it.posterUrl }, key = { it.id },
    onOpen = onPlay, onLongPress = onLongPress, loadError = loadError, onRetry = onRetry,
)

@Composable
internal fun SeriesTab(
    index: VodIndex<SeriesInfo>?,
    total: Int,
    categories: List<Category>,
    prefer: String,
    onOpen: (SeriesInfo) -> Unit,
    onLongPress: (SeriesInfo) -> Unit = {},
    loadError: String? = null,
    onRetry: () -> Unit = {},
) = VodGrid(
    index = index, total = total, what = "series", searchHint = "Buscar serie…",
    categories = categories, prefer = prefer,
    poster = { it.posterUrl }, key = { it.id },
    onOpen = onOpen, onLongPress = onLongPress, loadError = loadError, onRetry = onRetry,
)
