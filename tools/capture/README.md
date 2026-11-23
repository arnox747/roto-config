# tools/capture — real-Chromium render capture for the device view

Loads `frontend/index.html` in a real Electron window with a fake backend
(mirrors `test/dom-shim.mjs`), waits for a simulated connect, and writes a
screenshot to `capture-out.png` plus DOM info to stdout.

Use for visual verification that a DOM shim can't give you (CSS, PNG
background, fonts, actual layout):

    node_modules/.bin/electron tools/capture/main.cjs

After load it also clicks encoder 0 so the capture shows the selection
highlight and the filled control-settings panel.

The fake backend's mode is set in `preload.cjs` (`getMode: ok({ mode: ... })`)
— change it to capture MIX / PLUGIN states. The fake also fires a `mode`
event with that mode after connect, so the tab and device view match. `capture-out.png` is gitignored.
