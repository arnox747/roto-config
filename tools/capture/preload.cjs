// Throwaway: fake backend mirroring test/dom-shim.mjs, so the real
// frontend runs in a real Chromium for visual debugging.
const calls = [];
const listeners = {};
const ok = (v) => async () => v;
const push = (name) => async (...a) => calls.push([name, ...a]);
const configuredMidiKnob = (si, ci) => ({
    type: 'MIDI', setupIndex: si, controlIndex: ci, controlMode: 0, controlChannel: 1,
    controlParam: 7, nrpnAddress: 0, minValue: 0, maxValue: 127, controlName: 'Knob A',
    colorScheme: 1, hapticMode: 0, hapticIndent1: 255, hapticIndent2: 255, hapticSteps: 0,
    stepNames: Array(16).fill(''),
});
const PLUGIN_HASH = [1, 2, 3, 4, 5, 6, 7, 8];
const pluginIter = { entries: [
    { pluginHash: PLUGIN_HASH, pluginName: 'MyPlugin', pluginType: 0 },
    { pluginHash: [9, 9, 9, 9, 9, 9, 9, 9], pluginName: 'Vintage Delay', pluginType: 0 },
], cursor: 0 };

const backend = {
    on: (ev, cb) => { (listeners[ev] ||= []).push(cb); },
    onFrontendReady: push('onFrontendReady'),
    getVersion: ok({ major: 3, minor: 2, patch: 0, commit: 'dcf8018' }),
    getMode: ok({ mode: "PLUGIN", firstVisibleControlIndex: 0 }),
    setMode: push('setMode'),
    midiGetCurrentSetup: ok({ setupIndex: 0, setupName: 'SETUP 01' }),
    midiGetSetup: ok({ setupIndex: 0, setupName: 'SETUP 01' }),
    midiSetSetupName: push('midiSetSetupName'),
    midiGetKnobConfig: async (si, ci) => { calls.push(['midiGetKnobConfig', si, ci]); return ci === 0 ? configuredMidiKnob(si, ci) : { type: 'MIDI', setupIndex: si, controlIndex: ci, unconfigured: true }; },
    midiGetButtonConfig: async (si, ci) => { calls.push(['midiGetButtonConfig', si, ci]); return { type: 'MIDI', setupIndex: si, controlIndex: ci, unconfigured: true }; },
    midiSetKnobConfig: push('midiSetKnobConfig'),
    midiSetButtonConfig: push('midiSetButtonConfig'),
    midiClearKnobConfig: push('midiClearKnobConfig'),
    midiClearButtonConfig: push('midiClearButtonConfig'),
    pluginGetCurrentPlugin: ok({ pluginHash: PLUGIN_HASH, pluginName: 'MyPlugin', pluginType: 0 }),
    pluginGetFirstPlugin: async () => { pluginIter.cursor = 1; return pluginIter.entries[0] || { unconfigured: true }; },
    pluginGetNextPlugin: async () => pluginIter.entries[pluginIter.cursor++] || { unconfigured: true },
    pluginGetPlugin: ok({ unconfigured: true }),
    pluginGetKnobConfig: async (h, ci) => { calls.push(['pluginGetKnobConfig', h, ci]); return { type: 'PLUGIN', pluginHash: h, controlIndex: ci, controlMode: 0, mappedParam: 4, paramHash: [1, 1, 1, 1, 1, 1, 1, 1], macroParam: false, minValue: 0, maxValue: 16383, controlName: 'Mix', colorScheme: 56, hapticMode: 0, hapticIndent1: 255, hapticIndent2: 255, hapticSteps: 0, stepNames: Array(16).fill('') }; },
    pluginGetButtonConfig: async (h, ci) => { calls.push(['pluginGetButtonConfig', h, ci]); return { type: 'PLUGIN', pluginHash: h, controlIndex: ci, unconfigured: true }; },
    pluginSetKnobConfig: push('pluginSetKnobConfig'),
    pluginSetButtonConfig: push('pluginSetButtonConfig'),
    pluginClearKnobConfig: push('pluginClearKnobConfig'),
    pluginClearButtonConfig: push('pluginClearButtonConfig'),
    saveProfile: async (name, text) => { calls.push(['saveProfile', name, text]); return name; },
    loadProfile: async () => { calls.push('loadProfile'); return null; },
    pluginAddPlugin: push('pluginAddPlugin'),
    pluginSetPluginName: push('pluginSetPluginName'),
    pluginClearPlugin: push('pluginClearPlugin'),
    factoryReset: push('factoryReset'),
    showTextInputDialog: ok({ response: 'NewName' }),
    showColorPickerDialog: ok({ response: 5 }),
    showNotePickerDialog: ok({ response: 60 }),
    dialogGetConfig: () => ({}),
    dialogCancel: () => {},
    dialogOk: push('dialogOk'),
    openUrl: push('openUrl'),
};

require('electron').contextBridge.exposeInMainWorld('backend', backend);

// Simulate a connect shortly after the page scripts have wired listeners.
setTimeout(async () => {
    for (const cb of listeners['connected'] || []) await cb();
    for (const cb of listeners['mode'] || []) await cb({ mode: "PLUGIN" });
}, 400);

// Console mirror so we can see renderer errors from the main process.
const orig = console.log;
console.log = (...a) => { try { require('electron').ipcRenderer.send('dbg-log', a.map(String).join(' ')); } catch {} orig(...a); };
window.addEventListener('error', (e) => { try { require('electron').ipcRenderer.send('dbg-log', 'WINDOW ERROR: ' + e.message + ' @ ' + e.filename + ':' + e.lineno); } catch {} });

window.addEventListener('unhandledrejection', (e) => { try { require('electron').ipcRenderer.send('dbg-log', 'UNHANDLED REJECTION: ' + (e.reason && (e.reason.stack || e.reason.message) || e.reason)); } catch {} });
window.addEventListener('error', (e) => { try { require('electron').ipcRenderer.send('dbg-log', 'WINDOW ERROR: ' + e.message + ' @ ' + (e.filename||'') + ':' + e.lineno); } catch {} });
