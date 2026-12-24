import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { connectDevice } from '../backend/device.mjs';
import { protocol } from '../backend/protocol.mjs';

class MockPort extends EventEmitter {
    constructor() {
        super();
        this.isOpen = false;
        this.written = [];
    }

    open() {
        this.isOpen = true;
        queueMicrotask(() => this.emit('open'));
        return Promise.resolve();
    }

    write(buf, cb) {
        this.written.push(Buffer.from(buf));
        cb?.(null);
        return Promise.resolve(buf.length);
    }

    close() {
        this.isOpen = false;
        queueMicrotask(() => this.emit('close', { error: null }));
        return Promise.resolve();
    }

    feed(...chunks) {
        for (const c of chunks) this.emit('data', Buffer.from(c));
    }
}

function makeEvents() {
    return {
        modeChanged: [], midiSetupChanged: [], midiControlLearned: [],
        disconnected: 0,
        onModeChanged: function (m, i) { this.modeChanged.push([m, i]); },
        onMidiSetupChanged: function (i) { this.midiSetupChanged.push(i); },
        onMidiControlLearned: function (s, t, i) { this.midiControlLearned.push([s, t, i]); },
        onDisconnected: function () { this.disconnected++; },
    };
}

async function connect() {
    const port = new MockPort();
    const events = makeEvents();
    const device = await connectDevice({ id: 'mock', createPort: () => port, events });
    return { port, events, device };
}

function okResponse(data) {
    return [0xA5, 0x00, ...data];
}

// Device-initiated command frame: 0x5A cmd sub len16be data
function cmdFrame(cmd, sub, data) {
    return [0x5A, cmd, sub, (data.length >> 8) & 0xFF, data.length & 0xFF, ...data];
}

test('connectDevice resolves once the port is open', async () => {
    const { device, port } = await connect();
    assert.equal(device.isConnected(), true);
    assert.equal(port.isOpen, true);
});

test('request sends the payload and resolves with decoded response data', async () => {
    const { port, device } = await connect();
    const b = protocol.getVersion();
    const p = device.request(b);
    await new Promise(r => setImmediate(r));
    assert.deepEqual([...port.written[0]], [...b.payload]);
    port.feed(okResponse([1, 2, 3, 0x33, 0x33, 0x62, 0x61, 0x39, 0x64, 0x62]));
    const version = await p;
    assert.deepEqual(version, { major: 1, minor: 2, patch: 3, commit: '33ba9db' });
});

test('error response 0xFD resolves via errorHandler, other codes reject', async () => {
    const { port, device } = await connect();
    const b = protocol.midiGetKnobConfig(0x05, 0x03);
    const p = device.request(b);
    await new Promise(r => setImmediate(r));
    port.feed([0xA5, 0xFD]);
    assert.deepEqual(await p, { type: 'MIDI', setupIndex: 0x05, controlIndex: 0x03, unconfigured: true });

    const p2 = device.request(b);
    await new Promise(r => setImmediate(r));
    port.feed([0xA5, 0x07]);
    await assert.rejects(p2, (e) => e === 0x07);
});

test('request without a handler resolves with raw data', async () => {
    const { port, device } = await connect();
    const p = device.request({ payload: new Uint8Array([0x5A, 0x01, 0x01, 0, 0]), expectBytes: 2 });
    await new Promise(r => setImmediate(r));
    port.feed(okResponse([9, 8]));
    assert.deepEqual([...await p], [9, 8]);
});

test('requests queue FIFO when one is already in flight', async () => {
    const { port, device } = await connect();
    const a = protocol.getVersion();
    const b = protocol.getVersion();
    const pa = device.request(a);
    const pb = device.request(b);
    await new Promise(r => setImmediate(r));
    assert.equal(port.written.length, 1); // only the first request is written
    port.feed(okResponse([1, 0, 0, 0x61, 0x61, 0x61, 0x61, 0x61, 0x61, 0x61]));
    await pa;
    await new Promise(r => setImmediate(r));
    assert.equal(port.written.length, 2); // the second is written after the first resolves
    port.feed(okResponse([2, 0, 0, 0x62, 0x62, 0x62, 0x62, 0x62, 0x62, 0x62]));
    assert.equal((await pb).major, 2);
});

test('continuation handlers drive multi-message transactions from one request', async () => {
    const { port, device } = await connect();
    // midiSetSetupName is a START / NAME / END chain: one request() call.
    const p = device.request(protocol.midiSetSetupName(2, 'AB'));
    await new Promise(r => setImmediate(r));
    assert.deepEqual([...port.written[0]], [0x5A, 0x01, 0x04, 0x00, 0x00]); // START
    port.feed(okResponse([]));
    await new Promise(r => setImmediate(r));
    assert.deepEqual([...port.written[1]].slice(0, 5), [0x5A, 0x02, 0x04, 0x00, 0x0E]); // NAME
    port.feed(okResponse([]));
    await new Promise(r => setImmediate(r));
    assert.deepEqual([...port.written[2]], [0x5A, 0x01, 0x05, 0x00, 0x00]); // END
    port.feed(okResponse([]));
    await p;
});

