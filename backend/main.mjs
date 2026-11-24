//
// Electron shell: app lifecycle, main + dialog windows, and the IPC wiring
// between the renderer and the serial/USB device backend.
//

import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, shell, dialog } from 'electron';
import { SerialPort } from 'serialport';
import { usb } from 'usb';

import { init as connectionInit, reset as connectionReset, getConnectedDevice } from './connection-manager.mjs';
import { setWindow, send, log, handle } from './ipc-to-frontend.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendPath = path.join(__dirname, '..', 'frontend');
const preloadPath = path.join(frontendPath, 'ipc-to-backend.js');

let mainWindow = null;

const dialogState = new Map(); // webContents id -> { config, resolve }

//
// Connection manager collaborators
//

const events = {
    onConnected: () => send('connected'),
    onDisconnected: () => send('disconnected'),
    onFirmwareUpdateRequired: () => send('firmware-update-required'),
    onFirmwareUpdating: () => send('firmware-updating'),
    onFirmwareUpdated: () => send('firmware-updated'),
    onFirmwareUpdateFailed: () => send('firmware-update-failed'),
    onModeChanged: (mode, firstVisibleControlIndex) => send('mode', { mode, firstVisibleControlIndex }),
    onMidiSetupChanged: (setupIndex) => send('midi-setup-changed', setupIndex),
    onMidiControlLearned: (setupIndex, controlType, controlIndex) => send('midi-control-learned', { setupIndex, controlType, controlIndex }),
    onPluginChanged: (pluginHash) => send('plugin-changed', pluginHash),
    onPluginControlLearned: (pluginHash, controlType, controlIndex) => send('plugin-control-learned', { pluginHash, controlType, controlIndex }),
};

const prompts = {
    async confirmFirmwareUpdate() {
        const { response } = await dialog.showMessageBox(mainWindow, {
            type: 'question',
            buttons: ['Confirm', 'Cancel'],
            defaultId: 0,
            cancelId: 1,
            title: 'Firmware Update',
            message: 'Roto Control Connected\n\nA new firmware update is available. Do you want to install it now?\n\nDo not disconnect while updating!',
        });
        return response === 0;
    },
    async inform(message) {
        await dialog.showMessageBox(mainWindow, {
            type: 'info',
            buttons: ['OK'],
            title: 'Firmware Update',
            message,
        });
    },
};

function startConnectionManager() {
    connectionReset();
    connectionInit({
        usb,
        ports: { list: () => SerialPort.list() },
        PortClass: SerialPort,
        prompts,
        events,
        appQuit: () => app.quit(),
    });
}

//
// Device channels: no device → logged rejection, never a crash
//

function deviceOnly(fn) {
    return (_e, ...args) => {
        const device = getConnectedDevice();
        if (!device) {
            log('No Roto device connected.');
            return null;
        }
        return fn(device, ...args);
    };
}

handle('onFrontendReady', () => startConnectionManager());
handle('openUrl', (_e, url) => shell.openExternal(url));

handle('device:getVersion', deviceOnly((d) => d.getVersion()));
handle('device:getMode', deviceOnly((d) => d.getMode()));
handle('device:setMode', deviceOnly((d, mode, firstVisibleControlIndex) => d.setMode(mode, firstVisibleControlIndex)));
handle('device:factoryReset', deviceOnly((d) => d.factoryReset()));

handle('midi:getCurrentSetup', deviceOnly((d) => d.midiGetCurrentSetup()));
handle('midi:getSetup', deviceOnly((d, setupIndex) => d.midiGetSetup(setupIndex)));
handle('midi:setSetup', deviceOnly((d, setupIndex) => d.midiSetSetup(setupIndex)));
handle('midi:setSetupName', deviceOnly((d, setupIndex, name) => d.midiSetSetupName(setupIndex, name)));
handle('midi:getKnobConfig', deviceOnly((d, setupIndex, index) => d.midiGetKnobConfig(setupIndex, index)));
handle('midi:setKnobConfig', deviceOnly((d, setupIndex, index, config) => d.midiSetKnobConfig(setupIndex, index, config)));
handle('midi:getButtonConfig', deviceOnly((d, setupIndex, index) => d.midiGetButtonConfig(setupIndex, index)));
handle('midi:setButtonConfig', deviceOnly((d, setupIndex, index, config) => d.midiSetButtonConfig(setupIndex, index, config)));
handle('midi:clearKnobConfig', deviceOnly((d, setupIndex, index) => d.midiClearKnobConfig(setupIndex, index)));
handle('midi:clearButtonConfig', deviceOnly((d, setupIndex, index) => d.midiClearButtonConfig(setupIndex, index)));

