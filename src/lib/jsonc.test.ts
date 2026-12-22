import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJsonc } from './jsonc';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

test('parseJsonc supports full-line, inline, and block comments plus trailing commas', () => {
  const input = `{
    // full-line comment
    "name": "nova-hosting-stg", // inline comment
    /* block
       comment */
    "urls": [
      "https://a.example/path",
      "http://b.example//double-slash",
    ],
    "nested": { "a": 1, },
  }`;

  const parsed = parseJsonc(input) as any;
  assert.equal(parsed.name, 'nova-hosting');
  assert.equal(parsed.env.staging.name, 'nstg');
  assert.deepEqual(parsed.urls, [
    'https://a.example/path',
    'http://b.example//double-slash',
  ]);
  assert.deepEqual(parsed.nested, { a: 1 });
});

test('parseJsonc keeps comment markers and commas inside strings intact', () => {
  const parsed = parseJsonc('{"a":"value // not a comment /* x */","b":"comma, }"}') as any;
  assert.equal(parsed.a, 'value // not a comment /* x */');
  assert.equal(parsed.b, 'comma, }');
});

test('parseJsonc preserves escaped quotes inside strings', () => {
  const parsed = parseJsonc('{"quote":"a \\" // b"}') as any;
  assert.equal(parsed.quote, 'a " // b');
});

test('parseJsonc rejects malformed JSONC instead of silently ignoring it', () => {
  assert.throws(() => parseJsonc('{"a": 1, "b": }'), /Invalid JSONC/);
  assert.throws(() => parseJsonc('{"a": 1'), /Invalid JSONC/);
  assert.throws(() => parseJsonc('{"a": 1} trailing'), /Invalid JSONC/);
});

test('parseJsonc parses the repository wrangler.jsonc without modifying it', () => {
  const configPath = path.join(repoRoot, 'wrangler.jsonc');
  const before = fs.readFileSync(configPath, 'utf8');
  const parsed = parseJsonc(before) as any;
  const after = fs.readFileSync(configPath, 'utf8');

  assert.equal(parsed.name, 'nova-hosting');
  assert.equal(parsed.env.staging.name, 'nstg');
  assert.equal(before, after, 'parsing must not rewrite wrangler.jsonc');
});
