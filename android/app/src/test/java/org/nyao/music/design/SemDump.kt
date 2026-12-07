package org.nyao.music.design

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.TextUnitType
import org.json.JSONArray
import org.json.JSONObject
import org.nyao.music.ui.theme.Onest
import org.nyao.music.ui.theme.Unbounded

/** Дерево семантики экрана → JSON: где текст (со стилем и строками), кнопки, картинки */
object SemDump {
    fun root(nodes: List<SemanticsNode>, w: Int, h: Int, density: Float): JSONObject {
        val arr = JSONArray()
        nodes.forEach { n -> runCatching { arr.put(node(n)) } }
        return JSONObject().put("w", w).put("h", h).put("density", density.toDouble()).put("roots", arr)
    }

    private fun hex(c: Color): String? = if (c == Color.Unspecified) null else String.format("#%08X", c.toArgb())

    private fun node(n: SemanticsNode): JSONObject {
        val c = n.config
        val p = n.positionInWindow
        val o = JSONObject().put("id", n.id).put("x", p.x.toDouble()).put("y", p.y.toDouble())
            .put("w", n.size.width).put("h", n.size.height)
        c.getOrNull(SemanticsProperties.Text)?.let { t -> o.put("text", t.joinToString("\n") { it.text }) }
        c.getOrNull(SemanticsProperties.EditableText)?.let { o.put("edit", it.text) }
        c.getOrNull(SemanticsProperties.ContentDescription)?.let { o.put("desc", it.joinToString(" ")) }
        c.getOrNull(SemanticsProperties.Role)?.let { o.put("role", it.toString()) }
        c.getOrNull(SemanticsProperties.TestTag)?.let { o.put("tag", it) }
        c.getOrNull(SemanticsProperties.Selected)?.let { o.put("selected", it) }
        c.getOrNull(SemanticsProperties.ToggleableState)?.let { o.put("toggle", it.toString()) }
        c.getOrNull(SemanticsProperties.ProgressBarRangeInfo)?.let { o.put("progress", it.current.toDouble()) }
        if (c.getOrNull(SemanticsActions.OnClick) != null) o.put("click", true)
        if (c.getOrNull(SemanticsActions.ScrollBy) != null) o.put("scroll", true)
        if (c.getOrNull(SemanticsProperties.Text) != null) runCatching {
            val list = ArrayList<TextLayoutResult>()
            c.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(list)
            if (list.isNotEmpty()) o.put("layout", layout(list[0]))
        }.onFailure { o.put("layoutError", it.toString()) }
        val kids = JSONArray()
        n.children.forEach { ch -> runCatching { kids.put(node(ch)) } }
        if (kids.length() > 0) o.put("children", kids)
        return o
    }

    private fun px(u: TextUnit, fontPx: Float, density: androidx.compose.ui.unit.Density): Double? = when (u.type) {
        TextUnitType.Sp -> with(density) { u.toPx().toDouble() }
        TextUnitType.Em -> (u.value * fontPx).toDouble()
        else -> null
    }

    private fun layout(r: TextLayoutResult): JSONObject {
        val inp = r.layoutInput
        val st = inp.style
        val d = inp.density
        val fontPx = with(d) { if (st.fontSize.type == TextUnitType.Sp) st.fontSize.toPx() else 14f * d.density }
        val fam = when (st.fontFamily) {
            Unbounded -> "Unbounded"
            Onest -> "Onest"
            null -> "Default"
            else -> st.fontFamily.toString()
        }
        val o = JSONObject().put("fontPx", fontPx.toDouble()).put("family", fam)
            .put("weight", st.fontWeight?.weight ?: 400)
            .put("italic", st.fontStyle?.toString()?.contains("Italic") == true)
            .put("color", hex(st.color) ?: JSONObject.NULL)
            .put("brush", st.brush != null)
            .put("align", st.textAlign.toString())
            .put("width", r.size.width).put("height", r.size.height)
            .put("overflow", r.hasVisualOverflow)
        px(st.letterSpacing, fontPx, d)?.let { o.put("letterPx", it) }
        px(st.lineHeight, fontPx, d)?.let { o.put("lineHeightPx", it) }
        st.textDecoration?.let { o.put("decoration", it.toString()) }
        val text = inp.text.text
        // разноцветные куски внутри одного текста (например, «акцент + обычный»)
        val spans = JSONArray()
        inp.text.spanStyles.forEach { s ->
            val sj = JSONObject().put("start", s.start).put("end", s.end)
            hex(s.item.color)?.let { sj.put("color", it) }
            s.item.fontWeight?.let { sj.put("weight", it.weight) }
            s.item.fontSize.takeIf { it.type == TextUnitType.Sp }?.let { sj.put("fontPx", with(d) { it.toPx().toDouble() }) }
            spans.put(sj)
        }
        if (spans.length() > 0) o.put("spans", spans)
        val lines = JSONArray()
        for (i in 0 until r.lineCount) {
            val s = r.getLineStart(i)
            val e = r.getLineEnd(i, visibleEnd = true)
            lines.put(
                JSONObject().put("text", text.substring(s.coerceIn(0, text.length), e.coerceIn(0, text.length)))
                    .put("start", s).put("left", r.getLineLeft(i).toDouble()).put("right", r.getLineRight(i).toDouble())
                    .put("top", r.getLineTop(i).toDouble()).put("bottom", r.getLineBottom(i).toDouble())
                    .put("baseline", r.getLineBaseline(i).toDouble()).put("ellipsis", r.isLineEllipsized(i)),
            )
        }
        return o.put("lines", lines)
    }
}
