//
// Serialising and deserialising admin port binary messages.
//
// Wire layout: 0x5A cmd sub len16be data... (host to device),
//              0xA5 code data...            (device to host).
//

import { util } from './util.mjs';

const constants = {

    MESSAGE_COMMAND:      0x5A,
    MESSAGE_RESPONSE:     0xA5,
    MESSAGE_RESPONSE_OK:  0x00,

    GENERAL:                  0x01,
    GENERAL_GET_FW_VERSION:   0x01,
    GENERAL_GET_ATARI_MODE:   0x02,
    GENERAL_SET_ATARI_MODE:   0x03,
    GENERAL_START_CONFIG_UPDATE: 0x04,
    GENERAL_END_CONFIG_UPDATE:   0x05,
    GENERAL_FACTORY_RESET:      0x06,

    MIDI:                 0x02,
    MIDI_GET_CURRENT_SETUP:       0x01,
    MIDI_GET_SETUP:               0x02,
    MIDI_SET_SETUP:               0x03,
    MIDI_SET_SETUP_NAME:          0x04,
    MIDI_GET_KNOB_CONTROL_CONFIG: 0x05,
    MIDI_GET_SWITCH_CONTROL_CONFIG: 0x06,
    MIDI_SET_KNOB_CONTROL_CONFIG: 0x07,
    MIDI_SET_SWITCH_CONTROL_CONFIG: 0x08,
    MIDI_CLEAR_CONTROL_CONFIG:    0x09,
    MIDI_CONTROL_LEARNED:         0x0B,

    PLUGIN:                  0x03,
    PLUGIN_GET_CURRENT_PLUGIN:  0x01,
    PLUGIN_GET_FIRST_PLUGIN:    0x02,
    PLUGIN_GET_NEXT_PLUGIN:     0x03,
    PLUGIN_GET_PLUGIN:          0x04,
    PLUGIN_SET_PLUGIN:          0x05,
    PLUGIN_ADD_PLUGIN:          0x06,
    PLUGIN_SET_PLUGIN_NAME:     0x07,
    PLUGIN_CLEAR_PLUGIN:        0x08,
    PLUGIN_GET_KNOB_CONFIG:     0x09,
    PLUGIN_GET_SWITCH_CONFIG:   0x0A,
    PLUGIN_SET_KNOB_CONFIG:     0x0B,
    PLUGIN_SET_SWITCH_CONFIG:   0x0C,
    PLUGIN_CLEAR_CONTROL_CONFIG: 0x0D,
    PLUGIN_CONTROL_LEARNED:     0x0E,

    MAINTENANCE:               0x04,
    MAINTENANCE_ENTER_MAINTENANCE: 0x01,
    MAINTENANCE_EXIT_MAINTENANCE:  0x02,
    MAINTENANCE_ENTER_BOOTLOADER:  0x06,

    RESPONSE_UNCONFIGURED:    0xFD,
};

// Control types ride the wire in clear/learned messages.
const CONTROL_TYPE_KNOB   = 0x0;
const CONTROL_TYPE_SWITCH = 0x1;

function encodeRequest(command, subcommand, data) {
    // Assemble a binary command frame: 0x5A cmd sub len16be data...
    let payload = [];
    if (data) {
        const items = Array.isArray(data) ? data : [...data];
        for (const b of items) {
            if (!Number.isInteger(b) || b < 0 || b > 255)
                throw new Error(`Byte out of range: ${b}`);
            payload.push(b);
        }
    }
    if (payload.length > 0xFFFF)
        throw new Error('Too much data to send in a single message');

    const frame = new Uint8Array(5 + payload.length);
    frame[0] = constants.MESSAGE_COMMAND;
    frame[1] = command;
    frame[2] = subcommand;
    frame[3] = (payload.length >> 8) & 0xFF;
    frame[4] = payload.length & 0xFF;
    frame.set(payload, 5);
    return frame;
}

//
// Payload reader / writer for response data.
//

const utf8Decoder = new TextDecoder('utf-8');
const NAME_LENGTH = 13;
const PLUGIN_HASH_LENGTH = 8;
const PARAM_HASH_LENGTH = 6;
const MODE_NAMES = ['MIDI', 'PLUGIN', 'MIX'];

