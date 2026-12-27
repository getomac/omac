import AVFoundation
import UIKit
import Capacitor
import UserNotifications

class AppDelegate: NSObject, UIApplicationDelegate {
    // The notifications' delegate from launch: a button pressed on the lock screen wakes the app without its window,
    // and OmacPush sends it then.
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        UNUserNotificationCenter.current().delegate = OmacPush.shared
        // The live activities' tokens (#1834): iOS wakes the app without its window to hand over an activity's.
        OmacLive.shared.start()
        // Listen (#1889): the cockpit's <audio> keeps reading a reply with the screen locked or the app in the
        // background (UIBackgroundModes audio), ignores the silent switch, and shows on the lock screen. Only the
        // category is set: the session turns active when the page plays, so music is not cut at launch.
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio, options: [])
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        OmacPush.shared.registered(deviceToken: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        OmacPush.shared.registered(deviceToken: nil)
    }

    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }

    func application(
        _ application: UIApplication,
        supportedInterfaceOrientationsFor window: UIWindow?
    ) -> UIInterfaceOrientationMask {
        ApplicationDelegateProxy.shared.application(application, supportedInterfaceOrientationsFor: window)
    }
}
