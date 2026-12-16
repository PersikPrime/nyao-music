import SwiftUI

struct ProfileStats: View {
    let p: PublicProfile
    let color: Color
    @EnvironmentObject private var player: Player
    @EnvironmentObject private var repo: Repo
    @State private var match: JSON?
    @State private var loading = false
    private let tones = ["yellow":("#2A2208","#FFD60A"), "blue":("#1E2A44","#9FC2FF"), "mint":("#1A2A22","#7CE0C3"), "coral":("#2A0E0C","#FF8F84"), "pink":("#2A0E18","#FF8FB1")]
    private let artists = [("#2A1408","#FF8A3D"),("#2A2208","#FFD60A"),("#2A0E0C","#FF6A5C"),("#141220","#C6B8FF"),("#0E1A16","#7CE0C3")]
    private func tile(_ value: String, _ label: String) -> some View {
        VStack(alignment: .leading) {
            Text(value).font(MonoType.display(20))
            Text(label).font(MonoType.body(size: 12)).foregroundStyle(Nyao.muted)
        }.padding(16).frame(maxWidth: .infinity, alignment: .leading).background(Nyao.surface2, in: RoundedRectangle(cornerRadius: 24))
    }
    private func title(_ text: String) -> some View {
        Text(text).font(MonoType.body(size: 14, weight: .bold)).padding(.leading, 20)
    }
    private var badges: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: 10) {
                ForEach(p.badges) { b in
                    let pair = tones[b.tone]
                    VStack(spacing: 6) {
                        Text(b.mark).font(MonoType.body(size: b.mark.count >= 3 ? 16.64 : 23, weight: .heavy))
                            .foregroundStyle(pair.map { Color(hex: $0.1) } ?? Nyao.ink)
                            .frame(width: 64, height: 64).background(pair.map { Color(hex: $0.0) } ?? color, in: Polar(count: 12, depth: 0.06, rotation: 0))
                        Text(b.title).font(MonoType.body(size: 11, weight: .semibold)).foregroundStyle(Nyao.muted).multilineTextAlignment(.center).lineLimit(3)
                    }.frame(width: 88)
                }
            }.padding(.horizontal, 16)
        }
    }
    private var topArtists: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(Array(p.topArtists.prefix(8).enumerated()), id: \.offset) { i, a in
                    let pair = artists[i % artists.count]
                    VStack(spacing: 3) {
                        Text(String(a.name.trimmingCharacters(in: .whitespaces).prefix(1)).uppercased())
                            .font(MonoType.body(size: 26, weight: .heavy)).foregroundStyle(Color(hex: pair.1))
                            .frame(width: 76, height: 76).background(Color(hex: pair.0), in: Circle())
                        Text(a.name).font(MonoType.body(size: 14, weight: .bold)).lineLimit(1)
                        Text("\(a.plays)").font(MonoType.body(size: 11, weight: .semibold)).foregroundStyle(Nyao.muted)
                    }.frame(width: 88)
                }
            }.padding(.horizontal, 16)
        }
    }
    private func duo(_ m: JSON) -> some View {
        VStack(spacing: 10) {
            HStack(spacing: 16) {
                let percent = m.int("percent")
                Text("\(percent)%").font(MonoType.body(size: 16, weight: .bold)).frame(width: 72, height: 72)
                    .overlay(Circle().strokeBorder(Nyao.line, lineWidth: 8))
                    .overlay(Circle().trim(from: 0, to: CGFloat(percent)/100).stroke(Nyao.accent, lineWidth: 8).padding(4).rotationEffect(.degrees(-90)))
                VStack(alignment: .leading) {
                    Text("Совпадение вкусов").font(MonoType.body(size: 14, weight: .bold))
                    let names = (m["commonArtists"] as? [String] ?? []).prefix(4).joined(separator: ", ")
                    Text(!m.bool("enough") ? "Пока мало прослушиваний — точнее будет через пару дней" : names.isEmpty ? "Общих исполнителей пока нет" : "Общие: " + names)
                        .font(MonoType.body(size: 12)).foregroundStyle(Nyao.muted).lineLimit(2)
                }
                Spacer()
            }
            Button {
                loading = true
                Task {
                    defer { loading = false }
                    do {
                        let (name, tracks) = try await repo.cloud.duoMix(p.user.id)
                        if tracks.isEmpty { repo.show("Пока не из чего собрать микс — послушайте ещё") }
                        else { player.play(tracks, label: name) }
                    } catch { repo.show(error.localizedDescription) }
                }
            } label: { Label("Микс на двоих", systemImage: "waveform").frame(maxWidth: .infinity) }
                .buttonBorderShape(.capsule).buttonStyle(.borderedProminent).disabled(loading)
        }.padding(18).background(Nyao.surface2, in: RoundedRectangle(cornerRadius: 30)).padding(.horizontal, 16)
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let match, p.relation == "friends", p.duo { duo(match) }
            if !p.badges.isEmpty { title("Значки"); badges }
            if p.plays > 0 {
                HStack(spacing: 10) {
                    tile(p.minutes >= 60 ? "\(p.minutes/60) ч" : "\(p.minutes)", p.minutes >= 60 ? "за месяц" : "минут за месяц")
                    tile(p.plays.formatted(), "прослушиваний")
                }.padding(.horizontal, 16)
                if !p.topArtists.isEmpty { title("Чаще всего за месяц"); topArtists }
                if !p.topTracks.isEmpty {
                    VStack(alignment: .leading) {
                        title("Чаще всего слушает")
                        ForEach(p.topTracks.indices, id: \.self) { i in
                            Button { player.play(p.topTracks.map { $0.0 }, at: i, label: "Любимое @" + p.user.nick) } label: {
                                HStack { TrackRow(track: p.topTracks[i].0); Text("\(p.topTracks[i].1)").foregroundStyle(Nyao.muted) }
                            }.buttonStyle(.plain)
                        }
                    }.padding(14).background(Nyao.surface2, in: RoundedRectangle(cornerRadius: 28)).padding(.horizontal, 16)
                }
            }
        }.task(id: p.user.id) {
            if p.relation == "friends" && p.duo { match = try? await repo.cloud.tasteMatch(p.user.id) }
        }
    }
}
