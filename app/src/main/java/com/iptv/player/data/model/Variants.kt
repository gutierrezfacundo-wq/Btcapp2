package com.iptv.player.data.model

import java.text.Normalizer

/**
 * Versiones de una misma película o serie (misma lógica que la app de la TV,
 * webos/src/data/variants.ts: si se cambia una, cambiar la otra).
 *
 * Los proveedores publican el mismo título varias veces, una por idioma o
 * calidad, y lo marcan en el nombre: "4K-TOP - Spider-Man", "EN - Spider-Man",
 * "Duna (2021) [LAT]", "Duna - CASTELLANO". Acá se separa el título real de
 * esas marcas, para mostrar una sola tarjeta por título.
 *
 * Código puro (sin Android): se calcula una vez por título al armar el
 * catálogo, fuera del hilo principal.
 */
object Variants {

    /** Lo que dice el nombre de un título. */
    data class Info(
        /** Clave de agrupación: título normalizado (sin marcas, acentos ni signos). */
        val key: String,
        /** Título limpio. */
        val title: String,
        /** Lo que distingue a esta versión ("Español", "Inglés · 4K"); "" si nada. */
        val label: String,
        /** Idioma del AUDIO (ISO 639-1) si el nombre lo declara. */
        val lang: String?,
        /** Año, si el nombre lo trae: separa remakes. */
        val year: String?,
    )

    /** Datos de versión de un título del catálogo (nombre + categoría). */
    data class V(
        val key: String,
        /** Título para mostrar en la tarjeta (limpio, con el año si lo traía). */
        val shownTitle: String,
        val label: String,
        val lang: String?,
        val year: String?,
        /** Si es español: "lat" (latino) o "cast" (España), por el nombre o la categoría. */
        val es: String?,
    )

    // ===================== Tablas =====================

    /** Idiomas: marca → (nombre para la UI, código ISO del audio). */
    private val LANGS: Map<String, Pair<String, String?>> = mapOf(
        "en" to ("Inglés" to "en"), "eng" to ("Inglés" to "en"), "english" to ("Inglés" to "en"), "ingles" to ("Inglés" to "en"),
        // "VO" es versión original, en el idioma que sea.
        "vo" to ("V.O." to null),
        "es" to ("Español" to "es"), "esp" to ("Español" to "es"), "spa" to ("Español" to "es"), "espanol" to ("Español" to "es"),
        "lat" to ("Latino" to "es"), "latino" to ("Latino" to "es"), "latam" to ("Latino" to "es"), "mx" to ("Latino" to "es"),
        "cast" to ("Castellano" to "es"), "castellano" to ("Castellano" to "es"), "espana" to ("Castellano" to "es"),
        "sub" to ("Subtitulada" to null), "subs" to ("Subtitulada" to null), "subtitulado" to ("Subtitulada" to null),
        "subtitulada" to ("Subtitulada" to null), "vose" to ("Subtitulada" to null), "vos" to ("Subtitulada" to null),
        "dual" to ("Dual" to null), "multi" to ("Multi" to null), "multisub" to ("Multi" to null), "multisubs" to ("Multi" to null),
        "pt" to ("Portugués" to "pt"), "por" to ("Portugués" to "pt"), "br" to ("Portugués" to "pt"), "portugues" to ("Portugués" to "pt"),
        "fr" to ("Francés" to "fr"), "fre" to ("Francés" to "fr"), "fra" to ("Francés" to "fr"),
        "ita" to ("Italiano" to "it"), // "it" suelto no: es una palabra ("IT - Capítulo Dos")
        "de" to ("Alemán" to "de"), "ger" to ("Alemán" to "de"), "deu" to ("Alemán" to "de"),
        "gr" to ("Griego" to "el"), "gre" to ("Griego" to "el"),
        "tr" to ("Turco" to "tr"), "tur" to ("Turco" to "tr"),
        "pl" to ("Polaco" to "pl"), "ru" to ("Ruso" to "ru"), "nl" to ("Neerlandés" to "nl"),
        "cat" to ("Catalán" to "ca"), "catalan" to ("Catalán" to "ca"), "catala" to ("Catalán" to "ca"),
        "eus" to ("Euskera" to "eu"), "euskera" to ("Euskera" to "eu"), "gallego" to ("Gallego" to "gl"), "galego" to ("Gallego" to "gl"),
        "ar" to ("Árabe" to "ar"), "ara" to ("Árabe" to "ar"), "arabic" to ("Árabe" to "ar"),
        "kr" to ("Coreano" to "ko"), "kor" to ("Coreano" to "ko"), "jp" to ("Japonés" to "ja"), "jpn" to ("Japonés" to "ja"),
        "cn" to ("Chino" to "zh"), "zho" to ("Chino" to "zh"), "hu" to ("Húngaro" to "hu"), "ro" to ("Rumano" to "ro"),
        "dk" to ("Danés" to "da"), "fi" to ("Finés" to "fi"), "cz" to ("Checo" to "cs"), "cze" to ("Checo" to "cs"),
        "bg" to ("Búlgaro" to "bg"), "hr" to ("Croata" to "hr"), "hrv" to ("Croata" to "hr"), "ua" to ("Ucraniano" to "uk"), "ukr" to ("Ucraniano" to "uk"),
        "swe" to ("Sueco" to "sv"), "rus" to ("Ruso" to "ru"),
        "vf" to ("Francés" to "fr"), "vff" to ("Francés" to "fr"), "vfq" to ("Francés" to "fr"), "french" to ("Francés" to "fr"), "truefrench" to ("Francés" to "fr"),
        "german" to ("Alemán" to "de"), "deutsch" to ("Alemán" to "de"),
        "vost" to ("Subtitulada" to null), "vostfr" to ("Subtitulada" to null), "legendado" to ("Subtitulada" to null),
        "napisy" to ("Subtitulada" to null), "altyazili" to ("Subtitulada" to null),
        "lektor" to ("Doblada" to null), "dubbing" to ("Doblada" to null), "dublaj" to ("Doblada" to null), "dublado" to ("Doblada" to null),
    )

