import { test } from 'node:test';
import assert from 'node:assert/strict';
import { protocol } from '../backend/protocol.mjs';
import { util } from '../backend/util.mjs';

const NAME = 13;
const stepNames = (names) => {
    const all = Array.from({ length: 16 }, (_, i) => names[i] ?? '');
    return all;
};

// Run a builder's response handler against data, returning the resolved value.
function handled(builder, data, errorResponseCode) {
    return new Promise((resolve, reject) => {
        if (errorResponseCode !== undefined && builder.errorHandler)
            builder.errorHandler(errorResponseCode, resolve, reject);
        else
            builder.handler(data, resolve, reject);
    });
}

// Advance a config-transaction builder to its write stage and return the payload data bytes.
function writeData(builder) {
    const write = builder.handler(new Uint8Array(0), () => {}, () => {});
    return write.payload.subarray(5);
}

//
// GENERAL
//

test('getVersion payload and 10-byte response decode', async () => {
    const b = protocol.getVersion();
    assert.deepEqual([...b.payload], [0x5A, 0x01, 0x01, 0x00, 0x00]);
    assert.equal(b.expectBytes, 10);
    // commit "dcf8018" fills the 7-char field
    const v = await handled(b, new Uint8Array([1, 2, 3, 0x64, 0x63, 0x66, 0x38, 0x30, 0x31, 0x38]));
    assert.deepEqual(v, { major: 1, minor: 2, patch: 3, commit: 'dcf8018' });
});

test('getVersion decodes a NUL-terminated short commit', async () => {
    const b = protocol.getVersion();
    const commit = new Uint8Array(NAME - 6); // 7 bytes
    [...'ab1'].forEach((c, i) => commit[i] = c.charCodeAt(0));
    const v = await handled(b, new Uint8Array([3, 2, 1, ...commit]));
    assert.equal(v.commit, 'ab1');
});

test('getMode decodes mode name and first visible control index', async () => {
    const b = protocol.getMode();
    assert.equal(b.expectBytes, 2);
    const v = await handled(b, new Uint8Array([1, 4]));
    assert.deepEqual(v, { mode: 'PLUGIN', firstVisibleControlIndex: 4 });
});

test('setMode encodes mode name index and first visible control index', () => {
    assert.deepEqual([...protocol.setMode('MIX', 4).payload], [0x5A, 0x01, 0x03, 0x00, 0x02, 0x02, 0x04]);
    assert.deepEqual([...protocol.setMode('MIDI', 0).payload], [0x5A, 0x01, 0x03, 0x00, 0x02, 0x00, 0x00]);
});

test('factoryReset is a START / FACTORY_RESET / END transaction', async () => {
    const first = protocol.factoryReset();
    assert.deepEqual([...first.payload], [0x5A, 0x01, 0x04, 0x00, 0x00]);
    const second = first.handler(new Uint8Array(0), () => {}, () => {});
    assert.deepEqual([...second.payload], [0x5A, 0x01, 0x06, 0x00, 0x00]);
    const third = second.handler(new Uint8Array(0), () => {}, () => {});
    assert.deepEqual([...third.payload], [0x5A, 0x01, 0x05, 0x00, 0x00]);
    assert.equal(third.handler(new Uint8Array(0), () => {}, () => {}), undefined);
});

//
// MIDI
//

const midiKnobFixture = {
    type: 'MIDI', setupIndex: 0x05, controlIndex: 0x03,
    controlMode: 1, controlChannel: 2, controlParam: 0x7B,
    nrpnAddress: 0x1234, minValue: 10, maxValue: 100,
    controlName: 'TestKnob', colorScheme: 7,
    hapticMode: 4, hapticIndent1: 10, hapticIndent2: 20, hapticSteps: 3,
    stepNames: stepNames(['A', 'B', 'C']),
};

