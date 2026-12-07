package org.nyao.music.design

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.Shader
import coil3.asImage
import coil3.decode.DataSource
import coil3.intercept.Interceptor
import coil3.request.ImageResult
import coil3.request.SuccessResult

/** Обложки, аватары и баннеры рисуются на месте: детерминированные абстрактные картинки вместо сети */
class FakeImages : Interceptor {
    override suspend fun intercept(chain: Interceptor.Chain): ImageResult {
        val key = chain.request.data.toString()
        return SuccessResult(image = draw(key).asImage(), request = chain.request, dataSource = DataSource.MEMORY)
    }

    companion object {
        private val pairs = listOf(
            0xFFCBB8FF to 0xFF3E2F7A, 0xFFFFB4A8 to 0xFF6B2A20, 0xFF83D5BC to 0xFF0F4A3C, 0xFFF0CC2E to 0xFF4A3D00,
            0xFF9AB8FF to 0xFF1B2B5C, 0xFFFF8FB1 to 0xFF4A1530, 0xFFB5E48C to 0xFF1E3A1E, 0xFFFFD6A5 to 0xFF5A3516,
            0xFFE0C3FC to 0xFF2A1B4A, 0xFF8EECF5 to 0xFF0D3B46, 0xFFFFADAD to 0xFF3D1A1A, 0xFFC0C0C8 to 0xFF1C1C22,
        )
        private val cache = HashMap<String, Bitmap>()

        fun draw(key: String): Bitmap = synchronized(cache) { cache.getOrPut(key) { render(key) } }

        private fun render(key: String): Bitmap {
            val h = key.hashCode().let { if (it < 0) -it else it }
            val (a, b) = pairs[h % pairs.size]
            val ca = a.toInt(); val cb = b.toInt()
            return when {
                "/banner/" in key -> banner(ca, cb, h)
                "/avatar/" in key -> avatar(ca, cb, h)
                "/station/" in key -> station(h)
                else -> cover(ca, cb, h)
            }
        }

        private fun cover(ca: Int, cb: Int, h: Int): Bitmap {
            val s = 480
            val bmp = Bitmap.createBitmap(s, s, Bitmap.Config.ARGB_8888)
            val c = Canvas(bmp)
            val p = Paint(Paint.ANTI_ALIAS_FLAG)
            val ang = (h % 4)
            p.shader = LinearGradient(0f, 0f, if (ang % 2 == 0) s.toFloat() else 0f, s.toFloat(), cb, ca, Shader.TileMode.CLAMP)
            c.drawRect(0f, 0f, s.toFloat(), s.toFloat(), p)
            p.shader = null
            when (h / 7 % 4) {
                0 -> { // солнце
                    p.color = Color.argb(230, Color.red(ca), Color.green(ca), Color.blue(ca))
                    p.shader = RadialGradient(s * 0.62f, s * 0.4f, s * 0.3f, Color.WHITE, ca, Shader.TileMode.CLAMP)
                    c.drawCircle(s * 0.62f, s * 0.4f, s * 0.26f, p)
                }
                1 -> { // полосы
                    p.color = Color.argb(70, 255, 255, 255)
                    for (i in 0 until 7) c.drawRect(0f, s * (0.1f + i * 0.13f), s.toFloat(), s * (0.1f + i * 0.13f) + s * 0.045f, p)
                }
                2 -> { // кольца
                    p.style = Paint.Style.STROKE
                    for (i in 0 until 6) { p.strokeWidth = s * 0.018f; p.color = Color.argb(150 - i * 20, 255, 255, 255); c.drawCircle(s * 0.5f, s * 0.55f, s * (0.08f + i * 0.07f), p) }
                    p.style = Paint.Style.FILL
                }
                else -> { // горы
                    p.color = Color.argb(160, 0, 0, 0)
                    val path = android.graphics.Path().apply { moveTo(0f, s * 0.8f); lineTo(s * 0.35f, s * 0.45f); lineTo(s * 0.55f, s * 0.65f); lineTo(s * 0.75f, s * 0.38f); lineTo(s.toFloat(), s * 0.7f); lineTo(s.toFloat(), s.toFloat()); lineTo(0f, s.toFloat()); close() }
                    c.drawPath(path, p)
                    p.color = Color.argb(220, 255, 255, 255); c.drawCircle(s * 0.25f, s * 0.25f, s * 0.07f, p)
                }
            }
            return bmp
        }

        private fun avatar(ca: Int, cb: Int, h: Int): Bitmap {
            val s = 256
            val bmp = Bitmap.createBitmap(s, s, Bitmap.Config.ARGB_8888)
            val c = Canvas(bmp)
            val p = Paint(Paint.ANTI_ALIAS_FLAG)
            p.shader = RadialGradient(s * 0.35f, s * 0.3f, s * 0.9f, ca, cb, Shader.TileMode.CLAMP)
            c.drawRect(0f, 0f, s.toFloat(), s.toFloat(), p)
            p.shader = null
            p.color = Color.argb(200, 255, 255, 255)
            c.drawCircle(s * 0.5f, s * 0.42f, s * 0.17f, p)
            c.drawOval(s * 0.22f, s * 0.66f, s * 0.78f, s * 1.1f, p)
            return bmp
        }

        private fun banner(ca: Int, cb: Int, h: Int): Bitmap {
            val w = 1200; val hh = 400
            val bmp = Bitmap.createBitmap(w, hh, Bitmap.Config.ARGB_8888)
            val c = Canvas(bmp)
            val p = Paint(Paint.ANTI_ALIAS_FLAG)
            p.shader = LinearGradient(0f, 0f, w.toFloat(), hh.toFloat(), intArrayOf(cb, ca, cb), null, Shader.TileMode.CLAMP)
            c.drawRect(0f, 0f, w.toFloat(), hh.toFloat(), p)
            p.shader = null
            p.style = Paint.Style.STROKE; p.strokeWidth = 6f
            for (i in 0 until 9) { p.color = Color.argb(60, 255, 255, 255); c.drawCircle(w * 0.8f, hh * 0.5f, 40f + i * 38f, p) }
            return bmp
        }

        private fun station(h: Int): Bitmap {
            val s = 256
            val bmp = Bitmap.createBitmap(s, s, Bitmap.Config.ARGB_8888)
            val c = Canvas(bmp)
            val p = Paint(Paint.ANTI_ALIAS_FLAG)
            p.color = Color.WHITE
            p.style = Paint.Style.STROKE; p.strokeWidth = s * 0.06f
            c.drawCircle(s * 0.5f, s * 0.5f, s * 0.28f, p)
            p.style = Paint.Style.FILL
            c.drawCircle(s * 0.5f, s * 0.5f, s * 0.1f, p)
            return bmp
        }
    }
}
