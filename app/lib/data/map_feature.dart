import 'package:flutter/foundation.dart';

import 'json_fields.dart';

/// Feature kinds the app can draw, with the geometry each one needs.
const _geometryFor = {
  'start': {'Point'},
  'location': {'Point'},
  'refuge': {'Point'},
  'closure': {'Point'},
  'incident': {'Point', 'LineString', 'Polygon'},
  'route': {'LineString'},
  'context': {'LineString'},
  'flood': {'Polygon', 'MultiPolygon'},
  'fire': {'Polygon', 'MultiPolygon'},
};

/// One GeoJSON feature from the SAOL server, validated for drawing.
/// See `server/README.md` for the properties each kind carries.
@immutable
class MapFeature {
  const MapFeature._({
    required this.id,
    required this.kind,
    required this.label,
    required this.source,
    required this.observedAt,
    required this.distanceM,
    required this.refugeId,
    required this.simulated,
    required this.estimated,
    required this.regionId,
    required this.attribution,
    required this.status,
    required this.severity,
    required this.typeLabel,
    required this.description,
    required this.capacity,
    required this.updatedAt,
    required this.geoJson,
  });

  final String id;

  /// One of `refuge`, `closure`, `incident`, `flood`, `route`, `start`,
  /// `context`, or `location` (the user's position, added by the app).
  final String kind;
  final String label;

  /// Where the feature came from, shown in the details.
  final String source;

  /// When the source observed it, in UTC. Null when unknown.
  final DateTime? observedAt;

  /// Route length in metres, when known.
  final double? distanceM;

  /// For routes: the refuge the route leads to.
  final String? refugeId;

  /// Whether the feature was made up for testing or an exercise. Null when
  /// the source does not say.
  final bool? simulated;

  /// Whether the feature is a model estimate, such as an AI-detected hazard.
  final bool estimated;

  /// The SAOL region for an estimate synced from the server.
  final String? regionId;

  /// Credit the data license requires, shown on the map.
  final String? attribution;

  /// Refuges: `open`, `full` or `closed`. Incidents: `active` or `resolved`.
  final String? status;

  /// Incidents: `low`, `medium`, `high` or `critical`.
  final String? severity;

  /// Incidents: a readable type such as "Bridge closed".
  final String? typeLabel;
  final String? description;

  /// Refuges: how many people fit, when known.
  final int? capacity;

  /// When the record last changed on the server.
  final DateTime? updatedAt;

  bool get resolved => status == 'resolved';

  /// The original GeoJSON, used to draw the geometry.
  final Map<String, dynamic> geoJson;

  String get geometryType =>
      (geoJson['geometry'] as Map<String, dynamic>)['type'] as String;

  static bool isSupportedKind(Object? kind) => _geometryFor.containsKey(kind);

  /// Parses a GeoJSON feature. Throws [FormatException] if it is invalid.
  factory MapFeature.fromJson(Map<String, dynamic> json) {
    if (json['type'] != 'Feature') {
      throw const FormatException('Expected a GeoJSON feature');
    }
    final properties = jsonObject(json['properties']);
    final geometry = jsonObject(json['geometry']);
    final id = jsonString(json['id'] ?? properties['id']);
    final kind = jsonString(properties['kind']);
    final type = geometry['type'];
    if (!(_geometryFor[kind]?.contains(type) ?? false)) {
      throw FormatException('Invalid geometry for feature $id');
    }
    final coordinates = jsonList(geometry['coordinates']);
    switch (type) {
      case 'Point':
        jsonPosition(coordinates);
      case 'LineString':
        jsonLine(coordinates);
      case 'Polygon':
        jsonPolygon(coordinates);
      case 'MultiPolygon':
        if (coordinates.isEmpty) {
          throw const FormatException('Expected at least one polygon');
        }
        for (final polygon in coordinates) {
          jsonPolygon(jsonList(polygon));
        }
    }
    final distance = properties['distanceM'];
    if (distance != null && jsonNumber(distance) <= 0) {
      throw FormatException('Invalid distance for feature $id');
    }
    final observed = properties['observedAt'];
    final updated = properties['updatedAt'];
    final capacity = properties['capacity'];
    if (capacity != null && (capacity is! int || capacity < 0)) {
      throw FormatException('Invalid capacity for feature $id');
    }
    return MapFeature._(
      id: id,
      kind: kind,
      label: jsonString(properties['label']),
      source: jsonString(properties['source']),
      observedAt: observed == null ? null : jsonUtc(observed),
      distanceM: distance == null ? null : jsonNumber(distance),
      refugeId: jsonOptionalString(properties['refugeId']),
      simulated: jsonOptionalBool(properties['simulated']),
      estimated: jsonOptionalBool(properties['estimated']) ?? false,
      regionId: jsonOptionalString(properties['regionId']),
      attribution: jsonOptionalString(properties['attribution']),
      status: jsonOptionalString(properties['status']),
      severity: jsonOptionalString(properties['severity']),
      typeLabel: jsonOptionalString(properties['typeLabel']),
      description:
          properties['description'] is String &&
              (properties['description'] as String).trim().isNotEmpty
          ? properties['description'] as String
          : null,
      capacity: capacity as int?,
      updatedAt: updated == null ? null : jsonUtc(updated),
      geoJson: {...json, 'id': id},
    );
  }
}
