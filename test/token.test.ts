import { describe, expect, test } from 'vitest';
import { signToken, tenantFromAuthorization, verifyToken } from '../src/token.js';
import { ALFA } from './helpers.js';

const secret = process.env.TOKEN_SECRET ?? '';

describe('token de demonstração', () => {
  test('assina e verifica', () => {
    const token = signToken(ALFA.id, secret);
    expect(verifyToken(token, secret)?.tid).toBe(ALFA.id);
  });

  test('rejeita outro segredo', () => {
    const token = signToken(ALFA.id, secret);
    expect(verifyToken(token, `${secret}-outro`)).toBeNull();
  });

  test('rejeita payload alterado com a assinatura antiga', () => {
    const [, signature] = signToken(ALFA.id, secret).split('.');
    const forged = Buffer.from(JSON.stringify({ tid: ALFA.id, exp: 4_102_444_800 })).toString('base64url');
    expect(verifyToken(`${forged}.${signature ?? ''}`, secret)).toBeNull();
  });

  test('rejeita token expirado', () => {
    const token = signToken(ALFA.id, secret, 60, Date.now() - 120_000);
    expect(verifyToken(token, secret)).toBeNull();
  });

  test('rejeita formatos inválidos', () => {
    for (const value of ['', 'abc', 'a.b.c', '.', 'x.y']) {
      expect(verifyToken(value, secret)).toBeNull();
    }
  });

  test('lê apenas o esquema Bearer', () => {
    const token = signToken(ALFA.id, secret);
    expect(tenantFromAuthorization(`Bearer ${token}`, secret)).toBe(ALFA.id);
    expect(tenantFromAuthorization(token, secret)).toBeNull();
    expect(tenantFromAuthorization(`Basic ${token}`, secret)).toBeNull();
    expect(tenantFromAuthorization(undefined, secret)).toBeNull();
  });
});
