import SwiftUI
import CoreText

enum MonoType {
    static func face(_ family: String, _ size: CGFloat, _ weight: Int) -> UIFont {
        guard let font = UIFont(name: family + "-Regular", size: size) else {
            return .systemFont(ofSize: size, weight: weight >= 600 ? .bold : .regular)
        }
        let axis = UIFontDescriptor.AttributeName(rawValue: kCTFontVariationAttribute as String)
        let descriptor = font.fontDescriptor.addingAttributes([axis: [NSNumber(value: 0x77676874): NSNumber(value: weight)]])
        return UIFont(descriptor: descriptor, size: size)
    }

    static func display(_ size: CGFloat, _ weight: Int = 700) -> Font {
        Font(face("Unbounded", size, weight))
    }

    static func body(size: CGFloat, weight: Font.Weight = .regular) -> Font {
        let w = weight == .medium ? 500 : weight == .semibold ? 600 : weight == .bold || weight == .heavy ? 700 : 400
        return Font(UIFontMetrics.default.scaledFont(for: face("Onest", size, w)))
    }
}

struct MonoPress: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.scaleEffect(configuration.isPressed ? 0.93 : 1)
            .animation(.spring(response: 0.25, dampingFraction: 0.72), value: configuration.isPressed)
    }
}

struct Polar: Shape {
    let count: Int
    let depth: CGFloat
    let rotation: CGFloat
    func path(in rect: CGRect) -> Path {
        var path = Path()
        let radius = min(rect.width, rect.height) / (2 * (1 + depth))
        for i in 0...180 {
            let angle = CGFloat(i) * .pi / 90
            let r = radius * (1 + depth * cos(CGFloat(count) * (angle + rotation)))
            let p = CGPoint(x: rect.midX + r * cos(angle), y: rect.midY + r * sin(angle))
            if i == 0 { path.move(to: p) } else { path.addLine(to: p) }
        }
        path.closeSubpath()
        return path
    }
}

