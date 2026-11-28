import 'package:flutter_test/flutter_test.dart';
import 'package:saol/data/map_feature.dart';

import 'server_fixtures.dart';

void main() {
  test('reads a refuge with its status and capacity', () {
    final feature = MapFeature.fromJson(refuge('r1', status: 'full'));

    expect(feature.kind, 'refuge');
    expect(feature.status, 'full');
    expect(feature.capacity, 120);
    expect(feature.simulated, isFalse);
    expect(feature.updatedAt, DateTime.utc(2026, 11, 28, 14));
  });

  test('reads a point closure with its incident details', () {
    final feature = MapFeature.fromJson(incident('i1'));

    expect(feature.kind, 'closure');
    expect(feature.typeLabel, 'Bridge closed');
    expect(feature.severity, 'high');
    expect(feature.description, isNull, reason: 'empty text is left out');
    expect(feature.resolved, isFalse);
  });

  test('accepts incidents drawn as a line or an area', () {
    final line = MapFeature.fromJson(
      incident(
        'i2',
        kind: 'incident',
        geometry: {
          'type': 'LineString',
          'coordinates': [
            [32.60, 46.64],
            [32.61, 46.65],
          ],
        },
      ),
    );
    final area = MapFeature.fromJson(
      incident(
        'i3',
        kind: 'incident',
        geometry: {
          'type': 'Polygon',
          'coordinates': [
            [
              [32.60, 46.64],
              [32.61, 46.64],
              [32.61, 46.65],
              [32.60, 46.64],
            ],
          ],
        },
      ),
    );

    expect(line.geometryType, 'LineString');
    expect(area.geometryType, 'Polygon');
  });

  test('rejects a closure that is not a point', () {
    expect(
      () => MapFeature.fromJson(
        incident(
          'i4',
          geometry: {
            'type': 'LineString',
            'coordinates': [
              [32.60, 46.64],
              [32.61, 46.65],
            ],
          },
        ),
      ),
      throwsFormatException,
    );
  });

  test('rejects an open polygon ring', () {
    expect(
      () => MapFeature.fromJson(
        incident(
          'i5',
          kind: 'incident',
          geometry: {
            'type': 'Polygon',
            'coordinates': [
              [
                [32.60, 46.64],
                [32.61, 46.64],
                [32.61, 46.65],
                [32.62, 46.66],
              ],
            ],
          },
        ),
      ),
      throwsFormatException,
    );
  });

  test('rejects a negative capacity', () {
    expect(
      () => MapFeature.fromJson(refuge('r2', capacity: -1)),
      throwsFormatException,
    );
  });

  test('rejects a timestamp without a time zone', () {
    expect(
      () => MapFeature.fromJson(refuge('r3', updatedAt: '2026-11-28T14:00:00')),
      throwsFormatException,
    );
  });
}
