package com.iptv.player.ui.home

import com.iptv.player.data.model.Movie
import com.iptv.player.data.model.SeriesInfo
import com.iptv.player.data.model.Variants

/**
 * ¿Se puede usar Variants en este equipo? Si su inicialización fallara, cada
 * uso tiraría otra vez: acá se prueba una sola vez y, si no anda, la grilla
 * funciona igual sin agrupar versiones ni filtro de idioma.
 */
private val variantsOk: Boolean by lazy {
    try { Variants.fold("Á"); true } catch (t: Throwable) {
        android.util.Log.e("VodIndex", "Variants no disponible", t); false
    }
}
private fun fold(s: String) = if (variantsOk) Variants.fold(s) else s.lowercase()

/** Orden de la grilla de películas/series. */
enum class VodSort(val label: String) {
    DEFAULT("Por defecto"),
    RECENT("Recientes"),
    YEAR("Año"),
    AZ("A–Z"),
}

/** Una tarjeta de la grilla: el título que la representa y cuántas versiones tiene. */
data class VodCard(val index: Int, val versions: Int)

/** Opción del filtro de idioma. */
data class LangOption(val id: String, val label: String, val count: Int)

/**
 * Películas o series con lo necesario para agrupar versiones, filtrar y
 * ordenar sin recalcular nada por cada tecla: se arma una vez por catálogo,
 * fuera del hilo principal.
 */
