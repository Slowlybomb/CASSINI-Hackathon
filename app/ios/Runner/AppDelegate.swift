import Flutter
import MapLibre
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    configureMapNetwork()
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    if let registrar = engineBridge.pluginRegistry.registrar(forPlugin: "ServerDiscovery") {
      ServerDiscovery.register(with: registrar)
    }
  }

  /// Routes all MapLibre requests through MapNetworkProtocol. MapLibre copies
  /// this configuration, so it must be set before any map view or offline
  /// manager is created.
  private func configureMapNetwork() {
    let configuration = URLSessionConfiguration.default
    configuration.protocolClasses = [MapNetworkProtocol.self]
    MLNNetworkConfiguration.sharedManager.sessionConfiguration = configuration
  }
}
