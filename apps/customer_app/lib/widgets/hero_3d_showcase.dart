import 'package:flutter/material.dart';
import 'package:model_viewer_plus/model_viewer_plus.dart';
import '../theme/trimgo_theme.dart';

/// Enforces TrimGo's 3D performance rules:
/// - Live 3D ONLY on Splash & Hero screens
/// - Respects MediaQuery.disableAnimations (Reduce Motion)
/// - Lazy-loaded, falling back cleanly to high-res studio photography on low-end Android phones
class Hero3DShowcase extends StatelessWidget {
  final String glbAssetPath;
  final String fallbackImagePath;
  final bool isLowEndDevice;

  const Hero3DShowcase({
    super.key,
    required this.glbAssetPath,
    required this.fallbackImagePath,
    this.isLowEndDevice = false,
  });

  @override
  Widget build(BuildContext context) {
    final reduceMotion = MediaQuery.of(context).disableAnimations;

    if (reduceMotion || isLowEndDevice) {
      return ClipRRect(
        borderRadius: BorderRadius.circular(20),
        child: Image.asset(fallbackImagePath, fit: BoxFit.cover, cacheWidth: 1024),
      );
    }

    return ClipRRect(
      borderRadius: BorderRadius.circular(20),
      child: DecoratedBox(
        decoration: const BoxDecoration(color: TrimGoTheme.charcoal),
        child: ModelViewer(
          src: glbAssetPath,
          poster: fallbackImagePath,
          alt: 'TrimGo Pro Clipper 3D Studio',
          autoRotate: true,
          cameraControls: true,
          disableZoom: true,
          loading: Loading.lazy,
          backgroundColor: TrimGoTheme.obsidian,
        ),
      ),
    );
  }
}
