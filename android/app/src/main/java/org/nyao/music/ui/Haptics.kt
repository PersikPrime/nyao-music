package org.nyao.music.ui

import android.os.Build
import android.view.HapticFeedbackConstants
import android.view.View
import org.nyao.music.data.Repo
import java.lang.ref.WeakReference

/**
 * Тактильный отклик. Работает через View, поэтому уважает системную настройку «Вибрация при касании»,
 * плюс свой выключатель в настройках (Вид главной → «Вибрация при касаниях»).
 */
object Haptics {
    private var view: WeakReference<View>? = null

    /** Последнее направление скипа: +1 — вперёд, −1 — назад (обложка уезжает в эту сторону) */
    @Volatile var skipDir: Int = 1

    fun attach(v: View) { view = WeakReference(v) }

    private fun fire(constant: Int) {
        if (!runCatching { Repo.prefs.settings.value.haptics }.getOrDefault(true)) return
        view?.get()?.performHapticFeedback(constant)
    }

    private val api30 get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
    private val api34 get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE

    /** Лёгкий «тик»: перемотка по делениям, снятый лайк, чипы */
    fun tick() = fire(HapticFeedbackConstants.CLOCK_TICK)

    /** Нажатие кнопки: пауза/плей */
    fun tap() = fire(HapticFeedbackConstants.KEYBOARD_TAP)

    /** Чёткое подтверждение: лайк */
    fun confirm() = fire(if (api30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY)

    /** Мягкий щелчок: скип вперёд/назад */
    fun skip(dir: Int) {
        skipDir = dir
        fire(if (api30) HapticFeedbackConstants.GESTURE_END else HapticFeedbackConstants.VIRTUAL_KEY)
    }

    /** Жест дотянут до порога — отпусти, и сработает */
    fun threshold() = fire(if (api34) HapticFeedbackConstants.GESTURE_THRESHOLD_ACTIVATE else HapticFeedbackConstants.CLOCK_TICK)

    /** Деление шкалы (каждые 10 секунд при перемотке) */
    fun segment() = fire(if (api34) HapticFeedbackConstants.SEGMENT_FREQUENT_TICK else HapticFeedbackConstants.CLOCK_TICK)

    /** Край шкалы — чуть сильнее */
    fun edge() = fire(if (api34) HapticFeedbackConstants.SEGMENT_TICK else HapticFeedbackConstants.VIRTUAL_KEY)

    /** Отпустил перетаскиваемое — встало на место */
    fun drop() = fire(if (api30) HapticFeedbackConstants.GESTURE_END else HapticFeedbackConstants.VIRTUAL_KEY)

    /** Переключатель */
    fun toggle(on: Boolean) = fire(if (api34) (if (on) HapticFeedbackConstants.TOGGLE_ON else HapticFeedbackConstants.TOGGLE_OFF) else HapticFeedbackConstants.CLOCK_TICK)
}
