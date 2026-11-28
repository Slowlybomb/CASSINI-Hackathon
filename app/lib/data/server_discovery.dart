import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// Finds the SAOL server on the local network with Bonjour. The server
/// announces itself as `_saol._tcp`; the iOS side is
/// `ios/Runner/ServerDiscovery.swift`.
class ServerDiscovery {
  const ServerDiscovery();

  static const _channel = MethodChannel('saol/server-discovery');

  /// Returns the server's address, or null if none answered within [timeout].
  Future<Uri?> find({Duration timeout = const Duration(seconds: 6)}) async {
    try {
      final found = await _channel.invokeMapMethod<String, Object?>('find', {
        'timeoutMs': timeout.inMilliseconds,
      });
      final host = found?['host'];
      final port = found?['port'];
      if (host is! String || host.isEmpty || port is! int) return null;
      return Uri(scheme: 'http', host: host, port: port);
    } on MissingPluginException {
      return null; // Not available on this platform, such as in tests.
    } on PlatformException catch (error) {
      debugPrint('Server discovery failed: ${error.message}');
      return null;
    }
  }
}
