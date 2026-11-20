import 'package:flutter_test/flutter_test.dart';

void main() {
  test('compile error', () {
    this is intentionally invalid Dart;
  });
}
