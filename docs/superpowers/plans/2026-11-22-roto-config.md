# roto-config Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build roto-config, a clean-source Electron app that is functionally and protocol-identical to ROTO-SETUP for the Roto Control hardware.

**Architecture:** Electron main process owns USB watch, serial connection, protocol, and firmware flashing; a small vanilla-HTML renderer talks to main over IPC. Protocol/device layers are pure Node modules with injectable ports so the whole device path is unit-testable without hardware.

**Tech Stack:** Node.js (ESM), Electron, `serialport`, `usb`, `node:test`.

**Spec:** `docs/superpowers/specs/2026-11-22-roto-config-design.md`

## Global Constraints

- macOS only. Windows flash path, debug console, and DAW scripts are out of scope.
- Dependencies: `electron`, `serialport`, `usb` only. No UI framework.
- All code written from scratch — the original ROTO-SETUP source is unlicensed; protocol byte layouts and constants in the spec are the only fixed values.
- Protocol constants (exact, from spec): frame `0x5A` command / `0xA5` response; OK code `0x00`; unconfigured code `0xFD`; GENERAL `0x01` (GET_FW_VERSION `0x01`, GET_ATARI_MODE `0x02`, SET_ATARI_MODE `0x03`, START_CONFIG_UPDATE `0x04`, END_CONFIG_UPDATE `0x05`, FACTORY_RESET `0x06`); MIDI `0x02` (GET_CURRENT_SETUP `0x01`, GET_SETUP `0x02`, SET_SETUP_NAME `0x03`, GET_KNOB_CONFIG `0x05`, GET_SWITCH_CONFIG `0x06`, SET_KNOB_CONFIG `0x07`, SET_SWITCH_CONFIG `0x08`, CLEAR_CONTROL_CONFIG `0x09`, CONTROL_LEARNED `0x0B`); PLUGIN `0x03` (GET_CURRENT `0x01`, GET_FIRST `0x02`, GET_NEXT `0x03`, GET_PLUGIN `0x04`, SET_PLUGIN `0x05`, ADD_PLUGIN `0x06`, SET_PLUGIN_NAME `0x07`, CLEAR_PLUGIN `0x08`, GET_KNOB_CONFIG `0x09`, GET_SWITCH_CONFIG `0x0A`, SET_KNOB_CONFIG `0x0B`, SET_SWITCH_CONFIG `0x0C`, CLEAR_CONTROL_CONFIG `0x0D`, CONTROL_LEARNED `0x0E`); MAINTENANCE `0x04` (ENTER `0x01`, EXIT `0x02`, ENTER_BOOTLOADER `0x06`).
- Device identity: VID `0x2E8A`, PID `0xF010`; pico-boot update identity `0x2E8A:0x0003`; serial baud 115200.
- Name lengths: 13-byte NUL-padded/terminated strings; plugin hash 8 bytes; param hash 6 bytes; 16 step-name slots (13 bytes each).
- Modes: `['MIDI', 'PLUGIN', 'MIX']`.
- Control types: knob `0x0`, switch `0x1` (payload.CONTROL_TYPE_* — keep these values; they ride the wire).

## Review Focus

1. **Serial chunking:** a frame split across arbitrary byte boundaries (even 1 byte/packet) must reassemble — tested in Task 4 with single-byte feeds.
2. **`0xFD` unconfigured responses** must resolve with an `unconfigured` object, not reject — clearing or reading an unconfigured control must work (Task 3, Task 4).
3. **Flash safety:** decline → clean abort, no quit-loop, no double flash of the same device (Task 6 `performUpgrade`/intent guard).
4. **Config transactions:** START/END_CONFIG_UPDATE pair correctly, including continuation chains and mid-chain errors (Task 4).
5. **Multi-device policy:** second device ignored while one is connected; first device unplugged → connect to the remaining one (Task 6).

---

### Task 1: Scaffolding + `util.mjs`

**Files:**
- Create: `package.json`, `backend/util.mjs`, `test/util.test.mjs`
- Create: `firmware/` (copy `manifest.json` + `roto_control_rp2040_v3.2.0_dcf8018.uf2` from `/Applications/ROTO-SETUP.app/Contents/Resources/firmware/`)

**Interfaces:**
- Produces: `util.toHexOctet(n) → "5A"` (2-digit uppercase, no 0x), `util.toHexString(bytes) → "5A01..."`, `util.toNullPaddedAndTerminatedString(str, len) → Uint8Array(len)` (UTF-8, NUL-padded, last byte NUL-terminator; input longer than len−1 is truncated), `util.fromNullPaddedAndTerminatedString(bytes, len) → string`, `util.toDataDebugString(Buffer) → string` (hex + ASCII mirror, for logs), `util.isWindows() → boolean`.