handle('plugin:getCurrent', deviceOnly((d) => d.pluginGetCurrentPlugin()));
handle('plugin:getFirst', deviceOnly((d) => d.pluginGetFirstPlugin()));
handle('plugin:getNext', deviceOnly((d) => d.pluginGetNextPlugin()));
handle('plugin:get', deviceOnly((d, pluginHash) => d.pluginGetPlugin(pluginHash)));
handle('plugin:add', deviceOnly((d, pluginHash, pluginName) => d.pluginAddPlugin(pluginHash, pluginName)));
handle('plugin:setName', deviceOnly((d, pluginHash, name) => d.pluginSetPluginName(pluginHash, name)));
handle('plugin:clear', deviceOnly((d, pluginHash) => d.pluginClearPlugin(pluginHash)));
handle('plugin:getKnobConfig', deviceOnly((d, pluginHash, index) => d.pluginGetKnobConfig(pluginHash, index)));
handle('plugin:setKnobConfig', deviceOnly((d, pluginHash, index, config) => d.pluginSetKnobConfig(pluginHash, index, config)));
handle('plugin:getButtonConfig', deviceOnly((d, pluginHash, index) => d.pluginGetButtonConfig(pluginHash, index)));
handle('plugin:setButtonConfig', deviceOnly((d, pluginHash, index, config) => d.pluginSetButtonConfig(pluginHash, index, config)));
handle('plugin:clearKnobConfig', deviceOnly((d, pluginHash, index) => d.pluginClearKnobConfig(pluginHash, index)));
handle('plugin:clearButtonConfig', deviceOnly((d, pluginHash, index) => d.pluginClearButtonConfig(pluginHash, index)));

//
// Plugin profile files — JSON export/import (format: roto-control-device-profiles/schema.md)
//

handle('profile:save', async (_e, defaultName, text) => {
    const { canceled, filePath } =
        await dialog.showSaveDialog(mainWindow, {
            title: 'Save plugin profile',
            defaultPath: path.join(os.homedir(), 'Documents', defaultName),
            buttonLabel: 'Save',
            filters: [{ name: 'JSON Files', extensions: ['json'] }, { name: 'All Files', extensions: ['*'] }],
        });
    if (canceled || !filePath) return null;
    fs.writeFileSync(filePath, text, 'utf8');
    log(`Profile saved to ${filePath}`);
    return filePath;
});

handle('profile:load', async () => {
    const { canceled, filePaths } =
        await dialog.showOpenDialog(mainWindow, {
            title: 'Load plugin profile',
            buttonLabel: 'Load',
            filters: [{ name: 'JSON Files', extensions: ['json'] }, { name: 'All Files', extensions: ['*'] }],
            properties: ['openFile'],
        });
    if (canceled || !filePaths.length) return null;
    log(`Profile loaded from ${filePaths[0]}`);
    return { filePath: filePaths[0], text: fs.readFileSync(filePaths[0], 'utf8') };
});

//
// Dialog windows (small, modal, on demand)
//

function createDialogWindow(page, width, height) {
    const win = new BrowserWindow({
        width,
        height,
        parent: mainWindow,
        modal: true,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        webPreferences: { preload: preloadPath, contextIsolation: true, nodeIntegration: false },
    });
    win.loadFile(path.join(frontendPath, `${page}.html`)).catch((error) => log(`Failed to load dialog page ${page}: ${error}`));
    return win;
}

function showInputDialog(page, width, height, config) {
    return new Promise((resolve) => {
        const win = createDialogWindow(page, width, height);
        dialogState.set(win.webContents.id, { config, resolve });
        win.on('closed', () => {
            const state = dialogState.get(win.webContents.id);
            dialogState.delete(win.webContents.id);
            state?.resolve(null); // dismissed without submitting
        });
    });
}

handle('dialog:textInput', (_e, message, defaultValue) => showInputDialog('dialog-text-input', 480, 220, { message, defaultValue }));
handle('dialog:colorPicker', (_e, message, defaultColor) => showInputDialog('dialog-color-picker', 480, 340, { message, defaultColor }));
handle('dialog:notePicker', (_e, message) => showInputDialog('dialog-note-picker', 480, 460, { message }));
handle('dialogGetConfig', (e) => dialogState.get(e.sender.id)?.config ?? null);
handle('dialogCancel', (e) => BrowserWindow.fromWebContents(e.sender)?.close());
handle('dialogOk', (e, response) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const state = dialogState.get(e.sender.id);
    dialogState.delete(e.sender.id);
    state?.resolve({ response });
    win?.close();
});

//
// App lifecycle
//

app.whenReady().then(() => {
    mainWindow = new BrowserWindow({
        title: 'roto-config',
        width: 1200,
        height: 768,
        webPreferences: { preload: preloadPath, contextIsolation: true, nodeIntegration: false },
    });
    setWindow(mainWindow);
    mainWindow.loadFile(path.join(frontendPath, 'index.html')).catch((error) => log(`Failed to load main page: ${error}`));
});

app.on('window-all-closed', () => app.quit());
