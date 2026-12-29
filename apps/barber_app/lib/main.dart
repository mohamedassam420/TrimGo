import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const TrimGoBarberApp());
}

class TrimGoBarberApp extends StatelessWidget {
  const TrimGoBarberApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'TrimGo Barber Partner',
      debugShowCheckedModeBanner: false,
      theme: ThemeData.dark(useMaterial3: true).copyWith(
        scaffoldBackgroundColor: const Color(0xFF0D0D0F),
        colorScheme: const ColorScheme.dark(
          primary: Color(0xFFD4A747),
          onPrimary: Color(0xFF0D0D0F),
          surface: Color(0xFF1A1D24),
        ),
        textTheme: GoogleFonts.interTextTheme(ThemeData.dark().textTheme),
      ),
      home: const BarberDashboardScreen(),
    );
  }
}

class BarberDashboardScreen extends StatefulWidget {
  const BarberDashboardScreen({super.key});

  @override
  State<BarberDashboardScreen> createState() => _BarberDashboardScreenState();
}

class _BarberDashboardScreenState extends State<BarberDashboardScreen> {
  final bool isVerifiedApproved = false; // Server-enforced: cannot go online until admin approves KYC
  bool isOnline = false;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('TrimGo Partner'),
        backgroundColor: const Color(0xFF1A1D24),
        actions: [
          Row(
            children: [
              Text(isOnline ? 'ONLINE' : 'OFFLINE', style: const TextStyle(fontSize: 12)),
              Switch(
                value: isOnline,
                activeColor: const Color(0xFF2E9E5B),
                onChanged: isVerifiedApproved ? (v) => setState(() => isOnline = v) : null,
              ),
            ],
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          if (!isVerifiedApproved)
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: const Color(0xFF2A2210),
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: const Color(0xFFD4A747)),
              ),
              child: const Text(
                'Verification Pending — Upload your encrypted ID document (AES-256-GCM) and accept the Hygiene Pledge. Admin approval is required before going online.',
                style: TextStyle(color: Color(0xFFEFC05D)),
              ),
            ),
          const SizedBox(height: 18),
          const ListTile(
            tileColor: Color(0xFF1A1D24),
            title: Text('Job Requests (Accept / Reject)'),
            subtitle: Text('Location sharing only activates during on_the_way / in_service.'),
          ),
          const SizedBox(height: 12),
          const ListTile(
            tileColor: Color(0xFF1A1D24),
            title: Text('Earnings & Payout Ledger'),
            subtitle: Text('Auto 80% barber payout / 20% platform commission logged on completion.'),
          ),
        ],
      ),
    );
  }
}
