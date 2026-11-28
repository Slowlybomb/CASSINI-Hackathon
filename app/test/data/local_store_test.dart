import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:saol/data/local_store.dart';
import 'package:saol/data/saol_api.dart';

import 'server_fixtures.dart';

void main() {
  final now = DateTime.utc(2026, 11, 28, 15);

  test('applies created, changed and deleted records', () {
    final (first, firstChanged) = LocalSnapshot.empty.apply(
      ServerChanges.fromJson(
        updates(2, refuges: [refuge('r1')], incidents: [incident('i1')]),
      ),
      now,
    );
    expect(first.revision, 2);
    expect(first.features.keys, unorderedEquals(['r1', 'i1']));
    expect(firstChanged, {'r1', 'i1'});

    final (second, secondChanged) = first.apply(
      ServerChanges.fromJson(
        updates(
          4,
          refuges: [refuge('r1', status: 'full')],
          deletedIncidents: ['i1'],
        ),
      ),
      now,
    );
    expect(second.features.keys, ['r1']);
    expect(second.features['r1']!.status, 'full');
    expect(secondChanged, {'r1'});
  });

  test('keeps resolved incidents but does not draw them', () {
    final (snapshot, _) = LocalSnapshot.empty.apply(
      ServerChanges.fromJson(
        updates(
          3,
          incidents: [
            incident('i1', status: 'resolved'),
            incident('i2'),
          ],
        ),
      ),
      now,
    );

    expect(snapshot.features.keys, unorderedEquals(['i1', 'i2']));
    expect(snapshot.visible.map((f) => f.id), ['i2']);
  });

  test('skips feature kinds this app version cannot draw', () {
    final unknown = incident('i9')..['properties']['kind'] = 'drone_sighting';
    final changes = ServerChanges.fromJson(updates(1, incidents: [unknown]));

    expect(changes.features, isEmpty);
  });

  group('saved on the device', () {
    late Directory directory;
    setUp(() => directory = Directory.systemTemp.createTempSync('saol-store'));
    tearDown(() => directory.deleteSync(recursive: true));

    test('restores the same data after a relaunch', () async {
      final (snapshot, _) = LocalSnapshot.empty.apply(
        ServerChanges.fromJson(
          updates(7, refuges: [refuge('r1')], incidents: [incident('i1')]),
        ),
        now,
      );
      await LocalStore(directory).save(snapshot);

      final restored = await LocalStore(directory).load();
      expect(restored.revision, 7);
      expect(restored.syncedAt, now);
      expect(restored.features.keys, unorderedEquals(['r1', 'i1']));
      expect(restored.features['i1']!.typeLabel, 'Bridge closed');
    });

    test('starts empty when nothing was saved', () async {
      final restored = await LocalStore(directory).load();
      expect(restored.revision, 0);
      expect(restored.features, isEmpty);
    });

    test('ignores a damaged file instead of drawing it', () async {
      File(
        '${directory.path}/saol-data.json',
      ).writeAsStringSync('{"revision": 3, "features": [{}]}');

      final restored = await LocalStore(directory).load();
      expect(restored.revision, 0);
      expect(restored.features, isEmpty);
    });
  });

  test('adds and removes flood areas with their credit', () {
    final (withFlood, _) = LocalSnapshot.empty.apply(
      ServerChanges.fromJson(updates(3, floods: [flood('f1')])),
      now,
    );
    final area = withFlood.features['f1']!;
    expect(area.kind, 'flood');
    expect(area.geometryType, 'MultiPolygon');
    expect(area.attribution, 'Flood extent: UNOSAT / ICEYE, CC BY-SA');

    final (without, _) = withFlood.apply(
      ServerChanges.fromJson(updates(4, deletedFloods: ['f1'])),
      now,
    );
    expect(without.features, isEmpty);
  });

  test('accepts an older server that sends no flood areas', () {
    final changes = ServerChanges.fromJson(
      updates(2, refuges: [refuge('r1')], floods: null),
    );
    expect(changes.features.single.id, 'r1');
  });
}
