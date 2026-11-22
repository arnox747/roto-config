import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Rp2040USBDevice } from '../backend/picoboot.mjs';
import { makeUf2File } from '../backend/uf2.mjs';

const MAGIC0 = 0x0A324655;
const MAGIC1 = 0x9E5D5157;
const MAGIC2 = 0x0AB16F30;

function u32le(n) {
    return [n & 0xFF, (n >> 8) & 0xFF, (n >> 16) & 0xFF, (n >>> 24) & 0xFF];
}

function uf2Block({ addr, payload, blockNumber, totalBlocks }) {
    const chunk = new Uint8Array(512);
    chunk.set(u32le(MAGIC0), 0);
    chunk.set(u32le(MAGIC1), 4);
    chunk.set(u32le(0x2000), 8);
    chunk.set(u32le(addr), 12);
    chunk.set(u32le(payload.length), 16);
    chunk.set(u32le(blockNumber), 20);
    chunk.set(u32le(totalBlocks), 24);
    chunk.set(u32le(0), 28);
    chunk.set(payload, 32);
    chunk.set(u32le(MAGIC2), 508);
    return chunk;
}

// Mock of a `usb` device in pico-boot mode, recording every call.
function makeMockDevice() {
    const calls = [];
    const readbacks = new Map(); // transferIn length -> data to return

    const device = {
        configuration: null,
        interfaces: [
            {
                interfaceNumber: 0,
                claimed: false,
                descriptor: { bInterfaceClass: 0xFF, bInterfaceSubClass: 0, bInterfaceProtocol: 0 },
                alternate: {
                    endpoints: [
                        { direction: 'out', type: 'bulk', endpointNumber: 1 },
                        { direction: 'in', type: 'bulk', endpointNumber: 2 },
                    ],
                },
            },
        ],
        open: async () => {
            calls.push(['open']);
        },
        selectConfiguration: async (n) => {
            calls.push(['selectConfiguration', n]);
            device.configuration = { interfaces: device.interfaces };
        },
        claimInterface: async (n) => { calls.push(['claimInterface', n]); device.interfaces[n].claimed = true; },
        transferOut: async (ep, data) => {
            calls.push(['transferOut', ep, new Uint8Array(data)]);
            return { status: 'ok' };
        },
        transferIn: async (ep, len) => {
            calls.push(['transferIn', ep, len]);
            if (len === 0) return { status: 'ok', data: new Uint8Array(0) };
            const data = readbacks.get(len) ?? new Uint8Array(len);
            return { status: 'ok', data };
        },
        controlTransferIn: async (setup, len) => {
            calls.push(['controlTransferIn', { ...setup }]);
            return { status: 'ok', data: new Uint8Array(16) };
        },
        controlTransferOut: async (setup, data) => {
            calls.push(['controlTransferOut', { ...setup }, new Uint8Array(data ?? [])]);
            return { status: 'ok' };
        },
        clearHalt: async (dir, ep) => { calls.push(['clearHalt', dir, ep]); return { status: 'ok' }; },
    };

    return { device, calls, readbacks };
}

function cmdBytes(calls) {
    // Return the 32-byte command packets in order.
    return calls.filter((c) => c[0] === 'transferOut' && c[2].length === 32).map((c) => c[2]);
}

test('open() selects configuration 1 and claims the vendor interface', async () => {
    const { device, calls } = makeMockDevice();
    const dev = new Rp2040USBDevice(device);
    await dev.open();
    assert.deepEqual(calls.slice(0, 3), [
        ['open'],
        ['selectConfiguration', 1],
        ['claimInterface', 0],
    ]);
});