class VodIndex<T>(
    val items: List<T>,
    /** Datos de versión de cada título (mismo índice que `items`). */
    val v: List<Variants.V>,
    /** Número de grupo: mismo número = mismo título en otra versión. */
    private val group: IntArray,
    private val searchKeys: Array<String>,
    private val categories: Array<String?>,
    private val addedAt: LongArray,
    private val years: IntArray,
) {
    private val langKeys: Array<String> = Array(items.size) { if (variantsOk) Variants.langKeyOf(v[it]) else "" }
    private val sortCache = HashMap<VodSort, IntArray>()

    /** Idiomas que hay en la lista, con cuántos títulos (latino primero). */
    val langOptions: List<LangOption> = run {
        val count = HashMap<String, Int>()
        for (k in langKeys) count[k] = (count[k] ?: 0) + 1
        val first = listOf("lat", "cast", "es")
        val main = count.entries
            .filter { it.value >= 3 && it.key.isNotEmpty() }
            .sortedWith(compareBy<Map.Entry<String, Int>> {
                first.indexOf(it.key).let { i -> if (i < 0) 99 else i }
            }.thenByDescending { it.value })
            .map { LangOption(it.key, if (variantsOk) Variants.langFilterName(it.key) else it.key, it.value) }
        // "Sin idioma indicado" al final, solo si hay otros con qué compararlo.
        val none = count[""]
        if (none != null && count.size > 1) main + LangOption("", "Sin idioma indicado", none) else main
    }

    /** Orden de toda la lista para ese modo (calculado una vez y guardado). */
    @Synchronized
    fun order(sort: VodSort): IntArray = sortCache.getOrPut(sort) {
        val idx = (0 until items.size).toList()
        val sorted = when (sort) {
            VodSort.DEFAULT -> idx
            VodSort.RECENT -> idx.sortedByDescending { addedAt[it] }
            VodSort.YEAR -> idx.sortedByDescending { years[it] }
            // Por el título limpio ("ES - Spider-Man" va en la S) y sin signos al principio.
            VodSort.AZ -> {
                val keys = Array(items.size) { i ->
                    fold(v[i].shownTitle).trimStart { !it.isLetterOrDigit() }
                }
                idx.sortedWith { a, b -> keys[a].compareTo(keys[b]) }
            }
        }
        sorted.toIntArray()
    }

    /**
     * Títulos que pasan los filtros, en el orden pedido. `lang` filtra las
     * versiones ANTES de agrupar: así cada tarjeta muestra la de ese idioma.
     */
    fun filter(sort: VodSort, category: String?, lang: String?, query: String): IntArray {
        val q = fold(query.trim())
        val out = ArrayList<Int>()
        for (i in order(sort)) {
            if (category != null && categories[i] != category) continue
            if (lang != null && langKeys[i] != lang) continue
            if (q.isNotEmpty() && !searchKeys[i].contains(q)) continue
            out.add(i)
        }
        return out.toIntArray()
    }

    /**
     * Una tarjeta por título: la primera versión de cada grupo queda en su
     * lugar, cambiada por la que mejor le viene al idioma preferido
     * (en español: latino antes que castellano).
     */
    fun collapse(indices: IntArray, prefer: String): List<VodCard> {
        val slot = HashMap<Int, Int>()
        val cards = ArrayList<VodCard>()
        for (i in indices) {
            val g = group[i]
            val at = slot[g]
            if (at == null) {
                slot[g] = cards.size
                cards.add(VodCard(i, 1))
            } else {
                val cur = cards[at]
                val better = rank(i, prefer) > rank(cur.index, prefer)
                cards[at] = VodCard(if (better) i else cur.index, cur.versions + 1)
            }
        }
        return cards
    }

    private fun rank(i: Int, prefer: String) = if (variantsOk) Variants.langRank(v[i], prefer) else 0

    /** Todas las versiones del título de `index` (incluida esa), mejor idioma primero. */
    fun versionsOf(index: Int, prefer: String): List<Int> {
        val g = group[index]
        return items.indices.filter { group[it] == g }
            .sortedByDescending { rank(it, prefer) }
    }

    /** Texto corto de la versión ("Latino · 4K", "Inglés"), o null si el nombre no dice nada. */
    fun versionLabel(index: Int): String? {
        val x = v[index]
        val es = when (x.es) { "lat" -> "Latino"; "cast" -> "Castellano"; else -> null }
        val label = x.label
        return when {
            es == null -> label.ifEmpty { null }
            label.isEmpty() -> es
            label.contains("Latino") || label.contains("Castellano") -> label
            else -> listOf(es, label.removePrefix("Español").removePrefix(" · ")).filter { it.isNotEmpty() }.joinToString(" · ")
        }
    }

    companion object {
        private val YEAR = Regex("(19|20)[0-9][0-9]")

        private fun <T> build(
            items: List<T>,
            name: (T) -> String,
            id: (T) -> String,
            category: (T) -> String?,
            providerYear: (T) -> String?,
            added: (T) -> Long?,
            tmdb: (T) -> String?,
        ): VodIndex<T> {
            if (!variantsOk) return plain(items, name, category)
            val names = items.map(name)
            val cats = items.map(category)
            val vs = items.indices.map { Variants.describe(names[it], cats[it]) }
            val provYears = items.map(providerYear)
            val tmdbIds = items.map(tmdb)
            val groups = Variants.groups(
                names, items.map(id), vs, provYears,
                if (tmdbIds.any { it != null }) tmdbIds else null,
            )
            return VodIndex(
                items = items,
                v = vs,
                group = groups,
                searchKeys = Array(items.size) { Variants.searchKey(names[it]) },
                categories = cats.toTypedArray(),
                addedAt = LongArray(items.size) { added(items[it]) ?: 0L },
                years = IntArray(items.size) { i ->
                    (vs[i].year ?: provYears[i]?.let { YEAR.find(it)?.value })?.toIntOrNull() ?: 0
                },
            )
        }

        /**
         * Resguardo: si agrupar versiones falla por lo que sea (un título raro, un
         * equipo con otra versión de Android), la lista se muestra igual, una
         * tarjeta por título, en vez de cerrar la app.
         */
        private fun <T> plain(items: List<T>, name: (T) -> String, category: (T) -> String?): VodIndex<T> =
            VodIndex(
                items = items,
                v = items.map { Variants.V("", name(it), "", null, null, null) },
                group = IntArray(items.size) { it },
                searchKeys = Array(items.size) { name(items[it]).lowercase() },
                categories = Array(items.size) { category(items[it]) },
                addedAt = LongArray(items.size),
                years = IntArray(items.size),
            )

        private fun <T> safe(items: List<T>, name: (T) -> String, category: (T) -> String?, full: () -> VodIndex<T>): VodIndex<T> =
            try { full() } catch (e: Throwable) {
                android.util.Log.e("VodIndex", "No se pudieron agrupar las versiones", e)
                plain(items, name, category)
            }

        fun movies(list: List<Movie>): VodIndex<Movie> = safe(list, { it.name }, { it.category }) {
            build(list, { it.name }, { it.id }, { it.category }, { it.year }, { it.addedAt }, { it.tmdb })
        }

        fun series(list: List<SeriesInfo>): VodIndex<SeriesInfo> = safe(list, { it.name }, { it.category }) {
            build(list, { it.name }, { it.id }, { it.category }, { it.year }, { it.addedAt }, { it.tmdb })
        }
    }
}