    /** Marcas de subtítulos: el idioma que las acompaña es el del subtítulo, no el del audio. */
    private val SUB_TAGS = setOf("sub", "subs", "subtitulado", "subtitulada", "vose", "vos", "vost", "vostfr", "legendado", "napisy", "altyazili")
    /** Marcas que solo hablan del audio (mandan sobre un "Español" genérico). */
    private val AUDIO_TAGS = setOf("lat", "latino", "latam", "mx", "cast", "castellano", "espana")

    private val QUALITY: Map<String, String> = mapOf(
        "4k" to "4K", "8k" to "8K", "2k" to "2K", "uhd" to "UHD", "fhd" to "FHD", "hd" to "HD", "sd" to "SD",
        "2160p" to "2160p", "1080p" to "1080p", "720p" to "720p", "1080" to "1080p", "720" to "720p",
        "hdr" to "HDR", "hdr10" to "HDR10", "hdr10+" to "HDR10+", "dv" to "Dolby Vision", "dolby" to "Dolby", "atmos" to "Atmos",
        "3d" to "3D", "imax" to "IMAX", "hevc" to "HEVC", "h265" to "HEVC", "x265" to "HEVC",
        "cam" to "CAM", "hdcam" to "CAM", "ts" to "TS",
    )

    /** Marcas que solo se aceptan ADELANTE (al final pueden ser parte del título). */
    private val PREFIX_ONLY: Map<String, String> = mapOf(
        "top" to "TOP", "vip" to "VIP", "new" to "Nuevo", "nuevo" to "Nuevo", "estreno" to "Estreno", "estrenos" to "Estreno",
        "premiere" to "Estreno", "netflix" to "Netflix", "nf" to "Netflix", "amzn" to "Amazon", "amz" to "Amazon",
        "dsnp" to "Disney+", "hbo" to "HBO", "hmax" to "HBO Max", "atvp" to "Apple TV+", "pmtp" to "Paramount+", "web" to "WEB", "webdl" to "WEB",
        "webrip" to "WEB", "bluray" to "BluRay", "bdrip" to "BluRay", "remux" to "Remux",
    )

