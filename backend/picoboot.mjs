//
// RP2040 pico-boot USB flasher (USB vendor bulk interface).
//
// Command packets are 32 bytes:
//   magic(4, 0x431fd10b LE) token(4) cmdId(1) cmdSize(1) reserved(2)
//   transferLen(4 LE) args(16)
//
// Note: enterXipReq deliberately mirrors the shipped ROTO-SETUP app,
// which sends EXIT_XIP (0x06) in both places; the device reboots
// immediately afterwards, so XIP state is re-established by the ROM.

import { bytesToUint32, uint32ToBytes, blockFloor, blockCeil } from './uf2.mjs';

const COMMAND_MAGIC = 0x431fd10b;

const COMMAND_IDENTS = {
    EXCLUSIVE_ACCESS: 0x01,
    REBOOT:           0x02,
    FLASH_ERASE:      0x03,
    READ:             0x84,
    WRITE:            0x05,
    EXIT_XIP:         0x06,
    ENTER_XIP:        0x07,
    EXEC:             0x08,
};

export class Rp2040USBDevice {
    constructor(device) {
        this._device = device;
    }

    open() {
        return this._device.open()
            .then(() => {
                if (this._device.configuration === null)
                    return this._device.selectConfiguration(1);
                return null;
            })
            .then(() => {
                const iface = this._device.interfaces
                    .find((d) => d.descriptor.bInterfaceClass === 0xFF
                        && d.descriptor.bInterfaceSubClass === 0
                        && d.descriptor.bInterfaceProtocol === 0);
                return this._device.claimInterface(iface.interfaceNumber);
            });
    }

    _endpoints() {
        const iface = this._device.configuration.interfaces.find((i) => i.claimed);
        const eps = iface.alternate.endpoints;
        return {
            out: eps.find((d) => d.direction === 'out' && d.type === 'bulk').endpointNumber,
            in:  eps.find((d) => d.direction === 'in'  && d.type === 'bulk').endpointNumber,
        };
    }

    issueCommand(command, data = null) {
        const { out: outEp, in: inEp } = this._endpoints();

        const args = command.args.slice(0, 16);
        while (args.length < 16) args.push(0);

        const cmd = [];
        cmd.push(...uint32ToBytes(COMMAND_MAGIC));
        cmd.push(...uint32ToBytes(command.dToken));
        cmd.push(command.bCmdId);
        cmd.push(command.bCmdSize);
        cmd.push(0, 0);
        cmd.push(...uint32ToBytes(command.dTransferLen));
        cmd.push(...args);
        if (cmd.length !== 32)
            throw new Error('Illegal command');

        return this._device.transferOut(outEp, new Uint8Array(cmd))
            .then((result) => {
                if (result.status === 'stall')
                    return this._device.clearHalt('out', outEp);
                return result;
            })
            .then((result) => {
                // Command id MSB 0x80 marks a read transfer.
                if ((command.bCmdId & 0x80) === 0
                    && data !== null
                    && data.length > 0)
                    return this._device.transferOut(outEp, data);
                return result;
            })
            .then((result) => {
                if (result.status === 'stall')
                    return this._device.clearHalt('out', outEp);
                return result;
            })
            // All transfers are terminated by an empty packet in the
            // opposite direction.
            .then(() => this._device.transferIn(inEp, (command.bCmdId & 0x80) === 0 ? 0 : command.dTransferLen))
            .then((result) => {
                if (result.status === 'stall')
                    return this._device.clearHalt('in', inEp);
                if ((command.bCmdId & 0x80) !== 0)
                    return this._device.transferOut(outEp, new Uint8Array(0)).then(() => result);
                return result;
            });
    }

    interfaceReset() {
        return this._device.controlTransferOut(
            { requestType: 'vendor', recipient: 'interface', request: 0x41, value: 0, index: 0, length: 0 },
            new Uint8Array(0));
    }

    exclusiveAccessReq() {
        const args = [2];
        return this.issueCommand({
            dToken: 0,
            bCmdId: COMMAND_IDENTS.EXCLUSIVE_ACCESS,
            bCmdSize: 1,
            dTransferLen: 0,
            args,
        });
    }

