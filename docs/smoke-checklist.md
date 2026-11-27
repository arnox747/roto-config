# Roto Control — real-device smoke checklist

Run on a Mac with a Roto Control connected (USB). Work top to bottom;
check each box. The app is started with `npx electron .` — keep the log
panel (bottom) visible; everything you do should show up there.

## 1. Connect

- [ ] Plug in the Roto Control.
- [ ] Status dot goes green, "Connected" appears (within a few seconds).
- [ ] Firmware version shows: `firmware v4.0.0 (f4aa959)`.
- [ ] No firmware warning banner appears (device is on the version this app
  was built for).

## 2. MIDI mode — setup

- [ ] MIDI tab is active. The setup name shows the current setup's name.
- [ ] Click **Rename setup…**, type a name ≤13 chars, OK.
- [ ] The device's OLED shows the new setup name; the app's header updates.
- [ ] Unplug/replug: the name persists.

## 3. MIDI mode — knob config

- [ ] Click **Knob** on control 0, then edit the config panel:
  - [ ] Mode `0`, Channel `1`
  - [ ] CC / param `7`
  - [ ] Min `0`, Max `127`
  - [ ] Haptic mode `Stepped`, Haptic steps `4`, indent 1 & 2 = `255`
  - [ ] Step names 1–3: `Soft`, `Mid`, `Hard`
  - [ ] Name: `Test Knob`
- [ ] Click **Save**. No error toast; the row shows "configured".
- [ ] On the device: rotate knob 0 — it should send CC 7 on ch 1, with
  4 haptic detents; the OLED shows `Test Knob` / the current step name.
- [ ] Save a second config on a different knob; rotate both — each keeps its
  own settings.

## 4. MIDI mode — button config + learn

- [ ] Click **Button** on any control: set Channel `1`, pick a note via
  **Pick…** (e.g. C4 = 60), pick LED on/off colors, **Save**.
- [ ] Press the button on the device: DAW (or a MIDI monitor) receives Note
  On 60 / Note Off 127 on ch 1; the LED lights in the chosen color.
- [ ] **Learn:** with the device in MIDI mode, put a control into learn and
  send a CC from a DAW/keyboard — the app log shows
  `Learned MIDI …` and the config updates on the device.

## 5. Mode switching

- [ ] Click the **PLUGIN** tab: device mode switches (OLED confirms),
  the current plugin loads.
- [ ] Click **MIX**: device enters MIX mode; the placeholder info panel shows.
- [ ] Click back to **MIDI**: previous setup is still active.

## 6. PLUGIN mode

- [ ] **⏮ / ⏭** step through installed plugins; the name updates.
- [ ] In Ableton: load a plugin, let its DAW script register it, then in the
  app **⏮** until it appears.
- [ ] **Add plugin…**: enter a 16-hex-digit hash + name for a plugin the DAW
  knows; it appears in the browser.
- [ ] Map a control: click **Knob** on a control, set Mapped param to the
  plugin's param id (from the device-profiles JSON), Min/Max `0`/`16383`,
  **Save** — the OLED on the device shows the param name/value as you rotate.
- [ ] **Rename…**, then **Clear** the plugin mapping; OLED goes blank.

## 7. Factory reset

- [ ] (Optional, last) Use the device/app factory reset path and verify the
  setup name reverts and configs are cleared.

## 8. Firmware version mismatch

Only if you can put the device on a different firmware version (e.g. flash an
older/different `.uf2` with the shipped ROTO-SETUP or any RP2040 flasher).

- [ ] With the device on a non-matching version: on connect the status dot
  turns amber and reads "Connected — firmware mismatch".
- [ ] A warning banner appears under the top bar naming the device version
  and the version this app was built for, and says the app may not function
  properly.
- [ ] The app keeps operating: no prompt, no flashing, no quit — normal
  device interaction still works.
- [ ] Unplug/replug: the banner clears on disconnect and reappears on
  reconnect; it is not sticky across connections.
- [ ] Restore the matching firmware (`v4.0.0 f4aa959`): on connect the dot
  is green, no banner appears.

## Failure notes

If a step fails: copy the log panel contents (it contains the raw error and
request context) and note which step, the device firmware version, and the
USB connection (direct hub vs. cable). Protocol-level failures surface as
`Error: …` toasts in the log.