    /** Relleno que acompaña a un idioma ("Audio Latino"): no cuenta como marca. */
    private val FILLER = setOf("audio", "doblaje", "doblada", "doblado", "idioma", "version", "original", "y", "con")

    private val UNAMBIGUOUS_TAIL = setOf(
        "subtitulado", "subtitulada", "vose", "multisub", "multisubs", "vostfr", "truefrench", "legendado",
        "4k", "8k", "uhd", "fhd", "1080p", "720p", "2160p", "hdr", "hdr10", "hdr10+", "imax", "hevc", "h265", "x265",
    )
    private val TAIL_CODES = setOf(
        "es", "esp", "en", "eng", "lat", "latam", "latino", "cast", "castellano", "vo", "vos", "vose", "sub", "subs",
        "dual", "multi", "cam", "hdcam", "ts", "hd", "sd", "dolby", "atmos", "dv", "hdr",
    )
    private val CAPS_TAIL = setOf(
        "lat", "latam", "cast", "castellano", "esp", "spa", "eng", "sub", "subs", "vose", "multi",
        "multisubs", "fhd", "uhd", "4k", "1080p", "720p", "2160p", "hdr", "cam", "hdcam",
    )
    private val CAPS_TAIL_WEAK = setOf("latino", "dual")

    /** Banderas (pares de indicadores regionales) → marca de idioma. */
    private val FLAGS: Map<String, String> = mapOf(
        "MX" to "LAT", "AR" to "LAT", "CO" to "LAT", "CL" to "LAT", "PE" to "LAT", "VE" to "LAT", "UY" to "LAT", "EC" to "LAT", "BO" to "LAT",
        "PY" to "LAT", "GT" to "LAT", "CR" to "LAT", "PA" to "LAT", "DO" to "LAT", "SV" to "LAT", "HN" to "LAT", "NI" to "LAT", "CU" to "LAT",
        "ES" to "CAST", "US" to "EN", "GB" to "EN", "UK" to "EN", "AU" to "EN", "CA" to "EN", "BR" to "PT", "PT" to "PT", "FR" to "FR", "IT" to "ITA",
        "DE" to "DE", "GR" to "GR", "TR" to "TR", "PL" to "PL", "RU" to "RU", "NL" to "NL",
        "KR" to "KR", "JP" to "JP", "CN" to "CN", "HU" to "HU", "RO" to "RO", "DK" to "DK", "FI" to "FI", "CZ" to "CZ", "BG" to "BG", "HR" to "HR", "UA" to "UA",
    )

    // ===================== Regex (constantes: compilarlas por título era carísimo) =====================