function makePayloadReader(data) {
    let offset = 0;
    return {
        readUint8:      () => data[offset++],
        readUint16:     () => (data[offset++] << 8) | data[offset++],
        subarray:       (length) => data.subarray(offset, offset += length),
        utf8String:     (length) => utf8Decoder.decode(data.subarray(offset, offset += length)).replace(/\0+$/, ''),
    };
}

function writeConfigNames(payload, stepNames) {
    for (const name of stepNames)
        payload.push(...util.toNullPaddedAndTerminatedString(name, NAME_LENGTH));
}

// Wrap a config write in a START / write / END transaction.
function configUpdateRequest(writePayload, finalHandler) {
    return {
        payload: encodeRequest(constants.GENERAL, constants.GENERAL_START_CONFIG_UPDATE),
        expectBytes: 0,
        handler: () => ({
            payload: writePayload,
            expectBytes: 0,
            handler: () => ({
                payload: encodeRequest(constants.GENERAL, constants.GENERAL_END_CONFIG_UPDATE),
                ...(finalHandler || { expectBytes: 0, handler: () => undefined }),
            }),
        }),
    };
}

function makeUnconfiguredErrorHandler(makeUnconfigured) {
    return (responseCode, resolve, reject) => {
        if (responseCode === constants.RESPONSE_UNCONFIGURED)
            resolve(makeUnconfigured());
        else
            reject(responseCode);
    };
}

//
// GENERAL
//

function getVersion() {
    return {
        payload: encodeRequest(constants.GENERAL, constants.GENERAL_GET_FW_VERSION),
        expectBytes: 10,
        handler: (data, resolve) => {
            const r = makePayloadReader(data);
            resolve({ major: r.readUint8(), minor: r.readUint8(), patch: r.readUint8(), commit: r.utf8String(7) });
        },
    };
}

function getMode() {
    return {
        payload: encodeRequest(constants.GENERAL, constants.GENERAL_GET_ATARI_MODE),
        expectBytes: 2,
        handler: (data, resolve) => {
            const mode = data[0];
            if (mode >= MODE_NAMES.length) throw new Error(`Unknown mode: ${mode}`);
            resolve({ mode: MODE_NAMES[mode], firstVisibleControlIndex: data[1] });
        },
    };
}

function setMode(modeName, firstVisibleControlIndex) {
    return {
        payload: encodeRequest(constants.GENERAL, constants.GENERAL_SET_ATARI_MODE, [MODE_NAMES.indexOf(modeName.toUpperCase()), firstVisibleControlIndex]),
        expectBytes: 0,
        handler: () => undefined,
    };
}

function factoryReset() {
    return configUpdateRequest(encodeRequest(constants.GENERAL, constants.GENERAL_FACTORY_RESET));
}

//
// MIDI
//

function makeMidiSetupHandler() {
    return {
        expectBytes: 1 + NAME_LENGTH,
        handler: (data, resolve) => {
            const r = makePayloadReader(data);
            resolve({ setupIndex: r.readUint8(), setupName: r.utf8String(NAME_LENGTH) });
        },
    };
}

function midiGetCurrentSetup() {
    return { payload: encodeRequest(constants.MIDI, constants.MIDI_GET_CURRENT_SETUP), ...makeMidiSetupHandler() };
}

function midiGetSetup(setupIndex) {
    return { payload: encodeRequest(constants.MIDI, constants.MIDI_GET_SETUP, [setupIndex]), ...makeMidiSetupHandler() };
}

function midiSetSetupName(setupIndex, name) {
    return configUpdateRequest(
        encodeRequest(constants.MIDI, constants.MIDI_SET_SETUP_NAME, [setupIndex, ...util.toNullPaddedAndTerminatedString(name, NAME_LENGTH)]));
}

function midiSetSetup(setupIndex) {
    return {
        payload: encodeRequest(constants.MIDI, constants.MIDI_SET_SETUP, [setupIndex]),
        expectBytes: 0,
        handler: () => undefined,
    };
}

