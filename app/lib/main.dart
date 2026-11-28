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
      colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF086C63))
          .copyWith(
            primary: const Color(0xFF086C63),
            surface: const Color(0xFFF7F6F0),
            onSurface: const Color(0xFF182923),
          ),
      scaffoldBackgroundColor: const Color(0xFFF7F6F0),
      textTheme: const TextTheme(
        headlineSmall: TextStyle(fontSize: 24, fontWeight: FontWeight.w700),
        titleMedium: TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
        bodyMedium: TextStyle(fontSize: 16),
        bodySmall: TextStyle(fontSize: 13),
      ),
    ),
    home: const FloodDemoScreen(),
  );
}