    // JS: \s incluye los espacios Unicode. En Android (regex de ICU) ya es así
    // y la opción (?U) NO existe: compilarla rompía la carga de esta clase y la
    // app se cerraba al armar Películas. En la JVM de escritorio (pruebas) sí
    // hace falta para dar lo mismo que la TV.
    private val S = if ((System.getProperty("java.vendor") ?: "").contains("Android", ignoreCase = true)) "" else "(?U)"
    private val NON_ASCII = Regex("[^\\x00-\\x7f]")
    private val MARKS = Regex("[\\u0300-\\u036f\\u0591-\\u05c7\\u064b-\\u065f\\u0670]")
    private val SPECIAL_LETTERS = Regex("[ıłßøæđœ]")
    private val SPECIAL_MAP = mapOf("ı" to "i", "ł" to "l", "ß" to "ss", "ø" to "o", "æ" to "ae", "đ" to "d", "œ" to "oe")
    private val UPPER_CODE = Regex("^[A-Z]{2,3}$")
    private val TOKEN_SPLIT = Regex("$S[\\s\\-_/,.]+")
    private val HAS_SPACE = Regex("$S\\s")
    private val YEAR_RE = Regex("^(19|20)[0-9][0-9]$")
    private val SEP_PREFIX = Regex("$S^(.{1,32}?)\\s*(\\s[-–—•»➤★►▶/]\\s|-\\s|\\||:)\\s*(.+)$")
    private val SEP_SUFFIX = Regex("$S^(.+?)\\s*(\\s[-–—•»➤★►▶/]\\s|\\|)\\s*([^-–—|•»➤★►▶]{1,32})$")
    private val BRACKETS = Regex(
        "$S\\[([^\\[\\](){}|]{1,32})\\]|\\(([^\\[\\](){}|]{1,32})\\)|\\{([^\\[\\](){}|]{1,32})\\}|\\|(\\S[^|]{0,30}\\S|\\S)\\|",
    )
    private val RANGE = Regex("$S^((?:19|20)[0-9][0-9])\\s*[-–—]\\s*(?:(?:19|20)[0-9][0-9])?$")
    private val TWO_UPPER = Regex("^[A-Z]{2}$")
    private val PAIR_CODE = Regex("^[A-Z]{2,3}-[A-Z]{2}$")
    private val MULTISUBS = Regex("$S\\bmulti[\\s\\-_]?subs?\\b", RegexOption.IGNORE_CASE)
    private val DOLBY_VISION = Regex("$S\\bdolby[\\s\\-_]?vision\\b", RegexOption.IGNORE_CASE)
    private val DISNEY = Regex("$S^(?:disney\\+|d\\+)(?=[\\s:|])", RegexOption.IGNORE_CASE)
    private val APPLE = Regex("$S^apple\\s?tv\\+?(?=[\\s:|])", RegexOption.IGNORE_CASE)
    private val PARAMOUNT = Regex("$S^paramount\\+(?=[\\s:|])", RegexOption.IGNORE_CASE)
    private val HBOMAX = Regex("$S^hbo\\s?max(?=[\\s:|])", RegexOption.IGNORE_CASE)
    private val VO_DOTS = Regex("$S\\bV\\.O\\.(?:S\\.)?(?:E\\.)?(?=[\\s\\])}|]|$)", RegexOption.IGNORE_CASE)
    private val FLAG_EDGES = Regex("$S^\\s*((?:[\\x{1F1E6}-\\x{1F1FF}]{2}\\s*)+)|((?:\\s*[\\x{1F1E6}-\\x{1F1FF}]{2})+)\\s*$")
    private val HAS_BRACKETS = Regex("[\\[({|]")
    private val HAS_SEP = Regex("$S\\s[-–—•»➤★►▶/]\\s|-\\s|\\||:")
    private val SPACES = Regex("$S\\s+")
    private val LOWER = Regex("\\p{Ll}")
    private val EDGE_PUNCT = Regex("$S^[\\s\\-–—:|.•»➤★►▶]+|[\\s\\-–—:|.•»➤★►▶]+$")
    private val SUPERS = Regex("[¹²³]")
    private val NON_WORD = Regex("[^\\p{L}\\p{M}\\p{N}]+")
    private val LATINO_WORD = Regex("\\bLatino\\b")
    private val CAST_WORD = Regex("\\bCastellano\\b")
    private val CAT_LAT = Regex("\\b(?:lat|latino|latinos|latam|latinoamerica|latinoamericano|latinoamericanas?|mexicano|mexico)\\b")
    private val CAT_CAST = Regex("\\b(?:castellano|cast|espana|spain|españa)\\b")
    private val ANY_YEAR = Regex("(19|20)[0-9][0-9]")
    private val WORD_LANG_PREFIX = Regex("$S^(?:\\[([A-Z]{2})\\]\\s*|([A-Z]{2})\\s*(?:\\s[-–—]\\s|\\|)\\s*)\\S")

    // ===================== Texto =====================

