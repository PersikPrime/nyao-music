import SwiftUI

struct MusicOptions: View {
    @EnvironmentObject var player: Player
    @AppStorage("previousAlways") private var previous = false
    @AppStorage("repeatMode") private var loop = "off"
    @AppStorage("doubleLike") private var doubleLike = true
    @AppStorage("waveDuplicates") private var duplicates = false

    var body: some View {
        Form {
            Section("Очередь") {
                Picker("Повтор", selection: $loop) {
                    Text("Выключен").tag("off")
                    Text("Трек").tag("one")
                    Text("Весь список").tag("all")
                }
                Toggle("Всегда переходить к предыдущему треку", isOn: $previous)
                Toggle("Лайк двойным касанием обложки", isOn: $doubleLike)
            }
            Section("Моя волна") {
                Toggle("Разрешать копии из других сервисов", isOn: $duplicates)
                NavigationLink("Настроение и источники") { WaveView() }
            }
            Section("Таймер сна") {
                if !player.sleepLabel.isEmpty {
                    Button("Отменить · " + player.sleepLabel) { player.stopSleep() }
                }
                ForEach([15, 30, 45, 60, 90], id: \.self) { m in
                    Button("Через \(m) мин") { player.startSleep(minutes: m) }
                }
                Button("После этого трека") { player.startSleep(minutes: 0) }
            }.disabled(player.current == nil)
        }.navigationTitle("Воспроизведение")
    }
}

struct MonoOptions: View {
    @AppStorage("monoTint") private var tint = "#C6B8FF"
    @AppStorage("coverBackdrop") private var backdrop = true
    @AppStorage("roundCover") private var rounded = true
    @AppStorage("groupInbox") private var group = true
    @AppStorage("miniProgress") private var progress = true
    var body: some View {
        Form {
            Section("Mono") {
                Picker("Цвет элементов управления", selection: $tint) {
                    Text("Лаванда").tag("#C6B8FF")
                    Text("Лёд").tag("#93DEFF")
                    Text("Мята").tag("#8FE8CB")
                    Text("Белый").tag("#FFFFFF")
                }
                Toggle("Фон из обложки", isOn: $backdrop)
                Toggle("Сильное скругление обложки", isOn: $rounded)
                Toggle("Прогресс в мини-плеере", isOn: $progress)
            }
            Section("Друзья") { Toggle("Объединять похожие реакции", isOn: $group) }
        }.navigationTitle("Оформление")
    }
}

struct TextOptions: View {
    @AppStorage("lyricsSize") private var size = 26.0
    @AppStorage("lyricsOffset") private var offset = 0.0
    @AppStorage("wordHighlight") private var words = true
    var body: some View {
        Form {
            Section("Предпросмотр") {
                Text("Музыка звучит").font(MonoType.body(size: CGFloat(size), weight: .bold))
                Slider(value: $size, in: 18...38, step: 1)
                LabeledContent("Размер", value: "\(Int(size)) пт")
            }
            Section {
                Toggle("Подсветка по словам", isOn: $words)
                LabeledContent("Сдвиг", value: String(format: "%+.1f с", offset))
                Slider(value: $offset, in: -3...3, step: 0.1)
                Button("Сбросить сдвиг") { offset = 0 }
            } footer: { Text("Положительный сдвиг включает подсветку раньше. Подсветка слов доступна при наличии их таймингов.") }
        }.navigationTitle("Текст песни")
    }
}

struct LocalHistory: View {
    @State private var songs: [Track] = []
    @State private var plays = 0
    @State private var seconds = 0
    @State private var days = 7
    var body: some View {
        List {
            Picker("Период", selection: $days) {
                Text("Неделя").tag(7)
                Text("Месяц").tag(30)
                Text("Всё время").tag(0)
            }.pickerStyle(.segmented)
            Section("На этом устройстве") {
                LabeledContent("Прослушивания", value: String(plays))
                LabeledContent("Время", value: "\(seconds / 3600) ч \(seconds / 60 % 60) мин")
                LabeledContent("Разных треков", value: String(songs.count))
            }
            Section("Последние треки") { TrackList(tracks: songs, label: "История") }
        }
        .navigationTitle("История")
        .task(id: days) {
            let data = await History.shared.summary(days: days)
            guard !Task.isCancelled else { return }
            (plays, seconds, songs) = data
        }
    }
}

