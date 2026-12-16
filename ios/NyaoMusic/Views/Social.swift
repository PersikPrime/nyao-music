import SwiftUI

// MARK: - Друзья

struct FriendsView: View {
    @AppStorage("groupInbox") private var grouped = true
    @EnvironmentObject var repo: Repo
    @EnvironmentObject var player: Player
    @State private var friends: [Friend] = []
    @State private var incoming: [UserCard] = []
    @State private var inbox: [InboxItem] = []
    @State private var loading = false
    @State private var error: String?
    @State private var addNick = ""
    @State private var login = false

    var body: some View {
        Group {
            if repo.cloudUser == nil {
                VStack(spacing: 14) {
                    Image(systemName: "person.2.circle").font(.system(size: 56)).foregroundStyle(Nyao.accent)
                    Text("Друзья в Nyao").font(Nyao.title(22))
                    Text("Войди в Nyao — увидишь, что слушают друзья, и сможешь делиться треками.").multilineTextAlignment(.center).foregroundStyle(Nyao.muted)
                    Button("Войти в Nyao") { login = true }.buttonStyle(.borderedProminent).foregroundStyle(Nyao.ink)
                }
                .padding(32)
            } else {
                List {
                    NavigationLink { ConnectView() } label: { Label("Слушать вместе", systemImage: "person.2.wave.2") }
                    let live = friends.filter { $0.now?.playing == true }
                    if !live.isEmpty {
                        Section("Сейчас слушают") {
                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: 12) { ForEach(live) { f in LiveCard(friend: f) } }.padding(.vertical, 4)
                            }
                            .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))
                        }
                    }
                    if !incoming.isEmpty {
                        Section("Заявки") {
                            ForEach(incoming) { u in
                                HStack {
                                    Avatar(user: u, size: 40)
                                    Text(u.display).font(MonoType.body(size: 15, weight: .semibold))
                                    Spacer()
                                    Button("Принять") { Task { try? await repo.cloud.acceptFriend(u.id); await load() } }.buttonStyle(.borderedProminent).foregroundStyle(Nyao.ink)
                                }
                            }
                        }
                    }
                    Section("Все друзья · \(friends.count)") {
                        ForEach(friends) { f in
                            NavigationLink(value: Route.user(f.user.id)) {
                                HStack(spacing: 12) {
                                    Avatar(user: f.user, size: 44)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(f.user.display).font(MonoType.body(size: 15, weight: .semibold))
                                        Text(status(f)).font(MonoType.body(size: 13)).foregroundStyle(f.online ? Color(hex: "#5BD69A") : Nyao.muted).lineLimit(1)
                                    }
                                }
                            }
                        }
                        HStack {
                            TextField("Ник друга", text: $addNick).textInputAutocapitalization(.never).autocorrectionDisabled()
                            Button("Добавить") {
                                let n = addNick.trimmingCharacters(in: CharacterSet(charactersIn: "@ "))
                                Task {
                                    do { try await repo.cloud.requestFriend(nick: n); repo.show("Заявка отправлена"); addNick = "" } catch { repo.show(error.localizedDescription) }
                                }
                            }
                            .disabled(addNick.count < 2)
                        }
                    }
                    if !inbox.isEmpty {
                        Section("Входящие") {
                            ForEach(groupInbox(inbox)) { g in
                                HStack(spacing: 10) {
                                    if let u = g.item.from { Avatar(user: u, size: 34) }
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(inboxText(g)).font(MonoType.body(size: 14))
                                        if let t = g.item.track { Text("\(t.title) — \(t.artist)").font(MonoType.body(size: 12)).foregroundStyle(Nyao.muted).lineLimit(1) }
                                    }
                                    Spacer()
                                    if let t = g.item.track { Button { player.play([t]) } label: { Image(systemName: "play.circle.fill").font(.system(size: 26)) } }
                                }
                            }
                        }
                    }
                    if let error { Text(error).foregroundStyle(Nyao.muted) }
                }
                .refreshable { await load() }
                .task { await load() }
            }
        }
        .navigationTitle("Друзья")
        .sheet(isPresented: $login) { NyaoLoginView { login = false } }
    }

    private func status(_ f: Friend) -> String {
        if let n = f.now, n.playing { return "♫ \(n.track.title) — \(n.track.artist)" }
        return f.online ? "в сети" : "не в сети"
    }

    private func load() async {
        loading = true
        defer { loading = false }
        do {
            let r = try await repo.cloud.friends()
            friends = r.friends.sorted { ($0.now?.playing == true ? 0 : $0.online ? 1 : 2) < ($1.now?.playing == true ? 0 : $1.online ? 1 : 2) }
            incoming = r.incoming
            inbox = (try? await repo.cloud.inbox()) ?? []
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    struct InboxGroup: Identifiable { var item: InboxItem; var count: Int; var id: String { item.id } }

    /// Одинаковые реакции подряд — одной строкой «×N», как на ПК и Android
    private func groupInbox(_ items: [InboxItem]) -> [InboxGroup] {
        var out: [InboxGroup] = []
        for i in items {
            if grouped, i.kind == "react", let sender = i.from?.id, let track = i.track?.id,
               let index = out.firstIndex(where: { g in
                   g.item.kind == "react" && g.item.from?.id == sender && g.item.track?.id == track &&
                   g.item.emoji == i.emoji && abs(g.item.at - i.at) < 86400000
               }) {
                out[index].count += 1
            } else {
                out.append(InboxGroup(item: i, count: 1))
            }
        }
        return out
    }

    private func inboxText(_ g: InboxGroup) -> String {
        let who = g.item.from?.display ?? "Кто-то"
        switch g.item.kind {
        case "react": return "\(who): \(g.item.emoji ?? "❤️")" + (g.count > 1 ? " ×\(g.count)" : "")
        case "share": return "\(who) поделился треком"
        case "friend": return "\(who) хочет дружить"
        case "accepted": return "\(who) принял заявку"
        case "invite": return "\(who) зовёт слушать вместе"
        default: return who
        }
    }
}

struct LiveCard: View {
    let friend: Friend
    @EnvironmentObject var player: Player
    var body: some View {
        let color = Color(hex: friend.user.color ?? "#C6B8FF")
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) { Avatar(user: friend.user, size: 30); Text(friend.user.display).font(MonoType.body(size: 13, weight: .semibold)).lineLimit(1) }
            if let t = friend.now?.track {
                CoverView(url: t.cover, key: t.id, radius: 18).frame(width: 144, height: 144)
                VStack(alignment: .leading, spacing: 2) {
                    Text(t.title).font(MonoType.body(size: 13, weight: .semibold)).lineLimit(1)
                    Text(t.artist).font(MonoType.body(size: 12)).foregroundStyle(Nyao.muted).lineLimit(1)
                }
                Button { player.play([t], label: "От \(friend.user.display)") } label: {
                    Text("Включить себе").font(MonoType.body(size: 13, weight: .semibold)).frame(maxWidth: .infinity).frame(height: 34)
                        .background(color, in: Capsule()).foregroundStyle(Nyao.ink)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(12).frame(width: 168)
        .background(Nyao.surface, in: RoundedRectangle(cornerRadius: 26, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 26, style: .continuous).stroke(Nyao.line))
    }
}

// MARK: - Профиль друга

struct UserView: View {
    let key: String
    @EnvironmentObject var repo: Repo
    @EnvironmentObject var player: Player
    @Environment(\.openURL) private var openURL
    @State private var p: PublicProfile?
    @State private var error: String?

    var body: some View {
        ScrollView {
            if let p {
                let color = Color(hex: p.user.color ?? "#C6B8FF")
                VStack(alignment: .leading, spacing: 16) {
                    banner(p, color)
                    HStack(alignment: .bottom, spacing: 14) {
                        Avatar(user: p.user, size: 110).padding(5).background(AvatarShape(kind: p.user.shape).fill(.black))
                        Spacer()
                    }
                    .padding(.horizontal, 20).padding(.top, -72).padding(.bottom, -10)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(p.user.display).font(MonoType.display(26, 700))
                        Text("@\(p.user.nick)" + (p.isPrivate ? "" : " · \(p.friends) \(plural(p.friends, "друг", "друга", "друзей"))")).foregroundStyle(Nyao.muted)
                        if !p.isPrivate && !p.bio.isEmpty { Text(p.bio).padding(.top, 6).foregroundStyle(Color(hex: "#C9C9CE")) }
                    }
                    .padding(.horizontal, 20)
                    if !p.isPrivate && !p.links.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack { ForEach(p.links, id: \.url) { l in
                                Button { if let u = URL(string: l.url) { openURL(u) } } label: {
                                    Text(linkName(l)).font(MonoType.body(size: 13)).padding(.horizontal, 14).frame(height: 34).background(Nyao.surface, in: Capsule()).overlay(Capsule().stroke(Nyao.line))
                                }
                                .foregroundStyle(Nyao.text)
                            } }
                            .padding(.horizontal, 20)
                        }
                    }
                    actions(p)
                    if p.isPrivate {
                        VStack(spacing: 6) {
                            Image(systemName: "eye.slash")
                            Text("Профиль скрыт").font(MonoType.body(size: 14, weight: .bold))
                            Text(p.relation == "blocked" ? "Ты заблокировал этого пользователя" : "Его музыку видят только друзья").font(MonoType.body(size: 12)).foregroundStyle(Nyao.muted)
                        }.padding(22).frame(maxWidth: .infinity).background(Nyao.surface2, in: RoundedRectangle(cornerRadius: 28)).padding(16)
                    } else {
                        if let t = p.statusTrack { trackCard("ПРОФИЛЬНЫЙ ТРЕК", t, color) }
                        if let n = p.now { trackCard(n.playing ? "СЕЙЧАС СЛУШАЕТ" : "СЛУШАЛ НЕДАВНО", n.track, color) }
                        ProfileStats(p: p, color: color).id(p.user.id + p.relation)
                    }
                    Spacer(minLength: 96)
                }.containerRelativeFrame(.horizontal).font(MonoType.body(size: 14))
            } else if let error {
                Text(error).foregroundStyle(Nyao.muted).padding(40)
            } else {
                ProgressView().padding(60)
            }
        }
        .ignoresSafeArea(edges: .top)
        .task { await reload() }
        .background(Nyao.bg)
    }

    private func banner(_ p: PublicProfile, _ color: Color) -> some View {
        Color(white: 0.03).overlay(color.opacity(0.16))
            .frame(maxWidth: .infinity).frame(height: 200)
            .overlay {
                GeometryReader { geo in
                    if let b = p.banner, let url = URL(string: b) {
                        AsyncImage(url: url) { image in
                            image.resizable().scaledToFill().frame(width: geo.size.width, height: 200).clipped()
                        } placeholder: { Color.clear }.overlay(.black.opacity(0.18))
                    } else {
                        let shape = Polar(count: 9, depth: 0.07, rotation: 0)
                        shape.stroke(color.opacity(0.45), lineWidth: 1.5).frame(width: 320, height: 320).offset(x: geo.size.width - 224, y: -112)
                        shape.stroke(color.opacity(0.3), lineWidth: 1.2).frame(width: 192, height: 192).offset(x: geo.size.width - 176, y: -38.4)
                    }
                }
            }.clipShape(UnevenRoundedRectangle(bottomLeadingRadius: 32, bottomTrailingRadius: 32))
    }
    @State private var changing = false
    @State private var own = false
    private func reload() async {
        do {
            var id = key
            if own { id = try await repo.cloud.profile().nick }
            let result = try await repo.cloud.user(id)
            own = result.relation == "self"
            p = result
            error = nil
        } catch { self.error = error.localizedDescription; p = nil }
    }
    private func change(_ profile: PublicProfile) async {
        changing = true
        defer { changing = false }
        let id = profile.user.id
        do {
            switch profile.relation {
            case "incoming": try await repo.cloud.acceptFriend(id)
            case "outgoing": try await repo.cloud.removeFriend(id)
            case "blocked": try await repo.cloud.unblock(id)
            case "none": try await repo.cloud.requestFriend(userID: id)
            default: return
            }
            await reload()
        } catch { repo.show(error.localizedDescription) }
    }
    @ViewBuilder private func actions(_ profile: PublicProfile) -> some View {
        HStack(spacing: 8) {
            if profile.relation == "self" {
                NavigationLink("Изменить") { EditProfile() }.buttonStyle(.bordered)
                if let url = URL(string: "https://music.withnyao.app/share/u/")?.appendingPathComponent(profile.user.nick) {
                    ShareLink(item: url) { Label("Поделиться", systemImage: "qrcode") }.buttonStyle(.borderedProminent)
                }
            } else if let title = ["incoming":"Принять", "outgoing":"Отменить", "friends":"В друзьях", "blocked":"Разблокировать", "none":"Добавить"][profile.relation] {
                Button(title) { Task { await change(profile) } }.buttonStyle(.bordered)
                    .disabled(changing || profile.relation == "friends")
            }
        }.buttonBorderShape(.capsule).font(MonoType.body(size: 14, weight: .bold)).padding(.horizontal, 20)
    }

    private func trackCard(_ label: String, _ t: Track, _ color: Color) -> some View {
        HStack(spacing: 14) {
            CoverView(url: t.cover, key: t.id, radius: 14).frame(width: 60, height: 60)
            VStack(alignment: .leading, spacing: 3) {
                Text(label).font(MonoType.body(size: 11, weight: .semibold)).tracking(1).foregroundStyle(color)
                Text(t.title).font(MonoType.body(size: 15, weight: .semibold)).lineLimit(1)
                HStack(spacing: 5) { SourceBadge(source: t.source); Text(t.artist).font(MonoType.body(size: 13)).foregroundStyle(Nyao.muted).lineLimit(1) }
            }
            Spacer()
            Button { player.play([t]) } label: {
                Image(systemName: "play.fill").foregroundStyle(.black).frame(width: 44, height: 44).background(Nyao.text, in: Circle())
            }
        }
        .padding(12)
        .background(color.opacity(0.1), in: RoundedRectangle(cornerRadius: 24))
        .overlay(RoundedRectangle(cornerRadius: 24).stroke(color.opacity(0.25)))
        .padding(.horizontal, 16)
    }

    private func linkName(_ l: ProfileLink) -> String {
        let names = ["telegram": "Telegram", "vk": "ВКонтакте", "youtube": "YouTube", "soundcloud": "SoundCloud", "spotify": "Spotify", "yandex": "Яндекс Музыка",
                     "instagram": "Instagram", "tiktok": "TikTok", "x": "X", "twitch": "Twitch", "github": "GitHub", "discord": "Discord"]
        return names[l.kind] ?? l.url.replacingOccurrences(of: "https://", with: "")
    }
}

