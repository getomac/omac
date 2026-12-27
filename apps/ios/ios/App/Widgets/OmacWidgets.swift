import SwiftUI
import WidgetKit

// The app's widgets extension: the agents' live activities (#1834), on the lock screen and in the Dynamic Island.
@main
struct OmacWidgets: WidgetBundle {
    var body: some Widget {
        AgentActivityWidget()
    }
}
