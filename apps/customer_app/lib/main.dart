import 'package:flutter/material.dart';
import 'theme/trimgo_theme.dart';
import 'widgets/hero_3d_showcase.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const TrimGoCustomerApp());
}

class TrimGoCustomerApp extends StatelessWidget {
  const TrimGoCustomerApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'TrimGo — Puducherry',
      debugShowCheckedModeBanner: false,
      theme: TrimGoTheme.dark(),
      routes: {
        '/': (_) => const SplashOnboardingScreen(),
        '/login': (_) => const CustomerLoginScreen(),
        '/home': (_) => const CustomerHomeScreen(),
      },
    );
  }
}

class SplashOnboardingScreen extends StatelessWidget {
  const SplashOnboardingScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('TrimGo · Puducherry', style: Theme.of(context).textTheme.titleLarge?.copyWith(color: TrimGoTheme.gold)),
              const SizedBox(height: 16),
              const Expanded(
                child: Hero3DShowcase(
                  glbAssetPath: 'assets/models/trimgo_clipper.glb',
                  fallbackImagePath: 'assets/images/real-clipper.jpg',
                ),
              ),
              const SizedBox(height: 24),
              Text('Premium Grooming.\nZero Wait.', style: Theme.of(context).textTheme.headlineMedium),
              const SizedBox(height: 8),
              const Text('Book ID-verified master barbers to your home or office with single-use hygiene kits.',
                  style: TextStyle(color: TrimGoTheme.muted)),
              const SizedBox(height: 20),
              ElevatedButton(onPressed: () => Navigator.pushNamed(context, '/login'), child: const Text('Get Started')),
            ],
          ),
        ),
      ),
    );
  }
}

class CustomerLoginScreen extends StatelessWidget {
  const CustomerLoginScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Sign In'), backgroundColor: Colors.transparent),
      body: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('Enter your +91 mobile number', style: Theme.of(context).textTheme.titleLarge),
            const SizedBox(height: 12),
            TextField(
              keyboardType: TextInputType.phone,
              maxLength: 10,
              decoration: InputDecoration(
                prefixText: '+91 ',
                filled: true,
                fillColor: TrimGoTheme.charcoal,
                border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
              ),
            ),
            const SizedBox(height: 12),
            ElevatedButton(onPressed: () => Navigator.pushReplacementNamed(context, '/home'), child: const Text('Send 6-Digit OTP')),
            const SizedBox(height: 12),
            OutlinedButton.icon(
              onPressed: () => Navigator.pushReplacementNamed(context, '/home'),
              icon: const Icon(Icons.account_circle_outlined, color: TrimGoTheme.gold),
              label: const Text('Continue with Google', style: TextStyle(color: TrimGoTheme.cream)),
            ),
          ],
        ),
      ),
    );
  }
}

class CustomerHomeScreen extends StatelessWidget {
  const CustomerHomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('White Town, Puducherry'),
        backgroundColor: TrimGoTheme.charcoal,
        actions: [
          IconButton(icon: const Icon(Icons.auto_awesome, color: TrimGoTheme.gold), onPressed: () {}),
          IconButton(icon: const Icon(Icons.notifications_outlined), onPressed: () {}),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: const [
          Text('Verified Barbers Online', style: TextStyle(color: TrimGoTheme.gold, fontWeight: FontWeight.w600)),
          SizedBox(height: 10),
          Card(
            color: TrimGoTheme.charcoal,
            child: ListTile(
              title: Text('Karthik Sundaram · 4.9 ★'),
              subtitle: Text('ID Verified · Fade & Scissor Specialist · ₹499'),
              trailing: Icon(Icons.arrow_forward_ios, size: 16, color: TrimGoTheme.gold),
            ),
          ),
        ],
      ),
      bottomNavigationBar: BottomNavigationBar(
        backgroundColor: TrimGoTheme.charcoal,
        selectedItemColor: TrimGoTheme.gold,
        unselectedItemColor: TrimGoTheme.muted,
        type: BottomNavigationBarType.fixed,
        items: const [
          BottomNavigationBarItem(icon: Icon(Icons.home), label: 'Home'),
          BottomNavigationBarItem(icon: Icon(Icons.calendar_month), label: 'Bookings'),
          BottomNavigationBarItem(icon: Icon(Icons.near_me), label: 'Track'),
          BottomNavigationBarItem(icon: Icon(Icons.person), label: 'Profile'),
        ],
      ),
    );
  }
}