test('midi knob config set payload layout', () => {
    const d = writeData(protocol.midiSetKnobConfig(midiKnobFixture.setupIndex, midiKnobFixture.controlIndex, midiKnobFixture));
    assert.equal(d.length, 237);
    assert.equal(d[0], 0x05); assert.equal(d[1], 0x03);
    assert.equal(d[2], 1); assert.equal(d[3], 2); assert.equal(d[4], 0x7B);
    assert.equal((d[5] << 8) | d[6], 0x1234);
    assert.equal((d[7] << 8) | d[8], 10);
    assert.equal((d[9] << 8) | d[10], 100);
    assert.equal(util.fromNullPaddedAndTerminatedString(d.subarray(11, 24), NAME), 'TestKnob');
    assert.equal(d[24], 7);   // colorScheme
    assert.equal(d[25], 4);   // hapticMode
    assert.equal(d[26], 10);  // hapticIndent1
    assert.equal(d[27], 20);  // hapticIndent2
    assert.equal(d[28], 3);   // hapticSteps
    assert.equal(util.fromNullPaddedAndTerminatedString(d.subarray(29, 29 + NAME), NAME), 'A');
    assert.equal(util.fromNullPaddedAndTerminatedString(d.subarray(29 + 2 * NAME, 29 + 3 * NAME), NAME), 'C');
});

test('midi knob config round-trips through the get handler', async () => {
    const d = writeData(protocol.midiSetKnobConfig(0x05, 0x03, midiKnobFixture));
    const v = await handled(protocol.midiGetKnobConfig(0x05, 0x03), d);
    assert.deepEqual(v, midiKnobFixture);
});

const midiButtonFixture = {
    type: 'MIDI', setupIndex: 0x05, controlIndex: 0x03,
    controlMode: 0, controlChannel: 9, controlParam: 0x40,
    nrpnAddress: 0x0000, minValue: 0, maxValue: 127,
    controlName: 'Btn', colorScheme: 1,
    ledOnColor: 2, ledOffColor: 3, hapticMode: 1, hapticSteps: 0,
    stepNames: stepNames([]),
};

test('midi button config round-trips through the get handler', async () => {
    const d = writeData(protocol.midiSetButtonConfig(0x05, 0x03, midiButtonFixture));
    assert.equal(d.length, 237);
    // ledOn/ledOff sit where the knob's indents are: after colorScheme
    assert.equal(d[24], 1); assert.equal(d[25], 2); assert.equal(d[26], 3);
    assert.equal(d[27], 1); // hapticMode
    assert.equal(d[28], 0); // hapticSteps
    const v = await handled(protocol.midiGetButtonConfig(0x05, 0x03), d);
    assert.deepEqual(v, midiButtonFixture);
});

test('set config throws on unconfigured fixtures', () => {
    assert.throws(() => protocol.midiSetKnobConfig(0, 0, { unconfigured: true }));
    assert.throws(() => protocol.midiSetButtonConfig(0, 0, { unconfigured: true }));
});

test('unconfigured 0xFD error responses resolve, others reject', async () => {
    const knob = protocol.midiGetKnobConfig(0x05, 0x03);
    const un = await handled(knob, null, 0xFD);
    assert.deepEqual(un, { type: 'MIDI', setupIndex: 0x05, controlIndex: 0x03, unconfigured: true });
    await assert.rejects(() => handled(knob, null, 0x07));
});

test('midi clear knob/switch wrap CLEAR_CONTROL_CONFIG with control type', () => {
    const k = protocol.midiClearKnobConfig(1, 2);
    assert.deepEqual([...k.payload], [0x5A, 0x01, 0x04, 0x00, 0x00]);
    const k2 = k.handler(new Uint8Array(0), () => {}, () => {});
    assert.deepEqual([...k2.payload], [0x5A, 0x02, 0x09, 0x00, 0x03, 0x01, 0x00, 0x02]);
    const s = protocol.midiClearButtonConfig(1, 2);
    const s2 = s.handler(new Uint8Array(0), () => {}, () => {});
    assert.deepEqual([...s2.payload], [0x5A, 0x02, 0x09, 0x00, 0x03, 0x01, 0x01, 0x02]);
});

test('midi set setup name is a START / NAME / END transaction', () => {
    const first = protocol.midiSetSetupName(2, 'AB');
    assert.deepEqual([...first.payload], [0x5A, 0x01, 0x04, 0x00, 0x00]);
    const second = first.handler(new Uint8Array(0), () => {}, () => {});
    // data = index (1) + 13-byte name = 14 bytes
    const expected = [0x5A, 0x02, 0x04, 0x00, 0x0E, 0x02, 0x41, 0x42, ...new Array(11).fill(0)];
    assert.deepEqual([...second.payload], expected);
    const third = second.handler(new Uint8Array(0), () => {}, () => {});
    assert.deepEqual([...third.payload], [0x5A, 0x01, 0x05, 0x00, 0x00]);
});

