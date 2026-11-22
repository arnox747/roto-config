import { test } from 'node:test';
import assert from 'node:assert/strict';
import { protocol } from '../backend/protocol.mjs';

function bytes(frame) { return [...frame]; }

test('frame constants match the wire protocol', () => {
    assert.equal(protocol.MESSAGE_COMMAND, 0x5A);
    assert.equal(protocol.MESSAGE_RESPONSE, 0xA5);
    assert.equal(protocol.MESSAGE_RESPONSE_OK, 0x00);
    assert.equal(protocol.RESPONSE_UNCONFIGURED, 0xFD);
    assert.equal(protocol.GENERAL, 0x01);
    assert.equal(protocol.GENERAL_GET_FW_VERSION, 0x01);
    assert.equal(protocol.GENERAL_GET_ATARI_MODE, 0x02);
    assert.equal(protocol.GENERAL_SET_ATARI_MODE, 0x03);
    assert.equal(protocol.GENERAL_START_CONFIG_UPDATE, 0x04);
    assert.equal(protocol.GENERAL_END_CONFIG_UPDATE, 0x05);
    assert.equal(protocol.GENERAL_FACTORY_RESET, 0x06);
    assert.equal(protocol.MIDI, 0x02);
    assert.equal(protocol.MIDI_GET_CURRENT_SETUP, 0x01);
    assert.equal(protocol.MIDI_GET_SETUP, 0x02);
    assert.equal(protocol.MIDI_SET_SETUP, 0x03);
    assert.equal(protocol.MIDI_SET_SETUP_NAME, 0x04);
    assert.equal(protocol.MIDI_GET_KNOB_CONTROL_CONFIG, 0x05);
    assert.equal(protocol.MIDI_GET_SWITCH_CONTROL_CONFIG, 0x06);
    assert.equal(protocol.MIDI_SET_KNOB_CONTROL_CONFIG, 0x07);
    assert.equal(protocol.MIDI_SET_SWITCH_CONTROL_CONFIG, 0x08);
    assert.equal(protocol.MIDI_CLEAR_CONTROL_CONFIG, 0x09);
    assert.equal(protocol.MIDI_CONTROL_LEARNED, 0x0B);
    assert.equal(protocol.PLUGIN, 0x03);
    assert.equal(protocol.PLUGIN_GET_CURRENT_PLUGIN, 0x01);
    assert.equal(protocol.PLUGIN_GET_FIRST_PLUGIN, 0x02);
    assert.equal(protocol.PLUGIN_GET_NEXT_PLUGIN, 0x03);
    assert.equal(protocol.PLUGIN_GET_PLUGIN, 0x04);
    assert.equal(protocol.PLUGIN_SET_PLUGIN, 0x05);
    assert.equal(protocol.PLUGIN_ADD_PLUGIN, 0x06);
    assert.equal(protocol.PLUGIN_SET_PLUGIN_NAME, 0x07);
    assert.equal(protocol.PLUGIN_CLEAR_PLUGIN, 0x08);
    assert.equal(protocol.PLUGIN_GET_KNOB_CONFIG, 0x09);
    assert.equal(protocol.PLUGIN_GET_SWITCH_CONFIG, 0x0A);
    assert.equal(protocol.PLUGIN_SET_KNOB_CONFIG, 0x0B);
    assert.equal(protocol.PLUGIN_SET_SWITCH_CONFIG, 0x0C);
    assert.equal(protocol.PLUGIN_CLEAR_CONTROL_CONFIG, 0x0D);
    assert.equal(protocol.PLUGIN_CONTROL_LEARNED, 0x0E);
    assert.equal(protocol.MAINTENANCE, 0x04);
    assert.equal(protocol.MAINTENANCE_ENTER_MAINTENANCE, 0x01);
    assert.equal(protocol.MAINTENANCE_EXIT_MAINTENANCE, 0x02);
    assert.equal(protocol.MAINTENANCE_ENTER_BOOTLOADER, 0x06);
});

test('encodeRequest with no data is a 5-byte zero-length frame', () => {
    assert.deepEqual(bytes(protocol.encodeRequest(0x01, 0x01)), [0x5A, 0x01, 0x01, 0x00, 0x00]);
});

test('encodeRequest writes command, subcommand, 16-bit big-endian length, data', () => {
    assert.deepEqual(bytes(protocol.encodeRequest(0x02, 0x03, [1, 2, 3])),
        [0x5A, 0x02, 0x03, 0x00, 0x03, 0x01, 0x02, 0x03]);
});

test('encodeRequest uses 16-bit big-endian length for payloads > 255', () => {
    const frame = protocol.encodeRequest(0x01, 0x01, new Array(300).fill(7));
    assert.deepEqual(bytes(frame.subarray(0, 5)), [0x5A, 0x01, 0x01, 0x01, 0x2C]);
    assert.equal(frame.length, 305);
});

test('encodeRequest accepts Uint8Array data', () => {
    const frame = protocol.encodeRequest(0x02, 0x05, new Uint8Array([0x10, 0x20]));
    assert.deepEqual(bytes(frame), [0x5A, 0x02, 0x05, 0x00, 0x02, 0x10, 0x20]);
});

test('encodeRequest throws on out-of-range byte values', () => {
    assert.throws(() => protocol.encodeRequest(0x01, 0x01, [256]));
    assert.throws(() => protocol.encodeRequest(0x01, 0x01, [-1]));
});
