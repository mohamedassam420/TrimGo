import 'dart:convert';
import 'package:http/http.dart' as http;

/// Connects Flutter Customer App to TrimGo backend / Supabase Edge Functions.
/// Never sends or stores raw card numbers, CVV, PIN, or expiry fields.
class TrimGoApiClient {
  final String baseUrl;
  String? _token;

  TrimGoApiClient({required this.baseUrl});

  void setToken(String? token) => _token = token;

  Map<String, String> get _headers => {
        'Content-Type': 'application/json',
        if (_token != null && _token!.isNotEmpty) 'Authorization': 'Bearer $_token',
      };

  Future<Map<String, dynamic>> sendOtp(String phone) async => _post('/api/auth/otp/send', {'phone': phone});

  Future<Map<String, dynamic>> verifyOtp(String phone, String otp) async {
    final res = await _post('/api/auth/otp/verify', {'phone': phone, 'otp': otp, 'role': 'customer'});
    _token = res['token'] as String?;
    return res;
  }

  Future<Map<String, dynamic>> bootstrap() => _get('/api/bootstrap');

  Future<Map<String, dynamic>> getBarberSlots(String barberId, String dateId, int durationMins) =>
      _get('/api/barbers/$barberId/slots?date=$dateId&durationMins=$durationMins');

  /// Server computes full price and locks travel buffer (±15 min) via GiST exclusion.
  Future<Map<String, dynamic>> createBooking({
    required String itemId,
    required String barberId,
    required String addressId,
    required String dateId,
    required String slot,
    required String paymentMethod,
    required bool priceConfirmedByCustomer,
  }) =>
      _post('/api/bookings', {
        'itemId': itemId,
        'barberId': barberId,
        'addressId': addressId,
        'dateId': dateId,
        'slot': slot,
        'paymentMethod': paymentMethod,
        'priceConfirmedByCustomer': priceConfirmedByCustomer,
      });

  Future<Map<String, dynamic>> verifyRazorpayPayment({
    required String orderId,
    required String paymentId,
    required String signature,
  }) =>
      _post('/api/payments/razorpay/verify', {
        'razorpayOrderId': orderId,
        'razorpayPaymentId': paymentId,
        'razorpaySignature': signature,
      });

  Future<Map<String, dynamic>> cancelBooking(String id, String reason) =>
      _post('/api/bookings/$id/cancel', {'reason': reason});

  Future<Map<String, dynamic>> rescheduleBooking(String id, String dateId, String slot) =>
      _post('/api/bookings/$id/reschedule', {'dateId': dateId, 'slot': slot});

  Future<Map<String, dynamic>> getReceipt(String id) => _get('/api/bookings/$id/receipt');

  Future<Map<String, dynamic>> setFacePhotoConsent(bool granted) =>
      _post('/api/consents', {'consentType': 'face_photo_analysis', 'granted': granted, 'policyVersion': '2026-v1'});

  Future<Map<String, dynamic>> askAiConcierge(String message, {bool photoAttached = false}) =>
      _post('/api/ai/chat', {'message': message, 'photoAttached': photoAttached});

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
}
