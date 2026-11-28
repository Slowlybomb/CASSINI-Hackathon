import 'package:flutter/material.dart';

import 'flood_demo/flood_demo_screen.dart';

void main() => runApp(const SaolApp());

class SaolApp extends StatelessWidget {
  const SaolApp({super.key});

  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'SAOL',
    debugShowCheckedModeBanner: false,
    theme: ThemeData(
      brightness: Brightness.dark,
      colorScheme:
          ColorScheme.fromSeed(
            seedColor: Colors.black,
            brightness: Brightness.dark,
            dynamicSchemeVariant: DynamicSchemeVariant.monochrome,
          ).copyWith(
            primary: const Color(0xFFF2F2F2),
            onPrimary: const Color(0xFF000000),
            secondaryContainer: const Color(0xFF3A3A3A),
            onSecondaryContainer: const Color(0xFFFFFFFF),
            surface: const Color(0xEB0E0E0E),
            onSurface: const Color(0xFFF2F2F2),
            onSurfaceVariant: const Color(0xFFA8A8A8),
            outline: const Color(0xFF5A5A5A),
            outlineVariant: const Color(0xFF333333),
          ),
      scaffoldBackgroundColor: const Color(0xFF0A0A0A),
      textTheme: const TextTheme(
        titleMedium: TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
        bodyMedium: TextStyle(fontSize: 15),
        bodySmall: TextStyle(fontSize: 12),
        labelSmall: TextStyle(fontSize: 10, letterSpacing: 0),
      ),
    ),
    home: const FloodDemoScreen(),
  );
}
