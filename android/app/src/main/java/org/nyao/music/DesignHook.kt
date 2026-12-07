package org.nyao.music

/**
 * Только для ветки design/figma-export: крючки, через которые тест-рендер экранов
 * подставляет тестовые данные. В nightly/main эта ветка не сливается.
 */
object DesignHook {
    @JvmField @Volatile var active = false
    @JvmField @Volatile var model: org.nyao.music.ui.AppModel? = null
    @JvmField @Volatile var http: okhttp3.Interceptor? = null
    @JvmField @Volatile var posMs: Long? = null
    @JvmField @Volatile var artist: ((String, String?, String) -> org.nyao.music.data.ArtistPage)? = null
    @JvmField @Volatile var details: ((org.nyao.music.data.Track) -> org.nyao.music.data.TrackDetails)? = null
}