- [ ] **Step 1: Scaffold**

`git init`; `package.json` with `"name": "roto-config"`, `"type": "module"`, `"main": "backend/main.mjs"`, scripts: `"test": "node --test test/"`. Copy firmware files. Commit.

- [ ] **Step 2: Write failing tests** (`test/util.test.mjs`)

- `toHexOctet(0x5A) === "5A"`, `toHexOctet(0x05) === "05"`.
- `toHexString(new Uint8Array([0x5A, 0x01, 0x00])) === "5A0100"`.
- `toNullPaddedAndTerminatedString("AB", 4)` → `41 42 00 00` (padded, last byte NUL); length is always exactly `len`.
- `fromNullPaddedAndTerminatedString(toNullPaddedAndTerminatedString("hi", 13), 13) === "hi"` (round-trip).
- Multi-byte UTF-8: round-trip `"éé"` through pad/unpad.
- Overlong input truncates to `len − 1` chars of content + NUL.

- [ ] **Step 3: Run, verify fail** — `npm test` fails (module missing).

- [ ] **Step 4: Implement `backend/util.mjs`** exporting `util`.

- [ ] **Step 5: Run, verify pass** — `npm test` PASS.

- [ ] **Step 6: Commit** — `git commit -m "chore: scaffold roto-config, add util helpers"`.

---

### Task 2: Protocol framing codec

**Files:**
- Create: `backend/protocol.mjs` (constants + codec only so far), `test/protocol-frame.test.mjs`

**Interfaces:**
- Produces: `protocol` object with all wire constants from Global Constraints as numeric properties; `protocol.encodeRequest(command, subcommand, data?: number[] | Uint8Array) → Uint8Array` — `0x5A cmd sub lenMSB lenLSB data…`; throws if any byte outside 0–255 or `data.length > 0xFFFF`; empty data → length 0.

- [ ] **Step 1: Write failing tests** (`test/protocol-frame.test.mjs`)

- `encodeRequest(0x01, 0x01)` → exactly `5A 01 01 00 00` (byte array).
- `encodeRequest(0x02, 0x03, [1, 2, 3])` → `5A 02 03 00 03 01 02 03`.
- 16-bit length: `encodeRequest(0x01, 0x01, new Array(300).fill(7))` → bytes 3,4 are `01 2C`.
- `encodeRequest` throws on `256` and on `-1`.
- `encodeRequest` with no data array still yields a 5-byte frame.

- [ ] **Step 2: Run, verify fail.**

- [ ] **Step 3: Implement** constants + `encodeRequest` in `backend/protocol.mjs`.

- [ ] **Step 4: Run, verify pass.**

- [ ] **Step 5: Commit** — `git commit -m "feat: protocol frame encoding"`.

---

### Task 3: Protocol request builders + response decoders

**Files:**
- Modify: `backend/protocol.mjs`, `test/protocol-commands.test.mjs` (create)

