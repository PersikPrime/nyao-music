import SwiftUI
import NyaoMono

struct ComposeScreen: UIViewControllerRepresentable {
    let make: () -> UIViewController
    func makeUIViewController(context: Context) -> UIViewController { make() }
    func updateUIViewController(_ controller: UIViewController, context: Context) {}
}

struct EditProfile: View {
    @EnvironmentObject private var repo: Repo
    @AppStorage("monoTint") private var tint = "#CBB8FF"
    @State private var editor: ProfileEditor?
    @State private var failure = ""
    @State private var link: URL?
    @State private var loading = false
    var body: some View {
        Group {
            if let editor {
                ComposeScreen {
                    editor.screen(accent: tint, name: repo.cloudUser?.name ?? "", avatar: {
                        let view = UIImageView()
                        view.contentMode = .scaleAspectFill
                        view.clipsToBounds = true
                        view.layer.cornerRadius = 32
                        view.image = UIImage(systemName: "person.circle.fill")
                        if let path = repo.cloudUser?.picture, let url = URL(string: path) {
                            Task { @MainActor [weak view] in
                                if let (bytes, _) = try? await URLSession.shared.data(from: url) {
                                    view?.image = UIImage(data: bytes)
                                }
                            }
                        }
                        return view
                    }, event: { key, value, detail in
                        Task { await perform(editor, key, value, detail) }
                    })
                }
            } else if loading || failure.isEmpty { ProgressView() }
            else { Button("Не удалось обновить. Повторить") { Task { await load() } } }
        }
        .navigationTitle("Профиль").navigationBarTitleDisplayMode(.inline)
        .task { if editor == nil { await load() } }
        .sheet(isPresented: Binding(get: { link != nil }, set: { if !$0 { link = nil } })) {
            if let link { ComposeScreen { UIActivityViewController(activityItems: [link], applicationActivities: nil) } }
        }
    }

    private func load() async {
        loading = true
        defer { loading = false }
        do {
            let p = try await repo.cloud.details()
            editor = ProfileEditor(initialNick: p.str("nick") ?? "", initialBio: p.str("bio") ?? "",
                nickSet: p.bool("nickSet"), visibility: p.str("visibility") ?? "friends",
                showNow: p.bool("showNow", true), showStats: p.bool("showStats", true),
                allowDuo: p.bool("allowDuo", true), invisible: p.bool("invisible"))
        } catch { failure = error.localizedDescription }
    }

    private func perform(_ editor: ProfileEditor, _ key: String, _ value: String, _ detail: String) async {
        if key == "check" {
            let reason = try? await repo.cloud.checkNick(value)
            editor.checked(value: value, message: reason)
            return
        }
        if key == "share" {
            link = URL(string: "https://music.withnyao.app/share/u/")?.appendingPathComponent(value)
            return
        }
        let patch: JSON
        switch key {
        case "profile": patch = ["nick": value, "bio": detail]
        case "visibility": patch = [key: value]
        case "showStats", "showNow", "allowDuo", "invisible": patch = [key: value == "true"]
        default: return
        }
        do {
            try await repo.cloud.updateProfile(patch)
            editor.complete(key: key, value: value, detail: detail, success: true)
            if key == "profile" { repo.show("Профиль сохранён") }
            if key == "invisible" && value == "true" { repo.show("Невидимка включена") }
        } catch {
            editor.complete(key: key, value: value, detail: detail, success: false)
            repo.show(error.localizedDescription)
        }
    }
}
