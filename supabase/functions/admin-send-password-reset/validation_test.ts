import { getPasswordResetRedirect, isValidUuid } from './validation.ts';

function assertEquals<T>(actual: T, expected: T, message?: string): void {
  if (actual !== expected) {
    throw new Error(`${message ?? 'Assertion failed'}: expected ${expected}, got ${actual}`);
  }
}

Deno.test('isValidUuid acepta UUID y rechaza valores no UUID', () => {
  assertEquals(isValidUuid('11111111-2222-4333-8444-555555555555'), true);
  assertEquals(isValidUuid('not-a-uuid'), false);
  assertEquals(isValidUuid(null), false);
});

Deno.test('getPasswordResetRedirect requiere URL absoluta HTTP(S) con ruta exacta', () => {
  assertEquals(
    getPasswordResetRedirect('https://app.example/reset-password'),
    'https://app.example/reset-password',
  );
  assertEquals(getPasswordResetRedirect('/reset-password'), null);
  assertEquals(getPasswordResetRedirect('https://app.example/other'), null);
  assertEquals(getPasswordResetRedirect('ftp://app.example/reset-password'), null);
  assertEquals(getPasswordResetRedirect('https://user:pass@app.example/reset-password'), null);
});
