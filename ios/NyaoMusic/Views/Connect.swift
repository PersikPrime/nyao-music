import SwiftUI

@MainActor
final class LiveSession: ObservableObject {
    @Published var room: JSON?
    var roomID: String? { room?.str("code") }

    func listen(_ repo: Repo, _ player: Player) async {
        room = nil
        guard let token = repo.prefs.nyaoToken else { return }
        var cursor: Int?
        while !Task.isCancelled && repo.prefs.nyaoToken == token {
            do {
                if cursor == nil {
                    let current = try await repo.cloud.room("current")
                    try Task.checkCancellation()
                    room = current
                }
                let response = try await repo.cloud.events(cursor)
                try Task.checkCancellation()
                guard repo.prefs.nyaoToken == token else { return }
                if cursor != nil {
                    for event in response.objs("events") {
                        if event.str("type") == "cmd", let cmd = event.str("cmd"),
                           abs(nowMs() - (event.double("at") ?? 0)) < 30000 {
                            player.acceptRemote(cmd, args: event.obj("args") ?? [:])
                        }
                        if event.str("type") == "room-closed", event.str("code") == roomID { room = nil }
                    }
                }
                cursor = response.int("cursor")
            } catch {
                if !repo.cloud.loggedIn { repo.cloudUser = nil; return }
                try? await Task.sleep(for: .seconds(5))
            }
        }
    }

    func syncRoom(_ repo: Repo, _ player: Player) async {
        guard let code = roomID, let token = repo.prefs.nyaoToken else { return }
        while !Task.isCancelled && repo.prefs.nyaoToken == token && roomID == code {
            do {
                let snapshot: JSON?
                let hosting = room?.bool("isHost") == true
                if hosting {
                    var state: JSON = ["position":player.position, "playing":player.isPlaying]
                    if let t = player.current { state["track"] = NyaoCloud.trackJSON(t) }
                    snapshot = try await repo.cloud.room("state", code: code, state: state)
                } else {
                    snapshot = try await repo.cloud.room("current")
                }
                try Task.checkCancellation()
                guard roomID == code, repo.prefs.nyaoToken == token else { return }
                room = snapshot
                if !hosting, let state = snapshot?.obj("state") { player.follow(state) }
            } catch let e as ApiError where [401,403,404].contains(e.code) {
                room = nil
                return
            } catch { }
            try? await Task.sleep(for: .seconds(3))
        }
    }
}

struct ConnectView: View {
    @EnvironmentObject var repo: Repo
    @EnvironmentObject var player: Player
    @EnvironmentObject var live: LiveSession
    @State private var devices: [JSON] = []
    @State private var code = ""
    @State private var error = ""
    @State private var busy = false
    var body: some View {
        List {
            if !error.isEmpty { Text(error).foregroundStyle(.secondary) }
            Section("Слушать вместе") {
                if let room = live.room, let id = live.roomID {
                    LabeledContent("Код комнаты", value: id).textSelection(.enabled)
                    ShareLink(item: "Комната в Nyao Music · " + id)
                    Text(room.objs("members").compactMap { $0.str("name") }.joined(separator: ", "))
                    if let t = NyaoCloud.parseTrack(room.obj("state")?.obj("track")), !repo.loggedIn(t.source) {
                        Text("Подключи " + Source.name(t.source) + " для воспроизведения")
                    }
                    Button(room.bool("isHost") ? "Закрыть комнату" : "Покинуть комнату", role: .destructive) { change("leave", id) }
                } else {
                    Button("Создать комнату") { change("create", "") }
                    HStack {
                        TextField("Код комнаты", text: $code).textInputAutocapitalization(.characters).autocorrectionDisabled()
                        Button("Войти") { change("join", code.trimmingCharacters(in: .whitespacesAndNewlines)) }
                            .disabled(code.count != 6)
                    }
                }
            }.disabled(busy)
            Section("Мои устройства") {
                if devices.isEmpty { Text("Открой Nyao на другом устройстве с этим аккаунтом").foregroundStyle(.secondary) }
                ForEach(Array(devices.enumerated()), id: \.offset) { _, device in
                    deviceRow(device)
                }
            }
        }.navigationTitle("Nyao Connect")
        .task {
            while !Task.isCancelled {
                do { devices = try await repo.cloud.connected().filter { !$0.bool("current") } }
                catch { if !Task.isCancelled { self.error = error.localizedDescription } }
                try? await Task.sleep(for: .seconds(5))
            }
        }
    }
    private func deviceRow(_ d: JSON) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(d.str("device") ?? "Устройство").font(MonoType.body(size: 16, weight: .bold))
            if let t = NyaoCloud.parseTrack(d.obj("track")) {
                Text(t.title + " · " + t.artist).font(MonoType.body(size: 14, weight: .medium)).foregroundStyle(.secondary)
            }
            if d.bool("online"), let id = d.str("deviceId") {
                HStack(spacing: 24) {
                    Button { send(id, "prev") } label: { Image(systemName: "backward.fill") }
                    Button { send(id, "toggle") } label: { Image(systemName: d.bool("playing") ? "pause.fill" : "play.fill") }
                    Button { send(id, "next") } label: { Image(systemName: "forward.fill") }
                    Spacer()
                    if player.current != nil {
                        Button("Передать") {
                            let tracks = player.queue.dropFirst(player.index).prefix(100).map(NyaoCloud.trackJSON)
                            send(id, "playTracks", ["tracks":tracks, "index":0, "title":player.label, "position":player.position, "play":player.isPlaying])
                        }
                    }
                }.buttonStyle(.borderless)
            } else { Text("Не в сети").font(MonoType.body(size: 12, weight: .regular)) }
        }.padding(.vertical, 6)
    }
    private func change(_ action: String, _ id: String) {
        busy = true
        error = ""
        Task {
            defer { busy = false }
            do { live.room = try await repo.cloud.room(action, code: id) }
            catch { self.error = error.localizedDescription }
        }
    }
    private func send(_ id: String, _ cmd: String, _ args: JSON = [:]) {
        let currentID = player.current?.id
        Task {
            do {
                try await repo.cloud.command(id, cmd, args)
                if cmd == "playTracks", currentID == player.current?.id { player.pause() }
                error = ""
            } catch { self.error = error.localizedDescription }
        }
    }
}
