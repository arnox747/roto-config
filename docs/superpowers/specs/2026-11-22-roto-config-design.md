# roto-config — design

Date: 2026-11-22

## Intent

A clean-source re-implementation of Melbourne Instruments ROTO-SETUP (v3.2.1):
the macOS companion app for the Roto Control hardware controller (RP2040,
VID 2E8A, PID F010). The goal is an app with the same functionality and the
same on-the-wire behavior, written from scratch (the original is `UNLICENSED`,
"all rights reserved" — no code is copied). This is the base for additional
functionality later (e.g. integration with
`~/dev/roto-control-device-profiles`).

## Goals

- Detect and connect to one Roto Control over USB-CDC serial (115200),
  reacting to plug/unplug.
- Implement the device's binary admin protocol exactly (frame
  `0x5A`/`0xA5`, command/subcommand, 16-bit length, single request in flight),
  so the app is indistinguishable to the device from ROTO-SETUP.
- Full config surface:
  - General: firmware version query, mode get/set (MIDI / PLUGIN / MIX,
    "Atari mode"), factory reset, config-update transactions
    (START → write → END).
  - MIDI mode: per-setup (name, 13-char) and per-control (knob/switch)
    config get/set/clear — CC 7/14-bit, NRPN address, min/max, control name,
    color scheme, haptic mode/steps/indents, up to 16 step names — plus
    device-initiated "control learned" events.
  - Plugin mode: plugin list (current/first/next/get by 8-byte hash), add,
    rename, clear, per-control plugin mapping (param id, 6-byte param hash,
    macro flag, min/max, names, haptics, LED colors), clear, learned events.
- Firmware update: compare device version/commit to bundled manifest; on
  mismatch prompt the user; on confirm send enter-bootloader and flash the
  bundled UF2 via RP2040 pico-boot USB vendor requests (macOS path).

## Non-goals (v1)

- Windows firmware-flash path (Mass-Storage variant). macOS only.
- Pixel-identical UI: functionally equivalent screens, our own implementation.
- Ableton / Bitwig DAW-side scripts (they live in the DAW, not the app).
- Firmware development: we ship the original vendor firmware file.
- Debug-console (second serial port) mirroring.

## Constraints

- The device only works with firmware `v3.2.0` / commit `dcf8018`; the app
  must bundle and flash it. **Builder's call (flagged):** copy the shipped
  `roto_control_rp2040_v3.2.0_dcf8018.uf2` + manifest from
  `/Applications/ROTO-SETUP.app/Contents/Resources/firmware/`. The owner of
  the device confirmed personal use; this is the only way to get identical
  functionality without rewriting the firmware.
- Protocol byte layouts are fixed by the device; every length, field order,
  and enum value in this doc comes from the shipped protocol source (read
  directly from app.asar) — those layouts are functional facts, not copied
  code.
- No hardware is available in this environment; verification is static +
  unit-level. A real-device smoke checklist ships in the repo.

## Approaches considered

1. **Clean re-implementation, Electron + Node ESM (chosen).** Same stack and
   same runtime dependencies as the original (`serialport`, `usb`) so device
   behavior matches; own code throughout. Cost: UI is functionally equivalent,
   not pixel-identical. Fits the licensing constraint and the "extend later"
   goal — we own every line.
2. **Verbatim fork of extracted original source.** Fastest, pixel-identical
   UI, but copies an unlicensed commercial codebase. Rejected.
3. **Non-Electron shell (Tauri/native).** Unnecessary divergence; no benefit
   for a local-serial tool. Rejected.

## Architecture (mirrors the original's module boundaries)