struct StorageOptions: View {
    @EnvironmentObject var repo: Repo
    @State private var usage = URLCache.shared.currentDiskUsage
    @State private var confirm = false
    var body: some View {
        Form {
            Section {
                LabeledContent("Сетевой кэш", value: ByteCountFormatter.string(fromByteCount: Int64(usage), countStyle: .file))
                Button("Очистить кэш", role: .destructive) { confirm = true }
            } footer: { Text("Аккаунты, настройки и история сохранятся. Обложки и тексты загрузятся заново.") }
            Section("Медиатека") {
                LabeledContent("Любимые треки", value: String(repo.liked.count))
                LabeledContent("Плейлисты", value: String(repo.playlists.count))
                Button(repo.libraryLoading ? "Обновляем…" : "Обновить медиатеку") {
                    Task { await repo.loadLibrary() }
                }.disabled(repo.libraryLoading)
            }
        }
        .confirmationDialog("Очистить сетевой кэш и тексты?", isPresented: $confirm) {
            Button("Очистить", role: .destructive) {
                URLCache.shared.removeAllCachedResponses()
                usage = URLCache.shared.currentDiskUsage
                Task { await LyricsAPI.shared.clear() }
            }
        }
        .navigationTitle("Данные и кэш")
    }
}

struct AccountOptions: View {
    @EnvironmentObject var repo: Repo
    @State private var info: JSON = [:]
    @State private var original: JSON = [:]
    @State private var nick = ""
    @State private var bio = ""
    @State private var visibility = "friends"
    @State private var now = false
    @State private var stats = false
    @State private var likes = false
    @State private var invisible = false
    @State private var link = false
    @State private var action: String?
    @State private var message = ""
    @State private var busy = false
    var body: some View {
        Form {
            if !message.isEmpty { Text(message).font(MonoType.body(size: 15, weight: .medium)) }
            if original.isEmpty && busy { ProgressView() }
            if !original.isEmpty {
                Section("Профиль") {
                    TextField("Ник", text: $nick).autocorrectionDisabled().textInputAutocapitalization(.never)
                    TextField("О себе", text: $bio, axis: .vertical).lineLimit(2...5)
                    Text("\(bio.count) / 160").font(MonoType.body(size: 12, weight: .regular)).foregroundStyle(.secondary)
                }
                Section("Приватность") {
                    Picker("Кто видит профиль", selection: $visibility) {
                        Text("Все").tag("all")
                        Text("Друзья").tag("friends")
                        Text("Никто").tag("nobody")
                    }
                    Toggle("Сейчас играет", isOn: $now)
                    Toggle("Статистика", isOn: $stats)
                    Toggle("Любимые треки", isOn: $likes)
                    Toggle("Невидимка", isOn: $invisible)
                    Button("Сохранить") { Task { await save() } }
                        .disabled(busy || nick.isEmpty || bio.count > 160)
                }
            }
            if let sign = info.obj("signIn") {
                Section("Способы входа") {
                    if sign.bool("google") {
                        Button("Отвязать Google", role: .destructive) { action = "google" }
                    } else { Button("Привязать Google") { link = true } }
                }
            }
            sessions
            if !busy { Button("Обновить данные") { Task { await refresh() } } }
        }
        .navigationTitle("Аккаунт Nyao")
        .task { await refresh() }
        .sheet(isPresented: $link, onDismiss: { Task { await reloadDevices() } }) {
            NyaoLoginView(link: true) { link = false }
        }
        .confirmationDialog(action == "google" ? "Отвязать Google?" : "Завершить сеанс на устройстве?",
            isPresented: Binding(get: { action != nil }, set: { if !$0 { action = nil } }), presenting: action) { id in
            Button("Подтвердить", role: .destructive) {
                Task {
                    do {
                        if id == "google" { try await repo.cloud.disconnectGoogle() }
                        else { try await repo.cloud.removeSession(id) }
                        await reloadDevices()
                    } catch { message = error.localizedDescription }
                }
            }
        }
    }
    private var sessions: some View {
        Section("Устройства") {
            ForEach(info.objs("devices"), id: \.selfID) { device in
                HStack {
                    VStack(alignment: .leading) {
                        Text(device.str("device") ?? "Устройство")
                        Text(device.bool("current") ? "Этот сеанс" : device.str("platform") ?? "").font(MonoType.body(size: 12, weight: .regular)).foregroundStyle(.secondary)
                    }
                    Spacer()
                    if !device.bool("current") {
                        Button("Завершить", role: .destructive) { action = device.str("id") }
                    }
                }
            }
        }
    }
    private func reloadDevices() async {
        do { info = try await repo.cloud.account() } catch { message = error.localizedDescription }
    }
    private func refresh() async {
        busy = true
        defer { busy = false }
        message = ""
        await reloadDevices()
        do {
            let p = try await repo.cloud.details()
            original = p
            nick = p.str("nick") ?? ""
            bio = p.str("bio") ?? ""
            visibility = p.str("visibility") ?? "friends"
            now = p.bool("showNow")
            likes = p.bool("showLikes")
            stats = p.bool("showStats")
            invisible = p.bool("invisible")
        } catch { message = error.localizedDescription }
    }
    private func save() async {
        busy = true
        defer { busy = false }
        var changes: JSON = ["bio": bio, "visibility": visibility, "showNow": now, "showStats": stats, "showLikes": likes, "invisible": invisible]
        if nick != original.str("nick") { changes["nick"] = nick }
        do {
            try await repo.cloud.updateProfile(changes)
            original["nick"] = nick
            message = "Изменения сохранены"
            repo.show(message)
        } catch { message = error.localizedDescription }
    }
}

