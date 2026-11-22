import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeUf2File } from '../backend/uf2.mjs';

const MAGIC0 = 0x0A324655;
const MAGIC1 = 0x9E5D5157;
const MAGIC2 = 0x0AB16F30;

function u32le(n) {
    return [n & 0xFF, (n >> 8) & 0xFF, (n >> 16) & 0xFF, (n >>> 24) & 0xFF];
}

// Build one 512-byte UF2 block.
function uf2Block({ addr, payload, blockNumber, totalBlocks, familyId = 0, magic0 = MAGIC0 }) {
    const chunk = new Uint8Array(512);
    chunk.set(u32le(magic0), 0);
    chunk.set(u32le(MAGIC1), 4);
    // flags: family id present
    chunk.set(u32le(0x2000), 8);
    chunk.set(u32le(addr), 12);
    chunk.set(u32le(payload.length), 16);
    chunk.set(u32le(blockNumber), 20);
    chunk.set(u32le(totalBlocks), 24);
    chunk.set(u32le(familyId), 28);
    chunk.set(payload, 32);
    chunk.set(u32le(MAGIC2), 508);
    return chunk;
}

function uf2File(...blocks) {
    const out = new Uint8Array(blocks.length * 512);
    blocks.forEach((b, i) => out.set(b, i * 512));
    return out;
}

test('makeUf2File parses a two-block file', () => {
    const payload0 = new Uint8Array(8).fill(0xAA);
    const payload1 = new Uint8Array(4).fill(0x55);
    const file = uf2File(
        uf2Block({ addr: 0x10000000, payload: payload0, blockNumber: 0, totalBlocks: 2 }),
        uf2Block({ addr: 0x10000008, payload: payload1, blockNumber: 1, totalBlocks: 2 }),
    );
    const uf2 = makeUf2File(file);
    assert.equal(uf2.firmwareStart(), 0x10000000);
    assert.equal(uf2.firmwareSize(), 12);
    assert.equal(uf2.chunks.length, 2);
    assert.deepEqual([...uf2.chunks[0].payload], [...payload0]);
    assert.equal(uf2.chunks[1].loadAddress, 0x10000008);
});

test('makeUf2File rejects a bad first magic', () => {
    const file = uf2File(uf2Block({ addr: 0x10000000, payload: new Uint8Array(4), blockNumber: 0, totalBlocks: 1, magic0: 0xDEADBEEF }));
    assert.throws(() => makeUf2File(file), /magic|chunk/i);
});

test('makeUf2File rejects out-of-order block numbers', () => {
    const file = uf2File(
        uf2Block({ addr: 0x10000000, payload: new Uint8Array(4), blockNumber: 1, totalBlocks: 2 }),
        uf2Block({ addr: 0x10000008, payload: new Uint8Array(4), blockNumber: 0, totalBlocks: 2 }),
    );
    assert.throws(() => makeUf2File(file), /block/i);
});

test('makeUf2File rejects a truncated file', () => {
    const file = uf2File(uf2Block({ addr: 0x10000000, payload: new Uint8Array(4), blockNumber: 0, totalBlocks: 3 }));
    assert.throws(() => makeUf2File(file), /truncat/i);
});

test('makeUf2File rejects an empty file', () => {
    assert.throws(() => makeUf2File(new Uint8Array(0)), /no chunks|empty/i);
});

test('the bundled firmware parses: 1996 blocks starting at 0x10000000', () => {
    const data = readFileSync(new URL('../firmware/roto_control_rp2040_v3.2.0_dcf8018.uf2', import.meta.url));
    const uf2 = makeUf2File(new Uint8Array(data));
    assert.equal(uf2.chunks.length, 1996);
    assert.equal(uf2.firmwareStart(), 0x10000000);
    assert.ok(uf2.firmwareSize() > 0);
});