    /** Minúsculas y sin acentos (también letras especiales de otros alfabetos latinos). */
    fun fold(s: String): String {
        // normalize() es caro: solo si hay caracteres fuera de ASCII.
        if (!NON_ASCII.containsMatchIn(s)) return s.lowercase()
        val base = MARKS.replace(Normalizer.normalize(s, Normalizer.Form.NFD), "").lowercase()
        return SPECIAL_LETTERS.replace(base) { SPECIAL_MAP[it.value] ?: it.value }
    }

    /** Texto para buscar: minúsculas y sin tildes ("accion" encuentra "Acción"). */
    fun searchKey(s: String): String = fold(s)

    private enum class Kind { LANG, QUALITY, PREFIX, FILLER, CODE }

    private fun tokenKind(raw: String): Kind? {
        val t = fold(raw)
        // "Cat" y "ts" son palabras: como marca, solo en mayúsculas.
        if ((t == "cat" || t == "ts") && raw != raw.uppercase()) return null
        if (t in LANGS) return Kind.LANG
        if (t in QUALITY) return Kind.QUALITY
        if (t in PREFIX_ONLY) return Kind.PREFIX
        if (t in FILLER) return Kind.FILLER
        if (UPPER_CODE.matches(raw)) return Kind.CODE
        return null
    }

    private fun tokensOf(s: String): List<String> = TOKEN_SPLIT.split(s).filter { it.isNotEmpty() }

    /** ¿Este tramo es solo marcas? Devuelve las marcas (sin el relleno) o null. */
    private fun allTags(segment: String, generic: Boolean, prefixOnly: Boolean): List<String>? {
        if (segment.length > 32) return null
        val toks = tokensOf(segment)
        if (toks.isEmpty()) return null
        var known = false
        var hasLang = false
        var hasCode = false
        var hasFiller = false
        val out = ArrayList<String>()
        val spaced = HAS_SPACE.containsMatchIn(segment.trim())
        for (t in toks) {
            val k = tokenKind(t) ?: return null
            // "CAT" es catalán solo, o pegado con guion; con otra palabra es un título ("TOP CAT").
            if (fold(t) == "cat" && spaced) return null
            if (k == Kind.CODE) {
                if (!generic) return null
                hasCode = true; out.add(t); continue
            }
            if (k == Kind.PREFIX && !prefixOnly) return null
            if (k == Kind.FILLER) { hasFiller = true; continue }
            if (k == Kind.LANG) hasLang = true
            known = true
            out.add(t)
        }
        // Un código desconocido o relleno solo cuentan junto a un idioma ("ES-DO", "Audio Latino").
        if ((hasCode || hasFiller) && !hasLang) return null
        if (hasCode && spaced) return null
        return if (known) out else null
    }