private extension Dictionary where Key == String, Value == Any {
    var selfID: String { str("id") ?? "" }
}

struct CloudOptions: View {
    @EnvironmentObject var repo: Repo
    @State private var message = ""
    @State private var busy = false
    @State private var confirm = false
    var body: some View {
        Form {
            Section {
                Button("Получить настройки с сервера") { transfer(false) }
                Button("Отправить настройки на сервер") { confirm = true }
            } header: { Text("Моя волна") } footer: {
                Text("Синхронизируются настроение и подбор. Выбор подключённых сервисов остаётся на устройстве.")
            }
            Section("История") {
                Button("Отправить накопленные прослушивания") {
                    Task {
                        busy = true
                        await repo.cloud.flush()
                        let count = await History.shared.outbox().count
                        message = count == 0 ? "История синхронизирована" : "Осталось отправить: \(count)"
                        busy = false
                    }
                }
            }
            if !message.isEmpty { Text(message).foregroundStyle(.secondary) }
        }.disabled(busy)
        .navigationTitle("Синхронизация")
        .confirmationDialog("Заменить настроение и подбор на других устройствах?", isPresented: $confirm) {
            Button("Отправить") { transfer(true) }
        }
    }
    private func transfer(_ upload: Bool) {
        busy = true
        Task {
            defer { busy = false }
            do {
                let stamp = nowMs()
                let token = repo.prefs.nyaoToken
                var remote = try await repo.cloud.waveSettings()
                guard repo.prefs.nyaoToken == token, token != nil else { return }
                if upload {
                    remote["waveMood"] = (repo.prefs.waveMood as Any?) ?? NSNull()
                    remote["waveDiversity"] = repo.prefs.waveDiversity
                    try await repo.cloud.putWave(remote, at: stamp)
                } else {
                    guard !remote.isEmpty else { message = "В облаке пока нет настроек волны"; return }
                    repo.prefs.waveMood = remote.str("waveMood")
                    repo.prefs.waveDiversity = remote.str("waveDiversity") ?? "default"
                }
                message = upload ? "Настройки отправлены" : "Настройки получены"
            } catch { message = error.localizedDescription }
        }
    }
}

struct ServiceOptions: View {
    @EnvironmentObject var repo: Repo
    @EnvironmentObject var player: Player
    @State private var status: JSON?
    @State private var error = ""
    @State private var developer = false
    @State private var ms = 0
    @AppStorage("showMetadata") private var showMetadata = false
    @AppStorage("showWaveSource") private var showWaveSource = false
    var body: some View {
        List {
            if let status {
                let maintenance = status.obj("maintenance") ?? [:]
                let outages = status.arr("outages").compactMap { $0 as? String }
                Section("Nyao") {
                    if maintenance.bool("active") {
                        Text(maintenance.str("title") ?? "Технические работы")
                        Text(maintenance.str("text") ?? "")
                        if let end = maintenance.str("until"), !end.isEmpty { Text(end) }
                    } else { Label("Сервер доступен", systemImage: "checkmark.circle") }
                    LabeledContent("Ответ API", value: "\(ms) мс")
                }
                Section("Музыкальные сервисы") {
                    ForEach(Source.all, id: \.self) { source in
                        LabeledContent(Source.name(source), value: outages.contains(source) ? "Сбой" : "Нет сообщений о сбоях")
                    }
                }
            } else if error.isEmpty { ProgressView() }
            if !error.isEmpty { Text(error) }
            Button("Проверить ещё раз") { Task { await refresh() } }
            if developer {
                Section("Разработчик · флаги") {
                    Toggle("ID трека в плеере", isOn: $showMetadata)
                    Toggle("Источник в очереди волны", isOn: $showWaveSource)
                }
                Section("Диагностика") {
                    LabeledContent("Сборка", value: NyaoCloud.build)
                    LabeledContent("Очередь", value: String(player.queue.count))
                    LabeledContent("Режим", value: player.mode.rawValue)
                    if let text = player.error { Text(text) }
                }
            }
        }.navigationTitle("Статус сервисов").task(id: repo.cloudUser) { await refresh() }
    }
    private func refresh() async {
        error = ""
        developer = false
        do {
            let start = Date()
            status = try await repo.cloud.serviceStatus()
            ms = Int(Date().timeIntervalSince(start) * 1000)
            if repo.cloud.loggedIn {
                let me = try await repo.cloud.account()
                developer = me.obj("user")?.bool("dev") == true
            }
        } catch { status = nil; self.error = error.localizedDescription }
    }
}