test('garbage bytes before the response marker are skipped', async () => {
    const { port, device } = await connect();
    const p = device.request({ payload: new Uint8Array([0x5A, 0x01, 0x01, 0, 0]), expectBytes: 2 });
    await new Promise(r => setImmediate(r));
    port.feed([0xFF, 0x00]); // junk
    port.feed(okResponse([7, 8]));
    assert.deepEqual([...await p], [7, 8]);
});

test('split frames are reassembled across data events', async () => {
    const { port, device } = await connect();
    const p = device.request({ payload: new Uint8Array([0x5A, 0x01, 0x01, 0, 0]), expectBytes: 3 });
    await new Promise(r => setImmediate(r));
    port.feed([0xA5]);
    port.feed([0x00, 1]);
    port.feed([2, 3]);
    assert.deepEqual([...await p], [1, 2, 3]);
});

test('two responses in one chunk are routed to their queued requests', async () => {
    const { port, device } = await connect();
    const pa = device.request({ payload: new Uint8Array([0x5A, 0x01, 0x01, 0, 0]), expectBytes: 2 });
    const pb = device.request({ payload: new Uint8Array([0x5A, 0x01, 0x01, 0, 0]), expectBytes: 2 });
    await new Promise(r => setImmediate(r));
    port.feed([...okResponse([1, 1]), ...okResponse([2, 2])]);
    assert.deepEqual([...await pa], [1, 1]);
    assert.deepEqual([...await pb], [2, 2]);
});

test('unsolicited device-initiated command frames fire events', async () => {
    const { port, events } = await connect();
    port.feed(cmdFrame(0x01, 0x03, [0x02, 0x04]));    // GENERAL / SET_ATARI_MODE: MIX, firstVisible 4
    assert.deepEqual(events.modeChanged, [['MIX', 4]]);

    port.feed(cmdFrame(0x02, 0x03, [0x05]));           // MIDI / SET_SETUP: setup 5
    assert.deepEqual(events.midiSetupChanged, [5]);

    port.feed(cmdFrame(0x02, 0x0B, [0x05, 0x00, 0x02])); // MIDI / CONTROL_LEARNED: si=5 type=0 ci=2
    assert.deepEqual(events.midiControlLearned, [[5, 0, 2]]);
});

test('request times out when no response arrives', async () => {
    const { device } = await connect();
    await assert.rejects(
        device.request({ payload: new Uint8Array([0x5A, 0x01, 0x01, 0, 0]), expectBytes: 2 }, 150),
        /timed out/);
});

test('getVersion retries once when the device holds the first response', async () => {
    // The device can hold the version response until the next transmission;
    // the first query times out and a same-command re-send flushes the held
    // frame, which must decode correctly against the retry.
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
        const { port, device } = await connect();
        const pending = device.getVersion();
        await new Promise(r => setImmediate(r));
        assert.equal(port.written.length, 1, 'the first version request is sent');

        // Fire the response timeout; the retry is then queued and written.
        mock.timers.tick(10000);
        await new Promise(r => setImmediate(r));
        assert.equal(port.written.length, 2, 'a same-command retry is sent after the timeout');
        assert.deepEqual([...port.written[1]], [...port.written[0]], 'the retry re-sends the identical request');

        // The retry's transmission flushes the held response frame.
        port.feed(okResponse([4, 1, 0, ...Buffer.from('33ba9db', 'utf8')]));
        const version = await pending;
        assert.deepEqual(version, { major: 4, minor: 1, patch: 0, commit: '33ba9db' });
    } finally {
        mock.timers.reset();
    }
});

test('getVersion gives up after a second failed attempt', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
        const { port, device } = await connect();
        const pending = device.getVersion();
        await new Promise(r => setImmediate(r));
        mock.timers.tick(10000);          // first attempt times out -> retry sent
        await new Promise(r => setImmediate(r));
        assert.equal(port.written.length, 2);
        mock.timers.tick(10000);          // retry times out -> propagate the failure
        await assert.rejects(pending, /timed out/);
        assert.equal(port.written.length, 2, 'no third attempt');
    } finally {
        mock.timers.reset();
    }
});

test('close() closes the port, fires onDisconnected, and rejects pending requests', async () => {
    const { port, events, device } = await connect();
    const p = device.request({ payload: new Uint8Array([0x5A, 0x01, 0x01, 0, 0]), expectBytes: 2 });
    p.catch(() => {}); // keep the rejection tracked while we assert on side effects
    device.close();
    await new Promise(r => setImmediate(r));
    assert.equal(port.isOpen, false);
    assert.equal(device.isConnected(), false);
    assert.equal(events.disconnected, 1);
    await assert.rejects(p, /disconnected/);
    await assert.rejects(device.request({ payload: new Uint8Array([0x5A, 0x01, 0x01, 0, 0]) }));
});
