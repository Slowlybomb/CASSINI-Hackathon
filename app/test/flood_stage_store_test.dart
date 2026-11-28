import 'package:flutter_test/flutter_test.dart';
import 'package:saol/flood_demo/flood_scenario.dart';
import 'package:saol/flood_demo/flood_stage_store.dart';
import 'package:shared_preferences_platform_interface/in_memory_shared_preferences_async.dart';
import 'package:shared_preferences_platform_interface/shared_preferences_async_platform_interface.dart';

void main() {
  setUp(() {
    SharedPreferencesAsyncPlatform.instance =
        InMemorySharedPreferencesAsync.empty();
  });

  test('a fresh install starts at the initial stage', () async {
    expect(await FloodStageStore().load('demo'), FloodStage.initial);
  });

  test('a relaunch restores the replayed closure stage', () async {
    await FloodStageStore().save('demo', FloodStage.closure);

    // A new store stands in for the app after a force-close.
    expect(await FloodStageStore().load('demo'), FloodStage.closure);
  });

  test('reset after replay restores the initial stage', () async {
    final store = FloodStageStore();
    await store.save('demo', FloodStage.closure);
    await store.save('demo', FloodStage.initial);

    expect(await FloodStageStore().load('demo'), FloodStage.initial);
  });

  test('keeps stages separate for each scenario', () async {
    await FloodStageStore().save('kherson', FloodStage.closure);

    expect(await FloodStageStore().load('other'), FloodStage.initial);
  });
}
