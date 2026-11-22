//
// Serialising and deserialising admin port binary messages.
//
// Wire layout: 0x5A cmd sub len16be data... (host to device),
//              0xA5 code data...            (device to host).
//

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
    MIDI_SET_SETUP_NAME:          0x03,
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

export const protocol = {
    ...constants,
    CONTROL_TYPE_KNOB,
    CONTROL_TYPE_SWITCH,
    encodeRequest,
};