function makeMidiKnobConfigHandler(setupIndex, controlIndex) {
    return {
        expectBytes: 29 + 16 * NAME_LENGTH,
        errorHandler: makeUnconfiguredErrorHandler(() =>
            ({ type: 'MIDI', setupIndex, controlIndex, unconfigured: true })),
        handler: (data, resolve) => {
            const r = makePayloadReader(data);
            resolve({
                type:           'MIDI',
                setupIndex:     r.readUint8(),
                controlIndex:   r.readUint8(),
                controlMode:    r.readUint8(),
                controlChannel: r.readUint8(),
                controlParam:   r.readUint8(),
                nrpnAddress:    r.readUint16(),
                minValue:       r.readUint16(),
                maxValue:       r.readUint16(),
                controlName:    r.utf8String(NAME_LENGTH),
                colorScheme:    r.readUint8(),
                hapticMode:     r.readUint8(),
                hapticIndent1:  r.readUint8(),
                hapticIndent2:  r.readUint8(),
                hapticSteps:    r.readUint8(),
                stepNames:      Array.from({ length: 16 }, () => r.utf8String(NAME_LENGTH)),
            });
        },
    };
}

function midiGetKnobConfig(setupIndex, controlIndex) {
    return {
        payload: encodeRequest(constants.MIDI, constants.MIDI_GET_KNOB_CONTROL_CONFIG, [setupIndex, controlIndex]),
        ...makeMidiKnobConfigHandler(setupIndex, controlIndex),
    };
}

function midiSetKnobConfig(setupIndex, controlIndex, config) {
    if (config.unconfigured) throw new Error('Cannot set a knob to unconfigured');
    const payload = [setupIndex, controlIndex, config.controlMode, config.controlChannel, config.controlParam,
        (config.nrpnAddress >> 8) & 0xFF, config.nrpnAddress & 0xFF,
        (config.minValue >> 8) & 0xFF, config.minValue & 0xFF,
        (config.maxValue >> 8) & 0xFF, config.maxValue & 0xFF,
        ...util.toNullPaddedAndTerminatedString(config.controlName, NAME_LENGTH),
        config.colorScheme, config.hapticMode, config.hapticIndent1, config.hapticIndent2, config.hapticSteps];
    writeConfigNames(payload, config.stepNames);
    return configUpdateRequest(encodeRequest(constants.MIDI, constants.MIDI_SET_KNOB_CONTROL_CONFIG, payload));
}

function makeMidiButtonConfigHandler(setupIndex, controlIndex) {
    return {
        expectBytes: 29 + 16 * NAME_LENGTH,
        errorHandler: makeUnconfiguredErrorHandler(() =>
            ({ type: 'MIDI', setupIndex, controlIndex, unconfigured: true })),
        handler: (data, resolve) => {
            const r = makePayloadReader(data);
            resolve({
                type:           'MIDI',
                setupIndex:     r.readUint8(),
                controlIndex:   r.readUint8(),
                controlMode:    r.readUint8(),
                controlChannel: r.readUint8(),
                controlParam:   r.readUint8(),
                nrpnAddress:    r.readUint16(),
                minValue:       r.readUint16(),
                maxValue:       r.readUint16(),
                controlName:    r.utf8String(NAME_LENGTH),
                colorScheme:    r.readUint8(),
                ledOnColor:     r.readUint8(),
                ledOffColor:    r.readUint8(),
                hapticMode:     r.readUint8(),
                hapticSteps:    r.readUint8(),
                stepNames:      Array.from({ length: 16 }, () => r.utf8String(NAME_LENGTH)),
            });
        },
    };
}

function midiGetButtonConfig(setupIndex, controlIndex) {
    return {
        payload: encodeRequest(constants.MIDI, constants.MIDI_GET_SWITCH_CONTROL_CONFIG, [setupIndex, controlIndex]),
        ...makeMidiButtonConfigHandler(setupIndex, controlIndex),
    };
}