    fun info(rawName: String): Info {
        val name = rawName
        val tags = ArrayList<String>()
        var year: String? = null

        var s = name.trim()
        s = MULTISUBS.replace(s, "MULTISUBS")
        s = DOLBY_VISION.replace(s, "DV")
        s = DISNEY.replaceFirst(s, "DSNP")
        s = APPLE.replaceFirst(s, "ATVP")
        s = PARAMOUNT.replaceFirst(s, "PMTP")
        s = HBOMAX.replaceFirst(s, "HMAX")
        s = VO_DOTS.replace(s) { it.value.replace(".", "") }

        // Banderas al principio o al final.
        s = FLAG_EDGES.replace(s) { m ->
            val cps = m.value.codePoints().toArray().filter { it in 0x1F1E6..0x1F1FF }
            var i = 0
            while (i + 1 < cps.size) {
                val cc = "${(cps[i] - 0x1F1E6 + 65).toChar()}${(cps[i + 1] - 0x1F1E6 + 65).toChar()}"
                FLAGS[cc]?.let { tags.add(it) }
                i += 2
            }
            " "
        }.trim()

        val hasBrackets = HAS_BRACKETS.containsMatchIn(s)
        val hasSep = HAS_SEP.containsMatchIn(s)

        // 1) Entre corchetes, paréntesis, llaves o barras: año, marcas, o las dos cosas.
        if (hasBrackets) {
            s = BRACKETS.replace(s) { m ->
                val a = m.groups[1]?.value
                val b = m.groups[2]?.value
                val c = m.groups[3]?.value
                val d = m.groups[4]?.value
                val inner = (a ?: b ?: c ?: d ?: "").trim()
                if (YEAR_RE.matches(inner)) { if (year == null) year = inner; return@replace " " }
                val range = RANGE.find(inner)
                if (range != null) { if (year == null) year = range.groupValues[1]; return@replace " " }
                // "(MX)", "(US)": edición de ese país, no idioma.
                if (b != null && TWO_UPPER.matches(inner) && inner in FLAGS) return@replace m.value
                val toks = tokensOf(inner)
                val years = toks.filter { YEAR_RE.matches(it) }
                if (years.size == 1 && toks.size > 1) {
                    val tg = allTags(toks.filter { !YEAR_RE.matches(it) }.joinToString(" "), true, true)
                    if (tg != null) { if (year == null) year = years[0]; tags.addAll(tg); return@replace " " }
                }
                val tg = allTags(inner, true, true)
                if (tg != null) { tags.addAll(tg); return@replace " " }
                m.value
            }
            s = SPACES.replace(s, " ").trim()
        }

        // 2) Prefijos: "EN - ", "4K-TOP - ", "ES-DO - ", "LAT | ", "ES: ".
        if (hasSep) {
            for (guard in 0 until 4) {
                val m = SEP_PREFIX.find(s) ?: break
                val head = m.groupValues[1]
                val sep = m.groupValues[2]
                val headT = head.trim()
                val pair = sep == ":" && PAIR_CODE.matches(headT) && fold(headT.split("-")[0]) in LANGS
                val tg = allTags(head, sep != ":" || pair, true) ?: break
                tags.addAll(tg)
                s = m.groupValues[3].trim()
            }
            // 3) Sufijos tras separador: " - LATINO", " | ES", " - 2018".
            for (guard in 0 until 4) {
                val m = SEP_SUFFIX.find(s) ?: break
                val tail = m.groupValues[3].trim()
                if (YEAR_RE.matches(tail)) { if (year == null) year = tail; s = m.groupValues[1].trim(); continue }
                val tg = allTags(tail, true, false) ?: break
                tags.addAll(tg)
                s = m.groupValues[1].trim()
            }
        }

        // 4) Palabras sueltas al final ("Duna LAT", "Duna 4K", "DUNA LAT").
        var tailWords = 0
        for (guard in 0 until 4) {
            val sp = s.lastIndexOf(' ')
            if (sp <= 0) break
            val rest = s.substring(0, sp).trimEnd()
            val word = s.substring(sp + 1)
            if (rest.isEmpty() || word.isEmpty()) break
            val k = tokenKind(word)
            if (k != Kind.LANG && k != Kind.QUALITY) break
            val w = fold(word)
            // "3D" pegado al final es parte del título en muchas secuelas (Saw 3D).
            if (w == "3d") break
            val upper = word == word.uppercase()
            val restHasLower = LOWER.containsMatchIn(rest)
            val lastOfRest = tokenKind(rest.substring(rest.lastIndexOf(' ') + 1))
            val ok = w in UNAMBIGUOUS_TAIL ||
                (upper && restHasLower && (w in TAIL_CODES || k == Kind.QUALITY)) ||
                (upper && !restHasLower && w in CAPS_TAIL) ||
                (upper && !restHasLower && w in CAPS_TAIL_WEAK &&
                    (year != null || tailWords > 0 || lastOfRest == Kind.LANG || lastOfRest == Kind.QUALITY))
            if (!ok) break
            tags.add(word)
            s = rest
            tailWords++
        }
        val title = SPACES.replace(EDGE_PUNCT.replace(s, ""), " ").ifEmpty { name.trim() }
        val key = NON_WORD.replace(
            fold(SUPERS.replace(title) { when (it.value) { "¹" -> " 1"; "²" -> " 2"; else -> " 3" } })
                .replace("&", " and "),
            " ",
        ).trim()

        // Etiqueta legible e idioma del audio.
        val folded = tags.map { fold(it) }
        val hasSub = folded.any { it in SUB_TAGS }
        val audio = folded.firstOrNull { it in AUDIO_TAGS }
        var lang: String? = audio?.let { LANGS[it]?.second }
        if (lang == null && !hasSub) {
            for (t in folded) { val l = LANGS[t]?.second; if (l != null) { lang = l; break } }
        }
        val seen = LinkedHashSet<String>()
        for (i in tags.indices) {
            val t = folded[i]
            val text = LANGS[t]?.first ?: QUALITY[t] ?: PREFIX_ONLY[t] ?: tags[i].uppercase()
            seen.add(text)
        }
        // "Español Latino" / "Español España" dicen lo mismo dos veces.
        if ("Español" in seen && ("Latino" in seen || "Castellano" in seen)) seen.remove("Español")
        return Info(key.ifEmpty { fold(title) }, title, seen.joinToString(" · "), lang, year)
    }

