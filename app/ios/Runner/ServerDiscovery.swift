import Flutter
import Foundation
import Network

/// Finds the SAOL server on the local network with Bonjour, so nobody has to
/// type its address. The server announces itself as `_saol._tcp` (see
/// `server/src/advertise.ts`).
///
/// Dart calls `find` on the `saol/server-discovery` channel and gets
/// `{"host": "10.0.0.2", "port": 8787}`, or null if nothing answered in time.
final class ServerDiscovery {
  static let serviceType = "_saol._tcp"

  private static var shared: ServerDiscovery?

  private let queue = DispatchQueue(label: "saol.server-discovery")
  private var browser: NWBrowser?
  private var connection: NWConnection?
  private var timeout: DispatchWorkItem?
  private var pending: FlutterResult?
  private var tried = Set<NWEndpoint>()

  static func register(with registrar: FlutterPluginRegistrar) {
    let discovery = ServerDiscovery()
    shared = discovery
    let channel = FlutterMethodChannel(
      name: "saol/server-discovery", binaryMessenger: registrar.messenger())
    channel.setMethodCallHandler { call, result in
      guard call.method == "find" else { return result(FlutterMethodNotImplemented) }
      let arguments = call.arguments as? [String: Any]
      let milliseconds = arguments?["timeoutMs"] as? Int ?? 5000
      discovery.find(timeout: .milliseconds(milliseconds), result: result)
    }
  }

  private func find(timeout: DispatchTimeInterval, result: @escaping FlutterResult) {
    queue.async {
      self.finish(nil)
      self.pending = result
      self.tried.removeAll()
      let browser = NWBrowser(
        for: .bonjour(type: Self.serviceType, domain: nil), using: .tcp)
      browser.browseResultsChangedHandler = { [weak self] results, _ in
        self?.tryNext(results)
      }
      browser.stateUpdateHandler = { [weak self] state in
        if case .failed = state { self?.finish(nil) }
      }
      self.browser = browser
      browser.start(queue: self.queue)
      let work = DispatchWorkItem { [weak self] in self?.finish(nil) }
      self.timeout = work
      self.queue.asyncAfter(deadline: .now() + timeout, execute: work)
    }
  }

  /// Connects to a server that has not been tried yet to learn its address.
  private func tryNext(_ results: Set<NWBrowser.Result>) {
    guard connection == nil,
      let next = results.first(where: { !tried.contains($0.endpoint) })
    else { return }
    tried.insert(next.endpoint)
    let parameters = NWParameters.tcp
    // An IPv4 address works directly in a URL; IPv6 link-local ones do not.
    if let ip = parameters.defaultProtocolStack.internetProtocol as? NWProtocolIP.Options {
      ip.version = .v4
    }
    let connection = NWConnection(to: next.endpoint, using: parameters)
    connection.stateUpdateHandler = { [weak self] state in
      guard let self else { return }
      switch state {
      case .ready:
        if case let .hostPort(host, port) = connection.currentPath?.remoteEndpoint {
          var address = "\(host)"
          if let scope = address.firstIndex(of: "%") { address = String(address[..<scope]) }
          self.finish(["host": address, "port": Int(port.rawValue)])
        } else {
          self.retry(after: connection)
        }
      case .failed, .waiting:
        self.retry(after: connection)
      default:
        break
      }
    }
    self.connection = connection
    connection.start(queue: queue)
  }

  private func retry(after failed: NWConnection) {
    failed.cancel()
    connection = nil
    if let results = browser?.browseResults { tryNext(results) }
  }

  private func finish(_ value: [String: Any]?) {
    timeout?.cancel()
    timeout = nil
    browser?.cancel()
    browser = nil
    connection?.cancel()
    connection = nil
    guard let result = pending else { return }
    pending = nil
    DispatchQueue.main.async { result(value) }
  }
}
