import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

class TrimGoTheme {
  static const Color obsidian = Color(0xFF0D0D0F);
  static const Color charcoal = Color(0xFF1A1D24);
  static const Color elevated = Color(0xFF2D3038);
  static const Color gold = Color(0xFFD4A747);
  static const Color goldBright = Color(0xFFEFC05D);
  static const Color cream = Color(0xFFF7F1E3);
  static const Color muted = Color(0xFFA9ABB4);
  static const Color success = Color(0xFF2E9E5B);
  static const Color error = Color(0xFFD64545);

  static ThemeData dark() {
    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.dark,
      scaffoldBackgroundColor: obsidian,
      colorScheme: const ColorScheme.dark(
        primary: gold,
        onPrimary: obsidian,
        surface: charcoal,
        onSurface: cream,
        error: error,
      ),
      textTheme: GoogleFonts.interTextTheme(ThemeData.dark().textTheme).copyWith(
        headlineMedium: GoogleFonts.poppins(color: cream, fontWeight: FontWeight.w700),
        titleLarge: GoogleFonts.poppins(color: cream, fontWeight: FontWeight.w600),
        titleMedium: GoogleFonts.poppins(color: cream, fontWeight: FontWeight.w600),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: gold,
          foregroundColor: obsidian,
          minimumSize: const Size.fromHeight(50),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: GoogleFonts.poppins(fontWeight: FontWeight.w600),
        ),
      ),
    );
  }
}
