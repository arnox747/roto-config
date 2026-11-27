//
// Firmware manifest: the firmware version this app build was made for.
// The device's reported version is checked against it on connect; on a
// mismatch the app warns that it may not function properly and keeps
// operating — it bundles no firmware and never flashes the device.
//

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isDev = process.env.NODE_ENV !== 'production';
const firmwareRoot = path.join(isDev ? path.join(__dirname, '..') : process.resourcesPath, 'firmware');
const manifestJson = JSON.parse(await readFile(path.join(firmwareRoot, 'manifest.json'), 'utf-8'));

export function getFirmwareManifest() {
    return manifestJson;
}
