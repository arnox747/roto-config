//
// Firmware manifest: the firmware version this app build was made for.
// The device's reported version is checked against it on connect; on a
// mismatch the app warns that it may not function properly and keeps
// operating — it bundles no firmware and never flashes the device.
//

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Packaged builds carry firmware/ in Contents/Resources (extraResources);
// dev mode reads the repo's firmware/ dir. NODE_ENV is not a reliable
// discriminator — electron-builder does not set it at runtime — so probe
// the packaged location directly and fall back to the dev one.
const hasPackagedFirmware = Boolean(
    process.resourcesPath
    && existsSync(path.join(process.resourcesPath, 'firmware', 'manifest.json'))
);
const firmwareRoot = hasPackagedFirmware
    ? path.join(process.resourcesPath, 'firmware')
    : path.join(__dirname, '..', 'firmware');
const manifestJson = JSON.parse(await readFile(path.join(firmwareRoot, 'manifest.json'), 'utf-8'));

export function getFirmwareManifest() {
    return manifestJson;
}
