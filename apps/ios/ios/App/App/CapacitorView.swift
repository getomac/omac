import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        OmacBridgeViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

// Capacitor's view controller, with the cockpit's page given the app's notifications (OmacPush) once its web view is
// there; the notifications' delegate set again, since Capacitor's bridge takes it when it starts.
final class OmacBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        if let webView = bridge?.webView { OmacPush.shared.attach(to: webView) }
    }
}
