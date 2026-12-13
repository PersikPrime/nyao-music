package org.nyao.music.ui.screens

import android.graphics.RuntimeShader
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import org.nyao.music.ui.components.CoverPalette

/** Coordinates are in dp relative to the centre of the drawing area. First lens can be lit. */
internal data class Lens(val x: Float, val y: Float, val w: Float, val h: Float, val r: Float)

@Composable
internal fun LiquidGlass(
    modifier: Modifier,
    pal: CoverPalette,
    lenses: List<Lens>,
    light: Float,
    join: Float,
    dots: Boolean = true,
) {
    val brush = remember {
        if (Build.VERSION.SDK_INT >= 33) runCatching { ShaderBrush(RuntimeShader(GLASS)) }.getOrNull()
        else null
    }
    Canvas(modifier) {
        if (Build.VERSION.SDK_INT >= 33 && brush != null && drawContext.canvas.nativeCanvas.isHardwareAccelerated) {
            val shader = brush.createShader(size) as RuntimeShader
            shader.configure(center, density, pal, lenses, light, join, dots)
            drawRect(brush)
        } else {
            // Older GPUs: same geometry and timing, with a gradient rim instead of refraction.
            for (i in lenses.indices.reversed()) {
                val lens = lenses[i]
                val tint = if (i == 0) light else 0f
                val at = center + Offset(lens.x - lens.w / 2, lens.y - lens.h / 2) * density
                val bounds = Size(lens.w * density, lens.h * density)
                val radius = CornerRadius(lens.r * density)
                val body = lerp(pal.container, pal.accent, tint * 0.88f).copy(alpha = 0.84f)
                val end = at + Offset(bounds.width, bounds.height)
                drawRoundRect(body, at, bounds, radius)
                drawRoundRect(
                    Brush.linearGradient(listOf(Color.White.copy(0.19f), Color.Transparent, Color.White.copy(0.11f)), at, end),
                    at, bounds, radius,
                )
                drawRoundRect(
                    Brush.linearGradient(listOf(Color.White.copy(0.66f), Color.White.copy(0.08f), Color.White.copy(0.54f)), at, end),
                    at, bounds, radius, style = Stroke(density),
                )
            }
        }
    }
}

@RequiresApi(33)
private fun RuntimeShader.configure(
    center: Offset, density: Float, pal: CoverPalette, shapes: List<Lens>, light: Float, join: Float, dots: Boolean,
) {
    setFloatUniform("viewport", center.x, center.y, density, if (dots) 1f else 0f)
    setFloatUniform("material", light, join)
    setColorUniform("base", pal.container.toArgb())
    setColorUniform("lit", pal.accent.toArgb())
    fun box(name: String, i: Int) {
        val s = shapes.getOrNull(i)
        if (s == null) setFloatUniform(name, 4096f, 4096f, 1f, 1f)
        else setFloatUniform(name, s.x, s.y, s.w / 2, s.h / 2)
    }
    box("a", 0)
    box("b", 1)
    box("c", 2)
    box("d", 3)
    setFloatUniform("radii", shapes[0].r, shapes.getOrNull(1)?.r ?: 1f, shapes.getOrNull(2)?.r ?: 1f, shapes.getOrNull(3)?.r ?: 1f)
}

// One continuous distance field. The surface normal bends the local dot pattern and lights the rim.
// The live player backdrop remains visible through the translucent fill.
private const val GLASS = """
uniform float4 viewport;
uniform float2 material;
layout(color) uniform half4 base;
layout(color) uniform half4 lit;
uniform float4 a, b, c, d, radii;

float rounded(float2 p, float4 rect, float r) {
    float2 q = abs(p - rect.xy) - rect.zw + r;
    return length(max(q, float2(0.0))) + min(max(q.x, q.y), 0.0) - r;
}
float mergeDist(float x, float y) {
    float k = max(material.y, 0.01);
    float h = max(k - abs(x-y), 0.0);
    return min(x,y) - h*h*0.25/k;
}
float distanceToGlass(float2 p) {
    float ab = mergeDist(rounded(p,a,radii.x), rounded(p,b,radii.y));
    float cd = mergeDist(rounded(p,c,radii.z), rounded(p,d,radii.w));
    return mergeDist(ab,cd);
}
float grid(float2 p, float blur) {
    float2 cell = mod(p + 9.0, 18.0) - 9.0;
    return 1.0 - smoothstep(0.6, 1.65 + blur, length(cell));
}
half4 main(float2 xy) {
    float2 p = (xy - viewport.xy) / viewport.z;
    float sd = distanceToGlass(p);
    float aa = 0.8 / viewport.z;
    float mask = 1.0 - smoothstep(-aa, aa, sd);
    float2 uv = abs(p) * viewport.z / viewport.xy;
    float fade = (1.0 - smoothstep(0.65, 1.0, max(uv.x,uv.y))) * viewport.w;
    float outer = grid(p, 0.0) * 0.34 * fade;
    if (sd > aa) return half4(lit.rgb * outer, outer);
    float2 slope = float2(distanceToGlass(p+float2(0.35,0.0)),distanceToGlass(p+float2(0.0,0.35))) - sd;
    float2 n = slope / max(length(slope), 0.001);
    float edge = exp(min(sd,0.0) * 0.20);
    float shine = dot(n, float2(-0.56,-0.83));
    float spec = shine*shine * (0.18*edge + 0.44*smoothstep(-1.6,0.0,sd));
    float highlight = material.x * (1.0 - smoothstep(-5.0, 5.0, rounded(p,a,radii.x) - sd - 2.0));
    float3 col = mix(base.rgb, lit.rgb, 0.86 * highlight);
    float2 refracted = p - n * 9.0 * edge;
    float3 dots = float3(grid(refracted-n*edge,2.0),grid(refracted,2.0),grid(refracted+n*edge,2.0));
    col += dots * (0.09+0.12*edge) * fade;
    col = mix(col, float3(1.0), 0.06*edge + spec);
    float alpha = mix(0.72+0.2*highlight, 1.0, max(edge*0.62, 1.0-viewport.w));
    return half4(mix(lit.rgb * outer, min(col, float3(1.0))*alpha, mask), mix(outer, alpha, mask));
}
"""
