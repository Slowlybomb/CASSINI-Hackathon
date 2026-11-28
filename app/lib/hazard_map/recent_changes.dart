import 'package:flutter/material.dart';

import '../data/map_feature.dart';

/// A row of the most recently changed refuges and incidents, newest first.
/// Tapping one opens its details.
class RecentChanges extends StatelessWidget {
  const RecentChanges({
    super.key,
    required this.features,
    required this.highlighted,
    required this.onSelect,
    this.limit = 8,
  });

  final List<MapFeature> features;
  final Set<String> highlighted;
  final ValueChanged<MapFeature> onSelect;
  final int limit;

  static List<MapFeature> newestFirst(Iterable<MapFeature> features) =>
      features.where((f) => f.updatedAt != null).toList()
        ..sort((a, b) => b.updatedAt!.compareTo(a.updatedAt!));

  @override
  Widget build(BuildContext context) {
    final items = newestFirst(features).take(limit).toList();
    if (items.isEmpty) return const SizedBox.shrink();
    final localizations = MaterialLocalizations.of(context);
    final scaler = MediaQuery.textScalerOf(context).clamp(maxScaleFactor: 1.3);
    return SizedBox(
      height: 44,
      child: ListView.separated(
        scrollDirection: Axis.horizontal,
        itemCount: items.length,
        separatorBuilder: (_, _) => const SizedBox(width: 6),
        itemBuilder: (context, index) {
          final feature = items[index];
          final isNew = highlighted.contains(feature.id);
          final time = localizations.formatTimeOfDay(
            TimeOfDay.fromDateTime(feature.updatedAt!),
            alwaysUse24HourFormat: true,
          );
          final (kind, icon, iconColor) = switch (feature.kind) {
            _ when feature.estimated => (
              'Estimate',
              Icons.layers_outlined,
              const Color(0xFFC8A2FF),
            ),
            'refuge' => ('Refuge', Icons.home_rounded, const Color(0xFFF2F2F2)),
            'flood' => ('Flood area', Icons.water, const Color(0xFF8DB8E6)),
            _ => (
              feature.typeLabel ?? 'Incident',
              Icons.warning_amber_rounded,
              const Color(0xFFF4B4A9),
            ),
          };
          return Semantics(
            button: true,
            label: '$time UTC, $kind, ${feature.label}',
            excludeSemantics: true,
            child: Material(
              color: isNew ? const Color(0xFF2A1512) : const Color(0xFF1A1A1A),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(10),
                side: BorderSide(
                  color: isNew
                      ? const Color(0xFFAE3327)
                      : const Color(0xFF2C2C2C),
                ),
              ),
              child: InkWell(
                borderRadius: BorderRadius.circular(10),
                onTap: () => onSelect(feature),
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 10),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(icon, size: 16, color: iconColor),
                      const SizedBox(width: 6),
                      ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 170),
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              '$time · $kind',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              textScaler: scaler,
                              style: const TextStyle(
                                fontSize: 11,
                                color: Color(0xFFA8A8A8),
                                fontFeatures: [FontFeature.tabularFigures()],
                              ),
                            ),
                            Text(
                              feature.label,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              textScaler: scaler,
                              style: const TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w600,
                                color: Color(0xFFF2F2F2),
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
        },
      ),
    );
  }
}