**Interfaces:**
- Consumes: Task 2 `encodeRequest`, Task 1 `util`.
- Produces (all return `{ payload: Uint8Array, expectBytes: number, handler(data, resolve, reject) }`, and optionally `errorHandler`):
  - `protocol.getVersion()` — expectBytes 10 → `{major, minor, patch, commit}` (7-char NUL-padded commit, stripped).
  - `protocol.getMode()` / `protocol.setMode(modeName, firstVisibleControlIndex)` — mode index is `['MIDI','PLUGIN','MIX'].indexOf(name)`.
  - `protocol.factoryReset()` — wrapped in a config-update transaction.
  - `protocol.midiGetCurrentSetup()`, `protocol.midiGetSetup(i)` — 1 + 13 bytes → `{setupIndex, setupName}`.
  - `protocol.midiSetSetupName(index, name)` — transaction-wrapped.
  - `protocol.midiGetKnobConfig(setupIndex, controlIndex)` / `midiGetButtonConfig` — both responses 29 + 16×13 = 237 bytes (button's `ledOnColor/ledOffColor` replace knob's `hapticIndent1/2`, so widths are equal); knob fields: `controlMode, controlChannel, controlParam, nrpnAddress(u16), minValue(u16), maxValue(u16), controlName(13), colorScheme, hapticMode, hapticIndent1, hapticIndent2, hapticSteps, stepNames[16]`; button adds `ledOnColor, ledOffColor` (16 bytes larger: 29+16 vs… use exact layouts: knob response 29 + 208 = 237, button response 31 + 208 = 239 — verify against spec field lists and pin the exact byte counts in tests).
  - `protocol.midiSetKnobConfig(setupIndex, index, config)` / `midiSetButtonConfig` — serialize the same fields; throw on `config.unconfigured`.
  - `protocol.midiClearKnobConfig(si, ci)` / `midiClearButtonConfig` — command `CLEAR_CONTROL_CONFIG (0x09)` with `[si, controlType, ci]`.
  - `protocol.pluginGetCurrentPlugin()` — 23 bytes → `{pluginHash(8), pluginName(13), pluginType, dawType}`; `pluginGetFirstPlugin()` / `pluginGetNextPlugin()` — 22 bytes (no dawType); `pluginGetPlugin(hash)` — 21 bytes.
  - `protocol.pluginAddPlugin(hash, name)`, `pluginSetPluginName(hash, name)`, `pluginClearPlugin(hash)`.
  - `protocol.pluginGetKnobConfig(hash, ci)` / `Get/SetButtonConfig` / `ClearKnobConfig` / `ClearButtonConfig` — fields: `mappedParam(u16), paramHash(6), macroParam(bool, knob only), minValue/maxValue (u16 knob, u8 switch), controlName(13), colorScheme, ledOnColor/ledOffColor (switch), hapticMode(+indent1/indent2 knob), hapticSteps, stepNames[16]`.
  - `protocol.maintenanceRebootRequest()` — chained request: ENTER_MAINTENANCE, then ENTER_BOOTLOADER with arg `process.platform === "win32" ? 1 : 0`.
  - **Transaction helper:** `configUpdateRequest(payload, finalHandler)` returns the 3-stage continuation: `START_CONFIG_UPDATE` → the write → `END_CONFIG_UPDATE`.
  - **Unconfigured:** every get-config builder carries `errorHandler` that resolves `{type, …identifiers, unconfigured: true}` when response code is `0xFD` and rejects other codes.
  - **Device-initiated:** `protocol.handleCommand(command, subcommand, data) → event | null` — pure function, returns `{kind: "modeChanged", mode, firstVisibleControlIndex}`, `{kind: "midiSetupChanged", setupIndex}`, `{kind: "midiControlLearned", setupIndex, controlType, controlIndex}`, `{kind: "pluginChanged", pluginHash}`, `{kind: "pluginControlLearned", pluginHash, controlType, controlIndex}`, or `null` (unhandled → caller logs).

- [ ] **Step 1: Write failing tests** (`test/protocol-commands.test.mjs`)

For each command: pin the exact payload bytes (build expected `Uint8Array` from the spec layout) and round-trip a decoded response: build response bytes from a fixture config object, call `builder.handler(bytes, resolve, reject)`, assert the resolved object equals the fixture. Key anchors:

- `getVersion().payload` = `5A 01 01 00 00`; handler over `01 02 03 64 63 66 38 30 31 38 00` (commit "dcf8018\0") resolves `{major:1, minor:2, patch:3, commit:"dcf8018"}`.
- Knob config round-trip: serialize a full fixture config (every field distinct, 3 step names set, 13 empty) → `midiSetKnobConfig(...).payload` data section; then `midiGetKnobConfig(...).handler` over those same 237 bytes resolves the fixture (with `type: "MIDI"`).
- Switch round-trip likewise with `ledOnColor/ledOffColor` and u16 vs u8 min/max respected.
- Plugin knob/switch round-trips including `paramHash` 6-byte passthrough and `macroParam` bool↔0/1.
- `midiSetSetupName(2, "AB")` → 3 nested stages: first `.payload` = `5A 01 04 00 00`; middle stage payload = `5A 02 03 00 0F 02 41 42 00…00` (15 data bytes); final stage payload = `5A 01 05 00 00`.
- `errorHandler(0xFD, resolve, reject)` resolves the `unconfigured` object; `errorHandler(0x01, …)` rejects.
- `handleCommand(0x02, 0x0B, [0, 1, 5])` → `{kind:"midiControlLearned", setupIndex:0, controlType:1, controlIndex:5}`; `handleCommand(0x01, 0x03, [2, 4])` → mode "MIX", firstVisibleControlIndex 4.

- [ ] **Step 2: Run, verify fail.**

