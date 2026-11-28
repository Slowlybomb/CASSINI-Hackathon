import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'flood_demo_map.dart';
import 'flood_scenario.dart';

class FloodDemoScreen extends StatefulWidget {
  const FloodDemoScreen({super.key});

  @override
  State<FloodDemoScreen> createState() => _FloodDemoScreenState();
}

class _FloodDemoScreenState extends State<FloodDemoScreen> {
  final _preferences = SharedPreferencesAsync();
  late final Future<FloodScenario> _scenario = _loadScenario();
  FloodStage _stage = FloodStage.initial;
  bool _saving = false;

  String _stageKey(FloodScenario scenario) => 'flood-stage:${scenario.id}';

  Future<FloodScenario> _loadScenario() async {
    final scenario = await FloodScenario.load();
    try {
      if (await _preferences.getString(_stageKey(scenario)) ==
          FloodStage.closure.name) {
        _stage = FloodStage.closure;
      }
    } catch (error) {
      debugPrint('Could not restore flood stage: $error');
    }
    return scenario;
  }

  Future<void> _changeStage(FloodScenario scenario) async {
    if (_saving) return;
    final next = _stage == FloodStage.initial
        ? FloodStage.closure
        : FloodStage.initial;
    setState(() => _saving = true);
    try {
      await _preferences.setString(_stageKey(scenario), next.name);
      if (mounted) setState(() => _stage = next);
    } catch (error) {
      debugPrint('Could not save flood stage: $error');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Could not save the demo update. Try again.'),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  String _timeLabel(DateTime date) {
    final localizations = MaterialLocalizations.of(context);
    final day = localizations.formatShortDate(date);
    final time = localizations.formatTimeOfDay(
      TimeOfDay.fromDateTime(date),
      alwaysUse24HourFormat: true,
    );
    return '$day at $time UTC';
  }

  void _showDetails(List<ScenarioFeature> features) {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (context) => SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              for (final feature in features)
                Padding(
                  padding: const EdgeInsets.only(bottom: 16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        feature.label,
                        style: Theme.of(context).textTheme.titleMedium,
                      ),
                      Text(feature.source),
                      Text(
                        feature.observedAt == null
                            ? 'Time unavailable'
                            : 'Observed ${_timeLabel(feature.observedAt!)}',
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    body: FutureBuilder<FloodScenario>(
      future: _scenario,
      builder: (context, snapshot) {
        final scenario = snapshot.data;
        if (scenario == null) {
          return Center(
            child: snapshot.hasError
                ? const Text('Could not open the bundled flood scenario.')
                : const CircularProgressIndicator(
                    semanticsLabel: 'Opening flood demo',
                  ),
          );
        }
        final stage = scenario.stage(_stage);
        final replayed = _stage == FloodStage.closure;
        final textTheme = Theme.of(context).textTheme;
        final compactCopy = MediaQuery.textScalerOf(context).scale(16) > 25;
        return FloodDemoMap(
          scenario: scenario,
          stage: stage,
          onFeatureSelected: (feature) => _showDetails([feature]),
          header: Semantics(
            liveRegion: true,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(scenario.title, style: textTheme.titleMedium),
                Text(
                  'Updated ${_timeLabel(stage.updatedAt)}',
                  style: textTheme.bodySmall,
                ),
              ],
            ),
          ),
          routePanel: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Semantics(
                liveRegion: true,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            'Demo refuge',
                            style: textTheme.titleMedium,
                          ),
                        ),
                        IconButton(
                          tooltip: 'Route and hazard details',
                          onPressed: () => _showDetails([
                            stage.route,
                            ...stage.features.where(
                              (feature) =>
                                  feature.kind != 'context' &&
                                  feature.kind != 'route',
                            ),
                          ]),
                          icon: const Icon(Icons.info_outline),
                        ),
                      ],
                    ),
                    Text(
                      compactCopy
                          ? (replayed ? 'Refuge detour' : 'Bridge route')
                          : stage.route.label,
                    ),
                    if (replayed && !compactCopy)
                      Text(
                        'Avoids the simulated bridge closure.',
                        style: textTheme.bodySmall,
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 8),
              FilledButton.icon(
                style: FilledButton.styleFrom(
                  minimumSize: const Size.fromHeight(48),
                ),
                onPressed: _saving ? null : () => _changeStage(scenario),
                icon: Icon(replayed ? Icons.restart_alt : Icons.play_arrow),
                label: Text(replayed ? 'Reset demo' : 'Replay flood update'),
              ),
              const SizedBox(height: 6),
              Text(
                'Follow official emergency instructions.',
                style: textTheme.bodySmall,
              ),
            ],
          ),
        );
      },
    ),
  );
}