function midiSetButtonConfig(setupIndex, controlIndex, config) {
    if (config.unconfigured) throw new Error('Cannot set a switch to unconfigured');
    const payload = [setupIndex, controlIndex, config.controlMode, config.controlChannel, config.controlParam,
        (config.nrpnAddress >> 8) & 0xFF, config.nrpnAddress & 0xFF,
        (config.minValue >> 8) & 0xFF, config.minValue & 0xFF,
        (config.maxValue >> 8) & 0xFF, config.maxValue & 0xFF,
        ...util.toNullPaddedAndTerminatedString(config.controlName, NAME_LENGTH),
        config.colorScheme, config.ledOnColor, config.ledOffColor, config.hapticMode, config.hapticSteps];
    writeConfigNames(payload, config.stepNames);
    return configUpdateRequest(encodeRequest(constants.MIDI, constants.MIDI_SET_SWITCH_CONTROL_CONFIG, payload));
}

function midiClearKnobConfig(setupIndex, controlIndex) {
    return configUpdateRequest(encodeRequest(constants.MIDI, constants.MIDI_CLEAR_CONTROL_CONFIG, [setupIndex, CONTROL_TYPE_KNOB, controlIndex]));
}

function midiClearButtonConfig(setupIndex, controlIndex) {
    return configUpdateRequest(encodeRequest(constants.MIDI, constants.MIDI_CLEAR_CONTROL_CONFIG, [setupIndex, CONTROL_TYPE_SWITCH, controlIndex]));
}

//
// PLUGIN
//

function makePluginHandler() {
    return {
        expectBytes: 22,
        errorHandler: makeUnconfiguredErrorHandler(() => ({ unconfigured: true })),
        handler: (data, resolve) => {
            const r = makePayloadReader(data);
            resolve({ pluginHash: r.subarray(PLUGIN_HASH_LENGTH), pluginName: r.utf8String(NAME_LENGTH), pluginType: r.readUint8() });
        },
    };
}

function pluginGetCurrentPlugin() {
    return {
        payload: encodeRequest(constants.PLUGIN, constants.PLUGIN_GET_CURRENT_PLUGIN),
        expectBytes: 23,
        errorHandler: makeUnconfiguredErrorHandler(() => ({ unconfigured: true })),
        handler: (data, resolve) => {
            const r = makePayloadReader(data);
            resolve({
                pluginHash: r.subarray(PLUGIN_HASH_LENGTH),
                pluginName: r.utf8String(NAME_LENGTH),
                pluginType: r.readUint8(),
                dawType:    r.readUint8(),
            });
        },
    };
}

function pluginGetFirstPlugin() {
    return { payload: encodeRequest(constants.PLUGIN, constants.PLUGIN_GET_FIRST_PLUGIN), ...makePluginHandler() };
}

function pluginGetNextPlugin() {
    return { payload: encodeRequest(constants.PLUGIN, constants.PLUGIN_GET_NEXT_PLUGIN), ...makePluginHandler() };
}

function pluginGetPlugin(pluginHash) {
    return {
        payload: encodeRequest(constants.PLUGIN, constants.PLUGIN_GET_PLUGIN, [...pluginHash]),
        expectBytes: 21,
        errorHandler: makeUnconfiguredErrorHandler(() => ({ unconfigured: true })),
        handler: (data, resolve) => {
            const r = makePayloadReader(data);
            resolve({ pluginHash: r.subarray(PLUGIN_HASH_LENGTH), pluginName: r.utf8String(NAME_LENGTH) });
        },
    };
}

function pluginAddPlugin(pluginHash, name) {
    return configUpdateRequest(
        encodeRequest(constants.PLUGIN, constants.PLUGIN_ADD_PLUGIN, [...pluginHash, ...util.toNullPaddedAndTerminatedString(name, NAME_LENGTH)]));
}

function pluginSetPluginName(pluginHash, name) {
    return configUpdateRequest(
        encodeRequest(constants.PLUGIN, constants.PLUGIN_SET_PLUGIN_NAME, [...pluginHash, ...util.toNullPaddedAndTerminatedString(name, NAME_LENGTH)]));
}

function pluginClearPlugin(pluginHash) {
    return configUpdateRequest(encodeRequest(constants.PLUGIN, constants.PLUGIN_CLEAR_PLUGIN, [...pluginHash]));
}

