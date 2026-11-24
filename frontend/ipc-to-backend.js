//
// Render-side bridge to the main process (preload, context isolation).
// Exposes a global `backend` object: device/protocol invocations, dialogs,
// and event registration for main → renderer pushes.
//

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld(
    'backend',
    {
        onFrontendReady: () => ipcRenderer.invoke('onFrontendReady'),

        openUrl: (url) => ipcRenderer.invoke('openUrl', url),

        // GENERAL

        getVersion: () => ipcRenderer.invoke('device:getVersion'),
        getMode: () => ipcRenderer.invoke('device:getMode'),
        setMode: (mode, firstVisibleControlIndex) => ipcRenderer.invoke('device:setMode', mode, firstVisibleControlIndex),
        factoryReset: () => ipcRenderer.invoke('device:factoryReset'),

        // MIDI

        midiGetCurrentSetup: () => ipcRenderer.invoke('midi:getCurrentSetup'),
        midiGetSetup: (setupIndex) => ipcRenderer.invoke('midi:getSetup', setupIndex),
        midiSetSetup: (setupIndex) => ipcRenderer.invoke('midi:setSetup', setupIndex),
        midiSetSetupName: (setupIndex, name) => ipcRenderer.invoke('midi:setSetupName', setupIndex, name),
        midiGetKnobConfig: (setupIndex, index) => ipcRenderer.invoke('midi:getKnobConfig', setupIndex, index),
        midiSetKnobConfig: (setupIndex, index, config) => ipcRenderer.invoke('midi:setKnobConfig', setupIndex, index, config),
        midiGetButtonConfig: (setupIndex, index) => ipcRenderer.invoke('midi:getButtonConfig', setupIndex, index),
        midiSetButtonConfig: (setupIndex, index, config) => ipcRenderer.invoke('midi:setButtonConfig', setupIndex, index, config),
        midiClearKnobConfig: (setupIndex, index) => ipcRenderer.invoke('midi:clearKnobConfig', setupIndex, index),
        midiClearButtonConfig: (setupIndex, index) => ipcRenderer.invoke('midi:clearButtonConfig', setupIndex, index),

        // PLUGIN

        pluginGetCurrentPlugin: () => ipcRenderer.invoke('plugin:getCurrent'),
        pluginGetFirstPlugin: () => ipcRenderer.invoke('plugin:getFirst'),
        pluginGetNextPlugin: () => ipcRenderer.invoke('plugin:getNext'),
        pluginGetPlugin: (pluginHash) => ipcRenderer.invoke('plugin:get', pluginHash),
        pluginAddPlugin: (pluginHash, pluginName) => ipcRenderer.invoke('plugin:add', pluginHash, pluginName),
        pluginSetPluginName: (pluginHash, name) => ipcRenderer.invoke('plugin:setName', pluginHash, name),
        pluginClearPlugin: (pluginHash) => ipcRenderer.invoke('plugin:clear', pluginHash),
        pluginGetKnobConfig: (pluginHash, index) => ipcRenderer.invoke('plugin:getKnobConfig', pluginHash, index),
        pluginSetKnobConfig: (pluginHash, index, config) => ipcRenderer.invoke('plugin:setKnobConfig', pluginHash, index, config),
        pluginGetButtonConfig: (pluginHash, index) => ipcRenderer.invoke('plugin:getButtonConfig', pluginHash, index),
        pluginSetButtonConfig: (pluginHash, index, config) => ipcRenderer.invoke('plugin:setButtonConfig', pluginHash, index, config),
        pluginClearKnobConfig: (pluginHash, index) => ipcRenderer.invoke('plugin:clearKnobConfig', pluginHash, index),
        pluginClearButtonConfig: (pluginHash, index) => ipcRenderer.invoke('plugin:clearButtonConfig', pluginHash, index),
        saveProfile: (defaultName, text) => ipcRenderer.invoke('profile:save', defaultName, text),
        loadProfile: () => ipcRenderer.invoke('profile:load'),

        // DIALOGS

        showTextInputDialog: (message, defaultValue) => ipcRenderer.invoke('dialog:textInput', message, defaultValue),
        showColorPickerDialog: (message, defaultColor) => ipcRenderer.invoke('dialog:colorPicker', message, defaultColor),
        showNotePickerDialog: (message) => ipcRenderer.invoke('dialog:notePicker', message),
        dialogGetConfig: () => ipcRenderer.invoke('dialogGetConfig'),
        dialogCancel: () => ipcRenderer.invoke('dialogCancel'),
        dialogOk: (response) => ipcRenderer.invoke('dialogOk', response),

        // Main → renderer events
        on: (eventName, callback) => {
            ipcRenderer.on(eventName, (event, ...args) => callback(...args));
        },
    });