    /** ¿De qué español es? Por el nombre o, si no lo dice, por la categoría ("PELÍCULAS LATINO"). */
    fun spanishOf(label: String?, category: String?): String? {
        if (!label.isNullOrEmpty()) {
            if (LATINO_WORD.containsMatchIn(label)) return "lat"
            if (CAST_WORD.containsMatchIn(label)) return "cast"
        }
        if (!category.isNullOrEmpty()) {
            val c = fold(category)
            if (CAT_LAT.containsMatchIn(c)) return "lat"
            if (CAT_CAST.containsMatchIn(c)) return "cast"
        }
        return null
    }

    fun describe(name: String, category: String?): V {
        val i = info(name)
        val shown = if (i.year != null) "${i.title} (${i.year})" else i.title
        val es = if (i.lang == null || i.lang == "es") spanishOf(i.label, category) else null
        return V(i.key, shown, i.label, i.lang, i.year, es)
    }

    /**
     * Qué tan bien le viene una versión al idioma preferido (más es mejor; 0 =
     * no es de ese idioma). En español: Latino > "Español" sin aclarar > Castellano.
     */
    fun langRank(v: V, prefer: String): Int {
        if (prefer.isEmpty()) return 0
        if (prefer == "es") {
            if (v.es == "lat") return 3
            if (v.es == "cast") return 1
            return if (v.lang == "es") 2 else 0
        }
        return if (v.lang == prefer) 2 else 0
    }

    // ===================== Filtro por idioma =====================

    private val LANG_FILTER_NAMES = mapOf(
        "lat" to "Español latino", "cast" to "Español de España", "es" to "Español (sin aclarar)", "sub" to "Subtituladas",
        "en" to "Inglés", "pt" to "Portugués", "fr" to "Francés", "it" to "Italiano", "de" to "Alemán", "ca" to "Catalán",
        "ja" to "Japonés", "ko" to "Coreano", "zh" to "Chino", "ru" to "Ruso", "ar" to "Árabe", "tr" to "Turco", "pl" to "Polaco",
        "" to "Sin idioma indicado",
    )

    /** Idioma de una versión para filtrar: lat / cast / es / sub / código ISO / "" (no dice). */
    fun langKeyOf(v: V): String = when {
        v.es != null -> v.es
        v.label.contains("Subtitulada") -> "sub"
        else -> v.lang ?: ""
    }

    fun langFilterName(key: String): String = LANG_FILTER_NAMES[key] ?: key.uppercase()

    // ===================== Agrupar =====================

    /** Más versiones que esto con el mismo número de TMDB = dato roto del panel (no se une). */
    private const val MAX_PER_TMDB = 20