function makePluginKnobConfigHandler(pluginHash, controlIndex) {
    return {
        expectBytes: 40 + 16 * NAME_LENGTH,
        errorHandler: makeUnconfiguredErrorHandler(() =>
            ({ type: 'PLUGIN', pluginHash, controlIndex, unconfigured: true })),
        handler: (data, resolve) => {
            const r = makePayloadReader(data);
            resolve({
                type:           'PLUGIN',
                pluginHash:     r.subarray(PLUGIN_HASH_LENGTH),
                controlIndex:   r.readUint8(),
                mappedParam:    r.readUint16(),
                paramHash:      r.subarray(PARAM_HASH_LENGTH),
                macroParam:     r.readUint8() === 1,
                minValue:       r.readUint16(),
                maxValue:       r.readUint16(),
                controlName:    r.utf8String(NAME_LENGTH),
                colorScheme:    r.readUint8(),
                hapticMode:     r.readUint8(),
                hapticIndent1:  r.readUint8(),
                hapticIndent2:  r.readUint8(),
                hapticSteps:    r.readUint8(),
                stepNames:      Array.from({ length: 16 }, () => r.utf8String(NAME_LENGTH)),
            });
        },
    };
}

function pluginGetKnobConfig(pluginHash, controlIndex) {
    return {
        payload: encodeRequest(constants.PLUGIN, constants.PLUGIN_GET_KNOB_CONFIG, [...pluginHash, controlIndex]),
        ...makePluginKnobConfigHandler(pluginHash, controlIndex),
    };
}

function pluginSetKnobConfig(pluginHash, controlIndex, config) {
    if (config.unconfigured) throw new Error('Cannot set a knob to unconfigured');
    const payload = [[...pluginHash], controlIndex,
        (config.mappedParam >> 8) & 0xFF, config.mappedParam & 0xFF,
        [...config.paramHash], config.macroParam ? 1 : 0,
        (config.minValue >> 8) & 0xFF, config.minValue & 0xFF,
        (config.maxValue >> 8) & 0xFF, config.maxValue & 0xFF,
        ...util.toNullPaddedAndTerminatedString(config.controlName, NAME_LENGTH),
        config.colorScheme, config.hapticMode, config.hapticIndent1, config.hapticIndent2, config.hapticSteps].flat();
    writeConfigNames(payload, config.stepNames);
    return configUpdateRequest(encodeRequest(constants.PLUGIN, constants.PLUGIN_SET_KNOB_CONFIG, payload));
}

function makePluginButtonConfigHandler(pluginHash, controlIndex) {
    return {
        expectBytes: 37 + 16 * NAME_LENGTH,
        errorHandler: makeUnconfiguredErrorHandler(() =>
            ({ type: 'PLUGIN', pluginHash, controlIndex, unconfigured: true })),
        handler: (data, resolve) => {
            const r = makePayloadReader(data);
            resolve({
                type:           'PLUGIN',
                pluginHash:     r.subarray(PLUGIN_HASH_LENGTH),
                controlIndex:   r.readUint8(),
                mappedParam:    r.readUint16(),
                paramHash:      r.subarray(PARAM_HASH_LENGTH),
                minValue:       r.readUint8(),
                maxValue:       r.readUint8(),
                controlName:    r.utf8String(NAME_LENGTH),
                colorScheme:    r.readUint8(),
                ledOnColor:     r.readUint8(),
                ledOffColor:    r.readUint8(),
                hapticMode:     r.readUint8(),
                hapticSteps:    r.readUint8(),
                stepNames:      Array.from({ length: 16 }, () => r.utf8String(NAME_LENGTH)),
            });
        },
    };
}

function pluginGetButtonConfig(pluginHash, controlIndex) {
    return {
        payload: encodeRequest(constants.PLUGIN, constants.PLUGIN_GET_SWITCH_CONFIG, [...pluginHash, controlIndex]),
        ...makePluginButtonConfigHandler(pluginHash, controlIndex),
    };
}

function pluginSetButtonConfig(pluginHash, controlIndex, config) {
    if (config.unconfigured) throw new Error('Cannot set a switch to unconfigured');
    const payload = [[...pluginHash], controlIndex,
        (config.mappedParam >> 8) & 0xFF, config.mappedParam & 0xFF,
        [...config.paramHash], config.minValue, config.maxValue,
        ...util.toNullPaddedAndTerminatedString(config.controlName, NAME_LENGTH),
        config.colorScheme, config.ledOnColor, config.ledOffColor, config.hapticMode, config.hapticSteps].flat();
    writeConfigNames(payload, config.stepNames);
    return configUpdateRequest(encodeRequest(constants.PLUGIN, constants.PLUGIN_SET_SWITCH_CONFIG, payload));
}

