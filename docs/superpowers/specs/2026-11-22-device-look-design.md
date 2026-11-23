# Design: device-shaped UI view (phase 1 — device look)

Date: 2026-11-22
Status: proposed — pending approval

## Intent

Replace the current row-grid UI with a view that looks like the Roto
Control device itself, matching the shipped "default implementation" UI
(screenshots in `docs/design-references/`). This phase delivers the
**device look + clickable controls only**. The config editor panel and
page navigation are deliberately deferred to the next phase.

## What the device view is (from the shipped bundle)

The shipped UI renders the device as:

- a base PNG sprite (`config-assets-BASE-ROTO…png`, 2002×581) stretched to
  container width — all bezel/knob/button artwork lives in this image;
- an absolutely-positioned SVG overlay (viewBox `0 0 2002 581`) with:
  - `display_main` (168,112) — the big center screen: upper 128×34 +
    lower 128×33, black bg, centered bold 14px text;
  - `encoders` (262,157) — 8 hit circles (r=69) at x = 272, 459, 647, 836,
    1022, 1210, 1397, 1585, each with a `.highlight` image (active-knob
    PNG, 160×160) hidden until `.selected`;
  - `displays` (250,273) — 8 small screens at x = 220, 406, 593, 780, 967,
    1154, 1341, 1528, each upper (128×34) + lower (128×33) bg paths with
    centered text;
  - `switches` (483,410) — 8 rounded 100×100 hit rects at x = 0, 188,
    375.5, 562.5, 749.5, 937.5, 1124, 1312, each with a white 44px number
    label + `.highlight` image;
  - `control_panel` (82,212) — 8 decorative buttons (mode, learn, func,
    wtf, sel, plus, left, right); **not interactive** in this phase.

CSS essentials: `.highlight{display:none}`, `.selected .highlight{display:block}`,
`text{pointer-events:none}`, pointer cursors on display/encoder/switch,
`user-select:none` on the overlay.

Colors: 84-entry scheme array `[{bgColor, fgColor}…]` (device LED palette)
plus named schemes: MIDI `#FFA529/#000`, PLUGIN `#87CEFA/#000`, MIX
`#7CFC00/#000`, black `#000/#FFF`, grey `#7F7F7F/#FFF`. Scheme index is
stored per config on the device; text render = `bg.fill = scheme.bgColor`,
`text.fill = scheme.fgColor`.

## Behavior this phase

- On connect: mode-aware load (already done) renders the **current page
  (page 0)** of the active mode:
  - MIDI: encoders/switches 0–7 of the current setup; upper display text =
    knob `controlName` in its `colorScheme`, lower = button `controlName`
    in its scheme; unconfigured → blank black; main display upper = setup
    name; switch numbers 1–8.
  - PLUGIN: same for the current plugin's 64-slot mapping (page 0 = 0–7);
    main display upper = plugin name.
  - MIX: device rendered, displays blank, controls not clickable (MIX is
    auto-mapped by the DAW — no device config in this mode).
- Click: encoder hit circle **or** the upper half of its display selects
  that knob; switch rect **or** the lower half of its display selects that
  button. Selection shows the highlight image, deselects the previous
  selection (knob and button are mutually exclusive), and opens the
  **existing** config editor for that control (index = page·8 + i).
- Page state: `state.page = 0` (no navigation UI this phase; the 8-page
  structure is in the data model so the next phase can wire the
  left/right buttons).
- Disconnect: displays blank, main display blank.

## Assets (my call — flagged to user)

Copy from the shipped build (extracted at `/tmp/roto-asar/tmp/ui/dist/asset/`):
`config-assets-BASE-ROTO…png` → `frontend/asset/device-base.png`,
`config-device-active-knob…png` → `frontend/asset/device-active-knob.png`,
`config-MI-LOGO-base-horiz…png` → `frontend/asset/mi-logo.png`. The user
called the shipped app the "default implementation" (assumed their own
artwork). SVG markup is re-typed from the extracted coordinates (layout
data, not copied code).

## Layout (my call)

Main window: mode tabs (MIDI / PLUGIN / MIX) top-left, status top-right;
device view full-width below the tabs; config editor panel (existing form)
below the device; log bar at the bottom. Window default ~1400×900 so the
2002×581 device sits at a readable scale.

## What this is not (next phase)

- Page navigation (left/right buttons), learn mode, color picker,
  note picker, plugin add/first/next — all the "additional functionality".
- Config editor visual redesign (screenshots `*-selected-edit.jpg`,
  `*-color-picker.jpg` are references for that phase).
- Knob rotation rendering (config stores no live value).

## Files touched

- `frontend/index.html` — restructure around `div.device > img + svg`
- `frontend/app.js` — device render replaces row grids; click/select wiring
- `frontend/style.css` — device classes + layout
- `frontend/asset/` — 3 PNGs (new)
- `frontend/ipc-to-backend.js`, `backend/*` — unchanged