- [ ] **Step 3: Implement** all builders in `backend/protocol.mjs`.

- [ ] **Step 4: Run, verify pass.**

- [ ] **Step 5: Commit** — `git commit -m "feat: full protocol command set"`.

---

### Task 4: `device.mjs` — framing state machine + request queue

**Files:**
- Create: `backend/device.mjs`, `test/device.test.mjs`

**Interfaces:**
- Consumes: Task 3 `protocol`.
- Produces: `connectDevice({ id, paths, PortClass, events }) → device`.
  - `PortClass` — constructor taking `{path, baudRate:115200}`, an EventEmitter-like with `write(bytes, cb)` and `close()`; injected so tests pass a fake (production passes `SerialPort`).
  - `events` — `{ log(msg), onConnected, onDisconnected(device), onMode(ev), onMidiSetupChanged(i), onMidiControlLearned(si, type, ci), onPluginChanged(hash), onPluginControlLearned(hash, type, ci) }`; device calls `protocol.handleCommand` and dispatches the returned event (unknown → `events.log`).
  - Returns the same device API shape as the spec: `id`, `close()`, `getVersion()`, `getMode()`, `setMode(m, i)`, `factoryReset()`, all `midi*` / `plugin*` methods returning promises, plus `installFirmware()` which only sends `maintenanceRebootRequest()` (the upgrade intent is registered by the connection-manager before calling it, per Task 6).
  - Serial behavior (the heart of the app): buffer incoming bytes; state machine MESSAGE → COMMAND → SUBCOMMAND → LEN → DATA for device-initiated commands; RESPONSE code → expected data per in-flight request; **single request in flight** (queue, send next only after response consumed); handlers may return a continuation handler (used by transactions and `maintenanceRebootRequest`); response code `0xFD` routes to the request's `errorHandler`; no request in flight + response arrives → log, discard.

- [ ] **Step 1: Write failing tests** (`test/device.test.mjs`, with a `FakePort` EventEmitter class that exposes `emitData(bytes)` and records `written` chunks)

- `getVersion()` writes exactly `5A 01 01 00 00` and resolves after feeding response `A5 00` + 10 bytes **one byte at a time** (chunking requirement from Review Focus 1).
- Two queued requests: second frame only written after first response fully consumed (assert `written` order).
- Device-initiated command mid-idle: feed `5A 02 0B 00 03 00 01 05` → `events.onMidiControlLearned` called with `(0, 1, 5)`.
- `0xFD` response: `midiGetKnobConfig` promise resolves with `unconfigured: true` (Review Focus 2).
- Transaction: `midiSetSetupName(0, "X")` writes exactly 3 frames in order, resolves after the 3rd response.
- Error code `0x07` on a plain request rejects with `7`.
- Continuation without payload (`expectBytes > 0` after handler): response data flows to the continuation (covered by the factoryReset test: 3 frames, final handler logs).
- `close()` closes the port and calls `events.onDisconnected`.

- [ ] **Step 2: Run, verify fail.**

- [ ] **Step 3: Implement `backend/device.mjs`.**

- [ ] **Step 4: Run, verify pass.**

- [ ] **Step 5: Commit** — `git commit -m "feat: serial device state machine and request queue"`.

---

### Task 5: Firmware utilities — UF2 + pico-boot

**Files:**
- Create: `backend/firmware-utils/uf2-firmware-file.mjs`, `backend/firmware-utils/rp2040-picoboot-usb.mjs`, `test/uf2.test.mjs`, `test/picoboot.test.mjs`

**Interfaces:**
- Produces:
  - `makeUf2File(bytes) → { fileSize(), firmwareSize(), firmwareValid(), blocks: Uint8Array[] (512-byte payload blocks) }` — validates `UF2` magic `0x0A324655`, block counter/total flags, target address monotonicity; `firmwareValid()` false on any bad block.
  - `Rp2040USBDevice(device)` — `device` is an object exposing `controlTransferOut(request, value, index, data)` / `controlTransferIn(request, index, length) → Buffer` (production: `usb`-library device wrapped by a 20-line adapter; tests: mock). Methods: `open()`, `firmwareInstall(uf2, onProgress, onError)` — command protocol on vendor request `0x42` (out) / `0x41` (in) with 12-byte command structs: FLASH_ERASE `0x03` (magic `0x431fd10b` + start/end flash address, 0x10000-byte sectors), WRITE `0x05` (per block), EXIT_XIP `0x06`, EXEC `0x08`; progress callback 0–1 per block.

