//
// Serial transport for the admin port: framing state machine,
// one-in-flight FIFO request queue, response timeouts.
//

import { protocol } from './protocol.mjs';

const RESPONSE_TIMEOUT_MS = 10000;

const WAIT_MESSAGE = 0;
const WAIT_CMD = 1;
const WAIT_SUB = 2;
const WAIT_CMD_LEN_MSB = 3;
const WAIT_CMD_LEN_LSB = 4;
const WAIT_CMD_DATA = 5;
const WAIT_RESP_CODE = 6;
const WAIT_RESP_DATA = 7;

// Dispatch a device-initiated command frame to the event sink.
function dispatchCommand(events, command, subcommand, data) {
    const event = protocol.handleCommand(command, subcommand, data);
    if (!event) return;
    switch (event.kind) {
        case 'modeChanged':
            events.onModeChanged?.(event.mode, event.firstVisibleControlIndex);
            break;
        case 'midiSetupChanged':
            events.onMidiSetupChanged?.(event.setupIndex);
            break;
        case 'midiControlLearned':
            events.onMidiControlLearned?.(event.setupIndex, event.controlType, event.controlIndex);
            break;
        case 'pluginChanged':
            events.onPluginChanged?.(event.pluginHash);
            break;
        case 'pluginControlLearned':
            events.onPluginControlLearned?.(event.pluginHash, event.controlType, event.controlIndex);
            break;
    }
}

