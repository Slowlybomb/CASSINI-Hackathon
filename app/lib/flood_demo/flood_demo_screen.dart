import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'feature_details.dart';
import 'flood_demo_map.dart';
import 'flood_scenario.dart';
import 'flood_stage_store.dart';
import 'replay_timeline.dart';

class FloodDemoScreen extends StatefulWidget {
  const FloodDemoScreen({super.key});

  @override
  State<FloodDemoScreen> createState() => _FloodDemoScreenState();
}

class _FloodDemoScreenState extends State<FloodDemoScreen> {
  final _store = FloodStageStore();
  late final Future<FloodScenario> _scenario = _loadScenario();
  FloodStage _stage = FloodStage.initial;
  bool _saving = false;
  bool _showReport = false;
  Timer? _reportTimer;

  @override
  void dispose() {
    _reportTimer?.cancel();
    super.dispose();
  }

  String _routeSummary(FloodScenario scenario, ScenarioStage stage) {
    final distance = stage.route.distanceM;
    if (distance == null) return '';
    final previous = scenario.initial.route.distanceM;
    final extra = stage == scenario.closure && previous != null
        ? (distance - previous).round()
        : 0;
    return [
      routeLength(distance),
      if (extra > 0) '+$extra m to avoid the closure',
    ].join(' · ');
  }

