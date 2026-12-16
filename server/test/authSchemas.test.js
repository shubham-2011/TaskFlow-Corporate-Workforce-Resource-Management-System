import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { registerSchema } from '../src/schemas/authSchemas.js';

describe('registration password validation', () => {
  const details = {
    name: 'Test User',
    email: 'test@example.com',
  };

  it('accepts a six-character password', () => {
    assert.equal(
      registerSchema.safeParse({ ...details, password: '123456' }).success,
      true,
    );
  });

  it('rejects passwords shorter than six characters', () => {
    assert.equal(
      registerSchema.safeParse({ ...details, password: '12345' }).success,
      false,
    );
  });
});