    eraseReq(startAddress, eraseSize = 4096) {
        if (startAddress % 4096)
            throw new Error('Page address alignment requirement is 4kB');
        if (eraseSize % 4096)
            throw new Error('Erase size must be a multiple of 4kB flash sectors');
        return this.issueCommand({
            dToken: startAddress,
            bCmdId: COMMAND_IDENTS.FLASH_ERASE,
            bCmdSize: 0x8,
            dTransferLen: 0,
            args: [...uint32ToBytes(startAddress), ...uint32ToBytes(eraseSize)],
        });
    }

    readReq(startAddress, len) {
        return this.issueCommand({
            dToken: startAddress,
            bCmdId: COMMAND_IDENTS.READ,
            bCmdSize: 0x8,
            dTransferLen: len,
            args: [...uint32ToBytes(startAddress), ...uint32ToBytes(len)],
        }).then((result) => {
            if (result.status !== 'ok')
                throw result;
            const data = new Uint8Array(result.data.buffer, result.data.byteOffset, len);
            if (data.length !== len)
                throw new Error('Response data truncated');
            return data;
        });
    }

    writeReq(startAddress, data) {
        return this.issueCommand({
            dToken: startAddress,
            bCmdId: COMMAND_IDENTS.WRITE,
            bCmdSize: 0x8,
            dTransferLen: data.length,
            args: [...uint32ToBytes(startAddress), ...uint32ToBytes(data.length)],
        }, data);
    }

    exitXipReq() {
        return this.issueCommand({
            dToken: 1,
            bCmdId: COMMAND_IDENTS.EXIT_XIP,
            bCmdSize: 0x0,
            dTransferLen: 0,
            args: [],
        });
    }

    enterXipReq() {
        // Mirrors the shipped app, which sends EXIT_XIP here.
        return this.issueCommand({
            dToken: 1,
            bCmdId: COMMAND_IDENTS.EXIT_XIP,
            bCmdSize: 0x0,
            dTransferLen: 0,
            args: [],
        });
    }

    rebootReq(startAddress = 0, stackAddress = 0, delayMs = 100) {
        return this.issueCommand({
            dToken: 0xFFFFFFFF,
            bCmdId: COMMAND_IDENTS.REBOOT,
            bCmdSize: 0xC,
            dTransferLen: 0,
            args: [...uint32ToBytes(startAddress), ...uint32ToBytes(stackAddress), ...uint32ToBytes(delayMs)],
        });
    }

    execReq(functionAddress) {
        return this.issueCommand({
            dToken: functionAddress,
            bCmdId: COMMAND_IDENTS.EXEC,
            bCmdSize: 0x4,
            dTransferLen: 0,
            args: [...uint32ToBytes(functionAddress)],
        });
    }

    // Install a parsed UF2 file: exclusive access, erase, write every
    // chunk, read every chunk back and compare, re-enter XIP, reboot.
    // onProgress(p) with p in [0, 1]; onError(message) on failure.
    async firmwareInstall(uf2, onProgress, onError) {
        const chunks = uf2.chunks;
        try {
            await this.interfaceReset();
            await this.exclusiveAccessReq();
            await this.exitXipReq();

            await this.eraseReq(blockFloor(uf2.firmwareStart(), 4096), blockCeil(uf2.firmwareSize(), 4096));

            for (let c = 0; c < chunks.length; c++) {
                onProgress(((c + 1) / chunks.length) * 0.5);
                await this.writeReq(chunks[c].loadAddress, chunks[c].payload);
            }

            for (let c = 0; c < chunks.length; c++) {
                const chunk = chunks[c];
                const data = await this.readReq(chunk.loadAddress, chunk.chunkPayloadSize);
                if (data.length !== chunk.payload.length
                    || data.some((b, i) => b !== chunk.payload[i])) {
                    const error = new Error(`Firmware update failed\nFlash mismatch at ${chunk.loadAddress}`);
                    onError(error);
                    throw error;
                }
                onProgress(((c + 1) / chunks.length) * 0.5 + 0.5);
            }

            await this.enterXipReq();
            await this.rebootReq();
        } catch (error) {
            // Try and leave the device in a working state.
            try {
                await this.interfaceReset();
                await this.rebootReq();
            } catch {
                // The device may have already dropped the connection.
            }
            onError(error);
            throw error;
        }
    }
}
