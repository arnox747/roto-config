import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { init, getConnectedDevice, reset } from '../backend/connection-manager.mjs';
import { makeUf2File } from '../backend/uf2.mjs';

const GENERAL = 0x01;
const GET_FW_VERSION = 0x01;
const MAINTENANCE = 0x04;

const FIRMWARE = new URL('../firmware/roto_control_rp2040_v3.2.0_dcf8018.uf2', import.meta.url);

// A serial port that answers the protocol: the version request and the
// maintenance reboot chain (two no-data OK responses).
class FakeSerialPort extends EventEmitter {
    constructor(path, { baudRate } = {}) {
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
        if (cmd === GENERAL && sub === GET_FW_VERSION) {
            this.emit('data', Buffer.from(testState.versionResponse));
        } else if (cmd === MAINTENANCE) {
            this.emit('data', Buffer.from([0xA5, 0x00]));
        }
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

// A mock pico-boot USB device (node-usb shaped) that serves readbacks
// for the real bundled firmware.
function makePicoBootDevice(uf2) {
    const calls = [];
    const readQueue = uf2.chunks.map((c) => c.payload);
    const device = {
        deviceDescriptor: { idVendor: 0x2E8A, idProduct: 0x0003 },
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
        open: async () => { calls.push('open'); },
        selectConfiguration: async (n) => {
            calls.push(['selectConfiguration', n]);
            device.configuration = { interfaces: device.interfaces };
        },
        claimInterface: async (n) => { calls.push(['claimInterface', n]); device.interfaces[n].claimed = true; },
        transferOut: async (ep, data) => { calls.push(['transferOut', data.length]); return { status: 'ok' }; },
        transferIn: async (ep, len) => {
            calls.push(['transferIn', len]);
            if (len === 0) return { status: 'ok', data: new Uint8Array(0) };
            return { status: 'ok', data: readQueue.shift() };
        },
        controlTransferIn: async () => ({ status: 'ok', data: new Uint8Array(16) }),
        controlTransferOut: async (setup) => { calls.push(['control', setup.request]); return { status: 'ok' }; },
        clearHalt: async () => ({ status: 'ok' }),
    };
    return { device, calls };
}

function makeFakes() {
    const handlers = {};
    const openedPorts = [];
    let quits = 0;
    const events = {
        connected: 0,
        disconnected: 0,
        firmwareUpdateRequired: 0,
        firmwareUpdateFailed: 0,
        firmwareUpdated: 0,
        onConnected() { this.connected++; },
        onDisconnected() { this.disconnected++; },
        onFirmwareUpdateRequired() { this.firmwareUpdateRequired++; },
        onFirmwareUpdateFailed() { this.firmwareUpdateFailed++; },
        onFirmwareUpdated() { this.firmwareUpdated++; },
    };
    return {
        usb: {
            on(evt, cb) { handlers[evt] = cb; },
            attach(dev) { return handlers.attach?.(dev); },
            detach(dev) { handlers.detach?.(dev); },
        },
        ports: { list: async () => testState.currentPorts },
        PortClass: function (path, opts) {
            const p = new FakeSerialPort(path, opts);
            openedPorts.push(p);
            return p;
        },
        prompts: {
            confirmCalls: 0,
            informed: [],
            async confirmFirmwareUpdate() { this.confirmCalls++; return testState.confirmAnswer; },
            inform(msg) { this.informed.push(msg); },
        },
        events,
        appQuit() { quits++; },
        get quits() { return quits; },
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
    confirmAnswer: true,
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

// True once the connected port has been sent the full reboot chain
// (ENTER_MAINTENANCE then ENTER_BOOTLOADER).
function rebooted(port) {
    return port.written.filter((b) => b.length >= 5 && b[1] === MAINTENANCE).length >= 2;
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

test('matching firmware version connects without a prompt', async () => {
    const connectedBefore = fakes.events.connected;
    const confirmBefore = fakes.prompts.confirmCalls;
    fakes.usb.attach(usbDev(0x2E8A, 0xF010));
    await waitFor(() => fakes.events.connected === connectedBefore + 1);
    assert.equal(fakes.prompts.confirmCalls, confirmBefore);
    reset();
});

test('mismatch + decline informs and quits the app', async () => {
    testState.versionResponse = versionBytes(3, 1, 0, 'dcf8018');
    testState.confirmAnswer = false;
    fakes.usb.attach(usbDev(0x2E8A, 0xF010));
    await waitFor(() => fakes.quits === 1);
    assert.ok(fakes.prompts.informed.length >= 1, 'the user is told why the app is closing');
    assert.ok(fakes.events.firmwareUpdateRequired >= 1);
    testState.versionResponse = versionBytes(3, 2, 0, 'dcf8018');
    testState.confirmAnswer = true;
    reset();
});

test('a failed flash is not retried automatically for the same device', async () => {
    testState.versionResponse = versionBytes(3, 1, 0, 'dcf8018');
    testState.confirmAnswer = true;

    const failing = { deviceDescriptor: { idVendor: 0x2E8A, idProduct: 0x0003 }, open: async () => { throw new Error('device vanished'); }, configuration: null, interfaces: [] };

    const confirmBefore = fakes.prompts.confirmCalls;
    const failedBefore = fakes.events.firmwareUpdateFailed;
    fakes.usb.attach(usbDev(0x2E8A, 0xF010));
    await waitFor(() => fakes.prompts.confirmCalls === confirmBefore + 1);
    await fakes.usb.attach(failing);
    await new Promise((r) => setTimeout(r, 50)); // performUpgrade threw; intent aborted
    // The device rebooted into boot mode: its app-mode ports vanish,
    // then the device comes back (still on the old firmware).
    testState.currentPorts = testState.currentPorts.filter((p) => p.locationId !== 'A');
    fakes.usb.detach(usbDev(0x2E8A, 0xF010));
    await waitFor(() => getConnectedDevice() === null);
    testState.currentPorts.push({ path: '/dev/roto-admin', vendorId: '2e8a', productId: 'f010', locationId: 'A' });
    fakes.usb.attach(usbDev(0x2E8A, 0xF010));
    await waitFor(() => fakes.events.firmwareUpdateFailed === failedBefore + 1);
    assert.equal(fakes.prompts.confirmCalls, confirmBefore + 1, 'no second prompt');
    assert.equal(getConnectedDevice(), null);

    testState.versionResponse = versionBytes(3, 2, 0, 'dcf8018');
    testState.confirmAnswer = true;
    reset();
});

test('mismatch + confirm flashes via the pico-boot attach and completes', async () => {
    testState.versionResponse = versionBytes(3, 1, 0, 'dcf8018');
    testState.confirmAnswer = true;

    const uf2 = makeUf2File(new Uint8Array(readFileSync(FIRMWARE)));
    const picoboot = makePicoBootDevice(uf2);

    const requiredBefore = fakes.events.firmwareUpdateRequired;
    fakes.usb.attach(usbDev(0x2E8A, 0xF010));
    await waitFor(() => fakes.events.firmwareUpdateRequired === requiredBefore + 1);
    // Wait until the reboot chain actually hit the wire (intent registered).
    const port = fakes.openedPorts.at(-1);
    await waitFor(() => rebooted(port));

    await fakes.usb.attach(picoboot.device);
    await waitFor(() => fakes.events.firmwareUpdated === 1);

    assert.ok(picoboot.calls.includes('open'));
    assert.ok(picoboot.calls.some((c) => Array.isArray(c) && c[0] === 'control' && c[1] === 0x41),
        'interface reset was issued');
    assert.ok(picoboot.calls.filter((c) => c === 'transferIn' || (Array.isArray(c) && c[0] === 'transferIn')).length > uf2.chunks.length,
        'every chunk was read back');
    testState.versionResponse = versionBytes(3, 2, 0, 'dcf8018');
    reset();
});

test('pico-boot attach without a registered intent is a no-op', async () => {
    const uf2 = makeUf2File(new Uint8Array(readFileSync(FIRMWARE)));
    const picoboot = makePicoBootDevice(uf2);
    await fakes.usb.attach(picoboot.device);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(picoboot.calls, []);
});
