import SwiftUI

// MARK: - Главная

struct HomeView: View {
    @EnvironmentObject var repo: Repo
    @EnvironmentObject var player: Player
    @Environment(\.horizontalSizeClass) private var hsize

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                WaveHero(home: true)
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible())], spacing: 8) {
                    NavigationLink(value: Route.liked) { QuickTile(name: "Мне нравится", icon: "heart.fill") }
                    Button { if player.mode == .wave && player.current != nil { player.toggle() } else { player.startWave() } } label: { QuickTile(name: "Моя волна", icon: "waveform") }
                    ForEach(repo.playlists.prefix(4)) { p in
                        NavigationLink(value: Route.playlist(p)) { QuickTile(name: p.title, icon: "music.note.list", playlist: p) }
                    }
                }
                .buttonStyle(MonoPress()).padding(.horizontal, 16).padding(.top, -16)
                if !repo.anyService && hsize != .regular {
                    NavigationLink(value: Route.settings) {
                        Label("Подключить музыкальные сервисы", systemImage: "plus.circle.fill")
                    }.padding(.horizontal, 20)
                }
                if repo.recent.isEmpty && repo.libraryLoading {
                    HomeSection(title: "Недавно слушал") { ShelfSkeleton() }
                } else if !repo.recent.isEmpty {
                    HomeSection(title: "Недавно слушал") {
                        ScrollView(.horizontal, showsIndicators: false) {
                            LazyHStack(alignment: .top, spacing: 12) {
                                ForEach(Array(repo.recent.enumerated()), id: \.element.id) { i, t in
                                    Button { player.play(repo.recent, at: i, label: "Недавнее") } label: { TrackTile(track: t) }.buttonStyle(.plain)
                                }
                            }
                            .padding(.horizontal, 16)
                        }
                    }
                }
                if !repo.liked.isEmpty {
                    HomeSection(title: "Миксы") {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                Button { player.play(repo.liked.shuffled(), label: "Мне нравится") } label: {
                                    QuickTile(name: "Вперемешку", icon: "shuffle").frame(width: 174)
                                }
                                ForEach(Source.all.filter { repo.loggedIn($0) }, id: \.self) { source in
                                    Button { player.play(repo.liked.filter { $0.source == source }.shuffled(), label: Source.name(source)) } label: {
                                        QuickTile(name: Source.name(source), icon: "music.note").frame(width: 174)
                                    }
                                }
                            }.buttonStyle(MonoPress()).padding(.horizontal, 16)
                        }
                    }
                }
                if repo.playlists.isEmpty && repo.libraryLoading && repo.anyService {
                    HomeSection(title: "Плейлисты") { ShelfSkeleton() }
                } else if !repo.playlists.isEmpty {
                    HomeSection(title: "Плейлисты") {
                        ScrollView(.horizontal, showsIndicators: false) {
                            LazyHStack(alignment: .top, spacing: 12) {
                                ForEach(repo.playlists.prefix(20)) { p in
                                    NavigationLink(value: Route.playlist(p)) { PlaylistTile(playlist: p) }.buttonStyle(.plain)
                                }
                            }
                            .padding(.horizontal, 16)
                        }
                    }
                }
                Spacer(minLength: 12)
            }
        }
        .background(Nyao.bg)
        .refreshable { await repo.loadLibrary() }
        .toolbar(.hidden, for: .navigationBar)
    }
}

struct HomeSection<Content: View>: View {
    let title: String
    @ViewBuilder let content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(MonoType.body(size: 18, weight: .bold)).padding(.horizontal, 20)
            content
        }
    }
}

struct TrackTile: View {
    let track: Track
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            CoverView(url: track.cover, key: track.id, radius: 22).frame(width: 132, height: 132)
            Text(track.title).font(MonoType.body(size: 13, weight: .semibold)).lineLimit(1).foregroundStyle(Nyao.text)
            HStack(spacing: 5) { SourceBadge(source: track.source); Text(track.artist).font(MonoType.body(size: 12)).foregroundStyle(Nyao.muted).lineLimit(1) }
        }
        .frame(width: 132)
    }
}

struct PlaylistTile: View {
    let playlist: Playlist
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            CoverView(url: playlist.cover, key: playlist.id, radius: 22).frame(width: 132, height: 132)
            Text(playlist.title).font(MonoType.body(size: 13, weight: .semibold)).lineLimit(1).foregroundStyle(Nyao.text)
            HStack(spacing: 5) { SourceBadge(source: playlist.source); Text(playlist.count > 0 ? "\(playlist.count) \(plural(playlist.count, "трек", "трека", "треков"))" : Source.name(playlist.source)).font(MonoType.body(size: 12)).foregroundStyle(Nyao.muted).lineLimit(1) }
        }
        .frame(width: 132)
    }
}

// MARK: - Волна

struct WaveView: View {
    @AppStorage("showWaveSource") private var showSource = false
    @EnvironmentObject var repo: Repo
    @EnvironmentObject var player: Player
    @State private var mood = Prefs.shared.waveMood ?? "any"
    @State private var diversity = Prefs.shared.waveDiversity
    @State private var sources = Set(Prefs.shared.waveSources)