- [ ] **Step 1: Write failing tests**

`test/uf2.test.mjs`:
- Build a minimal 2-block synthetic UF2 in the test (header fields per UF2 spec: magic, flags `0x00000001`/`0x00000002`, address, payload size, payload offset 256, `UF2` at 252): `firmwareValid() === true`, `firmwareSize() ===` sum of payload sizes.
- Corrupt the magic → `firmwareValid() === false`.
- Also assert the **real bundled** `firmware/roto_control_rp2040_v3.2.0_dcf8018.uf2` parses valid (read from disk in test; skip gracefully if file absent).

`test/picoboot.test.mjs` (mock device records all transfers):
- `firmwareInstall(2-block uf2, ...)` issues, in order: open, erase command with magic bytes `0B D1 1F 43` (LE of `0x431fd10b`), one write per block, EXIT_XIP, EXEC; `onProgress` called with increasing values ending at 1.
- A failed control transfer calls `onError` and no EXEC is issued.

- [ ] **Step 2: Run, verify fail.**

- [ ] **Step 3: Implement both modules.**

- [ ] **Step 4: Run, verify pass.**

- [ ] **Step 5: Commit** — `git commit -m "feat: UF2 parser and RP2040 pico-boot flasher"`.

---

### Task 6: `firmware-manager.mjs` + `connection-manager.mjs`

**Files:**
- Create: `backend/firmware-manager.mjs`, `backend/connection-manager.mjs`, `test/connection-manager.test.mjs`

**Interfaces:**
- Consumes: Tasks 4, 5.
- Produces:
  - `firmware-manager`: `getFirmwareManifest() → {file, version, commitHash}` (parsed from `firmware/manifest.json`, path relative to app resources — dev: repo root, prod: `process.resourcesPath`); `registerUpgradeIntent(onComplete)`, `abortUpgrade()`, `performUpgrade(rawUsbDevice)` — no-op unless intent registered; reads bundled UF2, validates, runs `Rp2040USBDevice.firmwareInstall`, calls `onComplete` on success, `abortUpgrade()` on any failure.
  - `connection-manager`: `init({ usb, ports, PortClass, prompts, events })` — all collaborators injected (`usb` = `{on("attach"/"detach", cb)}` watcher, `ports.list() → Promise<[{path, vendorId, productId, locationId}>]`, `prompts` = `{confirmFirmwareUpdate() → Promise<boolean>, inform(msg)}`); exports `getConnectedDevice()`, `reset()`. Logic: on attach of `2E8A:F010` → `pollForDevicePorts()`; on attach of `2E8A:0003` → `performUpgrade`; on detach → poll. Poll groups ports by `locationId`, sorts paths (second path = debug console, ignored in v1), connects first device only. After connect: `getVersion()`; if `v${major}.${minor}.${patch}` + commit match the manifest → `events.onConnected()`; else prompt (decline → `inform` + `appQuit` callback; confirm → `registerUpgradeIntent` + `installFirmware()`; failure → `events.onFirmwareUpdateFailed()` + disconnect, and the same device is never auto-retried).

- [ ] **Step 1: Write failing tests** (`test/connection-manager.test.mjs` with fakes for usb watcher, port list, prompts)

- Two `F010` ports, same `locationId` → one device, one connection (Review Focus 5).
- Version matches manifest (`v3.2.0`, `dcf8018`) → `onConnected` fires, no prompt.
- Version mismatch + decline → `inform` + `appQuit` called; no flash.
- Version mismatch + confirm → device `installFirmware()` called; then simulating a `2E8A:0003` attach triggers `performUpgrade`; completion → `onComplete`.
- Double flash guard: a second mismatch for the same device id while a prior update already failed → no second prompt (Review Focus 3).
- `0x2E8A:0x0003` attach with **no** intent registered → `performUpgrade` no-ops.

- [ ] **Step 2: Run, verify fail.**

- [ ] **Step 3: Implement both modules** (keep Electron imports out — `app.quit` passed as `appQuit` callback so the module stays testable).

- [ ] **Step 4: Run, verify pass.**

- [ ] **Step 5: Commit** — `git commit -m "feat: connection management and firmware update flow"`.

---

### Task 7: Electron shell — `main.mjs`, IPC bridges

**Files:**
- Create: `backend/main.mjs`, `backend/ipc-to-frontend.mjs`, `frontend/ipc-to-backend.js`

