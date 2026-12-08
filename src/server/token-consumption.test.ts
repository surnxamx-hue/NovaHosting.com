import test from 'node:test';
import assert from 'node:assert/strict';
import { createTokenConsumeMarker } from './token-consumption';

test('token consumption markers are valid ISO timestamps for PostgreSQL and text databases', () => {
  const marker = createTokenConsumeMarker();
  assert.match(marker, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(new Date(marker).toISOString(), marker);
  assert.equal(marker.includes('#'), false);
});
