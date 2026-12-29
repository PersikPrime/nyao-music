package org.nyao.music.ui

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableIntState
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue

/** Owned by the window, outside both the route transition and the phone/tablet
 * split. Lists retain index AND offset, even when the pager drops a page. */
class LibraryState(
    page: MutableIntState,
    query: MutableState<String>,
    source: MutableState<String>,
    val likes: LazyListState,
    val playlists: LazyGridState,
    val artists: LazyListState,
    val sources: ScrollState,
) {
    var tab by page
    var likedQuery by query
    var filter by source
}

@Composable
fun rememberLibraryState(): LibraryState {
    val page = rememberSaveable { mutableIntStateOf(0) }
    val query = rememberSaveable { mutableStateOf("") }
    val filter = rememberSaveable { mutableStateOf("all") }
    val likes = rememberLazyListState()
    val playlists = rememberLazyGridState()
    val artists = rememberLazyListState()
    val sources = rememberScrollState()
    return remember { LibraryState(page, query, filter, likes, playlists, artists, sources) }
}