    var body: some View {
        List {
            Section { WaveHero().listRowInsets(EdgeInsets()).listRowBackground(Color.clear) }
            Section("Настроение") {
                Picker("Настроение", selection: $mood) {
                    Text("Любое").tag("any"); Text("Бодрое").tag("active"); Text("Весёлое").tag("fun"); Text("Спокойное").tag("calm"); Text("Грустное").tag("sad")
                }
                .pickerStyle(.segmented)
                Picker("Подбор", selection: $diversity) {
                    Text("Обычный").tag("default"); Text("Любимое").tag("favorite"); Text("Незнакомое").tag("discover"); Text("Популярное").tag("popular")
                }
            }
            Section("Сервисы в волне") {
                ForEach(Source.all, id: \.self) { s in
                    Toggle(isOn: Binding(get: { sources.contains(s) }, set: { on in if on { sources.insert(s) } else { sources.remove(s) } })) {
                        HStack { SourceBadge(source: s); Text(Source.name(s)) }
                    }
                    .disabled(!repo.loggedIn(s))
                }
            }
            if player.mode == .wave, !player.queue.isEmpty {
                Section("Дальше в волне") {
                    ForEach(Array(player.queue.enumerated()).dropFirst(player.index), id: \.element.id) { i, t in
                        Button { player.jump(to: i) } label: {
                            VStack(alignment: .leading) {
                                TrackRow(track: t, active: i == player.index)
                                if showSource { Text(t.id).font(.caption.monospaced()) }
                            }
                        }.buttonStyle(.plain)
                    }
                }
            }
        }
        .navigationTitle("Моя волна")
        .onAppear {
            mood = repo.prefs.waveMood ?? "any"
            diversity = repo.prefs.waveDiversity
            sources = Set(repo.prefs.waveSources)
        }
        .onChange(of: mood) { _, v in repo.prefs.waveMood = v == "any" ? nil : v }
        .onChange(of: diversity) { _, v in repo.prefs.waveDiversity = v }
        .onChange(of: sources) { _, v in repo.prefs.waveSources = Array(v) }
    }
}

// MARK: - Медиатека

struct LibraryView: View {
    @State private var libraryQuery = ""
    var visible: [Playlist] { libraryQuery.isEmpty ? repo.playlists : repo.playlists.filter { $0.title.localizedStandardContains(libraryQuery) } }
    @EnvironmentObject var repo: Repo
    @EnvironmentObject var player: Player

    var body: some View {
        List {
            Section {
                NavigationLink(value: Route.liked) {
                    HStack(spacing: 12) {
                        RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color(hex: "#2A0E18")).frame(width: 48, height: 48)
                            .overlay(Image(systemName: "heart.fill").foregroundStyle(Color(hex: "#FF8FB1")))
                        VStack(alignment: .leading) {
                            Text("Мне нравится").font(MonoType.body(size: 16, weight: .semibold))
                            Text("\(repo.liked.count) \(plural(repo.liked.count, "трек", "трека", "треков"))").font(MonoType.body(size: 13)).foregroundStyle(Nyao.muted)
                        }
                    }
                }
            }
            ForEach(Source.all.filter { s in visible.contains { $0.source == s } }, id: \.self) { s in
                Section(Source.name(s)) {
                    ForEach(visible.filter { $0.source == s }) { p in
                        NavigationLink(value: Route.playlist(p)) {
                            HStack(spacing: 12) {
                                CoverView(url: p.cover, key: p.id, radius: 10).frame(width: 48, height: 48)
                                VStack(alignment: .leading) {
                                    Text(p.title).font(MonoType.body(size: 15, weight: .semibold)).lineLimit(1)
                                    if p.count > 0 { Text("\(p.count) \(plural(p.count, "трек", "трека", "треков"))").font(MonoType.body(size: 13)).foregroundStyle(Nyao.muted) }
                                }
                            }
                        }
                    }
                }
            }
            if repo.libraryLoading { RowsSkeleton(count: repo.playlists.isEmpty ? 6 : 2).listRowSeparator(.hidden) }
        }
        .searchable(text: $libraryQuery, prompt: "Найти плейлист")
        .navigationTitle("Медиатека")
        .refreshable { await repo.loadLibrary() }
    }
}

struct TrackList: View {
    let tracks: [Track]
    let label: String
    @EnvironmentObject var player: Player
    @EnvironmentObject var repo: Repo

    var body: some View {
        ForEach(Array(tracks.enumerated()), id: \.element.id) { i, t in
            Button { player.play(tracks, at: i, label: label) } label: { TrackRow(track: t, active: player.current?.id == t.id) }
                .buttonStyle(.plain)
                .contextMenu { TrackMenu(track: t) }
        }
    }
}

