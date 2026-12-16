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
    @Environment(\.dismiss) private var dismiss
    @State private var info: JSON = [:]
    @State private var nick = ""
    @State private var link = false
    @State private var expanded = false
    @State private var action: String?
    @State private var message = ""
    @State private var telegram = false
    @State private var logout = false
    private var devices: [JSON] {
        info.objs("devices").sorted { $0.bool("current") && !$1.bool("current") }
    }
    private var header: some View {
        VStack(spacing: 16) {
            HStack(spacing: 14) {
                Avatar(user: UserCard(id: "", nick: nick, name: repo.cloudUser?.name ?? "",
                    picture: repo.cloudUser?.picture, shape: "circle", color: nil), size: 64)
                VStack(alignment: .leading, spacing: 4) {
                    Text(repo.cloudUser?.name ?? "").font(MonoType.body(size: 18, weight: .bold)).lineLimit(2)
                    if let username = repo.cloudUser?.username { Text("@" + username).foregroundStyle(Nyao.muted) }
                    Text("●  Синхронизация включена").font(MonoType.body(size: 12)).foregroundStyle(Color(hex: "#9EE4BA"))
                }.frame(maxWidth: .infinity, alignment: .leading)
            }
            NavigationLink {
                if nick.isEmpty { EditProfile() } else { UserView(key: nick) }
            } label: {
                Label("Мой профиль", systemImage: "person").frame(maxWidth: .infinity, minHeight: 40)
                    .overlay(Capsule().stroke(Color(hex: "#6E6E76")))
            }
        }
        .padding(18)
        .background {
            Canvas { context, size in
                let w = size.width / 900, h = size.height / 180
                for index in 0..<25 {
                    let i = CGFloat(index)
                    var path = Path()
                    path.move(to: CGPoint(x: 240*w, y: (125+2*i)*h))
                    path.addCurve(to: CGPoint(x: 680*w, y: (90+1.6*i)*h), control1: CGPoint(x: 420*w, y: (-70+5*i)*h), control2: CGPoint(x: 540*w, y: (300-5*i)*h))
                    path.addCurve(to: CGPoint(x: 990*w, y: (90+2*i)*h), control1: CGPoint(x: 820*w, y: (-120+8.2*i)*h), control2: CGPoint(x: 850*w, y: (-75+5*i)*h))
                    let c = Color(hex: index < 8 ? "#FFD66C" : index < 17 ? "#D8B8FF" : "#FA7988")
                    context.stroke(path, with: .color(c.opacity(index % 8 == 0 ? 0.5 : 0.15)), lineWidth: 1)
                }
            }.overlay(LinearGradient(colors: [Color(hex: "#222225"), Color(hex: "#222225").opacity(0.2)], startPoint: .leading, endPoint: .trailing))
        }.background(Color(hex: "#222225")).clipShape(RoundedRectangle(cornerRadius: 26))
    }

    private func group<C: View>(_ title: String, @ViewBuilder rows: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(MonoType.body(size: 16, weight: .bold)).padding(.leading, 3)
            VStack(spacing: 0) { rows() }.frame(maxWidth: .infinity)
                .background(Nyao.surface2, in: RoundedRectangle(cornerRadius: 22))
        }
    }
    private func row(_ title: String, _ detail: String, _ icon: String, _ tag: String? = nil, connected: Bool = false) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon).frame(width: 40, height: 40)
                .background(Color(hex: "#222225"), in: RoundedRectangle(cornerRadius: 13))
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(MonoType.body(size: 16, weight: .bold)).lineLimit(2)
                Text(detail).font(MonoType.body(size: 12)).foregroundStyle(connected ? Color(hex: "#9EE4BA") : Nyao.muted)
            }
            Spacer(minLength: 0)
            if let tag { Text(tag).font(MonoType.body(size: 11, weight: .semibold)).padding(.horizontal, 8).padding(.vertical, 4).background(Color(hex: "#222225"), in: Capsule()).foregroundStyle(Nyao.accent) }
            Image(systemName: "chevron.right").foregroundStyle(Nyao.muted)
        }.padding(.horizontal, 14).padding(.vertical, 15).contentShape(Rectangle())
    }
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                header
                group("Способы входа") {
                    Button { telegram = true } label: { row("Telegram", "✓ Подключён", "paperplane.fill", "Основной", connected: true) }
                    if let sign = info.obj("signIn") {
                        let linked = sign.bool("google")
                        Button { if linked { action = "google" } else { link = true } } label: {
                            row("Google", linked ? "✓ Подключён" : "Не подключён", "g.circle.fill", linked ? nil : "Привязать", connected: linked)
                        }
                    }
                }
                sessions
                Text("Данные входа в музыкальные сервисы остаются на твоих устройствах.").font(MonoType.body(size: 12)).foregroundStyle(Nyao.muted)
                Button { logout = true } label: { Label("Выйти из аккаунта", systemImage: "rectangle.portrait.and.arrow.right").foregroundStyle(Color(hex: "#FF999C")) }
            }.font(MonoType.body(size: 14)).padding(16).padding(.bottom, 82)
        }
        .buttonStyle(.plain).background(Nyao.bg)
        .navigationTitle("Аккаунт Nyao")
        .task { await reloadDevices() }
        .alert("Telegram", isPresented: $telegram) {
            Button("Закрыть") {}
        } message: { Text("Основной способ входа в Nyao. Он останется доступен, даже если ты отвяжешь Google.") }
        .confirmationDialog("Выйти из Nyao?", isPresented: $logout) {
            Button("Выйти", role: .destructive) { Task { await repo.cloud.logout(); repo.cloudUser = nil; dismiss() } }
        } message: { Text("Синхронизация на этом устройстве приостановится.") }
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
        group(info.isEmpty ? "Устройства и сеансы" : "Устройства и сеансы · \(devices.count)") {
            if !message.isEmpty {
                Button("Не удалось обновить. Повторить") { Task { await reloadDevices() } }.padding()
            } else if info.isEmpty { ProgressView().padding() }
            ForEach(Array(devices.prefix(expanded ? devices.count : 3)), id: \.selfID) { device in
                let current = device.bool("current")
                Button { action = device.str("id") } label: {
                    row(device.str("device") ?? "Устройство", subtitle(device), device.str("platform") == "android" ? "smartphone" : "desktopcomputer")
                }.disabled(current)
            }
            if devices.count > 3 {
                Button(expanded ? "Свернуть ↑" : "Все устройства (\(devices.count)) ↓") { expanded.toggle() }.foregroundStyle(Nyao.accent).padding()
            }
        }
    }
    private func subtitle(_ device: JSON) -> String {
        let os = ["android":"Android", "win32":"Windows", "linux":"Linux", "darwin":"macOS"][device.str("platform") ?? ""] ?? ""
        var ago = ""
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let stamp = device.str("lastSeen") ?? ""
        if device.bool("current") { ago = "Это устройство" }
        else if let date = iso.date(from: stamp) ?? ISO8601DateFormatter().date(from: stamp) {
            let m = Int(-date.timeIntervalSinceNow / 60)
            ago = m < 2 ? "сейчас" : m < 60 ? "\(m) мин назад" : m < 1440 ? "\(m/60) ч назад" : "\(m/1440) дн назад"
        }
        return [os, ago].filter { !$0.isEmpty }.joined(separator: " · ")
    }
    private func reloadDevices() async {
        message = ""
        do {
            info = try await repo.cloud.account()
            nick = try await repo.cloud.profile().nick
        } catch { message = error.localizedDescription; repo.show(message) }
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