function pluginClearKnobConfig(pluginHash, controlIndex) {
    return configUpdateRequest(encodeRequest(constants.PLUGIN, constants.PLUGIN_CLEAR_CONTROL_CONFIG, [...pluginHash, CONTROL_TYPE_KNOB, controlIndex]));
}

function pluginClearButtonConfig(pluginHash, controlIndex) {
    return configUpdateRequest(encodeRequest(constants.PLUGIN, constants.PLUGIN_CLEAR_CONTROL_CONFIG, [...pluginHash, CONTROL_TYPE_SWITCH, controlIndex]));
}

//
// MAINTENANCE
//

function maintenanceRebootRequest() {
    return {
        payload: encodeRequest(constants.MAINTENANCE, constants.MAINTENANCE_ENTER_MAINTENANCE),
        expectBytes: 0,
        handler: () => ({
            payload: encodeRequest(constants.MAINTENANCE, constants.MAINTENANCE_ENTER_BOOTLOADER, [process.platform === 'win32' ? 1 : 0]),
            expectBytes: 0,
            handler: () => undefined,
        }),
    };
}

//
// Device-initiated commands -> event objects.
//

function handleCommand(command, subcommand, data) {
    switch (command) {
        case constants.GENERAL:
            if (subcommand === constants.GENERAL_SET_ATARI_MODE) {
                const mode = data[0];
                if (mode >= MODE_NAMES.length) return null;
                return { kind: 'modeChanged', mode: MODE_NAMES[mode], firstVisibleControlIndex: data[1] };
            }
            break;
        case constants.MIDI:
            if (subcommand === constants.MIDI_SET_SETUP)
                return { kind: 'midiSetupChanged', setupIndex: data[0] };
            if (subcommand === constants.MIDI_CONTROL_LEARNED) {
                const { controlType, controlIndex } = { controlType: data[1], controlIndex: data[2] };
                if (controlType !== CONTROL_TYPE_KNOB && controlType !== CONTROL_TYPE_SWITCH)
                    return null;
                return { kind: 'midiControlLearned', setupIndex: data[0], controlType, controlIndex };
            }
            break;
        case constants.PLUGIN:
            if (subcommand === constants.PLUGIN_SET_PLUGIN)
                return { kind: 'pluginChanged', pluginHash: Uint8Array.from(data.subarray(0, PLUGIN_HASH_LENGTH)) };
            if (subcommand === constants.PLUGIN_CONTROL_LEARNED) {
                const pluginHash = Uint8Array.from(data.subarray(0, PLUGIN_HASH_LENGTH));
                const { controlType, controlIndex } = { controlType: data[8], controlIndex: data[9] };
                if (controlType !== CONTROL_TYPE_KNOB && controlType !== CONTROL_TYPE_SWITCH)
                    return null;
                return { kind: 'pluginControlLearned', pluginHash, controlType, controlIndex };
            }
            break;
    }
    return null;
}

export const protocol = {
    ...constants,
    CONTROL_TYPE_KNOB,
    CONTROL_TYPE_SWITCH,
    encodeRequest,

    handleCommand,

    getVersion,
    getMode,
    setMode,
    factoryReset,

    midiGetCurrentSetup,
    midiGetSetup,
    midiSetSetup,
    midiSetSetupName,
    midiGetKnobConfig,
    midiSetKnobConfig,
    midiGetButtonConfig,
    midiSetButtonConfig,
    midiClearKnobConfig,
    midiClearButtonConfig,

    pluginGetCurrentPlugin,
    pluginGetFirstPlugin,
    pluginGetNextPlugin,
    pluginGetPlugin,
    pluginAddPlugin,
    pluginSetPluginName,
    pluginClearPlugin,
    pluginGetKnobConfig,
    pluginSetKnobConfig,
    pluginGetButtonConfig,
    pluginSetButtonConfig,
    pluginClearKnobConfig,
    pluginClearButtonConfig,

    maintenanceRebootRequest,
};
