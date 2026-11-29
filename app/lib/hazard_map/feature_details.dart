import 'package:flutter/material.dart';

import '../data/map_feature.dart';

/// Formats a UTC time as "16:30 UTC" for today, else "Jun 7, 2023, 16:30 UTC".
String formatUtc(BuildContext context, DateTime date) {
  final localizations = MaterialLocalizations.of(context);
  final utc = date.toUtc();
  final now = DateTime.now().toUtc();
  final time = localizations.formatTimeOfDay(
    TimeOfDay.fromDateTime(utc),
    alwaysUse24HourFormat: true,
  );
  if (utc.year == now.year && utc.month == now.month && utc.day == now.day) {
    return '$time UTC';
  }
  return '${localizations.formatShortDate(utc)}, $time UTC';
}

/// Average walking pace used for time estimates, in metres per minute.
const walkingMetresPerMinute = 80.0;

String routeLength(double metres) {
  final km = (metres / 1000).toStringAsFixed(1);
  final minutes = (metres / walkingMetresPerMinute).round();
  return '$km km · ~$minutes min walk';
}

/// Shows one card per feature with its type, status, time, and source.
/// [now] is used to say how old each report is.
void showFeatureDetails(
  BuildContext context,
  List<MapFeature> features, {
  required DateTime now,
  String? title,
  ValueChanged<MapFeature>? onRoute,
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
                child: _FeatureCard(
                  feature: feature,
                  now: now,
                  onRoute:
                      onRoute == null ||
                          feature.kind != 'refuge' ||
                          (feature.status != null && feature.status != 'open')
                      ? null
                      : () {
                          Navigator.of(context).pop();
                          onRoute(feature);
                        },
                ),
              ),
          ],
        ),
      ),
    ),
  );
}

class _FeatureCard extends StatelessWidget {
  const _FeatureCard({required this.feature, required this.now, this.onRoute});

  final MapFeature feature;

  /// Shows a safe route to this refuge. Null when routing is not offered.
  final VoidCallback? onRoute;
  final DateTime now;

  (IconData, Color, String) get _kind => switch (feature.kind) {
    'flood' => (Icons.water, const Color(0xFF2265A4), 'Flood area'),
    'fire' => (
      Icons.local_fire_department,
      const Color(0xFF654B8A),
      'Burned area',
    ),
    'closure' => (
      Icons.block_rounded,
      const Color(0xFFAE3327),
      feature.typeLabel ?? 'Road closure',
    ),
    'incident' => (
      Icons.warning_amber_rounded,
      const Color(0xFFAE3327),
      feature.typeLabel ?? 'Incident',
    ),
    'route' => (Icons.route, const Color(0xFF2A2A2A), 'Suggested route'),
    'refuge' => (Icons.home_rounded, const Color(0xFF2A2A2A), 'Refuge'),
    'start' => (
      Icons.radio_button_checked,
      const Color(0xFF4A4A4A),
      'Starting point',
    ),
    _ => (Icons.place, const Color(0xFF4A4A4A), 'Map feature'),
  };

  /// Reported, observed, simulated, or estimated, as recorded in the data.
  (String, bool)? get _provenance {
    if (feature.estimated) return ('Estimate', false);
    return switch (feature.simulated) {
      true => ('Simulated', false),
      false => (
        feature.kind == 'flood' || feature.kind == 'fire'
            ? 'Observed'
            : 'Reported',
        true,
      ),
      null => null,
    };
  }

  /// Status in plain words, such as "Open · 120 places" or "High severity".
  List<String> get _statusLines => [
    if (feature.kind == 'refuge') ...[
      [
        switch (feature.status) {
          'full' => 'Full',
          'closed' => 'Closed',
          _ => 'Open',
        },
        if (feature.capacity case final capacity?) '$capacity places',
      ].join(' · '),
    ],
    if (feature.severity case final severity?)
      '${severity[0].toUpperCase()}${severity.substring(1)} severity'
          '${feature.resolved ? ' · resolved' : ''}',
  ];

  String _ago(DateTime time) {
    final difference = now.difference(time);
    if (difference.isNegative || difference.inMinutes < 1) return 'just now';
    if (difference.inMinutes < 60) return '${difference.inMinutes} min ago';
    if (difference.inHours < 48) return '${difference.inHours} h ago';
    return '${difference.inDays} days ago';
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
                    if (feature.estimated && feature.simulated == true)
                      const _Chip('Simulated'),
                  ],
                ),
                const SizedBox(height: 8),
                for (final line in _statusLines)
                  _InfoRow(Icons.info_outline, line),
                if (feature.distanceM case final distance?)
                  _InfoRow(Icons.straighten, routeLength(distance)),
                _InfoRow(
                  Icons.schedule,
                  observed == null
                      ? 'Time unavailable'
                      : feature.estimated
                      ? 'Imagery acquired ${formatUtc(context, observed)}'
                      : feature.kind == 'flood' &&
                            feature.simulated == false &&
                            !feature.estimated
                      ? 'Observed ${formatUtc(context, observed)}'
                      : 'Reported ${formatUtc(context, observed)} · ${_ago(observed)}',
                ),
                if (feature.updatedAt case final updated?
                    when updated != observed)
                  _InfoRow(
                    Icons.update,
                    'Changed ${formatUtc(context, updated)} · ${_ago(updated)}',
                  ),
                if (feature.description case final description?) ...[
                  const SizedBox(height: 4),
                  Text(description, style: theme.textTheme.bodySmall),
                ],
                const SizedBox(height: 6),
                Text('Source', style: muted?.copyWith(fontSize: 11)),
                Text(feature.source, style: muted),
                if (onRoute != null) ...[
                  const SizedBox(height: 10),
                  FilledButton.icon(
                    style: FilledButton.styleFrom(
                      minimumSize: const Size.fromHeight(44),
                      backgroundColor: const Color(0xFFF2F2F2),
                      foregroundColor: Colors.black,
                    ),
                    onPressed: onRoute,
                    icon: const Icon(Icons.alt_route),
                    label: const Text('Route here'),
                  ),
                ],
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
