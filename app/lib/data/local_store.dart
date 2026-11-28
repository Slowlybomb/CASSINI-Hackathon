import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';

import 'json_fields.dart';
import 'map_feature.dart';
import 'saol_api.dart';

/// Everything the phone knows from the server, as of [revision].
@immutable
class LocalSnapshot {
  const LocalSnapshot({
    required this.revision,
    required this.syncedAt,
    required this.features,
    required Map<String, Map<String, dynamic>> raw,
  }) : _raw = raw;

  static const empty = LocalSnapshot(
    revision: 0,
    syncedAt: null,
    features: {},
    raw: {},
  );

  /// The server revision these features reflect. 0 means never synced.
  final int revision;

  /// When the phone last heard from the server.
  final DateTime? syncedAt;

  /// All known refuges and incidents by ID, including resolved incidents.
  final Map<String, MapFeature> features;
  final Map<String, Map<String, dynamic>> _raw;

  /// Features to draw: everything except resolved incidents.
  List<MapFeature> get visible => [
    for (final feature in features.values)
      if (!feature.resolved) feature,
  ];

  /// Applies server changes. Returns the new snapshot and the IDs of
  /// features that were added or changed.
  (LocalSnapshot, Set<String>) apply(ServerChanges changes, DateTime now) {
    final features = {...this.features};
    final raw = {..._raw};
    for (final id in changes.deletedIds) {
      features.remove(id);
      raw.remove(id);
    }
    final changed = <String>{};
    for (final (index, feature) in changes.features.indexed) {
      final incoming = changes.rawFeatures[index];
      final previous = raw[feature.id];
      if (previous != null && jsonEncode(previous) == jsonEncode(incoming)) {
        continue;
      }
      features[feature.id] = feature;
      raw[feature.id] = incoming;
      changed.add(feature.id);
    }
    return (
      LocalSnapshot(
        revision: changes.revision,
        syncedAt: now,
        features: Map.unmodifiable(features),
        raw: Map.unmodifiable(raw),
      ),
      changed,
    );
  }

  LocalSnapshot withSyncedAt(DateTime now) => LocalSnapshot(
    revision: revision,
    syncedAt: now,
    features: features,
    raw: _raw,
  );

  String toJson() => jsonEncode({
    'revision': revision,
    'syncedAt': syncedAt?.toUtc().toIso8601String(),
    'features': _raw.values.toList(),
  });

  static LocalSnapshot fromJson(String source) {
    final json = jsonObject(jsonDecode(source));
    final features = <String, MapFeature>{};
    final raw = <String, Map<String, dynamic>>{};
    for (final value in jsonList(json['features'])) {
      final feature = MapFeature.fromJson(jsonObject(value));
      features[feature.id] = feature;
      raw[feature.id] = jsonObject(value);
    }
    final synced = json['syncedAt'];
    return LocalSnapshot(
      revision: jsonNumber(json['revision']).toInt(),
      syncedAt: synced == null ? null : jsonUtc(synced),
      features: Map.unmodifiable(features),
      raw: Map.unmodifiable(raw),
    );
  }
}

/// Saves the snapshot as a file so refuges and incidents survive an offline
/// relaunch. The file is validated again on load; a damaged file is ignored
/// and the phone syncs from revision 0.
class LocalStore {
  LocalStore(this.directory);

  final Directory directory;

  File get _file => File('${directory.path}/saol-data.json');

  Future<LocalSnapshot> load() async {
    try {
      if (!await _file.exists()) return LocalSnapshot.empty;
      return LocalSnapshot.fromJson(await _file.readAsString());
    } catch (error) {
      debugPrint('Ignoring unreadable saved data: $error');
      return LocalSnapshot.empty;
    }
  }

  Future<void> save(LocalSnapshot snapshot) async {
    await directory.create(recursive: true);
    // Write then rename so a crash mid-write never leaves a half file.
    final temp = File('${_file.path}.tmp');
    await temp.writeAsString(snapshot.toJson(), flush: true);
    await temp.rename(_file.path);
  }

  Future<void> clear() async {
    if (await _file.exists()) await _file.delete();
  }
}
