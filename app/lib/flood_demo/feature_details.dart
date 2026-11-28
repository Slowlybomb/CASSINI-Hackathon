import 'package:flutter/material.dart';

import 'flood_scenario.dart';

/// Formats a UTC time as "Jun 7, 2023, 16:30 UTC".
String formatUtc(BuildContext context, DateTime date) {
  final localizations = MaterialLocalizations.of(context);
  final day = localizations.formatShortDate(date);
  final time = localizations.formatTimeOfDay(
    TimeOfDay.fromDateTime(date),
    alwaysUse24HourFormat: true,
  );
  return '$day, $time UTC';
}

/// Average walking pace used for time estimates, in metres per minute.
const walkingMetresPerMinute = 80.0;

String routeLength(double metres) {
  final km = (metres / 1000).toStringAsFixed(1);
  final minutes = (metres / walkingMetresPerMinute).round();
  return '$km km · ~$minutes min walk';
}

/// Shows one card per feature with its type, provenance, time, and source.
/// [updatedAt] is the time of the displayed scenario stage, used to say how
/// old each observation is.
void showFeatureDetails(
  BuildContext context,
  List<ScenarioFeature> features, {
  required DateTime updatedAt,
  String? title,
}) {
  showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    useSafeArea: true,
    backgroundColor: const Color(0xFF111111),
    builder: (context) => SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            if (title != null)
              Padding(
                padding: const EdgeInsets.only(left: 4, bottom: 10),
                child: Text(
                  title,
                  style: Theme.of(context).textTheme.titleMedium,
                ),
              ),
            for (final feature in features)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: _FeatureCard(feature: feature, updatedAt: updatedAt),
              ),
          ],
        ),
      ),
    ),
  );
}

class _FeatureCard extends StatelessWidget {
  const _FeatureCard({required this.feature, required this.updatedAt});

  final ScenarioFeature feature;
  final DateTime updatedAt;

  (IconData, Color, String) get _kind => switch (feature.kind) {
    'flood' => (Icons.water, const Color(0xFF2265A4), 'Flood area'),
    'closure' => (Icons.block_rounded, const Color(0xFFAE3327), 'Road closure'),
    'route' => (Icons.route, const Color(0xFF2A2A2A), 'Route'),
    'refuge' => (Icons.home_rounded, const Color(0xFF2A2A2A), 'Refuge'),
    'start' => (
      Icons.radio_button_checked,
      const Color(0xFF4A4A4A),
      'Starting point',
    ),
    _ => (Icons.place, const Color(0xFF4A4A4A), 'Map feature'),
  };

  /// Observed, simulated, or estimated, as recorded in the data.
  (String, bool)? get _provenance {
    if (feature.estimated) return ('Estimate', false);
    return switch (feature.simulated) {
      true => ('Simulated', false),
      false => ('Observed', true),
      null => null,
    };
  }

  String _relative(DateTime observed) {
    final difference = updatedAt.difference(observed);
    if (difference.inMinutes.abs() < 1) return 'at this update';
    final minutes = difference.inMinutes.abs();
    final hours = minutes ~/ 60;
    final rest = minutes % 60;
    final span = [if (hours > 0) '$hours h', if (rest > 0) '$rest min'];
    return '${span.join(' ')} ${difference.isNegative ? 'after' : 'before'} this update';
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final muted = theme.textTheme.bodySmall?.copyWith(
      color: theme.colorScheme.onSurfaceVariant,
    );
    final (icon, color, kindLabel) = _kind;
    final provenance = _provenance;
    final observed = feature.observedAt;
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xFF1A1A1A),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xFF2C2C2C)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 36,
            height: 36,
            decoration: BoxDecoration(
              color: color,
              shape: BoxShape.circle,
              border: Border.all(color: Colors.white24),
            ),
            child: Icon(icon, size: 18, color: Colors.white),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  feature.label,
                  style: theme.textTheme.bodyMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 6),
                Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  children: [
                    _Chip(kindLabel),
                    if (provenance case (final label, final filled))
                      _Chip(label, filled: filled),
                  ],
                ),
                const SizedBox(height: 8),
                if (feature.distanceM case final distance?)
                  _InfoRow(Icons.straighten, routeLength(distance)),
                _InfoRow(
                  Icons.schedule,
                  observed == null
                      ? 'Time unavailable'
                      : '${formatUtc(context, observed)} · ${_relative(observed)}',
                ),
                const SizedBox(height: 6),
                Text('Source', style: muted?.copyWith(fontSize: 11)),
                Text(feature.source, style: muted),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _Chip extends StatelessWidget {
  const _Chip(this.label, {this.filled = false});

  final String label;
  final bool filled;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
    decoration: BoxDecoration(
      color: filled ? const Color(0xFFF2F2F2) : null,
      border: Border.all(color: const Color(0xFF5A5A5A)),
      borderRadius: BorderRadius.circular(20),
    ),
    child: Text(
      label,
      style: TextStyle(
        fontSize: 11,
        fontWeight: FontWeight.w600,
        color: filled ? Colors.black : const Color(0xFFD0D0D0),
      ),
    ),
  );
}

class _InfoRow extends StatelessWidget {
  const _InfoRow(this.icon, this.text);

  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) {
    final style = Theme.of(context).textTheme.bodySmall;
    return Padding(
      padding: const EdgeInsets.only(bottom: 2),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.only(top: 1),
            child: Icon(icon, size: 14, color: style?.color),
          ),
          const SizedBox(width: 6),
          Expanded(child: Text(text, style: style)),
        ],
      ),
    );
  }
}