**Interfaces:**
- Consumes: all of the above with real `SerialPort`/`usb`/`dialog`.
- Produces: app entry. `ipc-to-frontend` exposes `send(channel, payload)` + `log(msg)` (also shown in the renderer log panel). IPC channel names (camelCase, mirrored): renderer→main `device:getVersion`, `device:getMode`, `device:setMode`, `device:factoryReset`, `midi:getCurrentSetup`, `midi:getSetup`, `midi:setSetupName`, `midi:getKnobConfig`, `midi:setKnobConfig`, `midi:getButtonConfig`, `midi:setButtonConfig`, `midi:clearKnobConfig`, `midi:clearButtonConfig`, `plugin:getCurrent`, `plugin:getFirst`, `plugin:getNext`, `plugin:get`, `plugin:add`, `plugin:setName`, `plugin:clear`, `plugin:getKnobConfig`, `plugin:setKnobConfig`, `plugin:getButtonConfig`, `plugin:setButtonConfig`, `plugin:clearKnobConfig`, `plugin:clearButtonConfig`, `dialog:textInput`, `dialog:colorPicker`, `dialog:notePicker`; main→renderer events: `connected`, `disconnected`, `firmware-update-required`, `firmware-updating`, `firmware-updated`, `firmware-update-failed`, `mode`, `midi-setup-changed`, `midi-control-learned`, `plugin-changed`, `plugin-control-learned`, `log`.
- Four windows: main (`tmp/ui` → `frontend/index.html`), plus three dialog windows created on demand, closed on submit/cancel (mirror original behavior: dialogs are separate small windows).

- [ ] **Step 1: Implement the IPC bridge modules** (thin passthroughs; no logic).

- [ ] **Step 2: Implement `backend/main.mjs`** — app lifecycle, `connectionManager.init` with real collaborators, wiring every IPC channel to the connected device (reject with a log line when no device), dialog windows, `app.quit` on update decline.

- [ ] **Step 3: Verify by hand** — `npx electron .` launches, window opens, log panel shows "No Roto devices connected" path, app quits cleanly. No hardware present: nothing may crash, hang, or poll forever.

- [ ] **Step 4: Commit** — `git commit -m "feat: electron shell and IPC wiring"`.

---

### Task 8: Frontend UI

**Files:**
- Create: `frontend/index.html`, `frontend/app.js`, `frontend/style.css`, `frontend/dialog-text.html`, `frontend/dialog-color.html`, `frontend/dialog-note.html` (each with its small inline script)

**Interfaces:**
- Consumes: IPC channels from Task 7 via `frontend/ipc-to-backend.js`.
- Produces: the screens sketched in the spec — mode tabs (MIDI/PLUGIN/MIX), device status + version, log panel; MIDI: setup name (editable via text dialog), 8-control grid (name, type, mode badge, learn button) + per-control config panel (mode, channel, param/NRPN, min/max, haptics, step names, color); PLUGIN: current plugin, plugin browser (first/next), add/rename/clear, per-control plugin mapping panel. No framework, plain `ipcRenderer` calls; state kept in one plain object; every device call awaits and toasts errors from the log stream.

- [ ] **Step 1: Implement `index.html` + `style.css` + `app.js`** covering MIDI mode fully (it exercises the full IPC surface).

- [ ] **Step 2: Add plugin mode + mode switching + status/log panel.**

- [ ] **Step 3: Implement the three dialog windows** (text input, 24-color LED picker grid, note picker) with submit/cancel IPC.

- [ ] **Step 4: Verify by hand** — `npx electron .`; with no device: UI renders, disabled-but-not-broken, log shows device state. (Full interaction verified later against hardware via smoke checklist.)

- [ ] **Step 5: Commit** — `git commit -m "feat: renderer UI"`.

---

### Task 9: Docs, smoke checklist, final pass

**Files:**
- Create: `README.md`, `docs/smoke-checklist.md`

- [ ] **Step 1: `README.md`** — what it is, how it relates to ROTO-SETUP, run instructions (`npm i`, `npm test`, `npx electron .`), project layout, pointer to the design doc.

- [ ] **Step 2: `docs/smoke-checklist.md`** — real-device steps: connect (version shown), rename a setup, set a knob to CC 7-bit ch1 + haptic steps + 3 step names, verify on device; learn a CC in MIDI mode; add a plugin + map a param (Ableton); factory reset; firmware flash (confirm progress bar, device reboots back to normal).

- [ ] **Step 3: Full test run** — `npm test` green; `npx electron .` launches; commit — `git commit -m "docs: readme and device smoke checklist"`.
