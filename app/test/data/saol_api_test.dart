import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:saol/data/saol_api.dart';

import 'server_fixtures.dart';

void main() {
  group('server address', () {
    test('accepts what people type', () {
      expect(
        SaolApi.parseServerUrl('172.20.10.12:8787').toString(),
        'http://172.20.10.12:8787',
      );
      expect(
        SaolApi.parseServerUrl(' https://saol.example.org/ ').toString(),
        'https://saol.example.org',
      );
    });

    test('rejects an empty or unusable address', () {
      expect(SaolApi.parseServerUrl(''), isNull);
      expect(SaolApi.parseServerUrl('ftp://example.org'), isNull);
    });
  });

  test('asks for changes since a revision under /api/v1', () async {
    late Uri requested;
    final api = SaolApi(
      Uri.parse('http://10.0.0.2:8787'),
      client: MockClient((request) async {
        requested = request.url;
        return http.Response(
          jsonEncode(updates(5, refuges: [refuge('r1')])),
          200,
        );
      }),
    );

    final changes = await api.changesSince(3);

    expect(requested.toString(), 'http://10.0.0.2:8787/api/v1/updates?since=3');
    expect(changes.revision, 5);
    expect(changes.features.single.id, 'r1');
  });

  test('reads the fire replay layers and their deletions', () async {
    final square = [
      [
        [32.77, 46.53],
        [32.78, 46.53],
        [32.78, 46.54],
        [32.77, 46.53],
      ],
    ];
    Map<String, dynamic> fire(String id, {bool estimated = false}) => {
      'type': 'Feature',
      'id': id,
      'geometry': {'type': 'Polygon', 'coordinates': square},
      'properties': {
        'id': id,
        'kind': 'fire',
        'label': id,
        'source': 'SAOL fire replay',
        'observedAt': '2023-06-06T11:56:00Z',
        'simulated': true,
        if (estimated) 'estimated': true,
      },
    };
    final changes = ServerChanges.fromJson({
      ...updates(9),
      'fires': {
        'type': 'FeatureCollection',
        'features': [
          fire('fire-replay-burnt'),
          fire('fire-replay-forecast', estimated: true),
        ],
      },
      'deleted': {
        'fires': ['old-fire'],
      },
    });

    expect(changes.features.map((f) => f.id), [
      'fire-replay-burnt',
      'fire-replay-forecast',
    ]);
    expect(changes.features.every((f) => f.kind == 'fire'), isTrue);
    expect(changes.features.last.estimated, isTrue);
    expect(changes.deletedIds, contains('old-fire'));
  });

  test('reports server errors and unreadable data clearly', () async {
    final failing = SaolApi(
      Uri.parse('http://10.0.0.2:8787'),
      client: MockClient((_) async => http.Response('{"error":"x"}', 500)),
    );
    final garbled = SaolApi(
      Uri.parse('http://10.0.0.2:8787'),
      client: MockClient((_) async => http.Response('<html>', 200)),
    );

    expect(
      failing.changesSince(0),
      throwsA(
        isA<SaolApiException>().having(
          (e) => e.message,
          'message',
          contains('500'),
        ),
      ),
    );
    expect(garbled.changesSince(0), throwsA(isA<SaolApiException>()));
  });

  test('reads revisions and calls from the live event stream', () async {
    final api = SaolApi(
      Uri.parse('http://10.0.0.2:8787'),
      client: MockClient.streaming((request, _) async {
        expect(request.url.path, '/api/v1/events');
        const body =
            'event: hello\ndata: {"revision":4}\n\n'
            ': keep-alive\n\n'
            'event: change\ndata: {"revision":5}\n\n'
            'event: call\ndata: {"id":"c1","message":"Go to School No. 12"}\n\n';
        return http.StreamedResponse(Stream.value(utf8.encode(body)), 200);
      }),
    );

    final events = await api.changes().toList();
    expect(
      [
        for (final e in events)
          if (e is RevisionEvent) e.revision,
      ],
      [4, 5],
    );
    final call = events.last as IncomingCall;
    expect(call.id, 'c1');
    expect(call.message, 'Go to School No. 12');
  });

  test('ends the live stream when the server goes silent', () async {
    final hung = StreamController<List<int>>();
    addTearDown(hung.close);
    final api = SaolApi(
      Uri.parse('http://10.0.0.2:8787'),
      client: MockClient.streaming((_, _) async {
        hung.add(utf8.encode('event: hello\ndata: {"revision":4}\n\n'));
        return http.StreamedResponse(hung.stream, 200);
      }),
    );

    final events = await api
        .changes(silence: const Duration(milliseconds: 50))
        .toList()
        .timeout(const Duration(seconds: 2));
    expect(events, hasLength(1));
  });
}
