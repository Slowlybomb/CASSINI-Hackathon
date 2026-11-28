import 'package:shared_preferences/shared_preferences.dart';

import 'flood_scenario.dart';

/// Saves the replay stage per scenario so an offline relaunch restores the
/// same route, closure, and update time.
class FloodStageStore {
  FloodStageStore([SharedPreferencesAsync? preferences])
    : _preferences = preferences ?? SharedPreferencesAsync();

  final SharedPreferencesAsync _preferences;

  String _key(String scenarioId) => 'flood-stage:$scenarioId';

  /// Returns the saved stage, or [FloodStage.initial] when nothing usable is
  /// saved. Throws if storage cannot be read.
  Future<FloodStage> load(String scenarioId) async {
    final saved = await _preferences.getString(_key(scenarioId));
    return saved == FloodStage.closure.name
        ? FloodStage.closure
        : FloodStage.initial;
  }

  Future<void> save(String scenarioId, FloodStage stage) =>
      _preferences.setString(_key(scenarioId), stage.name);
}
