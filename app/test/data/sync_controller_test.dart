import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:saol/data/local_store.dart';
import 'package:saol/data/saol_api.dart';
import 'package:saol/data/sync_controller.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:shared_preferences_platform_interface/in_memory_shared_preferences_async.dart';
import 'package:shared_preferences_platform_interface/shared_preferences_async_platform_interface.dart';

import 'server_fixtures.dart';

/// A fake server: answers /updates from [responses] keyed by `since`.
class FakeServer {
  final responses = <int, Map<String, dynamic>>{};
  final requestedSince = <int>[];
  bool down = false;

  http.Client client() => MockClient.streaming((request, _) async {
    if (down) throw http.ClientException('Connection refused');
    if (request.url.path.endsWith('/events')) {
      // Keep the event stream open without sending anything.
      return http.StreamedResponse(const Stream.empty(), 200);
    }
    final since = int.parse(request.url.queryParameters['since']!);
    requestedSince.add(since);
    final body = responses[since] ?? updates(since);
    return http.StreamedResponse(
      Stream.value(utf8.encode(jsonEncode(body))),
      200,
    );
  });
}

void main() {
  late Directory directory;
  late FakeServer server;

  SyncController controller({Future<Uri?> Function()? findServer}) =>
      SyncController(
        store: LocalStore(directory),
        apiFor: (url) => SaolApi(url, client: server.client()),
        preferences: SharedPreferencesAsync(),
        findServer: findServer,
        pollInterval: const Duration(hours: 1),
        searchInterval: const Duration(milliseconds: 10),
      );

  setUp(() {
    SharedPreferencesAsyncPlatform.instance =
        InMemorySharedPreferencesAsync.empty();
    directory = Directory.systemTemp.createTempSync('saol-sync');
    server = FakeServer();
  });
  tearDown(() => directory.deleteSync(recursive: true));

  test('without a server address it waits and shows nothing', () async {
    final sync = controller();
    await sync.start();

    expect(sync.state, SyncState.notConfigured);
    expect(sync.snapshot.features, isEmpty);
    expect(server.requestedSince, isEmpty);
    sync.dispose();
  });

  test('downloads everything, then only changes', () async {
    server.responses[0] = updates(
      2,
      refuges: [refuge('r1')],
      incidents: [incident('i1')],
    );
    final sync = controller();
    await sync.start();

    await sync.setServer('10.0.0.2:8787');
    await sync.sync();
    expect(sync.state, SyncState.synced);
    expect(sync.snapshot.revision, 2);
    expect(sync.snapshot.features.keys, unorderedEquals(['r1', 'i1']));

    server.responses[2] = updates(3, deletedIncidents: ['i1']);
    await sync.sync();
    expect(server.requestedSince, containsAllInOrder([0, 2]));
    expect(sync.snapshot.features.keys, ['r1']);
    sync.dispose();
  });

  test('keeps the last data for an offline relaunch', () async {
    server.responses[0] = updates(2, refuges: [refuge('r1')]);
    final first = controller();
    await first.start();
    await first.setServer('10.0.0.2:8787');
    await first.sync();
    first.dispose();

    server.down = true;
    final relaunched = controller();
    relaunched.setOnline(false);
    await relaunched.start();

    expect(relaunched.snapshot.features.keys, ['r1']);
    expect(relaunched.server.toString(), 'http://10.0.0.2:8787');
    relaunched.dispose();
  });

  test('reports a failed sync but keeps the data it had', () async {
    server.responses[0] = updates(2, refuges: [refuge('r1')]);
    final sync = controller();
    await sync.start();
    await sync.setServer('10.0.0.2:8787');
    await sync.sync();

    server.down = true;
    await sync.sync();

    expect(sync.state, SyncState.failed);
    expect(sync.error, contains('Cannot reach the server'));
    expect(sync.snapshot.features.keys, ['r1']);
    sync.dispose();
  });

  test('announces changes after the first download only', () async {
    server.responses[0] = updates(2, refuges: [refuge('r1')]);
    server.responses[2] = updates(3, incidents: [incident('i1')]);
    final sync = controller();
    final arrivals = <List<String>>[];
    final subscription = sync.arrivals.listen(
      (arrival) => arrivals.add([for (final f in arrival.features) f.id]),
    );
    await sync.start();
    await sync.setServer('10.0.0.2:8787');
    await sync.sync();
    await sync.sync();
    await Future<void>.delayed(Duration.zero);

    expect(arrivals, [
      ['i1'],
    ]);
    await subscription.cancel();
    sync.dispose();
  });

  test(
    'starts again from nothing when the server database was reset',
    () async {
      server.responses[0] = updates(9, refuges: [refuge('r1')]);
      final sync = controller();
      await sync.start();
      await sync.setServer('10.0.0.2:8787');
      await sync.sync();

      // The server now reports a lower revision: its data was wiped.
      server.responses[9] = updates(1);
      server.responses[0] = updates(1, refuges: [refuge('r2')]);
      await sync.sync();

      expect(sync.snapshot.revision, 1);
      expect(sync.snapshot.features.keys, ['r2']);
      sync.dispose();
    },
  );

  test('clears data when switching to a different server', () async {
    server.responses[0] = updates(2, refuges: [refuge('r1')]);
    final sync = controller();
    await sync.start();
    await sync.setServer('10.0.0.2:8787');
    await sync.sync();

    server.responses[0] = updates(1);
    await sync.setServer('10.0.0.3:8787');
    await sync.sync();

    expect(sync.snapshot.features, isEmpty);
    sync.dispose();
  });

  test('does not contact the server while offline', () async {
    final sync = controller();
    sync.setOnline(false);
    await sync.start();
    await sync.setServer('10.0.0.2:8787');
    await sync.sync();

    expect(server.requestedSince, isEmpty);
    sync.dispose();
  });

  test('finds the server on the network when none is known', () async {
    server.responses[0] = updates(2, refuges: [refuge('r1')]);
    var searches = 0;
    final sync = controller(
      findServer: () async {
        searches++;
        // Nothing answers at first, then the server appears.
        return searches < 3 ? null : Uri.parse('http://10.0.0.7:8787');
      },
    );
    await sync.start();
    expect(sync.state, SyncState.searching);

    while (sync.snapshot.revision == 0) {
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
    expect(sync.server.toString(), 'http://10.0.0.7:8787');
    expect(sync.snapshot.features.keys, ['r1']);
    sync.dispose();
  });

  test('follows the server to a new address and keeps the data', () async {
    server.responses[0] = updates(2, refuges: [refuge('r1')]);
    var address = 'http://10.0.0.2:8787';
    final sync = controller(findServer: () async => Uri.parse(address));
    await sync.start();
    while (sync.snapshot.revision == 0) {
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }

    // The laptop running the server joins another network.
    address = 'http://192.168.1.20:8787';
    server.down = true;
    await sync.sync();
    await sync.sync();
    server.down = false;
    while (sync.server.toString() != address) {
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }

    expect(sync.snapshot.features.keys, ['r1']);
    sync.dispose();
  });
}