export async function connectDevice({ id, createPort, events }) {
    const port = createPort();

    let state = WAIT_MESSAGE;
    let inBuffer = Buffer.alloc(0);
    let command, subcommand, commandDataToRead, commandData;
    let responseCode;
    let responseDataToRead, responseData;

    // One entry: { request, resolve, reject }
    const requestQueue = [];
    let requestInFlight = false;
    let timeoutTimer = null;
    let closed = false;

    function clearResponseTimeout() {
        if (timeoutTimer) {
            clearTimeout(timeoutTimer);
            timeoutTimer = null;
        }
    }

    function failCurrent(err) {
        if (!requestQueue.length) return;
        const entry = requestQueue.shift();
        clearResponseTimeout();
        requestInFlight = false;
        entry.reject(err);
        state = WAIT_MESSAGE;
        considerSendingRequest();
    }

    function completeCurrent(errCode, data) {
        const { request, resolve, reject } = requestQueue.shift();
        clearResponseTimeout();
        requestInFlight = false;

        if (errCode !== protocol.MESSAGE_RESPONSE_OK) {
            // Some commands treat specific response codes as an expected
            // non-fatal condition (e.g. reading an unconfigured control).
            if (request.errorHandler)
                request.errorHandler(errCode, resolve, reject);
            else
                reject(errCode);
        } else if (request.handler) {
            let continuation = null;
            try {
                continuation = request.handler(data, resolve, reject);
            } catch (err) {
                reject(err);
            }
            if (continuation) {
                // The handler returned the next stage of a multi-message
                // transaction: run it before anything else in the queue.
                requestQueue.unshift({ request: continuation, resolve, reject });
                if (continuation.payload) {
                    considerSendingRequest();
                    return;
                }
                state = WAIT_RESP_DATA;
                return;
            }
            // Terminal stage: resolving is a no-op if the handler already
            // settled the promise with a decoded value.
            resolve(data);
        } else {
            resolve(data);
        }

        considerSendingRequest();
    }

    function considerSendingRequest() {
        if (closed || !requestQueue.length || requestInFlight)
            return;

        const { request } = requestQueue[0];
        if (!request.payload)
            return;

        requestInFlight = true;
        clearResponseTimeout();
        timeoutTimer = setTimeout(
            () => failCurrent(new Error('Request timed out')),
            request.timeoutMs ?? RESPONSE_TIMEOUT_MS);
        port.write(request.payload, (err) => {
            if (err)
                failCurrent(err);
        });
    }

    function onData(chunk) {
        inBuffer = Buffer.concat([inBuffer, chunk]);

        let lastInBufferLength = -1;
        while (inBuffer.length) {
            // Guard against a state machine that stops making progress.
            if (inBuffer.length === lastInBufferLength)
                return;
            lastInBufferLength = inBuffer.length;

            switch (state) {
                case WAIT_MESSAGE: {
                    const messageType = inBuffer[0];
                    inBuffer = inBuffer.subarray(1);
                    if (messageType === protocol.MESSAGE_COMMAND)
                        state = WAIT_CMD;
                    else if (messageType === protocol.MESSAGE_RESPONSE)
                        state = WAIT_RESP_CODE;
                    // else: ignore stray byte
                    break;
                }

                case WAIT_CMD:
                    command = inBuffer[0];
                    inBuffer = inBuffer.subarray(1);
                    state = WAIT_SUB;
                    break;

                case WAIT_SUB:
                    subcommand = inBuffer[0];
                    inBuffer = inBuffer.subarray(1);
                    state = WAIT_CMD_LEN_MSB;
                    break;

                case WAIT_CMD_LEN_MSB:
                    const msb = inBuffer[0];
                    inBuffer = inBuffer.subarray(1);
                    commandDataToRead = msb << 8;
                    state = WAIT_CMD_LEN_LSB;
                    break;

                case WAIT_CMD_LEN_LSB: {
                    commandDataToRead |= inBuffer[0];
                    inBuffer = inBuffer.subarray(1);
                    commandData = Buffer.alloc(0);
                    if (commandDataToRead === 0) {
                        state = WAIT_MESSAGE;
                        dispatchCommand(events, command, subcommand, new Uint8Array(commandData));
                    } else {
                        state = WAIT_CMD_DATA;
                    }
                    break;
                }

                case WAIT_CMD_DATA: {
                    if (inBuffer.length < commandDataToRead) {
                        commandData = Buffer.concat([commandData, inBuffer]);
                        commandDataToRead -= inBuffer.length;
                        inBuffer = Buffer.alloc(0);
                        break;
                    }
                    commandData = Buffer.concat([commandData, inBuffer.subarray(0, commandDataToRead)]);
                    inBuffer = inBuffer.subarray(commandDataToRead);
                    state = WAIT_MESSAGE;
                    dispatchCommand(events, command, subcommand, new Uint8Array(commandData));
                    break;
                }

                case WAIT_RESP_CODE: {
                    responseCode = inBuffer[0];
                    inBuffer = inBuffer.subarray(1);

                    if (!requestQueue.length) {
                        // Unexpected response; drop it and resynchronise.
                        state = WAIT_MESSAGE;
                        break;
                    }

                    const { request } = requestQueue[0];
                    if (responseCode !== protocol.MESSAGE_RESPONSE_OK) {
                        state = WAIT_MESSAGE;
                        completeCurrent(responseCode, null);
                        break;
                    }

                    if (request.expectBytes === 0) {
                        state = WAIT_MESSAGE;
                        completeCurrent(responseCode, Buffer.alloc(0));
                        break;
                    }

                    responseDataToRead = request.expectBytes;
                    responseData = Buffer.alloc(0);
                    state = WAIT_RESP_DATA;
                    break;
                }

                case WAIT_RESP_DATA: {
                    if (inBuffer.length < responseDataToRead) {
                        responseData = Buffer.concat([responseData, inBuffer]);
                        responseDataToRead -= inBuffer.length;
                        inBuffer = Buffer.alloc(0);
                        break;
                    }
                    responseData = Buffer.concat([responseData, inBuffer.subarray(0, responseDataToRead)]);
                    inBuffer = inBuffer.subarray(responseDataToRead);
                    state = WAIT_MESSAGE;
                    completeCurrent(responseCode, responseData);
                    break;
                }
            }
        }
    }

    function onPortClose() {
        if (closed) return;
        closed = true;
        clearResponseTimeout();
        requestInFlight = false;
        const error = new Error('Device disconnected');
        for (const entry of requestQueue.splice(0))
            entry.reject(error);
        events.onDisconnected?.({ id });
    }

    port.on('data', onData);
    port.on('close', onPortClose);
    port.on('error', onPortClose);

    await new Promise((resolve, reject) => {
        port.once('open', resolve);
        port.once('error', reject);
        port.open();
    });

    // Send a request { payload, expectBytes, handler?, errorHandler?, timeoutMs? }.
    // A handler that returns a new request descriptor continues the
    // transaction (used for START / write / END config updates).
    function sendRequest(request, timeoutMs) {
        return new Promise((resolve, reject) => {
            if (closed) {
                reject(new Error('Device is not connected'));
                return;
            }
            requestQueue.push({ request: timeoutMs ? { ...request, timeoutMs } : request, resolve, reject });
            considerSendingRequest();
        });
    }

    // The device can hold a response until the next transmission (observed
    // on v4.1.0 firmware): the first query times out, and a same-command
    // re-send flushes the held frame, which decodes correctly against this
    // retry. Reads are idempotent, so retrying once on failure is safe;
    // writes are deliberately NOT retried (a held write response does not
    // mean the write did not happen, so a re-send could double-apply). Any
    // late duplicate response is dropped by the unexpected-response resync.
    function sendReadWithRetry(buildRequest) {
        return async () => {
            try {
                return await sendRequest(buildRequest());
            } catch {
                return await sendRequest(buildRequest());
            }
        };
    }

    return {
        id,

        isConnected: () => port.isOpen && !closed,

        request: sendRequest,

        close: () => {
            closed = true;
            clearResponseTimeout();
            requestInFlight = false;
            const error = new Error('Device disconnected');
            for (const entry of requestQueue.splice(0))
                entry.reject(error);
            if (port.isOpen)
                port.close();
            events.onDisconnected?.({ id });
        },

        getVersion: sendReadWithRetry(protocol.getVersion),
        getMode: sendReadWithRetry(protocol.getMode),
        setMode: (mode, firstVisibleControlIndex) => sendRequest(protocol.setMode(mode, firstVisibleControlIndex)),
        factoryReset: () => sendRequest(protocol.factoryReset()),

        // MIDI

        midiGetCurrentSetup: () => sendRequest(protocol.midiGetCurrentSetup()),
        midiGetSetup: (setupIndex) => sendRequest(protocol.midiGetSetup(setupIndex)),
        midiSetSetup: (setupIndex) => sendRequest(protocol.midiSetSetup(setupIndex)),
        midiSetSetupName: (setupIndex, setupName) => sendRequest(protocol.midiSetSetupName(setupIndex, setupName)),
        midiGetKnobConfig: (setupIndex, index) => sendRequest(protocol.midiGetKnobConfig(setupIndex, index)),
        midiSetKnobConfig: (setupIndex, index, config) => sendRequest(protocol.midiSetKnobConfig(setupIndex, index, config)),
        midiGetButtonConfig: (setupIndex, index) => sendRequest(protocol.midiGetButtonConfig(setupIndex, index)),
        midiSetButtonConfig: (setupIndex, index, config) => sendRequest(protocol.midiSetButtonConfig(setupIndex, index, config)),
        midiClearKnobConfig: (setupIndex, index) => sendRequest(protocol.midiClearKnobConfig(setupIndex, index)),
        midiClearButtonConfig: (setupIndex, index) => sendRequest(protocol.midiClearButtonConfig(setupIndex, index)),

        // PLUGIN

        pluginGetCurrentPlugin: () => sendRequest(protocol.pluginGetCurrentPlugin()),
        pluginGetFirstPlugin: () => sendRequest(protocol.pluginGetFirstPlugin()),
        pluginGetNextPlugin: () => sendRequest(protocol.pluginGetNextPlugin()),
        pluginGetPlugin: (pluginHash) => sendRequest(protocol.pluginGetPlugin(pluginHash)),
        pluginAddPlugin: (pluginHash, pluginName) => sendRequest(protocol.pluginAddPlugin(pluginHash, pluginName)),
        pluginSetPluginName: (pluginHash, name) => sendRequest(protocol.pluginSetPluginName(pluginHash, name)),
        pluginClearPlugin: (pluginHash) => sendRequest(protocol.pluginClearPlugin(pluginHash)),
        pluginGetKnobConfig: (pluginHash, index) => sendRequest(protocol.pluginGetKnobConfig(pluginHash, index)),
        pluginSetKnobConfig: (pluginHash, index, config) => sendRequest(protocol.pluginSetKnobConfig(pluginHash, index, config)),
        pluginGetButtonConfig: (pluginHash, index) => sendRequest(protocol.pluginGetButtonConfig(pluginHash, index)),
        pluginSetButtonConfig: (pluginHash, index, config) => sendRequest(protocol.pluginSetButtonConfig(pluginHash, index, config)),
        pluginClearKnobConfig: (pluginHash, index) => sendRequest(protocol.pluginClearKnobConfig(pluginHash, index)),
        pluginClearButtonConfig: (pluginHash, index) => sendRequest(protocol.pluginClearButtonConfig(pluginHash, index)),
    };
}