test('midi get setup decodes index and 13-char name', async () => {
    const d = new Uint8Array([7, ...util.toNullPaddedAndTerminatedString('Drums', NAME)]);
    const v = await handled(protocol.midiGetSetup(7), d);
    assert.deepEqual(v, { setupIndex: 7, setupName: 'Drums' });
    const c = await handled(protocol.midiGetCurrentSetup(), d);
    assert.deepEqual(c, { setupIndex: 7, setupName: 'Drums' });
});

test('midiSetSetup sends the setup index with no response', () => {
    const b = protocol.midiSetSetup(7);
    assert.deepEqual([...b.payload], [0x5A, 0x02, 0x03, 0x00, 0x01, 0x07]);
    assert.equal(b.expectBytes, 0);
});

//
// PLUGIN
//

const pluginHash = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
const paramHash = new Uint8Array([0xDE, 0xAD, 0xBE, 0xEF, 0x00, 0x42]);

const pluginKnobFixture = {
    type: 'PLUGIN', pluginHash, controlIndex: 4,
    mappedParam: 0x0102, paramHash, macroParam: true,
    minValue: 1000, maxValue: 4000, controlName: 'Dry Mix',
    colorScheme: 2, hapticMode: 0, hapticIndent1: 0, hapticIndent2: 0, hapticSteps: 0,
    stepNames: stepNames(['Min', 'Max']),
};

test('plugin knob config round-trips', async () => {
    const d = writeData(protocol.pluginSetKnobConfig(pluginHash, 4, pluginKnobFixture));
    assert.equal(d.length, 248);
    assert.deepEqual([...d.subarray(0, 8)], [...pluginHash]);
    assert.equal((d[9] << 8) | d[10], 0x0102);
    assert.deepEqual([...d.subarray(11, 17)], [...paramHash]);
    assert.equal(d[17], 1); // macroParam
    const v = await handled(protocol.pluginGetKnobConfig(pluginHash, 4), d);
    assert.deepEqual(v, pluginKnobFixture);
});

const pluginButtonFixture = {
    type: 'PLUGIN', pluginHash, controlIndex: 6,
    mappedParam: 0x00FF, paramHash,
    minValue: 0, maxValue: 1, controlName: 'Bypass',
    colorScheme: 2, ledOnColor: 5, ledOffColor: 6,
    hapticMode: 0, hapticSteps: 0, stepNames: stepNames([]),
};

test('plugin button config round-trips (8-bit min/max, no macro/indents)', async () => {
    const d = writeData(protocol.pluginSetButtonConfig(pluginHash, 6, pluginButtonFixture));
    assert.equal(d.length, 245);
    const v = await handled(protocol.pluginGetButtonConfig(pluginHash, 6), d);
    assert.deepEqual(v, pluginButtonFixture);
});

test('set plugin config throws on unconfigured', () => {
    assert.throws(() => protocol.pluginSetKnobConfig(pluginHash, 0, { unconfigured: true }));
    assert.throws(() => protocol.pluginSetButtonConfig(pluginHash, 0, { unconfigured: true }));
});

test('plugin unconfigured 0xFD resolves', async () => {
    const v = await handled(protocol.pluginGetKnobConfig(pluginHash, 4), null, 0xFD);
    assert.deepEqual(v, { type: 'PLUGIN', pluginHash, controlIndex: 4, unconfigured: true });
});

test('plugin list responses decode with per-command widths', async () => {
    const name = util.toNullPaddedAndTerminatedString('Wavetable', NAME);
    const cur = new Uint8Array([...pluginHash, ...name, 1, 2]);          // 23
    const v1 = await handled(protocol.pluginGetCurrentPlugin(), cur);
    assert.deepEqual(v1, { pluginHash, pluginName: 'Wavetable', pluginType: 1, dawType: 2 });

    const first = new Uint8Array([...pluginHash, ...name, 1]);          // 22
    const v2 = await handled(protocol.pluginGetFirstPlugin(), first);
    assert.deepEqual(v2, { pluginHash, pluginName: 'Wavetable', pluginType: 1 });

    const next = new Uint8Array([...pluginHash, ...name, 3]);           // 22
    const v3 = await handled(protocol.pluginGetNextPlugin(), next);
    assert.deepEqual(v3, { pluginHash, pluginName: 'Wavetable', pluginType: 3 });

    const one = new Uint8Array([...pluginHash, ...name]);               // 21
    const v4 = await handled(protocol.pluginGetPlugin(pluginHash), one);
    assert.deepEqual(v4, { pluginHash, pluginName: 'Wavetable' });
});