```
roto-config/
  package.json               main: backend/main.mjs, deps: serialport, usb
  backend/
    main.mjs                 app lifecycle, windows, dialog windows, IPC wiring
    ipc-to-frontend.mjs      main → renderer events + log
    ipc-to-backend.js → frontend/
    connection-manager.mjs   USB attach/detach watch, SerialPort.list polling,
                             single-device connect policy, version check,
                             firmware-update prompt flow
    device.mjs               serial framing state machine + request queue;
                             device API (all get/set/clear calls);
                             SerialPort instances injectable for tests
    protocol.mjs             message constants + payload (de)serializers
    firmware-manager.mjs     manifest load, upgrade intent, performUpgrade
    firmware-utils/          uf2 parser, rp2040-picoboot USB driver (mac)
    util.mjs                 hex/null-pad/string helpers
  frontend/
    index.html + js/css      main UI: mode tabs, control grid, per-control
                             config panel, plugin browser, log panel
    dialogs/                 text input, color picker, note picker
    ipc-to-backend.js
  firmware/                  manifest.json, roto_control_rp2040_v3.2.0_dcf8018.uf2
  test/                      node:test suites (no hardware needed)
  docs/                      this spec, real-device smoke checklist
```

UI screens (functional equivalents of the original's):

```
┌ Roto-Config ────────────────────────────────────┐
│ [MIDI] [PLUGIN] [MIX]   v3.2.0 (dcf8018) ●     │
│ ┌ setup: "Default" (rename…) ┐   ┌ control 1/8┐│
│ │ 1  Vol  ●  CC1 ch1  ──360°  │   │  name     ││
│ │ 2  Pan  ●  CC2 ch1  ──steps│   │  type/mode││
│ │ …8 rows…        [+learn]   │   │  range    ││
│ └────────────────────────────┘   │  haptics  ││
│ log: Connected to device …       │  step names│
└──────────────────────────────────┴────────────┘
```

## Protocol summary (functional facts, verbatim from shipped source)

- Frame: `0x5A cmd sub len16be data…` (host→device), `0xA5 code data…`
  (device→host), `code 0x00` OK, `0xFD` "unconfigured" (resolves, not error).
- GENERAL (0x01): get FW version (10-byte reply: maj/min/patch/7-char
  commit), get/set Atari mode (mode + first visible control index), start/end
  config update, factory reset.
- MIDI (0x02): current/get setup (index + 13-char name), set setup name,
  get/set/clear knob & switch configs (29 + 16×13 bytes; fields: mode,
  channel, param, NRPN16, min16, max16, name13, color, haptics, 16×13 step
  names), control-learned event (setup, type, index).
- PLUGIN (0x03): current plugin (8-byte hash, 13-char name, type, DAW type),
  first/next/get plugin, add/rename/clear, get/set/clear knob & switch
  configs (hash, index, mappedParam16, paramHash6, macro, min/max, name,
  color, LED on/off, haptics, step names), control-learned event.
- MAINTENANCE (0x04): enter maintenance, exit, enter bootloader
  (arg 0 on macOS).
- Config writes are always wrapped: START_CONFIG_UPDATE → command →
  END_CONFIG_UPDATE.

## Firmware flash (macOS)

1. Device API `installFirmware()`: register upgrade intent, send
   maintenance enter-bootloader.
2. Device re-enumerates as `2E8A:0003` (pico-boot); USB watch triggers
   `performUpgrade`.
3. pico-boot vendor control transfers (class 0xFF iface): command protocol
   incl. flash erase/write, magic `0x431fd10b`, exit-XIP/exec.
4. Payload: standard UF2 (512-byte blocks, `UF2` magic) parsed from the
   bundled file; validity check before flashing.

## Verification (no hardware here)

- `node:test` suites:
  - protocol: encode/decode round-trips for every get/set/clear, exact
    byte-level vectors, unconfigured error paths.
  - device state machine: framing against a fake injected port — partial
    chunks, interleaved bytes, device-initiated commands, error codes,
    continuation handlers (config-update transactions).
  - uf2 parser: header/block validation against a fixture derived from the
    bundled file.
- `docs/smoke-checklist.md`: real-device steps (connect, version, reflash,
  learn a CC) for when hardware is available.
- Manual launch of the app against nothing (clean no-device UI state).

## Left to the builder

- Final UI layout details (vanilla HTML/CSS/JS, no framework).
- Error-message wording.
- Whether to name internal device identifier "Atari" (original's internal
  name) or "Roto" — prefer neutral "roto".
