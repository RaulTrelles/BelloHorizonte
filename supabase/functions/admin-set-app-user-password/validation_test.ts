import { isValidPassword, isValidUuid } from './validation.ts';

function assertEquals<T>(actual: T, expected: T, message?: string): void {
  if (actual !== expected) {
    throw new Error(`${message ?? 'Assertion failed'}: expected ${expected}, got ${actual}`);
  }
}

Deno.test('isValidUuid accepts UUIDs and rejects non-UUID values', () => {
  assertEquals(isValidUuid('11111111-2222-4333-8444-555555555555'), true);
  assertEquals(isValidUuid('not-a-uuid'), false);
  assertEquals(isValidUuid(null), false);
});

Deno.test('isValidPassword requires at least eight characters', () => {
  assertEquals(isValidPassword('12345678'), true);
  assertEquals(isValidPassword('1234567'), false);
  assertEquals(isValidPassword(''), false);
  assertEquals(isValidPassword(null), false);
});