  Widget _reportBanner(ScenarioStage stage) {
    final closure = stage.features.firstWhere((f) => f.kind == 'closure');
    final theme = Theme.of(context);
    return Semantics(
      liveRegion: true,
      child: Material(
        color: const Color(0xF20E0E0E),
        borderRadius: BorderRadius.circular(12),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () => _showDetails([closure], stage.updatedAt),
          child: Container(
            decoration: const BoxDecoration(
              border: Border(
                left: BorderSide(color: Color(0xFFAE3327), width: 4),
              ),
            ),
            padding: const EdgeInsets.fromLTRB(10, 8, 12, 8),
            child: Row(
              children: [
                const Icon(
                  Icons.warning_amber_rounded,
                  color: Color(0xFFF4B4A9),
                  size: 22,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'New hazard report',
                        style: theme.textTheme.bodyMedium?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      Text(closure.label, style: theme.textTheme.bodySmall),
                      Text(
                        '${MaterialLocalizations.of(context).formatTimeOfDay(TimeOfDay.fromDateTime(stage.updatedAt), alwaysUse24HourFormat: true)} UTC · '
                        'simulated satellite relay',
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: theme.colorScheme.onSurfaceVariant,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Future<FloodScenario> _loadScenario() async {
    final scenario = await FloodScenario.load();
    try {
      _stage = await _store.load(scenario.id);
    } catch (error) {
      debugPrint('Could not restore flood stage: $error');
    }
    return scenario;
  }

  Future<void> _changeStage(
    FloodScenario scenario, [
    FloodStage? target,
  ]) async {
    if (_saving) return;
    final next =
        target ??
        (_stage == FloodStage.initial
            ? FloodStage.closure
            : FloodStage.initial);
    if (next == _stage) return;
    setState(() => _saving = true);
    try {
      await _store.save(scenario.id, next);
      if (!mounted) return;
      _reportTimer?.cancel();
      setState(() {
        _stage = next;
        _showReport = next == FloodStage.closure;
      });
      if (next == FloodStage.closure) {
        unawaited(HapticFeedback.heavyImpact());
        _reportTimer = Timer(const Duration(seconds: 7), () {
          if (mounted) setState(() => _showReport = false);
        });
      } else {
        unawaited(HapticFeedback.lightImpact());
      }
    } catch (error) {
      debugPrint('Could not save flood stage: $error');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Could not save the update. Try again.'),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  String _timeLabel(DateTime date) => formatUtc(context, date);

  void _showDetails(
    List<ScenarioFeature> features,
    DateTime updatedAt, {
    String? title,
  }) =>
      showFeatureDetails(context, features, updatedAt: updatedAt, title: title);

  List<TimelineEvent> _timeline(FloodScenario scenario) {
    final radar = scenario.initial.features
        .where((f) => f.kind == 'flood' && f.observedAt != null)
        .map((f) => f.observedAt!)
        .where((time) => time.isBefore(scenario.initial.updatedAt))
        .firstOrNull;
    return [
      if (radar != null)
        TimelineEvent(
          time: radar,
          label: 'Radar pass',
          color: const Color(0xFF2265A4),
        ),
      TimelineEvent(
        time: scenario.initial.updatedAt,
        label: 'Route planned',
        stage: FloodStage.initial,
      ),
      TimelineEvent(
        time: scenario.closure.updatedAt,
        label: 'Closure report',
        stage: FloodStage.closure,
      ),
    ];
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
                    semanticsLabel: 'Opening map',
                  ),
          );
        }
        final stage = scenario.stage(_stage);
        final replayed = _stage == FloodStage.closure;
        final theme = Theme.of(context);
        final textTheme = theme.textTheme;
        final muted = textTheme.bodySmall?.copyWith(
          color: theme.colorScheme.onSurfaceVariant,
        );
        final compactCopy = MediaQuery.textScalerOf(context).scale(16) > 25;
        return FloodDemoMap(
          scenario: scenario,
          stage: stage,
          onFeatureSelected: (feature) =>
              _showDetails([feature], stage.updatedAt),
          banner: _showReport ? _reportBanner(stage) : null,
          header: Semantics(
            liveRegion: true,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(scenario.title, style: textTheme.titleMedium),
                Text(
                  'Simulated · ${_timeLabel(stage.updatedAt)}',
                  style: muted,
                ),
              ],
            ),
          ),
          routePanel: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Semantics(
                liveRegion: true,
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('Route to refuge', style: muted),
                          Text(
                            compactCopy
                                ? (replayed ? 'Detour' : 'Bridge route')
                                : stage.route.label,
                            style: textTheme.bodyMedium?.copyWith(
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                          if (_routeSummary(scenario, stage) case final summary
                              when summary.isNotEmpty)
                            Text(summary, style: muted),
                        ],
                      ),
                    ),
                    IconButton(
                      tooltip: 'Route and hazard details',
                      onPressed: () => _showDetails(
                        [
                          // Hazards first, then the way out.
                          for (final kind in const [
                            'closure',
                            'flood',
                            'refuge',
                            'start',
                          ])
                            ...stage.features.where((f) => f.kind == kind),
                        ]..insert(
                          stage.features
                              .where(
                                (f) => f.kind == 'closure' || f.kind == 'flood',
                              )
                              .length,
                          stage.route,
                        ),
                        stage.updatedAt,
                        title: 'Route and hazards',
                      ),
                      icon: const Icon(Icons.info_outline),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 6),
              Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  Expanded(
                    child: ReplayTimeline(
                      events: _timeline(scenario),
                      current: _stage,
                      onSelect: _saving
                          ? null
                          : (target) => _changeStage(scenario, target),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Padding(
                    padding: const EdgeInsets.only(right: 4),
                    child: FilledButton.icon(
                      style: FilledButton.styleFrom(
                        minimumSize: const Size(44, 44),
                        padding: const EdgeInsets.symmetric(horizontal: 14),
                        backgroundColor: const Color(0xFFF2F2F2),
                        foregroundColor: Colors.black,
                      ),
                      onPressed: _saving ? null : () => _changeStage(scenario),
                      icon: Icon(
                        replayed ? Icons.restart_alt : Icons.play_arrow,
                      ),
                      label: Text(replayed ? 'Reset' : 'Replay'),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 4),
              Text(
                'Follow official emergency instructions.',
                style: muted?.copyWith(fontSize: 11),
              ),
            ],
          ),
        );
      },
    ),
  );
}
