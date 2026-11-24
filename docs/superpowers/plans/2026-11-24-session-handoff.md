# Session handoff — 2026-11-24

State saved before switching to a different task. Everything below the line
`## Uncommitted work` is in the working tree, **not yet committed** (11 files,
~350 insertions). `node --test` = **113/113 green**.

## Uncommitted work (in scope, all working)

1. **MIDI setup switching on the device** — `midiSetSetup(index)`: protocol
   group 0x02 cmd 0x03, 1-byte arg, no response (pattern follows `setMode`).
   `selectListedSetup()` calls it before loading configs.
   **Confirmed working on real hardware.**
2. **MIDI setup save/load (JSON profile)** — `buildMidiProfile()`,
   `midiEntryLoadable()`, `midiEntryToBytes()` in `frontend/app.js`; save/load
   handlers with rename → clear uncovered slots → write entries. Buttons:
   "Save setup…" / "Load setup…". Not yet exercised on hardware.
3. **Bug fixes**:
   - Rename now updates `state.midiSetups[]` + re-renders; `midi-setup-changed`
     event syncs the name from the device (source of truth).
   - Tab click re-renders optimistically via `enterMode()` (stale-device fix).
   - Context-aware list pane: plugins in PLUGIN tab, MIDI setups in MIDI tab.
4. **UI polish**:
   - "Show plugins" (was "Plugins…") and "Show setups" buttons.
   - Plugin list: sequential number in its own left column spanning both rows
     (`.pl-entry.numbered` flex, `.pl-body` wrapper); hash row indented
     `margin-left: 35px` (`.pl-hash-indented`). MIDI entries unnumbered,
     slot number unindented.
   - MIX tab hidden: CSS-only (`#tab-mix { display: none; }`); device can still
     be in MIX mode (hardware) — app renders blank MIX state, MIDI/PLUGIN tabs
     switch out of it via `setMode`.
   - **Color picker rework** (`frontend/dialog-color-picker.html`, window
     480×310 in `backend/main.mjs`): swatch click = apply + close (no OK);
     top-right × button and Escape both cancel; `.selected` highlight kept on
     current color. IPC contract unchanged (`{response: n}` / `null`).

## Key decisions & dead ends

- **Displaying a chosen plugin on the device is NOT possible over USB serial.**
  `PLUGIN_SET_PLUGIN` (0x03/0x05) is a device→host *event* only; the firmware
  rejects it host-side with 0xFB (251). An attempt was made and fully reverted
  (113/113 green after revert).
- The DAW sets the current plugin over **MIDI SysEx**, not USB:
  handshake `0A 01/02/03/0C` then `DAW SELECT PLUGIN`
  `F0 00 22 03 02 0B 08 <PI> <MP> <FS> F7` (§3.8), PI = index in the device's
  plugin list. Our app *could* act as a headless DAW, but: new MIDI subsystem
  + receive path, and it would fight a real running DAW for the bus.
  **Deliberately not doing this** ("too much work for little benefit").
  Reference: repo `Melbourne-Instruments/roto_control` (Bitwig script),
  `docs/ROTO-CONTROL_SYSEX_API_v1.6.pdf`. A clone was at
  `/tmp/roto_control-main` (may be gone).
- Shipped-app reference for protocol behavior: extracted ASAR at
  `/tmp/roto-asar/` (may be gone).

## Deferred / unverified

- MIDI profile save/load on real hardware (setup switch works; save/load not
  yet tested on device).
- `frontend/dialog-note-picker.html` still has the old Cancel/OK layout and no
  Escape handling — color-picker treatment not ported.
- Note the 83-entry palette renders 6 grid rows at 14/col (last row 13).

## Run

- Tests: `npm test` (node --test test/)
- App: `npm start` (electron .) — **restart required** for `backend/` changes
  (main process); dialog HTML/CSS reloads per popup.
