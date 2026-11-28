import 'package:flutter/material.dart';

import 'flood_scenario.dart';

/// One point on the replay timeline. Points with a [stage] can be selected.
class TimelineEvent {
  const TimelineEvent({
    required this.time,
    required this.label,
    this.stage,
    this.color,
  });

  final DateTime time;
  final String label;
  final FloodStage? stage;

  /// Marks an observation, such as a radar pass, with a hazard color.
  final Color? color;
}

/// Shows the scenario's observations and stages in time order, highlights
/// the active stage, and lets the user move between stages.
class ReplayTimeline extends StatelessWidget {
  const ReplayTimeline({
    super.key,
    required this.events,
    required this.current,
    required this.onSelect,
  });

  final List<TimelineEvent> events;
  final FloodStage current;

  /// Null while a stage change is in progress.
  final ValueChanged<FloodStage>? onSelect;

  static const _dotRow = 18.0;

  int get _currentIndex => events.indexWhere((e) => e.stage == current);

  String _clock(BuildContext context, DateTime time) =>
      MaterialLocalizations.of(context).formatTimeOfDay(
        TimeOfDay.fromDateTime(time),
        alwaysUse24HourFormat: true,
      );

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scaler = MediaQuery.textScalerOf(context).clamp(maxScaleFactor: 1.3);
    final currentIndex = _currentIndex;
    return LayoutBuilder(
      builder: (context, constraints) {
        final step = constraints.maxWidth / events.length;
        final progressEnd = step * (currentIndex + 0.5);
        return Stack(
          children: [
            // Track behind the dots: done in white, still to come in grey.
            Positioned(
              top: _dotRow / 2 - 1,
              left: step / 2,
              right: step / 2,
              child: Container(height: 2, color: const Color(0xFF3A3A3A)),
            ),
            Positioned(
              top: _dotRow / 2 - 1,
              left: step / 2,
              width: (progressEnd - step / 2).clamp(0, constraints.maxWidth),
              child: Container(height: 2, color: const Color(0xFFF2F2F2)),
            ),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final (index, event) in events.indexed)
                  Expanded(
                    child: _EventStop(
                      event: event,
                      clock: _clock(context, event.time),
                      reached: index <= currentIndex,
                      selected: index == currentIndex,
                      scaler: scaler,
                      textTheme: theme.textTheme,
                      onTap: event.stage == null || onSelect == null
                          ? null
                          : () => onSelect!(event.stage!),
                    ),
                  ),
              ],
            ),
          ],
        );
      },
    );
  }
}

class _EventStop extends StatelessWidget {
  const _EventStop({
    required this.event,
    required this.clock,
    required this.reached,
    required this.selected,
    required this.scaler,
    required this.textTheme,
    required this.onTap,
  });

  final TimelineEvent event;
  final String clock;
  final bool reached;
  final bool selected;
  final TextScaler scaler;
  final TextTheme textTheme;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final selectable = event.stage != null;
    final size = selected ? 14.0 : 10.0;
    final fill =
        event.color ??
        (reached ? const Color(0xFFF2F2F2) : const Color(0xFF111111));
    final textColor = reached || event.color != null
        ? const Color(0xFFF2F2F2)
        : const Color(0xFF8A8A8A);
    final stop = Column(
      children: [
        SizedBox(
          height: ReplayTimeline._dotRow,
          child: Center(
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 250),
              width: size,
              height: size,
              decoration: BoxDecoration(
                color: fill,
                shape: event.color == null
                    ? BoxShape.circle
                    : BoxShape.rectangle,
                borderRadius: event.color == null
                    ? null
                    : BorderRadius.circular(2),
                border: Border.all(
                  color: selected
                      ? Colors.white
                      : reached
                      ? const Color(0xFFF2F2F2)
                      : const Color(0xFF8A8A8A),
                  width: selected ? 3 : 1.5,
                ),
                boxShadow: selected
                    ? const [BoxShadow(color: Colors.white24, blurRadius: 8)]
                    : null,
              ),
            ),
          ),
        ),
        const SizedBox(height: 2),
        Text(
          clock,
          textScaler: scaler,
          style: textTheme.bodySmall?.copyWith(
            color: textColor,
            fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
        Text(
          event.label,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          textScaler: scaler,
          style: textTheme.bodySmall?.copyWith(
            fontSize: 11,
            color: textColor.withValues(alpha: 0.8),
          ),
        ),
      ],
    );
    return Semantics(
      button: selectable,
      selected: selected,
      label: '$clock UTC, ${event.label}',
      excludeSemantics: true,
      child: selectable
          ? InkWell(
              borderRadius: BorderRadius.circular(10),
              onTap: onTap,
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 44),
                child: stop,
              ),
            )
          : stop,
    );
  }
}