struct WaveHero: View {
    var home = false
    @EnvironmentObject private var player: Player
    @EnvironmentObject private var repo: Repo
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.horizontalSizeClass) private var widthClass
    @AppStorage("monoTint") private var tint = "#C6B8FF"
    @AppStorage("waveMood") private var mood = ""
    @AppStorage("waveDiversity") private var diversity = "default"
    @State private var entered = false

    private var filter: String {
        let labels = ["active":"Бодрое", "fun":"Весёлое", "calm":"Спокойное", "sad":"Грустное",
                      "favorite":"Любимое", "discover":"Незнакомое", "popular":"Популярное"]
        return labels[mood] ?? labels[diversity] ?? "Всё"
    }
    private var active: Bool { player.mode == .wave && player.isPlaying }
    private var loading: Bool { player.loading && player.mode != .radio }
    private func piece<S: Shape>(_ shape: S, _ n: Int, _ color: Color, _ edge: CGFloat, _ top: CGFloat,
                                 _ w: CGFloat, _ h: CGFloat, _ angle: Double = 0) -> some View {
        let show = entered || reduce
        return shape.fill(color).frame(width: w, height: h)
            .rotationEffect(.degrees(angle + (show ? 0 : 40)))
            .offset(x: -edge + (show ? 0 : 520), y: top)
            .opacity(show ? 1 : 0)
            .animation(reduce ? nil : .spring(response: 0.54, dampingFraction: 0.72).delay(0.06 + Double(n) * 0.07), value: entered)
    }
    private var shapes: some View {
        ZStack(alignment: .topTrailing) {
            Color.clear
            piece(Polar(count: 9, depth: 0.07, rotation: 0), 0, Color(hex: "#2C2C30"), -56, 24, 210, 210)
            piece(Polar(count: 5, depth: 0.14, rotation: 0.2), 1, Color(hex: "#4A4A50"), 150, 18, 72, 72)
            piece(Polar(count: 4, depth: 0.20, rotation: 0.4), 2, Color(hex: tint), 118, 150, 112, 112)
            piece(Polar(count: 6, depth: 0.11, rotation: 0), 3, Color(hex: "#8A8A92"), 8, 214, 92, 92)
            piece(Capsule(), 4, Color(hex: "#4A4A50"), 176, 272, 88, 34, -18)
        }.clipped().allowsHitTesting(false).accessibilityHidden(true)
    }
    var body: some View {
        GeometryReader { geo in
            let size = min(66, geo.size.width * 0.166)
            ZStack {
                LinearGradient(colors: [Color(hex: "#2B2B2E"), Color(hex: "#161618"), Nyao.bg], startPoint: .top, endPoint: .bottom)
                    .ignoresSafeArea(edges: .top)
                shapes
                VStack(spacing: 0) {
                    HStack(alignment: .top, spacing: 0) {
                        VStack(alignment: .leading, spacing: 0) {
                            Text("Моя").frame(height: size * 62 / 66)
                            Text("волна").frame(height: size * 62 / 66)
                        }.font(MonoType.display(size, 800)).tracking(-size * 0.02)
                            .foregroundStyle(.white).lineLimit(1).minimumScaleFactor(0.68)
                            .accessibilityElement(children: .combine).padding(.top, 14)
                        Spacer(minLength: 0)
                        if home {
                            VStack(spacing: 10) {
                                NavigationLink { SearchView() } label: { shortcut("magnifyingglass") }.accessibilityLabel("Поиск")
                                if widthClass != .regular {
                                    NavigationLink(value: Route.settings) { shortcut("gearshape") }.accessibilityLabel("Настройки")
                                }
                            }.buttonStyle(MonoPress())
                        }
                    }.padding(.leading, 22).padding(.trailing, 16).padding(.top, 16)
                    Spacer()
                    HStack {
                        if home {
                            NavigationLink { WaveView() } label: {
                                Label(filter, systemImage: "slider.horizontal.3")
                                    .font(MonoType.body(size: 14, weight: .bold)).foregroundStyle(.white)
                                    .padding(.horizontal, 16).frame(height: 42).background(.white.opacity(0.08), in: Capsule())
                            }.buttonStyle(MonoPress())
                        }
                        Spacer()
                        Button {
                            if player.mode == .wave && player.current != nil { player.toggle() }
                            else { player.startWave() }
                        } label: {
                            ZStack {
                                Circle().fill(.white)
                                if loading { ProgressView().tint(.black) }
                                else { Image(systemName: active ? "pause.fill" : "play.fill").font(.system(size: 36)).foregroundStyle(.black) }
                            }.frame(width: 96, height: 96)
                        }.buttonStyle(MonoPress()).disabled(loading).accessibilityLabel(active ? "Пауза" : "Запустить волну")
                    }.padding(22)
                }
            }
        }.frame(height: home ? 398 : 362).onAppear { entered = true }
    }
    private func shortcut(_ icon: String) -> some View {
        Image(systemName: icon).foregroundStyle(.white).frame(width: 44, height: 44).background(.white.opacity(0.1), in: Circle())
    }
}

struct QuickTile: View {
    let name: String
    let icon: String
    var playlist: Playlist? = nil
    var body: some View {
        HStack(spacing: 10) {
            ZStack {
                Color(hex: "#242427")
                if let p = playlist, p.cover != nil {
                    CoverView(url: p.cover, key: p.id, radius: 0)
                } else { Image(systemName: icon).font(.system(size: 21)) }
            }.frame(width: 56, height: 56).clipped()
            Text(name).font(MonoType.body(size: 14, weight: .bold)).lineLimit(2).multilineTextAlignment(.leading)
            Spacer(minLength: 0)
        }.foregroundStyle(Nyao.text).frame(height: 56).background(Nyao.surface2)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    }
}
