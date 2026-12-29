import 'dart:convert';
import 'package:http/http.dart' as http;

/// Connects Flutter Barber App to TrimGo backend.
/// ID verification documents are AES-256-GCM encrypted server-side before storage.
class BarberApiClient {
  final String baseUrl;
  String? _token;

  BarberApiClient({required this.baseUrl});

  void setToken(String? token) => _token = token;

  Map<String, String> get _headers => {
        'Content-Type': 'application/json',
        if (_token != null && _token!.isNotEmpty) 'Authorization': 'Bearer $_token',
      };

  Future<Map<String, dynamic>> sendOtp(String phone) => _post('/api/auth/otp/send', {'phone': phone});

  Future<Map<String, dynamic>> verifyOtp(String phone, String otp) async {
    final res = await _post('/api/auth/otp/verify', {'phone': phone, 'otp': otp, 'role': 'barber'});
    _token = res['token'] as String?;
    return res;
  }

  Future<Map<String, dynamic>> uploadEncryptedDocument({
    required String displayName,
    required String docType,
    required String mimeType,
    required String contentBase64,
    required String docNumberLast4,
    required bool acceptHygienePledge,
  }) =>
      _post('/api/barber/documents', {
        'displayName': displayName,
        'docType': docType,
        'mimeType': mimeType,
        'contentBase64': contentBase64,
        'docNumberLast4': docNumberLast4,
        'acceptHygienePledge': acceptHygienePledge,
      });

  Future<Map<String, dynamic>> setOnline(bool isOnline) =>
      _patch('/api/barber/online', {'isOnline': isOnline});

  Future<Map<String, dynamic>> listBookings() => _get('/api/bookings');

  Future<Map<String, dynamic>> updateJobStatus(String bookingId, String status) =>
      _patch('/api/bookings/$bookingId/status', {'status': status});

  Future<Map<String, dynamic>> pushLiveLocation(String bookingId, double lat, double lng, double heading) =>
      _post('/api/bookings/$bookingId/location', {'lat': lat, 'lng': lng, 'heading': heading});

  Future<Map<String, dynamic>> getEarnings() => _get('/api/barber/earnings');

  Future<Map<String, dynamic>> _get(String path) async {
    final res = await http.get(Uri.parse('$baseUrl$path'), headers: _headers);
    final data = jsonDecode(res.body) as Map<String, dynamic>;
    if (res.statusCode >= 400) throw Exception(data['error'] ?? 'Request failed');
    return data;
  }

  Future<Map<String, dynamic>> _post(String path, Map<String, dynamic> body) async {
    final res = await http.post(Uri.parse('$baseUrl$path'), headers: _headers, body: jsonEncode(body));
    final data = jsonDecode(res.body) as Map<String, dynamic>;
    if (res.statusCode >= 400) throw Exception(data['error'] ?? 'Request failed');
    return data;
  }

  Future<Map<String, dynamic>> _patch(String path, Map<String, dynamic> body) async {
    final res = await http.patch(Uri.parse('$baseUrl$path'), headers: _headers, body: jsonEncode(body));
    final data = jsonDecode(res.body) as Map<String, dynamic>;
    if (res.statusCode >= 400) throw Exception(data['error'] ?? 'Request failed');
    return data;
  }
}
