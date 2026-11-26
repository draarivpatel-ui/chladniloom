import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sha256Hex } from '../src/sha256.js';
import { canonicalJson, provenanceStamp } from '../src/exporters.js';

test('sha256 empty string matches FIPS vector', () => {
  assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

test('sha256 "abc" matches FIPS vector', () => {
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('sha256 long message matches FIPS vector', () => {
  const msg = 'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq';
  assert.equal(sha256Hex(msg), '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
});

test('sha256 handles UTF-8 input', () => {
  assert.match(sha256Hex('ChladniLoom plate 3,5 brass'), /^[0-9a-f]{64}$/);
});

test('sha256 is deterministic', () => {
  assert.equal(sha256Hex('loom'), sha256Hex('loom'));
});

test('sha256 avalanches on one-bit change', () => {
  assert.notEqual(sha256Hex('loom1'), sha256Hex('loom2'));
});

test('canonicalJson sorts object keys', () => {
  assert.equal(canonicalJson({ b: 1, a: 2 }), canonicalJson({ a: 2, b: 1 }));
});

test('canonicalJson sorts nested keys', () => {
  const a = { x: { q: 1, p: 2 }, y: 3 };
  const b = { y: 3, x: { p: 2, q: 1 } };
  assert.equal(canonicalJson(a), canonicalJson(b));
});

test('canonicalJson preserves array order', () => {
  assert.notEqual(canonicalJson([1, 2]), canonicalJson([2, 1]));
});

test('provenanceStamp is deterministic for same params', () => {
  const p1 = provenanceStamp({ m: 3, n: 5, a: 1, b: 1 });
  const p2 = provenanceStamp({ n: 5, m: 3, b: 1, a: 1 });
  assert.equal(p1.sha256, p2.sha256);
});

test('provenanceStamp changes with params', () => {
  const p1 = provenanceStamp({ m: 3, n: 5 });
  const p2 = provenanceStamp({ m: 4, n: 5 });
  assert.notEqual(p1.sha256, p2.sha256);
});

test('canonicalJson omits undefined object fields and stays parseable', () => {
  const text = canonicalJson({ z: undefined, b: 1, a: [undefined, 2] });
  assert.equal(text, '{"a":[null,2],"b":1}');
  assert.deepEqual(JSON.parse(text), { a: [null, 2], b: 1 });
});