    /**
     * Número de grupo de cada título (mismo número = mismo título). Agrupa por
     * clave, separa remakes por año y, si el proveedor manda el número de TMDB,
     * une las versiones con el nombre traducido ("Harry Potter y la piedra
     * filosofal" / "Harry Potter and the Sorcerer's Stone").
     */
    fun groups(
        names: List<String>,
        ids: List<String>,
        vs: List<V>,
        providerYears: List<String?>,
        tmdb: List<String?>?,
    ): IntArray {
        val n = vs.size
        val group = IntArray(n)
        // 1) Por clave, en orden de aparición. "IT - Duna", "[SE] Duna": códigos
        // que también son palabras; se unen solo si el resto es la clave de otra
        // versión que sí declara idioma ("EN - Duna").
        var withLang: HashSet<String>? = null
        val byKey = LinkedHashMap<String, MutableList<Int>>()
        for (i in 0 until n) {
            val v = vs[i]
            var k = v.key.ifEmpty { "id:${ids[i]}" }
            if (v.lang == null) {
                val wp = WORD_LANG_PREFIX.find(names[i])
                if (wp != null) {
                    val code = (wp.groups[1]?.value ?: wp.groups[2]?.value ?: "").lowercase()
                    if (code.isNotEmpty() && k.startsWith("$code ")) {
                        val wl = withLang ?: HashSet<String>().also { set ->
                            for (x in vs) if (x.lang != null && x.key.isNotEmpty()) set.add(x.key)
                            withLang = set
                        }
                        val alt = k.substring(k.indexOf(' ') + 1)
                        if (alt in wl) k = alt
                    }
                }
            }
            byKey.getOrPut(k) { ArrayList() }.add(i)
        }
        // 2) Remakes: mismo título, años distintos (a 1 año de distancia = mismo estreno).
        var next = 0
        for (members in byKey.values) {
            for (part in splitByYear(members, vs, providerYears)) {
                val g = next++
                for (i in part) group[i] = g
            }
        }
        // 3) Número de TMDB.
        if (tmdb != null) {
            val uses = HashMap<String, Int>()
            for (id in tmdb) if (id != null) uses[id] = (uses[id] ?: 0) + 1
            val parent = IntArray(next) { it }
            fun find(x0: Int): Int {
                var x = x0
                while (parent[x] != x) { parent[x] = parent[parent[x]]; x = parent[x] }
                return x
            }
            val first = HashMap<String, Int>()
            var merged = false
            for (i in 0 until n) {
                val id = tmdb[i] ?: continue
                val u = uses[id] ?: 0
                if (u < 2 || u > MAX_PER_TMDB) continue
                val prev = first[id]
                if (prev == null) { first[id] = group[i]; continue }
                val a = find(prev)
                val b = find(group[i])
                if (a != b) { parent[maxOf(a, b)] = minOf(a, b); merged = true }
            }
            if (merged) for (i in 0 until n) group[i] = find(group[i])
        }
        return group
    }

    private fun yearOf(i: Int, vs: List<V>, providerYears: List<String?>): String? =
        vs[i].year ?: providerYears[i]?.let { ANY_YEAR.find(it)?.value }

    private fun splitByYear(members: List<Int>, vs: List<V>, providerYears: List<String?>): List<List<Int>> {
        if (members.size < 2) return listOf(members)
        val byYear = LinkedHashMap<String, MutableList<Int>>()
        val unknown = ArrayList<Int>()
        for (m in members) {
            val y = yearOf(m, vs, providerYears)
            if (y == null) unknown.add(m) else byYear.getOrPut(y) { ArrayList() }.add(m)
        }
        if (byYear.size <= 1) return listOf(members)
        val years = byYear.keys.sorted()
        val merged = ArrayList<MutableList<Int>>()
        var cur: MutableList<Int> = ArrayList(byYear[years[0]]!!)
        for (k in 1 until years.size) {
            if (years[k].toInt() - years[k - 1].toInt() <= 1) cur.addAll(byYear[years[k]]!!)
            else { merged.add(cur); cur = ArrayList(byYear[years[k]]!!) }
        }
        merged.add(cur)
        if (unknown.isNotEmpty()) merged.maxBy { it.size }.addAll(unknown)
        for (g in merged) g.sort() // índices = orden original de la lista
        return merged
    }
}
