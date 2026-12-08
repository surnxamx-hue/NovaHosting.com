import test from 'node:test';
import assert from 'node:assert/strict';
import { createTokenConsumeMarker } from './token-consumption';

test('token consumption markers are unique per request and retain an ISO timestamp prefix', () => {
  const markers = Array.from({ length: 100 }, () => createTokenConsumeMarker());
  assert.equal(new Set(markers).size, markers.length);
  for (const marker of markers) {
    assert.match(marker, /^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z#[0-9a-f-]{36}$/);
  }
});
