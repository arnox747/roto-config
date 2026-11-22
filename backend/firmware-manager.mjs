//
// Bundled firmware manifest + upgrade intent flow.
//
// The intent is registered when the user confirms an update (the device
// then reboots into pico-boot mode); performUpgrade() runs when the
// pico-boot USB device attaches and is a no-op otherwise.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';

import { makeUf2File } from './uf2.mjs';
import { Rp2040USBDevice } from './picoboot.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isDev = process.env.NODE_ENV !== 'production';
const firmwareRoot = path.join(isDev ? path.join(__dirname, '..') : process.resourcesPath, 'firmware');
const manifestJson = JSON.parse(await readFile(path.join(firmwareRoot, 'manifest.json'), 'utf-8'));
const firmwareFilepath = path.join(firmwareRoot, manifestJson.file);

let upgradeIntended = false;
let onComplete = null;

export function getFirmwareManifest() {
    return manifestJson;
}

export function registerUpgradeIntent(_onComplete) {
    upgradeIntended = true;
    onComplete = _onComplete;
}

export function abortUpgrade() {
    upgradeIntended = false;
}

export async function performUpgrade(device) {
    if (!upgradeIntended)
        return;

    try {
        const uf2 = makeUf2File(new Uint8Array(await readFile(firmwareFilepath)));
        const picoboot = new Rp2040USBDevice(device);
        await picoboot.open();
        await picoboot.firmwareInstall(
            uf2,
            (progress) => console.log(`Firmware install progress: ${Math.round(progress * 100)}%`),
            (error) => {
                console.error(error);
                throw error;
            });
    } catch (error) {
        abortUpgrade();
        throw error;
    }

    upgradeIntended = false;
    if (onComplete)
        onComplete();
}
