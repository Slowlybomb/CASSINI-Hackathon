import 'dart:convert';

import 'package:flutter/services.dart';

enum FloodStage { initial, closure }

class FloodScenario {
  FloodScenario._({
    required this.id,
    required this.title,
    required this.basemapStyleUrl,
    required this.basemapAttribution,
    required this.basemapDownloadEnabled,
    required this.satelliteStyleUrl,
    required this.satelliteAttribution,
    required this.dataAttribution,
    required this.bounds,
    required this.minZoom,
    required this.maxZoom,
    required this.initial,
    required this.closure,
  });

  final String id;
  final String title;
  final String? basemapStyleUrl;

  /// Credit required by the road basemap provider.
  final String? basemapAttribution;

  /// Whether the app may download the configured basemaps for offline use.
  final bool basemapDownloadEnabled;
  final String? satelliteStyleUrl;

  /// Credit required by the satellite imagery provider.
  final String? satelliteAttribution;

  /// Credit for bundled hazard data, shown on the map in every basemap mode.
  final String? dataAttribution;
  final List<double> bounds;
  final double minZoom;
  final double maxZoom;
  final ScenarioStage initial;
  final ScenarioStage closure;

  ScenarioStage stage(FloodStage stage) =>
      stage == FloodStage.initial ? initial : closure;

  static Future<FloodScenario> load() async {
    const path = 'assets/scenarios/flood_demo';
    return parse(
      await rootBundle.loadString('$path/scenario.json'),
      await rootBundle.loadString('$path/features.geojson'),
    );
  }

  static FloodScenario parse(String manifestJson, String geoJson) {
    final manifest = _object(jsonDecode(manifestJson));
    final collection = _object(jsonDecode(geoJson));
    if (manifest['schemaVersion'] != 1 ||
        collection['type'] != 'FeatureCollection') {
      throw const FormatException('Unsupported flood scenario format');
    }

    final features = <String, ScenarioFeature>{};
    for (final value in _list(collection['features'])) {
      final feature = ScenarioFeature._parse(_object(value));
      if (features.containsKey(feature.id)) {
        throw FormatException('Duplicate feature ID ${feature.id}');
      }
      features[feature.id] = feature;
    }

    final stages = _object(manifest['stages']);
    ScenarioStage parseStage(FloodStage stage) {
      final entry = _object(stages[stage.name]);
      final visible = <ScenarioFeature>[];
      for (final value in _list(entry['visibleFeatureIds'])) {
        final id = _string(value);
        final feature = features[id];
        if (feature == null) throw FormatException('Unknown feature $id');
        visible.add(feature);
      }
      final route = features[_string(entry['activeRouteId'])];
      if (route == null || route.kind != 'route' || !visible.contains(route)) {
        throw FormatException('Invalid active route for ${stage.name}');
      }
      if (visible.where((feature) => feature.kind == 'refuge').length != 1) {
        throw FormatException('Expected one refuge for ${stage.name}');
      }
      return ScenarioStage._(
        features: List.unmodifiable(visible),
        route: route,
        updatedAt: _timestamp(entry['updatedAt']),
      );
    }

    final bounds = _list(manifest['bounds']).map(_number).toList();
    final minZoom = _number(manifest['minZoom']);
    final maxZoom = _number(manifest['maxZoom']);
    if (bounds.length != 4 ||
        bounds[0] < -180 ||
        bounds[2] > 180 ||
        bounds[0] >= bounds[2] ||
        bounds[1] < -85 ||
        bounds[3] > 85 ||
        bounds[1] >= bounds[3] ||
        minZoom < 0 ||
        maxZoom > 22 ||
        minZoom > maxZoom) {
      throw const FormatException('Invalid scenario map bounds or zoom range');
    }
    final style = manifest['basemapStyleUrl'];
    if (style != null && _httpsStyle(style) == null) {
      throw const FormatException('Expected an HTTPS basemap style URL');
    }
    final attribution = _optionalText(manifest['dataAttribution']);
    final basemapAttribution = _optionalText(manifest['basemapAttribution']);
    if (style != null && basemapAttribution == null) {
      throw const FormatException('A basemap style needs basemapAttribution');
    }
    final satelliteStyle = _httpsStyle(manifest['satelliteStyleUrl']);
    final satelliteAttribution = _optionalText(
      manifest['satelliteAttribution'],
    );
    if (satelliteStyle != null && satelliteAttribution == null) {
      throw const FormatException(
        'A satellite style needs satelliteAttribution',
      );
    }
    final initial = parseStage(FloodStage.initial);
    final closure = parseStage(FloodStage.closure);
    if (closure.route == initial.route ||
        !closure.updatedAt.isAfter(initial.updatedAt) ||
        !closure.features.any(
          (feature) =>
              feature.kind == 'closure' && !initial.features.contains(feature),
        )) {
      throw const FormatException('Replay needs a new closure and detour');
    }

    return FloodScenario._(
      id: _string(manifest['id']),
      title: _string(manifest['title']),
      basemapStyleUrl: style as String?,
      basemapAttribution: basemapAttribution,
      basemapDownloadEnabled:
          style != null && manifest['basemapDownloadEnabled'] == true,
      satelliteStyleUrl: satelliteStyle,
      satelliteAttribution: satelliteAttribution,
      dataAttribution: attribution,
      bounds: List.unmodifiable(bounds),
      minZoom: minZoom,
      maxZoom: maxZoom,
      initial: initial,
      closure: closure,
    );
  }
}

