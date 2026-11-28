import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import 'json_fields.dart';

/// The area the app covers and the basemaps it can save for offline use.
/// Bundled with the app in `assets/config/region.json`; hazard data comes
/// from the API.
@immutable
class RegionConfig {
  const RegionConfig._({
    required this.regionId,
    required this.name,
    required this.basemapStyleUrl,
    required this.basemapAttribution,
    required this.satelliteStyleUrl,
    required this.satelliteAttribution,
    required this.basemapDownloadEnabled,
    required this.bounds,
    required this.minZoom,
    required this.maxZoom,
    required this.simulatedLocation,
    required this.simulatedLocationLabel,
  });

  static const assetPath = 'assets/config/region.json';

  /// Identifies the region in API requests.
  final String regionId;
  final String name;
  final String? basemapStyleUrl;
  final String? basemapAttribution;
  final String? satelliteStyleUrl;
  final String? satelliteAttribution;

  /// Whether the app may download the basemaps for offline use.
  final bool basemapDownloadEnabled;

  /// `[west, south, east, north]` in degrees.
  final List<double> bounds;
  final double minZoom;
  final double maxZoom;

  /// A stand-in for the phone's GPS position, as (longitude, latitude), for
  /// rehearsals away from the region. Null to show no location.
  final (double, double)? simulatedLocation;

  /// A place name for the simulated location, such as "Korabel".
  final String? simulatedLocationLabel;

  static Future<RegionConfig> load() async =>
      parse(await rootBundle.loadString(assetPath));

  /// Parses the region file. Throws [FormatException] if it is invalid.
  static RegionConfig parse(String source) {
    final json = jsonObject(jsonDecode(source));
    if (json['schemaVersion'] != 1) {
      throw const FormatException('Unsupported region config version');
    }
    final bounds = jsonList(json['bounds']).map(jsonNumber).toList();
    final minZoom = jsonNumber(json['minZoom']);
    final maxZoom = jsonNumber(json['maxZoom']);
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
      throw const FormatException('Invalid region bounds or zoom range');
    }
    final road = json['basemapStyleUrl'];
    if (road != null && httpsUrl(road) == null) {
      throw const FormatException('Expected an HTTPS basemap style URL');
    }
    final roadCredit = jsonOptionalString(json['basemapAttribution']);
    if (road != null && roadCredit == null) {
      throw const FormatException('A basemap style needs basemapAttribution');
    }
    final satellite = httpsUrl(json['satelliteStyleUrl']);
    final satelliteCredit = jsonOptionalString(json['satelliteAttribution']);
    if (satellite != null && satelliteCredit == null) {
      throw const FormatException(
        'A satellite style needs satelliteAttribution',
      );
    }
    (double, double)? location;
    String? locationLabel;
    if (json['simulatedLocation'] case final Object value) {
      final entry = jsonObject(value);
      final (lon, lat) = jsonPosition(entry['position']);
      if (lon < bounds[0] ||
          lon > bounds[2] ||
          lat < bounds[1] ||
          lat > bounds[3]) {
        throw const FormatException(
          'The simulated location is outside the region',
        );
      }
      location = (lon, lat);
      locationLabel = jsonOptionalString(entry['label']);
    }
    return RegionConfig._(
      regionId: jsonString(json['regionId']),
      name: jsonString(json['name']),
      basemapStyleUrl: road as String?,
      basemapAttribution: roadCredit,
      satelliteStyleUrl: satellite,
      satelliteAttribution: satelliteCredit,
      basemapDownloadEnabled:
          road != null && json['basemapDownloadEnabled'] == true,
      bounds: List.unmodifiable(bounds),
      minZoom: minZoom,
      maxZoom: maxZoom,
      simulatedLocation: location,
      simulatedLocationLabel: locationLabel,
    );
  }
}
