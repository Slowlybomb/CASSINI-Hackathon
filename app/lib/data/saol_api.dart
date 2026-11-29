import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import 'json_fields.dart';
import 'map_feature.dart';

/// What changed on the server after a revision. See `server/README.md`.
@immutable
class ServerChanges {
  const ServerChanges({
    required this.revision,
    required this.features,
    required this.rawFeatures,
    required this.deletedIds,
  });

  /// Parses a `GET /updates` response. Features of kinds this app version
  /// cannot draw are left out so a newer server does not break older apps.
  factory ServerChanges.fromJson(Map<String, dynamic> json) {
    final revision = jsonNumber(json['revision']);
    if (revision < 0 || revision != revision.roundToDouble()) {
      throw const FormatException('Expected a revision number');
    }
    final features = <MapFeature>[];
    final raw = <Map<String, dynamic>>[];
    for (final group in _groups) {
      if (group != 'refuges' && group != 'incidents' && json[group] == null) {
        continue;
      }
      final collection = jsonObject(json[group]);
      if (collection['type'] != 'FeatureCollection') {
        throw FormatException('Expected $group as a FeatureCollection');
      }
      for (final value in jsonList(collection['features'])) {
        final feature = jsonObject(value);
        if (!MapFeature.isSupportedKind(
          jsonObject(feature['properties'])['kind'],
        )) {
          continue;
        }
        features.add(MapFeature.fromJson(feature));
        raw.add(feature);
      }
    }
    final deleted = jsonObject(json['deleted']);
    return ServerChanges(
      revision: revision.toInt(),
      features: features,
      rawFeatures: raw,
      deletedIds: {
        for (final group in _groups)
          ...jsonList(deleted[group] ?? const []).map(jsonString),
      },
    );
  }

  static const _groups = [
    'refuges',
    'incidents',
    'floods',
    'scenario',
    'estimates',
    // The fire forecast replay's burnt land and forecast (server/README.md).
    'fires',
  ];

  final int revision;
  final List<MapFeature> features;

  /// The GeoJSON as received, saved so the cache can be validated again.
  final List<Map<String, dynamic>> rawFeatures;
  final Set<String> deletedIds;
}

/// An event on the server's live stream, `GET /api/v1/events`.
sealed class ServerEvent {
  const ServerEvent();
}

/// The server's data is now at [revision].
@immutable
class RevisionEvent extends ServerEvent {
  const RevisionEvent(this.revision);
  final int revision;
}

/// A simulated call from the dashboard (`POST /calls`). No phone network is
/// involved: the app rings while it is open and connected to the server.
@immutable
class IncomingCall extends ServerEvent {
  const IncomingCall({required this.id, required this.message});

  factory IncomingCall.fromJson(Map<String, dynamic> json) => IncomingCall(
    id: jsonString(json['id']),
    message: json['message'] is String ? json['message'] as String : '',
  );

  final String id;

  /// What the authority typed; may be empty.
  final String message;
}

class SaolApiException implements Exception {
  const SaolApiException(this.message);
  final String message;
  @override
  String toString() => message;
}

/// Client for the SAOL server in `server/`.
class SaolApi {
  SaolApi(this.serverUrl, {http.Client? client})
    : _client = client ?? http.Client();

  /// Turns what a person types, such as `172.20.10.12:8787`, into a server
  /// URL. Returns null if it cannot be a server address.
  static Uri? parseServerUrl(String input) {
    var text = input.trim();
    if (text.isEmpty) return null;
    if (!text.contains('://')) text = 'http://$text';
    final uri = Uri.tryParse(text);
    if (uri == null ||
        !(uri.scheme == 'http' || uri.scheme == 'https') ||
        uri.host.isEmpty) {
      return null;
    }
    return uri.replace(path: uri.path.replaceFirst(RegExp(r'/+$'), ''));
  }

  static const timeout = Duration(seconds: 10);

  final Uri serverUrl;
  final http.Client _client;

  Uri _endpoint(String path, [Map<String, String>? query]) {
    final segments = [
      ...serverUrl.pathSegments.where((s) => s.isNotEmpty),
      'api',
      'v1',
      ...path.split('/'),
    ];
    return serverUrl.replace(pathSegments: segments, queryParameters: query);
  }

  static const _headers = {
    'Accept': 'application/json',
    'User-Agent': 'SAOL-App/0.1',
  };

  Future<Map<String, dynamic>> _getJson(Uri uri) async {
    final http.Response response;
    try {
      response = await _client.get(uri, headers: _headers).timeout(timeout);
    } on TimeoutException {
      throw const SaolApiException('The server did not respond in time');
    } on http.ClientException catch (error) {
      throw SaolApiException('Cannot reach the server (${error.message})');
    }
    if (response.statusCode != 200) {
      throw SaolApiException('Server returned HTTP ${response.statusCode}');
    }
    try {
      return jsonObject(jsonDecode(utf8.decode(response.bodyBytes)));
    } on FormatException {
      throw const SaolApiException('The server sent data the app cannot read');
    }
  }

  /// `GET /api/v1/health`: returns the server's current revision.
  Future<int> health() async {
    final json = await _getJson(_endpoint('health'));
    return jsonNumber(json['revision']).toInt();
  }

  /// `GET /api/v1/updates?since=…`
  Future<ServerChanges> changesSince(int revision) async {
    final json = await _getJson(_endpoint('updates', {'since': '$revision'}));
    try {
      return ServerChanges.fromJson(json);
    } on FormatException catch (error) {
      throw SaolApiException(
        'Invalid update from the server: ${error.message}',
      );
    }
  }

  /// `GET /api/v1/events`: emits a [RevisionEvent] after every change and an
  /// [IncomingCall] when the dashboard rings the phones.
  /// The stream ends when the connection drops, or when nothing, not even the
  /// server's 25-second heartbeat, arrives for [silence]: a pulled cable or a
  /// lost network can leave the connection open but dead. Listen again to
  /// reconnect.
  Stream<ServerEvent> changes({
    Duration silence = const Duration(seconds: 60),
  }) async* {
    final request = http.Request('GET', _endpoint('events'))
      ..headers.addAll({'Accept': 'text/event-stream'});
    final response = await _client.send(request).timeout(timeout);
    if (response.statusCode != 200) {
      throw SaolApiException('Server returned HTTP ${response.statusCode}');
    }
    String? event;
    final data = StringBuffer();
    final lines = response.stream
        .transform(utf8.decoder)
        .transform(const LineSplitter())
        // A closed connection just ends the stream; the caller reconnects.
        .handleError((Object _) {}, test: (e) => e is http.ClientException)
        .timeout(silence, onTimeout: (sink) => sink.close());
    await for (final line in lines) {
      if (line.isEmpty) {
        if (event == 'change' || event == 'hello' || event == 'call') {
          try {
            final json = jsonObject(jsonDecode(data.toString()));
            yield event == 'call'
                ? IncomingCall.fromJson(json)
                : RevisionEvent(jsonNumber(json['revision']).toInt());
          } on FormatException {
            // Ignore a malformed event; the next poll catches up.
          }
        }
        event = null;
        data.clear();
      } else if (line.startsWith('event:')) {
        event = line.substring(6).trim();
      } else if (line.startsWith('data:')) {
        data.write(line.substring(5).trim());
      }
    }
  }

  void close() => _client.close();
}
