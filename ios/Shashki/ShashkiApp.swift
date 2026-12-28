import AVFoundation
import SwiftUI
import UIKit
import WebKit

@main
struct ShashkiApp: App {
    var body: some Scene {
        WindowGroup {
            GameView()
                .ignoresSafeArea()
                .background(Color.black.ignoresSafeArea())
                .statusBarHidden()
                .persistentSystemOverlays(.hidden)
                .defersSystemGestures(on: .all)
        }
    }
}

/// Игра лежит внутри приложения, в папке web, и показывается на весь экран.
struct GameView: UIViewRepresentable {
    func makeCoordinator() -> Bridge { Bridge() }

    func makeUIView(context: Context) -> WKWebView {
        // Звук играет и при выключенном звонке
        try? AVAudioSession.sharedInstance().setCategory(.playback, options: [.mixWithOthers])
        UIApplication.shared.isIdleTimerDisabled = true

        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(GameFiles(), forURLScheme: GameFiles.scheme)
        config.mediaTypesRequiringUserActionForPlayback = []
        config.allowsInlineMediaPlayback = true
        config.userContentController.add(context.coordinator, name: "haptic")

        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        view.isOpaque = false
        view.backgroundColor = .black
        view.scrollView.isScrollEnabled = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.allowsLinkPreview = false
        #if DEBUG
        view.isInspectable = true
        // Для автоматической проверки: сразу начать заезд
        if CommandLine.arguments.contains("--play") {
            let go = "addEventListener('load', () => setTimeout(() => document.getElementById('go').click(), 8000))"
            config.userContentController.addUserScript(
                WKUserScript(source: go, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        #endif
        view.load(URLRequest(url: GameFiles.start))
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}
}

/// Вибрация, ссылки и перезапуск страницы, если системе не хватило памяти.
final class Bridge: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    private let light = UIImpactFeedbackGenerator(style: .light)
    private let heavy = UIImpactFeedbackGenerator(style: .heavy)

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let power = message.body as? Double else { return }
        let strength = CGFloat(min(1, max(0.2, power)))
        (power > 0.5 ? heavy : light).impactOccurred(intensity: strength)
    }

    // Ссылки на авторов звуков открываются в Safari
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, url.scheme == "https" { UIApplication.shared.open(url) }
        return nil
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.load(URLRequest(url: GameFiles.start))
    }
}

/// Отдаёт странице файлы из папки web, интернет не нужен.
final class GameFiles: NSObject, WKURLSchemeHandler {
    static let scheme = "shashki"
    static let start = URL(string: "shashki://game/index.html")!
    private static let types = ["html": "text/html", "css": "text/css", "js": "text/javascript", "woff2": "font/woff2"]

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url,
              let file = Bundle.main.resourceURL?.appendingPathComponent("web/" + url.lastPathComponent),
              let data = try? Data(contentsOf: file) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        let type = Self.types[url.pathExtension] ?? "application/octet-stream"
        let headers = ["Content-Type": type + (type.hasPrefix("text/") ? "; charset=utf-8" : ""),
                       "Content-Length": String(data.count)]
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
