//
// Read-only firmware compatibility check against a connected Roto Control.
//
// Exercises the same read paths the app uses at connect time: firmware
// version vs firmware/manifest.json, device mode, MIDI setups, knob
// configs, plugin enumeration, and per-plugin reads. Never writes to the
// device. Exit code 0 = all checks passed.
//
// Usage: node tools/compat-check.mjs
//

import { SerialPort } from 'serialport';
import { connectDevice } from '../backend/device.mjs';
import { getFirmwareManifest } from '../backend/firmware-manager.mjs';

const VENDOR_ID = '2E8A';
const PRODUCT_ID = 'F010';
const BAUD_RATE = 115200;
const MIDI_SETUP_COUNT = 32;
const KNOB_SAMPLE = 8;

const formats = {
    version: (v) => `v${v.major}.${v.minor}.${v.patch} (${v.commit})`,
    setup: (s) => (s.setupName ? `"${s.setupName}"` : '(unnamed)'),
    midiKnob: (c) => (c.unconfigured ? 'unconfigured'
        : `"${c.controlName}" mode=${c.controlMode} ch=${c.controlChannel}`),
    pluginKnob: (c) => (c.unconfigured ? 'unconfigured'
        : `"${c.controlName}" param=${c.mappedParam}`),
    plugin: (p) => (p.unconfigured ? 'unconfigured'
        : `"${p.pluginName}" type=${p.pluginType}${p.dawType !== undefined ? ` dawType=${p.dawType}` : ''}`),
    pluginBrief: (p) => `"${p.pluginName}"`,
};

let checks = 0;
let failures = 0;

// The device can hold a response and release it on the next transmission,
// and a retried request can flush a duplicate frame. Pausing briefly after
// each check lets any stray frame drain (into the empty-queue resync path)
// before the next request is attributed — mirroring the app's paced flow.
const SETTLE_MS = 120;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function check(name, fn, format = JSON.stringify) {
    checks++;
    try {
        const value = await fn();
        console.log(`ok    ${name}: ${format(value)}`);
        await sleep(SETTLE_MS);
        return value;
    } catch (err) {
        failures++;
        const detail = typeof err === 'number'
            ? `protocol error code 0x${err.toString(16).padStart(2, '0')}`
            : (err?.message ?? String(err));
        console.log(`FAIL  ${name}: ${detail}`);
        await sleep(SETTLE_MS);
        return undefined;
    }
}

function hex(bytes) {
    return Array.from(bytes ?? []).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
}

async function findAdminPort() {
    const ports = (await SerialPort.list())
        .filter((p) => p.path
            && p.vendorId?.toUpperCase() === VENDOR_ID
            && p.productId?.toUpperCase() === PRODUCT_ID);
    if (!ports.length)
        throw new Error('No Roto Control serial ports found (VID 2E8A / PID F010). Is the device plugged in?');

    // Same grouping as the connection manager: one device per location id;
    // the admin port is the smallest path when a debug console port exists.
    const byLocation = new Map();
    for (const port of ports) {
        const id = port.locationId || port.pnpId || port.path;
        if (!byLocation.has(id))
            byLocation.set(id, []);
        byLocation.get(id).push(port);
    }
    const devices = [...byLocation.values()]
        .map((list) => list.sort((a, b) => a.path.localeCompare(b.path))[0]);
    if (devices.length > 1)
        console.log(`note: ${devices.length} Roto Control devices found; checking the first.`);
    return devices[0];
}

async function main() {
    const port = await findAdminPort();
    console.log(`port: ${port.path} (serial ${port.serialNumber ?? 'unknown'})`);

    const events = {
        onModeChanged: (mode) => console.log(`[device] mode changed: ${mode}`),
        onMidiSetupChanged: (i) => console.log(`[device] MIDI setup changed: ${i}`),
        onMidiControlLearned: (setup, type, index) => console.log(`[device] MIDI control learned: setup ${setup}, ${type} ${index}`),
        onPluginChanged: (h) => console.log(`[device] plugin changed: ${hex(h)}`),
        onPluginControlLearned: (h, type, index) => console.log(`[device] plugin control learned: ${hex(h)}, ${type} ${index}`),
    };

    const device = await connectDevice({
        id: 'compat-check',
        createPort: () => new SerialPort({ path: port.path, baudRate: BAUD_RATE, autoOpen: false }),
        events,
    });
    console.log('connected.\n');

    try {
        const manifest = getFirmwareManifest();
        console.log(`manifest (firmware this app is built for): ${manifest.version} (${manifest.commitHash})`);

        const version = await check('firmware version', () => device.getVersion(), formats.version);
        if (version) {
            const matches = `v${version.major}.${version.minor}.${version.patch}` === manifest.version
                && version.commit === manifest.commitHash;
            console.log(`      -> ${matches ? 'matches manifest' : 'DIFFERS from manifest'}`);
        }

        // A mode the app does not know about throws here — a real signal.
        await check('device mode', () => device.getMode());

        const currentSetup = await check('current MIDI setup', () => device.midiGetCurrentSetup(), formats.setup);

        // All setup slots — same enumeration as the app's MIDI list pane.
        checks++;
        const setups = [];
        let setupErrors = 0;
        for (let i = 0; i < MIDI_SETUP_COUNT; i++) {
            try {
                setups.push(await device.midiGetSetup(i));
            } catch {
                setupErrors++;
            }
        }
        const named = setups.filter((s) => s.setupName?.trim());
        console.log(`ok    MIDI setup slots: ${named.length}/${MIDI_SETUP_COUNT} named`
            + (setupErrors ? `, ${setupErrors} read errors` : ''));
        for (const s of named)
            console.log(`      - [${s.setupIndex}] "${s.setupName}"`);

        if (currentSetup) {
            for (let i = 0; i < KNOB_SAMPLE; i++) {
                await check(`knob ${i} of current setup`,
                    () => device.midiGetKnobConfig(currentSetup.setupIndex, i), formats.midiKnob);
            }
        }

        await check('current plugin (DAW)', () => device.pluginGetCurrentPlugin(), formats.plugin);

        // Plugin enumeration — same first/next loop as the app's plugin list.
        checks++;
        const plugins = [];
        try {
            let p = await device.pluginGetFirstPlugin();
            while (p && !p.unconfigured && p.pluginHash?.length && plugins.length < 256) {
                plugins.push(p);
                p = await device.pluginGetNextPlugin();
            }
            console.log(`ok    plugin list: ${plugins.length} plugin(s)`);
        } catch (err) {
            failures++;
            console.log(`FAIL  plugin list: ${err?.message ?? err}`);
        }
        for (const p of plugins)
            console.log(`      - "${p.pluginName}" type=${p.pluginType} hash=${hex(p.pluginHash)}`);

        if (plugins.length) {
            await check('plugin get by hash', () => device.pluginGetPlugin(plugins[0].pluginHash), formats.pluginBrief);
            await check('plugin knob 0', () => device.pluginGetKnobConfig(plugins[0].pluginHash, 0), formats.pluginKnob);
        }
    } finally {
        device.close();
    }

    console.log('');
    if (failures === 0)
        console.log(`All ${checks} checks passed.`);
    else
        console.log(`${failures} of ${checks} checks FAILED.`);
    process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => {
    console.error(`compat-check: ${err?.message ?? err}`);
    process.exit(1);
});