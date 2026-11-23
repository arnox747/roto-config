//
// Main → renderer bridge: event sends, the shared log channel, and
// renderer-invoked channel registration.
//

import { ipcMain } from 'electron';

let mainWindow = null;
const earlyLogs = [];

export function setWindow(window) {
    mainWindow = window;
    if (earlyLogs.length > 0 && window && !window.isDestroyed()) {
        for (const message of earlyLogs)
            window.webContents.send('log', message);
        earlyLogs.length = 0;
    }
}

export function send(channel, payload) {
    if (mainWindow && !mainWindow.isDestroyed())
        mainWindow.webContents.send(channel, payload);
}

export function log(message) {
    const line = typeof message === 'string' ? message : JSON.stringify(message);
    console.log(line);
    if (mainWindow && !mainWindow.isDestroyed())
        mainWindow.webContents.send('log', line);
    else
        earlyLogs.push(line);
}

export function handle(channel, handler) {
    ipcMain.handle(channel, handler);
}
