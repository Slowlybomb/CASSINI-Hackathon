import Flutter
import Foundation

/// Handles every request that MapLibre makes.
///
/// - Requests to `https://saol-assets.invalid/<asset path>` are answered from
///   the app's bundled Flutter assets. This lets a bundled style JSON act as
///   an HTTPS style URL, so MapLibre can show it and download it for offline
///   use like any other style.
/// - All other requests go to the network with an app-identifying User-Agent,
///   with at most four running at once across all hosts. OpenFreeMap requires
///   both for apps that download map areas.
final class MapNetworkProtocol: URLProtocol {
  static let assetHost = "saol-assets.invalid"
  static let maxParallelRequests = 4

  private static let gate = RequestGate(limit: maxParallelRequests)
  private static let session: URLSession = {
    let configuration = URLSessionConfiguration.default
    let version =
      Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0"
    let bundleId = Bundle.main.bundleIdentifier ?? "unknown"
    configuration.httpAdditionalHeaders = [
      "User-Agent": "SAOL-FloodDemo/\(version) (\(bundleId); CASSINI Hackathon prototype)"
    ]
    configuration.httpMaximumConnectionsPerHost = maxParallelRequests
    return URLSession(configuration: configuration)
  }()

  private let lock = NSLock()
  private var forwardTask: URLSessionDataTask?
  private var stopped = false
  private var clientThread: Thread?

  override class func canInit(with request: URLRequest) -> Bool {
    guard let scheme = request.url?.scheme?.lowercased() else { return false }
    return scheme == "https" || scheme == "http"
  }

  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

  override func startLoading() {
    clientThread = Thread.current
    guard let url = request.url else { return fail(URLError(.badURL)) }
    if url.host == Self.assetHost {
      return serveAsset(url)
    }
    Self.gate.enter { [weak self] in
      guard let self else { return Self.gate.leave() }
      self.lock.lock()
      if self.stopped {
        self.lock.unlock()
        return Self.gate.leave()
      }
      let task = Self.session.dataTask(with: self.request) { data, response, error in
        Self.gate.leave()
        self.onClientThread {
          if let error {
            self.client?.urlProtocol(self, didFailWithError: error)
            return
          }
          if let response {
            self.client?.urlProtocol(
              self, didReceive: response, cacheStoragePolicy: .notAllowed)
          }
          if let data { self.client?.urlProtocol(self, didLoad: data) }
          self.client?.urlProtocolDidFinishLoading(self)
        }
      }
      self.forwardTask = task
      self.lock.unlock()
      task.resume()
    }
  }

  override func stopLoading() {
    lock.lock()
    stopped = true
    let task = forwardTask
    lock.unlock()
    // A cancelled task still calls its completion handler, which leaves the gate.
    task?.cancel()
  }

  private func serveAsset(_ url: URL) {
    let assetPath = String(url.path.drop(while: { $0 == "/" }))
    let key = FlutterDartProject.lookupKey(forAsset: assetPath)
    guard
      !assetPath.isEmpty,
      let path = Bundle.main.path(forResource: key, ofType: nil),
      let data = FileManager.default.contents(atPath: path),
      let response = HTTPURLResponse(
        url: url, statusCode: 200, httpVersion: "HTTP/1.1",
        headerFields: ["Content-Type": "application/json"])
    else {
      let response = HTTPURLResponse(
        url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: nil)!
      client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
      client?.urlProtocolDidFinishLoading(self)
      return
    }
    client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
    client?.urlProtocol(self, didLoad: data)
    client?.urlProtocolDidFinishLoading(self)
  }

  private func fail(_ error: Error) {
    client?.urlProtocol(self, didFailWithError: error)
  }

  /// URLProtocol clients expect calls on the thread that started loading.
  private func onClientThread(_ block: @escaping () -> Void) {
    guard let thread = clientThread, thread != Thread.current else { return block() }
    let runner = BlockRunner(block)
    runner.perform(
      #selector(BlockRunner.run), on: thread, with: nil, waitUntilDone: false,
      modes: [RunLoop.Mode.default.rawValue, RunLoop.Mode.common.rawValue])
  }
}

private final class BlockRunner: NSObject {
  private let block: () -> Void
  init(_ block: @escaping () -> Void) { self.block = block }
  @objc func run() { block() }
}

/// Starts queued work in order while keeping at most `limit` items running.
final class RequestGate {
  private let limit: Int
  private var active = 0
  private var waiting: [() -> Void] = []
  private let lock = NSLock()

  init(limit: Int) { self.limit = limit }

  func enter(_ start: @escaping () -> Void) {
    lock.lock()
    if active < limit {
      active += 1
      lock.unlock()
      start()
    } else {
      waiting.append(start)
      lock.unlock()
    }
  }

  /// Call exactly once for each started item.
  func leave() {
    lock.lock()
    if waiting.isEmpty {
      active -= 1
      lock.unlock()
    } else {
      let next = waiting.removeFirst()
      lock.unlock()
      DispatchQueue.global(qos: .utility).async(execute: next)
    }
  }
}
