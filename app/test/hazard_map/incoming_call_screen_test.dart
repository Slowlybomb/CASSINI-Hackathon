import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:saol/data/saol_api.dart';
import 'package:saol/hazard_map/incoming_call_screen.dart';

class _FakePlayer implements AudioPlayer {
  final log = <String>[];

  @override
  Future<void> setReleaseMode(ReleaseMode mode) async => log.add('mode $mode');

  @override
  Future<void> play(
    Source source, {
    double? volume,
    double? balance,
    AudioContext? ctx,
    Duration? position,
    PlayerMode? mode,
  }) async => log.add('play ${(source as AssetSource).path}');

  @override
  Future<void> stop() async => log.add('stop');

  @override
  Future<void> dispose() async => log.add('dispose');

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

void main() {
  const call = IncomingCall(id: 'c1', message: 'Go to School No. 12');

  testWidgets('rings until answered, then plays the attention message', (
    tester,
  ) async {
    final player = _FakePlayer();
    await tester.pumpWidget(
      MaterialApp(home: IncomingCallScreen(call: call, player: player)),
    );
    await tester.pump();

    expect(player.log, [
      'mode ${ReleaseMode.loop}',
      'play ${IncomingCallScreen.ringtone}',
    ]);
    expect(find.text('Incoming call…'), findsOneWidget);
    expect(find.text('Go to School No. 12'), findsNothing);
    expect(find.textContaining('Simulated call'), findsOneWidget);

    await tester.tap(find.widgetWithIcon(FilledButton, Icons.call));
    await tester.pump();

    expect(player.log.skip(2), [
      'mode ${ReleaseMode.stop}',
      'play ${IncomingCallScreen.attention}',
    ]);
    expect(find.text('Call answered'), findsOneWidget);
    expect(find.text('Go to School No. 12'), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    expect(player.log.last, 'dispose');
  });

  testWidgets('decline stops the sound and closes the screen', (tester) async {
    final player = _FakePlayer();
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => TextButton(
            onPressed: () => Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (_) => IncomingCallScreen(call: call, player: player),
              ),
            ),
            child: const Text('open'),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();

    await tester.tap(find.widgetWithIcon(FilledButton, Icons.call_end));
    await tester.pumpAndSettle();

    expect(player.log, contains('stop'));
    expect(find.byType(IncomingCallScreen), findsNothing);
  });
}