String? _httpsStyle(Object? value) {
  if (value is! String) return null;
  final uri = Uri.tryParse(value);
  return uri != null && uri.scheme == 'https' && uri.host.isNotEmpty
      ? value
      : null;
}

class ScenarioStage {
  ScenarioStage._({
    required this.features,
    required this.route,
    required this.updatedAt,
  });

  final List<ScenarioFeature> features;
  final ScenarioFeature route;
  final DateTime updatedAt;

  ScenarioFeature get refuge =>
      features.singleWhere((feature) => feature.kind == 'refuge');
}

class ScenarioFeature {
  ScenarioFeature._({
    required this.id,
    required this.kind,
    required this.label,
    required this.source,
    required this.observedAt,
    required this.distanceM,
    required this.simulated,
    required this.estimated,
    required this.geoJson,
  });

  final String id;
  final String kind;
  final String label;
  final String source;
  final DateTime? observedAt;

  /// Route length in metres, when the source provides it.
  final double? distanceM;

  /// Whether the feature was invented for the scenario. Null when unknown.
  final bool? simulated;

  /// Whether the feature is a model estimate, such as an AI-detected hazard.
  final bool estimated;
  final Map<String, dynamic> geoJson;

  factory ScenarioFeature._parse(Map<String, dynamic> json) {
    final properties = _object(json['properties']);
    final geometry = _object(json['geometry']);
    final id = _string(json['id']);
    final kind = _string(properties['kind']);
    if (json['type'] != 'Feature' || geometry['coordinates'] is! List) {
      throw const FormatException('Expected a GeoJSON feature with geometry');
    }
    final geometryType = geometry['type'];
    final supported = switch (kind) {
      'start' || 'refuge' || 'closure' => geometryType == 'Point',
      'route' || 'context' => geometryType == 'LineString',
      'flood' => geometryType == 'Polygon' || geometryType == 'MultiPolygon',
      _ => false,
    };
    if (!supported) throw FormatException('Invalid geometry for feature $id');
    final coordinates = _list(geometry['coordinates']);
    switch (geometryType) {
      case 'Point':
        _position(coordinates);
      case 'LineString':
        _line(coordinates);
      case 'Polygon':
        _polygon(coordinates);
      case 'MultiPolygon':
        if (coordinates.isEmpty) {
          throw const FormatException('Expected at least one polygon');
        }
        for (final polygon in coordinates) {
          _polygon(_list(polygon));
        }
    }
    final timestamp = properties['observedAt'];
    final distance = properties['distanceM'];
    final simulated = properties['simulated'];
    final estimated = properties['estimated'];
    if ((simulated != null && simulated is! bool) ||
        (estimated != null && estimated is! bool)) {
      throw FormatException('Invalid simulated or estimated flag for $id');
    }
    if (distance != null && _number(distance) <= 0) {
      throw FormatException('Invalid distance for feature $id');
    }
    return ScenarioFeature._(
      id: id,
      kind: kind,
      label: _string(properties['label']),
      source: _string(properties['source']),
      observedAt: timestamp == null ? null : _timestamp(timestamp),
      distanceM: distance == null ? null : _number(distance),
      simulated: simulated as bool?,
      estimated: estimated == true,
      geoJson: json,
    );
  }
}

(double, double) _position(Object? value) {
  final coordinates = _list(value);
  if (coordinates.length < 2 || coordinates.length > 3) {
    throw const FormatException('Expected longitude and latitude');
  }
  final longitude = _number(coordinates[0]);
  final latitude = _number(coordinates[1]);
  if (coordinates.length == 3) _number(coordinates[2]);
  if (longitude.abs() > 180 || latitude.abs() > 90) {
    throw const FormatException('Coordinate is out of range');
  }
  return (longitude, latitude);
}

void _line(List<dynamic> coordinates, {bool ring = false}) {
  if (coordinates.length < (ring ? 4 : 2)) {
    throw const FormatException('Too few positions in geometry');
  }
  final positions = coordinates.map(_position).toList();
  if (ring && positions.first != positions.last) {
    throw const FormatException('Polygon ring must be closed');
  }
}

void _polygon(List<dynamic> rings) {
  if (rings.isEmpty) throw const FormatException('Expected a polygon ring');
  for (final ring in rings) {
    _line(_list(ring), ring: true);
  }
}

Map<String, dynamic> _object(Object? value) {
  if (value is Map<String, dynamic>) return value;
  throw const FormatException('Expected a JSON object');
}

List<dynamic> _list(Object? value) {
  if (value is List<dynamic>) return value;
  throw const FormatException('Expected a JSON array');
}

String? _optionalText(Object? value) => value == null ? null : _string(value);

String _string(Object? value) {
  if (value is String && value.trim().isNotEmpty) return value;
  throw const FormatException('Expected a nonempty string');
}

double _number(Object? value) {
  if (value is num && value.isFinite) return value.toDouble();
  throw const FormatException('Expected a finite number');
}

DateTime _timestamp(Object? value) {
  final text = _string(value);
  final date = DateTime.tryParse(text);
  if (date == null || !text.contains('T') || !text.endsWith('Z')) {
    throw const FormatException('Expected an ISO 8601 UTC timestamp');
  }
  return date;
}
