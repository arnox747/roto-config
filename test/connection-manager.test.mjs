import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { init, getConnectedDevice, reset } from '../backend/connection-manager.mjs';
import { getFirmwareManifest } from '../backend/firmware-manager.mjs';

const GENERAL = 0x01;
const GET_FW_VERSION = 0x01;

// A serial port that answers the protocol's version request.
class FakeSerialPort extends EventEmitter {
    constructor({ path, baudRate } = {}) {
        super();
        this.path = path;
        this.baudRate = baudRate;
        this.isOpen = false;
        this.written = [];
    }

    async open() {
        this.isOpen = true;
        queueMicrotask(() => this.emit('open'));
    }

    write(buf, cb) {
        const b = Buffer.from(buf);
        this.written.push(b);
        cb?.(null);
        if (b.length < 5) return Promise.resolve(buf.length);
        const [cmd, sub] = [b[1], b[2]];
        if (cmd === GENERAL && sub === GET_FW_VERSION)
            this.emit('data', Buffer.from(testState.versionResponse));
        return Promise.resolve(buf.length);
    }

    close() {
        this.isOpen = false;
        queueMicrotask(() => this.emit('close', { error: null }));
    }
}

function versionBytes(major, minor, patch, commit) {
    const c = commit.padEnd(7, '\0').slice(0, 7);
    return [0xA5, 0x00, major, minor, patch, ...Buffer.from(c, 'utf8')];
}

function makeFakes() {
    const handlers = {};
    const openedPorts = [];
    const mismatches = [];
    const events = {
        connected: 0,
        disconnected: 0,
        onConnected() { this.connected++; },
        onDisconnected() { this.disconnected++; },
        onFirmwareVersionMismatch(version, manifest) { mismatches.push({ version, manifest }); },
    };
    return {
        usb: {
            on(evt, cb) { handlers[evt] = cb; },
            attach(dev) { return handlers.attach?.(dev); },
            detach(dev) { return handlers.detach?.(dev); },
        },
        ports: { list: async () => testState.currentPorts },
        PortClass: function (opts) {
            const p = new FakeSerialPort(opts);
            openedPorts.push(p);
            return p;
        },
        events,
        mismatches,
        handlers,
        openedPorts,
    };
}

const testState = {
    currentPorts: [
        { path: '/dev/roto-debug', vendorId: '2e8a', productId: 'f010', locationId: 'A' },
        { path: '/dev/roto-admin', vendorId: '2e8a', productId: 'f010', locationId: 'A' },
        { path: '/dev/other', vendorId: '0403', productId: '6001', locationId: 'B' },
    ],
    versionResponse: versionBytes(3, 2, 0, 'dcf8018'),
};

let fakes;

function usbDev(vid, pid) {
    return { deviceDescriptor: { idVendor: vid, idProduct: pid } };
}

async function waitFor(fn, ms = 10000) {
    const start = Date.now();
    while (!fn()) {
        if (Date.now() - start > ms) throw new Error('waitFor timeout');
        await new Promise((r) => setTimeout(r, 5));
    }
}

before(async () => {
    fakes = makeFakes();
    init(fakes);
    await waitFor(() => getConnectedDevice() !== null);
    reset();
});

test('two F010 ports with the same locationId yield one device on the first sorted path', async () => {
    const before = fakes.openedPorts.length;
    fakes.usb.attach(usbDev(0x2E8A, 0xF010));
    await waitFor(() => getConnectedDevice() !== null);

    const dev = getConnectedDevice();
    assert.equal(dev.id, 'A');
    const opened = fakes.openedPorts.slice(before);
    assert.equal(opened.length, 1, 'exactly one port is opened per device');
    assert.equal(opened[0].path, '/dev/roto-admin', 'first path in sort order wins');
    reset();
});

test('matching firmware version connects with no warning', async () => {
    const connectedBefore = fakes.events.connected;
    const mismatchesBefore = fakes.mismatches.length;
    fakes.usb.attach(usbDev(0x2E8A, 0xF010));
    await waitFor(() => fakes.events.connected === connectedBefore + 1);
    assert.equal(fakes.mismatches.length, mismatchesBefore);
    assert.ok(getConnectedDevice());
    reset();
});

test('mismatch warns (device version + expected manifest) and still connects', async () => {
    testState.versionResponse = versionBytes(3, 1, 0, 'aaaa111');

    const connectedBefore = fakes.events.connected;
    const mismatchesBefore = fakes.mismatches.length;
    fakes.usb.attach(usbDev(0x2E8A, 0xF010));
    await waitFor(() => fakes.mismatches.length === mismatchesBefore + 1);
    await waitFor(() => fakes.events.connected === connectedBefore + 1);

    const { version, manifest } = fakes.mismatches.at(-1);
    assert.deepEqual(version, { major: 3, minor: 1, patch: 0, commit: 'aaaa111' });
    assert.equal(manifest.version, getFirmwareManifest().version, 'the expected version comes from the manifest');
    assert.equal(manifest.commitHash, getFirmwareManifest().commitHash);
    assert.ok(getConnectedDevice(), 'the app keeps the connection on a mismatch');

    testState.versionResponse = versionBytes(3, 2, 0, 'dcf8018');
    reset();
});

test('a commit-hash-only mismatch warns too', async () => {
    testState.versionResponse = versionBytes(3, 2, 0, 'aaaa111');

    const mismatchesBefore = fakes.mismatches.length;
    const connectedBefore = fakes.events.connected;
    fakes.usb.attach(usbDev(0x2E8A, 0xF010));
    await waitFor(() => fakes.mismatches.length === mismatchesBefore + 1);
    await waitFor(() => fakes.events.connected === connectedBefore + 1);

    testState.versionResponse = versionBytes(3, 2, 0, 'dcf8018');
    reset();
});

test('pico-boot attaches are ignored (no flash path remains)', async () => {
    const connectedBefore = fakes.events.connected;
    await fakes.usb.attach(usbDev(0x2E8A, 0x0003));
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(fakes.events.connected, connectedBefore, 'no connection, no upgrade');
    assert.equal(getConnectedDevice(), null);
});
