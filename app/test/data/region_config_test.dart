import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:saol/data/region_config.dart';

void main() {
  final source = File('assets/config/region.json').readAsStringSync();
  final json = jsonDecode(source) as Map<String, dynamic>;

  test('reads the bundled Kherson region', () {
    final region = RegionConfig.parse(source);

    expect(region.regionId, 'kherson');
    expect(region.basemapAttribution, contains('OpenStreetMap'));
    expect(region.satelliteAttribution, contains('Copernicus Sentinel'));
    expect(region.simulatedLocation, (32.5818, 46.6172));
    expect(region.simulatedLocationLabel, 'Korabel');
  });

  test('reads a simulated location when one is configured', () {
    final region = RegionConfig.parse(
      jsonEncode({
        ...json,
        'simulatedLocation': {
          'position': [32.5818, 46.6172],
          'label': 'Korabel',
        },
      }),
    );
    expect(region.simulatedLocation, (32.5818, 46.6172));
    expect(region.simulatedLocationLabel, 'Korabel');
  });

  test('rejects a simulated location outside the region', () {
    final outside = {
      ...json,
      'simulatedLocation': {
        'position': [30.52, 50.45],
      },
    };
    expect(
      () => RegionConfig.parse(jsonEncode(outside)),
      throwsFormatException,
    );
  });

  test('rejects a basemap without its credit', () {
    expect(
      () => RegionConfig.parse(
        jsonEncode({...json}..remove('basemapAttribution')),
      ),
      throwsFormatException,
    );
  });
}
