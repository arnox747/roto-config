import { test } from 'node:test';
import assert from 'node:assert/strict';
import { util } from '../backend/util.mjs';

test('toHexOctet renders 2-digit uppercase without 0x', () => {
    assert.equal(util.toHexOctet(0x5A), '5A');
    assert.equal(util.toHexOctet(0x05), '05');
});

test('toHexString renders uppercase byte string', () => {
    assert.equal(util.toHexString(new Uint8Array([0x5A, 0x01, 0x00])), '5A0100');
});

test('toNullPaddedAndTerminatedString pads with NUL to exactly len', () => {
    assert.deepEqual([...util.toNullPaddedAndTerminatedString('AB', 4)], [0x41, 0x42, 0x00, 0x00]);
});

test('pad/unpad round-trips a short string at protocol width 13', () => {
    assert.equal(util.fromNullPaddedAndTerminatedString(util.toNullPaddedAndTerminatedString('hi', 13), 13), 'hi');
});

test('pad/unpad round-trips multi-byte UTF-8', () => {
    assert.equal(util.fromNullPaddedAndTerminatedString(util.toNullPaddedAndTerminatedString('éé', 13), 13), 'éé');
});

test('overlong input truncates to len-1 chars plus NUL', () => {
    const bytes = util.toNullPaddedAndTerminatedString('ABCDE', 4);
    assert.equal(bytes.length, 4);
    assert.deepEqual([...bytes], [0x41, 0x42, 0x43, 0x00]);
    assert.equal(util.fromNullPaddedAndTerminatedString(bytes, 4), 'ABC');
});

test('toDataDebugString shows hex and ascii mirror', () => {
    const s = util.toDataDebugString(Buffer.from([0x5A, 0x41]));
    assert.match(s, /5A/);
    assert.match(s, /A/);
});

test('isWindows is a boolean matching the platform', () => {
    assert.equal(typeof util.isWindows(), 'boolean');
    assert.equal(util.isWindows(), process.platform === 'win32');
});