test('plugin unconfigured current plugin resolves', async () => {
    const v = await handled(protocol.pluginGetCurrentPlugin(), null, 0xFD);
    assert.deepEqual(v, { unconfigured: true });
});

test('plugin add / set name / clear wrap config transactions', () => {
    const add = protocol.pluginAddPlugin(pluginHash, 'Osc');
    assert.deepEqual([...add.payload], [0x5A, 0x01, 0x04, 0x00, 0x00]);
    const add2 = add.handler(new Uint8Array(0), () => {}, () => {});
    assert.deepEqual([...add2.payload],
        [0x5A, 0x03, 0x06, 0x00, 0x15, ...pluginHash, ...util.toNullPaddedAndTerminatedString('Osc', NAME)]);

    const clear = protocol.pluginClearPlugin(pluginHash);
    const clear2 = clear.handler(new Uint8Array(0), () => {}, () => {});
    assert.deepEqual([...clear2.payload], [0x5A, 0x03, 0x08, 0x00, 0x08, ...pluginHash]);

    const pk = protocol.pluginClearKnobConfig(pluginHash, 3);
    const pk2 = pk.handler(new Uint8Array(0), () => {}, () => {});
    assert.deepEqual([...pk2.payload], [0x5A, 0x03, 0x0D, 0x00, 0x0A, ...pluginHash, 0x00, 0x03]);

    const ps = protocol.pluginClearButtonConfig(pluginHash, 3);
    const ps2 = ps.handler(new Uint8Array(0), () => {}, () => {});
    assert.deepEqual([...ps2.payload], [0x5A, 0x03, 0x0D, 0x00, 0x0A, ...pluginHash, 0x01, 0x03]);
});

//
// MAINTENANCE
//

test('maintenanceRebootRequest chains enter-maintenance then enter-bootloader', () => {
    const first = protocol.maintenanceRebootRequest();
    assert.deepEqual([...first.payload], [0x5A, 0x04, 0x01, 0x00, 0x00]);
    const second = first.handler(new Uint8Array(0), () => {}, () => {});
    const bootArg = process.platform === 'win32' ? 1 : 0;
    assert.deepEqual([...second.payload], [0x5A, 0x04, 0x06, 0x00, 0x01, bootArg]);
    assert.equal(second.expectBytes, 0);
});

//
// Device-initiated commands
//

test('handleCommand parses device-initiated events', () => {
    const u8 = (arr) => new Uint8Array(arr);
    assert.deepEqual(protocol.handleCommand(0x02, 0x0B, u8([0, 1, 5])),
        { kind: 'midiControlLearned', setupIndex: 0, controlType: 1, controlIndex: 5 });
    assert.deepEqual(protocol.handleCommand(0x01, 0x03, u8([2, 4])),
        { kind: 'modeChanged', mode: 'MIX', firstVisibleControlIndex: 4 });
    assert.deepEqual(protocol.handleCommand(0x02, 0x03, u8([3])),
        { kind: 'midiSetupChanged', setupIndex: 3 });
    assert.deepEqual(protocol.handleCommand(0x03, 0x05, u8([...pluginHash])),
        { kind: 'pluginChanged', pluginHash });
    assert.deepEqual(protocol.handleCommand(0x03, 0x0E, u8([...pluginHash, 0, 7])),
        { kind: 'pluginControlLearned', pluginHash, controlType: 0, controlIndex: 7 });
});

test('handleCommand returns null for unhandled commands and bad learned types', () => {
    const u8 = (arr) => new Uint8Array(arr);
    assert.equal(protocol.handleCommand(0x07, 0x07, u8([])), null);
    assert.equal(protocol.handleCommand(0x02, 0x0B, u8([0, 9, 5])), null);
});