test('writeReq sends a 32-byte picoboot command plus the data packet', async () => {
    const { device, calls } = makeMockDevice();
    const dev = new Rp2040USBDevice(device);
    await dev.open();
    const data = new Uint8Array([1, 2, 3, 4]);
    await dev.writeReq(0x10000000, data);

    const cmds = cmdBytes(calls);
    const write = cmds.at(-1);
    // magic, token, cmd id 0x05, size 0x08, reserved, xfer len, args
    assert.deepEqual([...write.subarray(0, 4)], [0x0B, 0xD1, 0x1F, 0x43]);
    assert.deepEqual([...write.subarray(4, 8)], u32le(0x10000000)); // token = address
    assert.equal(write[8], 0x05);
    assert.equal(write[9], 0x08);
    assert.deepEqual([...write.subarray(12, 16)], u32le(4));        // transfer length
    assert.deepEqual([...write.subarray(16, 24)], [...u32le(0x10000000), ...u32le(4)]);
    // the raw data is sent as its own bulk OUT
    assert.deepEqual([...calls.at(-2)[2]], [1, 2, 3, 4]);
    assert.equal(write.length, 32);
});

test('eraseReq aligns the command to 4kB sectors', async () => {
    const { device, calls } = makeMockDevice();
    const dev = new Rp2040USBDevice(device);
    await dev.open();
    await dev.eraseReq(0x10000000, 8192);
    const write = cmdBytes(calls).at(-1);
    assert.equal(write[8], 0x03);
    assert.deepEqual([...write.subarray(4, 8)], u32le(0x10000000)); // token
    assert.deepEqual([...write.subarray(16, 24)], [...u32le(0x10000000), ...u32le(8192)]);
});

test('eraseReq rejects unaligned addresses or sizes', async () => {
    const { device } = makeMockDevice();
    const dev = new Rp2040USBDevice(device);
    await dev.open();
    assert.throws(() => dev.eraseReq(0x10001234, 4096), /align/i);
    assert.throws(() => dev.eraseReq(0x10000000, 5000), /multiple/i);
});

test('firmwareInstall runs reset, exclusive, exit-xip, erase, write, readback, enter-xip, reboot', async () => {
    const { device, calls, readbacks } = makeMockDevice();
    const payload0 = new Uint8Array(4).fill(0xAA);
    const payload1 = new Uint8Array(6).fill(0x55);
    readbacks.set(4, payload0);
    readbacks.set(6, payload1);

    const blocks = [
        uf2Block({ addr: 0x10000000, payload: payload0, blockNumber: 0, totalBlocks: 2 }),
        uf2Block({ addr: 0x10000004, payload: payload1, blockNumber: 1, totalBlocks: 2 }),
    ];
    const file = new Uint8Array(1024);
    blocks.forEach((b, i) => file.set(b, i * 512));
    const uf2 = makeUf2File(file);

    const dev = new Rp2040USBDevice(device);
    await dev.open();

    const progress = [];
    let error;
    await dev.firmwareInstall(uf2, (p) => progress.push(p), (e) => { error = e; });

    assert.equal(error, undefined);
    assert.equal(progress.at(-1), 1.0);
    assert.ok(progress.every((p, i) => i === 0 || p >= progress[i - 1]));

    const firstCtl = calls.find((c) => c[0] === 'controlTransferOut');
    assert.equal(firstCtl[1].request, 0x41); // interface reset via vendor control out

    const cmdIds = cmdBytes(calls).map((c) => c[8]);
    // exclusive, exit-xip, erase, write all, readback all, enter-xip, reboot
    assert.deepEqual(cmdIds, [0x01, 0x06, 0x03, 0x05, 0x05, 0x84, 0x84, 0x06, 0x02]);
    // erase covers the whole image: 0x10000000 + 4kB sector
    const erase = cmdBytes(calls)[2];
    assert.deepEqual([...erase.subarray(16, 24)], [...u32le(0x10000000), ...u32le(4096)]);
});

test('firmwareInstall reports a flash mismatch via the error callback', async () => {
    const { device, readbacks } = makeMockDevice();
    const payload = new Uint8Array(4).fill(0xAA);
    readbacks.set(4, new Uint8Array([0x00, 0x00, 0x00, 0x00])); // wrong data

    const block = uf2Block({ addr: 0x10000000, payload, blockNumber: 0, totalBlocks: 1 });
    const file = new Uint8Array(512);
    file.set(block, 0);
    const uf2 = makeUf2File(file);

    const dev = new Rp2040USBDevice(device);
    await dev.open();

    let error;
    await assert.rejects(
        dev.firmwareInstall(uf2, () => {}, (e) => { error = e; }),
        /mismatch/i);
    assert.match(String(error), /mismatch/i);
});
