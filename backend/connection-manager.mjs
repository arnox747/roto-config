//
// Connection lifecycle: USB attach/detach watching triggers serial port
// polling; ports are grouped by location id (a device can expose a second
// debug-console port); the first device found is connected. On connect the
// firmware version is checked against the built-for version in the
// firmware/manifest — a mismatch warns the user that the app may not
// function properly, and the app keeps operating (it never flashes the
// device).
//
// All collaborators are injected so this module stays testable without
// Electron.

import { connectDevice } from './device.mjs';
import { getFirmwareManifest } from './firmware-manager.mjs';

const VENDOR_ID = 0x2E8A;
const PRODUCT_ID = 0xF010;
const BAUD_RATE = 115200;
const VENDOR_ID_STR = '2E8A';
const PRODUCT_ID_STR = 'F010';

let portList, PortClass, events;
let connectedDevice = null;
let pollInFlight = false;
let inited = false;

function isRotoDevice(usbDevice) {
    return usbDevice.deviceDescriptor.idVendor === VENDOR_ID
        && usbDevice.deviceDescriptor.idProduct === PRODUCT_ID;
}

function onUsbAttached(usbDevice) {
    if (isRotoDevice(usbDevice))
        pollForDevicePorts();
}

function onUsbDetached(usbDevice) {
    if (isRotoDevice(usbDevice))
        pollForDevicePorts();
}

function considerSerialPort(port, devicePorts) {
    if (typeof port.path !== 'string' || port.path.length === 0)
        return; // port still enumerating — the next poll will see it
    if (typeof port.vendorId !== 'string'
        || typeof port.productId !== 'string'
        || port.vendorId.toUpperCase() !== VENDOR_ID_STR
        || port.productId.toUpperCase() !== PRODUCT_ID_STR)
        return;

    const id = port.locationId || port.pnpId;
    const path = { sortKey: port.path, path: port.path };
    const device = devicePorts[id];
    if (device)
        device.paths.push(path);
    else
        devicePorts[id] = { id, paths: [path] };
}

async function pollForDevicePorts() {
    // A device can fire several USB events back to back during
    // enumeration; only one poll/connect may run at a time.
    if (pollInFlight)
        return;
    pollInFlight = true;
    try {
        const updatedDevices = {};
        const ports = await portList.list();
        ports.forEach((port) => considerSerialPort(port, updatedDevices));

        // In debug builds the device exposes a second serial port for the
        // debug console; sorting makes the admin port (smaller path) first.
        for (const device of Object.values(updatedDevices))
            device.paths = device.paths.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

        await considerUpdatedDevices(updatedDevices);
    } finally {
        pollInFlight = false;
    }
}

async function considerUpdatedDevices(updatedDevices) {
    if (connectedDevice) {
        if (updatedDevices[connectedDevice.id])
            return;
        disconnectFromDevice();
    }

    const deviceIds = Object.keys(updatedDevices);
    if (deviceIds.length === 0)
        return;

    await connectToDevice(updatedDevices, deviceIds[0]);
}

function disconnectFromDevice() {
    if (!connectedDevice)
        return;
    connectedDevice.close();
    connectedDevice = null;
}

async function connectToDevice(updatedDevices, id) {
    let device;
    try {
        device = await connectDevice({
            id,
            createPort: () => new PortClass({ path: updatedDevices[id].paths[0].path, baudRate: BAUD_RATE, autoOpen: false }),
            events,
        });
    } catch (error) {
        console.error(error);
        return;
    }
    connectedDevice = device;

    try {
        const version = await device.getVersion();
        const manifest = getFirmwareManifest();

        const matches = `v${version.major}.${version.minor}.${version.patch}` === manifest.version
            && version.commit === manifest.commitHash;

        // Connect either way; a version mismatch is a warning, not a
        // blocker (sent after onConnected so the renderer can reset a
        // stale mismatch from a previous connection first).
        events.onConnected?.();
        if (!matches)
            events.onFirmwareVersionMismatch?.(version, manifest);
    } catch (error) {
        // A failed version read leaves the device in an unusable state;
        // drop the connection so a re-plug can retry.
        console.error(error);
        disconnectFromDevice();
    }
}

export function init({ usb, ports, PortClass: pc, events: e }) {
    portList = ports;
    PortClass = pc;
    events = e;

    if (!inited) {
        inited = true;
        usb.on('attach', onUsbAttached);
        usb.on('detach', onUsbDetached);
    }

    pollForDevicePorts();
}

export function getConnectedDevice() {
    return connectedDevice;
}

export function reset() {
    disconnectFromDevice();
}