// MARK: - Настройки

struct SettingsView: View {
    @EnvironmentObject var repo: Repo
    @State private var login: String?
    @State private var nyaoLogin = false

    var version: String {
        let v = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.8"
        let b = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "100"
        // сборки канала nightly называются Nyao Music Red (имя ставит CI): «Red · 106»
        let name = Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? ""
        if name.hasSuffix("Red") { return "Red · \(b)" }
        return "\(v) (\(b))"
    }

    @State private var nick = ""
    @State private var logout = false

    private var profile: some View {
        HStack(spacing: 16) {
            ZStack {
                Nyao.surface2
                Image(systemName: "person.fill").font(.system(size: 30))
                if let picture = repo.cloudUser?.picture, let url = URL(string: picture) {
                    AsyncImage(url: url) { image in image.resizable().scaledToFill() } placeholder: { Color.clear }
                }
            }.frame(width: 76, height: 76).clipShape(Polar(count: 9, depth: 0.06, rotation: 0))
            VStack(alignment: .leading, spacing: 4) {
                Text(repo.cloudUser?.name ?? "Аккаунт Nyao").font(MonoType.body(size: 18, weight: .bold)).lineLimit(1)
                Text(repo.cloudUser == nil ? "Войти в Nyao" : nick.isEmpty ? "Настроить профиль" : "@" + nick)
                    .font(MonoType.body(size: 14)).foregroundStyle(Nyao.muted)
                HStack(spacing: 6) {
                    ForEach(Source.all.filter { repo.loggedIn($0) }, id: \.self) { source in SourceBadge(source: source) }
                }
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").foregroundStyle(Nyao.muted)
        }.padding(18).background(Nyao.surface, in: RoundedRectangle(cornerRadius: 32, style: .continuous))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if repo.cloudUser != nil {
                    NavigationLink { AccountOptions() } label: { profile }
                    block("Аккаунт") {
                        row("Синхронизация", "arrow.triangle.2.circlepath") { CloudOptions() }
                        row("Nyao Connect и комнаты", "hifispeaker.2") { ConnectView() }
                        row("История и статистика", "chart.bar") { LocalHistory() }
                    }
                } else {
                    Button { nyaoLogin = true } label: { profile }
                }
                block("Приложение") {
                    row("Звук и воспроизведение", "slider.horizontal.3") { MusicOptions() }
                    row("Текст песни", "quote.bubble") { TextOptions() }
                    row("Данные и кэш", "internaldrive") { StorageOptions() }
                    if repo.cloudUser == nil { row("История и статистика", "chart.bar") { LocalHistory() } }
                }
                block("Оформление") {
                    row("Тема и плеер", "circle.lefthalf.filled", "Mono") { MonoOptions() }
                }
                services
                block("Другое") {
                    row("Статус сервисов", "waveform.path.ecg") { ServiceOptions() }
                    HStack { Label("Nyao Music", systemImage: "info.circle"); Spacer(); Text(version).foregroundStyle(Nyao.muted) }
                        .padding(.horizontal, 18).frame(minHeight: 56)
                    if repo.cloudUser != nil {
                        Button(role: .destructive) { logout = true } label: {
                            Label("Выйти из аккаунта Nyao", systemImage: "rectangle.portrait.and.arrow.right")
                                .foregroundStyle(.red).padding(.horizontal, 18).frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
                        }
                    }
                }
                Text("Неофициальный клиент. Входы в музыкальные сервисы остаются на устройстве.")
                    .font(MonoType.body(size: 12)).foregroundStyle(Nyao.muted).padding(.horizontal, 8)
            }.font(MonoType.body(size: 16, weight: .medium)).foregroundStyle(Nyao.text)
                .buttonStyle(MonoPress()).padding(16)
        }
        .background(Nyao.bg)
        .navigationTitle("Настройки")
        .task(id: repo.cloudUser) {
            nick = repo.cloudUser?.username ?? ""
            if repo.cloudUser != nil, let p = try? await repo.cloud.profile() { nick = p.nick }
        }
        .confirmationDialog("Выйти из Nyao на этом устройстве?", isPresented: $logout) {
            Button("Выйти", role: .destructive) { Task { await repo.cloud.logout(); repo.cloudUser = nil } }
        }
        .sheet(item: Binding(get: { login.map(LoginItem.init) }, set: { login = $0?.id })) { item in LoginView(source: item.id) { _ in login = nil } }
        .sheet(isPresented: $nyaoLogin) { NyaoLoginView { nyaoLogin = false } }
    }

    private var services: some View {
        block("Сервисы") {
            ForEach(Source.all, id: \.self) { source in
                HStack(spacing: 12) {
                    SourceBadge(source: source).frame(width: 32)
                    VStack(alignment: .leading) {
                        Text(Source.name(source))
                        if let a = repo.accounts[source] { Text(a.name).font(MonoType.body(size: 12)).foregroundStyle(Nyao.muted) }
                    }
                    Spacer()
                    if repo.loggedIn(source) {
                        Menu {
                            Button("Выйти", role: .destructive) { Task { await repo.logout(source) } }
                        } label: { Image(systemName: "ellipsis").frame(width: 44, height: 44) }
                    } else { Button("Войти") { login = source }.foregroundStyle(Nyao.accent) }
                }.padding(.horizontal, 18).frame(minHeight: 60)
            }
        }
    }

    private func block<C: View>(_ title: String, @ViewBuilder content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(MonoType.body(size: 14, weight: .bold)).foregroundStyle(Nyao.muted).padding(.leading, 8)
            VStack(spacing: 0) { content() }.background(Nyao.surface, in: RoundedRectangle(cornerRadius: 26, style: .continuous))
        }
    }

    private func row<D: View>(_ name: String, _ symbol: String, _ value: String = "", @ViewBuilder destination: () -> D) -> some View {
        NavigationLink(destination: destination()) {
            HStack(spacing: 12) {
                Image(systemName: symbol).frame(width: 26)
                Text(name).multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                if !value.isEmpty { Text(value).foregroundStyle(Nyao.muted) }
                Image(systemName: "chevron.right").font(.system(size: 12, weight: .bold)).foregroundStyle(Nyao.muted)
            }.padding(.horizontal, 18).frame(minHeight: 56).contentShape(Rectangle())
        }
    }
}