struct TrackMenu: View {
    let track: Track
    @EnvironmentObject var player: Player
    @EnvironmentObject var repo: Repo
    var body: some View {
        Button { player.playNext(track) } label: { Label("Играть следующим", systemImage: "text.insert") }
        Button { player.startRadio(track) } label: { Label("Радио по треку", systemImage: "dot.radiowaves.left.and.right") }
        Button { Task { await repo.toggleLike(track) } } label: {
            repo.likedIds.contains(track.id) ? Label("Убрать из «Мне нравится»", systemImage: "heart.slash") : Label("Мне нравится", systemImage: "heart")
        }
    }
}

struct LikedView: View {
    @EnvironmentObject var repo: Repo
    @EnvironmentObject var player: Player
    @State private var filter = "all"
    @State private var query = ""

    var tracks: [Track] {
        repo.liked.filter { (filter == "all" || $0.source == filter) && (query.isEmpty || $0.title.localizedCaseInsensitiveContains(query) || $0.artist.localizedCaseInsensitiveContains(query)) }
    }

    var body: some View {
        List {
            Picker("Сервис", selection: $filter) {
                Text("Все").tag("all")
                ForEach(Source.all.filter { repo.loggedIn($0) }, id: \.self) { Text(Source.name($0)).tag($0) }
            }
            .pickerStyle(.segmented)
            HStack {
                Button { player.play(tracks, label: "Мне нравится") } label: { Label("Слушать", systemImage: "play.fill") }.buttonStyle(.borderedProminent).foregroundStyle(Nyao.ink)
                Button { player.play(tracks.shuffled(), label: "Мне нравится") } label: { Label("Вперемешку", systemImage: "shuffle") }.buttonStyle(.bordered)
            }
            TrackList(tracks: tracks, label: "Мне нравится")
        }
        .listStyle(.plain)
        .searchable(text: $query, prompt: "Найти в «Мне нравится»")
        .navigationTitle("Мне нравится")
    }
}

struct PlaylistView: View {
    @State private var query = ""
    var matches: [Track] {
        query.isEmpty ? tracks : tracks.filter { [$0.artist, $0.title, $0.album].joined(separator: " ").localizedStandardContains(query) }
    }
    let playlist: Playlist
    @EnvironmentObject var repo: Repo
    @EnvironmentObject var player: Player
    @State private var tracks: [Track] = []
    @State private var loading = true
    @State private var error: String?

    var body: some View {
        List {
            HStack(spacing: 16) {
                CoverView(url: playlist.cover, key: playlist.id, radius: 18).frame(width: 110, height: 110)
                VStack(alignment: .leading, spacing: 6) {
                    Text(playlist.title).font(Nyao.title(20)).lineLimit(3)
                    HStack(spacing: 6) { SourceBadge(source: playlist.source); Text("\(tracks.count) \(plural(tracks.count, "трек", "трека", "треков"))").foregroundStyle(Nyao.muted).font(MonoType.body(size: 13)) }
                    Button { player.play(matches, label: playlist.title) } label: { Label("Слушать", systemImage: "play.fill") }
                        .buttonStyle(.borderedProminent).foregroundStyle(Nyao.ink).disabled(matches.isEmpty)
                }
            }
            .listRowSeparator(.hidden)
            if loading { RowsSkeleton(count: 8).listRowSeparator(.hidden) }
            if let error { Text(error).foregroundStyle(Nyao.muted) }
            if !query.isEmpty && matches.isEmpty { ContentUnavailableView.search(text: query) }
            TrackList(tracks: matches, label: playlist.title)
        }
        .listStyle(.plain)
        .searchable(text: $query, prompt: "Трек, альбом или исполнитель")
        .navigationTitle(playlist.title)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            do { tracks = try await repo.playlistTracks(playlist) } catch { self.error = error.localizedDescription }
            loading = false
        }
    }
}

// MARK: - Поиск

struct SearchView: View {
    @EnvironmentObject var repo: Repo
    @State private var query = ""
    @State private var results: [String: [Track]] = [:]
    @State private var loading = false
    @State private var task: Task<Void, Never>?

    var body: some View {
        List {
            if loading { HStack { Spacer(); ProgressView(); Spacer() } }
            ForEach([Source.ya, Source.vk, Source.sc], id: \.self) { s in
                if let list = results[s], !list.isEmpty {
                    Section(Source.name(s)) { TrackList(tracks: Array(list.prefix(20)), label: "Поиск") }
                }
            }
            if !loading && !query.isEmpty && results.values.allSatisfy(\.isEmpty) && !results.isEmpty {
                Text("Ничего не нашлось").foregroundStyle(Nyao.muted)
            }
        }
        .listStyle(.plain)
        .navigationTitle("Поиск")
        .searchable(text: $query, prompt: "Трек, исполнитель")
        .onSubmit(of: .search) { run() }
        .onChange(of: query) { _, _ in
            task?.cancel()
            task = Task { try? await Task.sleep(nanoseconds: 600_000_000); if !Task.isCancelled { run() } }
        }
    }

    private func run() {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard q.count >= 2 else { results = [:]; return }
        loading = true
        Task {
            let r = await repo.search(q)
            if q == query.trimmingCharacters(in: .whitespaces) { results = r; loading = false }
        }
    }
}
