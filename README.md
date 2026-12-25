# roto-config

A companion app for the **Roto Control** — a clean re-implementation of the
shipped **ROTO-SETUP** application: same device protocol, the same core
feature set, plus a few extras (below), own code. Unlike the shipped app it
bundles **no firmware** and never flashes the device — it only checks the
device's firmware version on connect.

![roto-config connected to a Roto Control: plugin list, device sprite with knobs and buttons, knob/button templates, and the control-settings editor](docs/screenshot.png)

## Install

Prebuilt installers for macOS, Windows and Linux are attached to the
[releases page](https://github.com/arnox747/roto-config/releases) — grab
the file for your system:

| System | File |
|---|---|
| macOS (Apple Silicon) | `roto-config-0.1.0-arm64.dmg` |
| Windows (x64) | `roto-config-0.1.0-win-x64.exe` |
| Linux (x64) | `roto-config-0.1.0-linux-x64.AppImage` or `roto-config-0.1.0-linux-x64.deb` |

### macOS

1. Open the DMG and drag **roto-config** into **Applications**.
2. **Before the first launch**, clear the quarantine flag. The app is only
   ad-hoc signed (no paid Apple certificate), and macOS 26 deletes
   quarantined ad-hoc app bundles:

   ```sh
   xattr -dr com.apple.quarantine /Applications/roto-config.app
   ```

3. Launch **roto-config** and plug in the Roto Control over USB.

(The `.zip` release works the same way: unzip, move to Applications, run
the `xattr` step, launch.)

### Windows

1. Run `roto-config-0.1.0-win-x64.exe` — it installs per-user, no
   administrator rights needed.
2. The build is unsigned, so on first run SmartScreen shows **"Windows
   protected your PC"**: click **More info** → **Run anyway**.
3. Plug in the Roto Control; its serial port shows up as a COM port and
   the app connects automatically.

### Linux

AppImage (any distribution):

```sh
chmod +x roto-config-0.1.0-linux-x64.AppImage
./roto-config-0.1.0-linux-x64.AppImage
```

Debian/Ubuntu package:

```sh
sudo apt install ./roto-config-0.1.0-linux-x64.deb
```

The device appears as `/dev/ttyACM*`. If the app cannot open the port,
add your user to the serial group and log in again:

```sh
sudo usermod -aG dialout $USER
```

> The installers are built for device firmware **v4.1.0** (`33ba9db`).
> Other firmware versions still connect, but the app warns that it was
> built against a different one.

## Relationship to ROTO-SETUP

`/Applications/ROTO-SETUP.app` is `UNLICENSED`; this project does **not**
copy its source. Instead it re-implements the observable behavior:

- identical USB/serial device management (VID `0x2E8A`, PID `0xF010`,
  baud 115200),
- identical request/response protocol (frame layout and every command byte
  layout match the shipped app's, since the device firmware expects them),
- a firmware version check on connect: the device's reported version/commit
  is compared against the version this app build was made for
  (`firmware/manifest.json`). On a mismatch the app warns that it may not
  function properly and keeps operating — it does not flash the device and
  does not quit. To change the device firmware, flash the matching `.uf2`
  with the shipped ROTO-SETUP (or any RP2040 flasher).

The device view is the shipped UI itself: the device sprite plus the exact
SVG control geometry from the original app, so knobs, displays and switches
line up with the artwork. Click a knob or button on the device to edit that
control's configuration; the config editor beside it is functionally
equivalent (not pixel-identical) to the shipped editor.

## Features beyond ROTO-SETUP

Things the shipped app can't do:

- **Browse, edit and delete any stored plugin.** The "Show plugins" pane
enumerates every plugin stored on the device (its stored config is read by
plugin hash, so the DAW isn't involved). The shipped app can only edit
whichever plugin the DAW happens to be holding. The DAW-current plugin is
badged "current" in the list; the × on an entry removes it from the device
(`PLUGIN_CLEAR_PLUGIN` — its store entry and all control configs are erased,
the DAW session is unaffected).
- **Load a profile for a different plugin = replace.** When a loaded profile
is for a plugin other than the one currently mapped, the dialog offers
*Replace*: the current plugin is removed from the device and the profile's
plugin is installed in its place, with the editor following the new plugin.
- **Browse and switch MIDI setups.** "Show setups" lists all 32 setups;
picking one re-targets the editor *and* switches the physical device to it
(`MIDI_SET_SETUP` — a protocol command the shipped app never sends; its UI
sees only the current setup, plus rename).
- **One-click color picker.** Clicking a swatch applies the color and closes
the dialog (× or Esc cancels); the shipped picker needs a second click on
OK.

Where the shipped app still leads: `File → Export All` (bulk JSON export of
every configuration) and the Ableton Live user-library integration have no
equivalent here yet.

## Requirements

- macOS, Windows or Linux (the app itself is cross-platform; development
  and hardware testing happen on macOS)
- Node.js 20+ (Node 26 npm blocks native postinstall scripts by default —
  the approved scripts are recorded in `package.json` `allowScripts`)

## Run

```sh
npm install        # builds serialport/usb natives, downloads Electron
npm test           # node --test suite (protocol, device, connection mgmt)
npx electron .     # launch the app
```

With no device connected the app opens normally, shows
"No Roto device connected", and stays idle.

> **macOS Gatekeeper note:** a freshly downloaded Electron in
> `node_modules` may be blocked or trashed by XProtect on some managed
> machines (the release binary is only linker-signed). If `npx electron .`
> dies with SIGKILL or `ENOENT`, re-extract and re-sign it:
>
> ```sh
> cd node_modules/electron
> rm -rf dist
> unzip -q ~/Library/Caches/electron/*/electron-v31.7.7-darwin-arm64.zip -d dist
> codesign --force --deep -s - dist/Electron.app
> cd ../..
> ```
>
> (or install on a non-managed machine, where no re-signing is needed)

## Building the installers

```sh
npm run icon            # renders build/icon-1024.png via Electron; after
                        # artwork changes also refresh build/icon.icns
                        # (sips/iconutil) and build/icon.ico
                        # (npm run icon:ico)
npm run build:mac:local # macOS   -> dist/roto-config-<ver>-arm64.dmg + .zip
npm run build:win       # Windows -> dist/roto-config-<ver>-win-x64.exe
npm run build:linux     # Linux   -> dist/roto-config-<ver>-linux-x64.AppImage + .deb
```

Windows and Linux cross-build from macOS. The native `serialport`/`usb`
modules are N-API packages that ship prebuilds for win32-x64 and
linux-x64, so no compiler toolchain or Wine is needed. Two build options
make the cross-build work (both already set in `package.json`):

- `"npmRebuild": false` — skips `@electron/rebuild`, which otherwise tries
  (and fails) to compile the natives from source for a foreign platform.
- `win.files` / `linux.files` exclude `**/build/Release/**`, so the
  platform-specific `build/Release` binaries compiled on the host don't end
  up in the package. At runtime `node-gyp-build` then loads the matching
  `prebuilds/<platform>-<arch>/node.napi.*.node` from the app's unpacked
  `node_modules` (N-API prebuilds are runtime-agnostic — they load fine
  under Electron, and the linux prebuilds statically link libusb).

Run the builds with `CSC_IDENTITY_AUTO_DISCOVERY=false` when no signing
certificate is configured, so electron-builder skips signing instead of
failing:

```sh
CSC_IDENTITY_AUTO_DISCOVERY=false npm run build:win
CSC_IDENTITY_AUTO_DISCOVERY=false npm run build:linux
```

### macOS ad-hoc sign + repack

Without a certificate electron-builder skips signing entirely, and the
dmg/zip it writes then contain the unsigned app. After `build:mac:local`,
sign the app and repack both artifacts (the commands below assume version
0.1.0 on arm64):

```sh
APP=dist/mac-arm64/roto-config.app
codesign --force --deep --sign - --options runtime \
  --entitlements build/entitlements.mac.plist "$APP"

# zip
(cd dist/mac-arm64 && ditto -c -k --sequesterRsrc --keepParent \
  roto-config.app ../roto-config-0.1.0-arm64-mac.zip)

# dmg: stage the app + an Applications symlink, then image it
rm -rf dist/dmg-staging && mkdir dist/dmg-staging
ditto "$APP" dist/dmg-staging/roto-config.app
ln -s /Applications dist/dmg-staging/Applications
hdiutil create -volname "roto-config" -srcfolder dist/dmg-staging \
  -ov -format UDZO dist/roto-config-0.1.0-arm64.dmg
rm -rf dist/dmg-staging
```

Verify before distributing: `codesign --verify --strict` on the app (also
after a zip/dmg round-trip) and a launch test.

The packaged app reads `firmware/` from `Contents/Resources` (handled by
`firmware-manager.mjs`'s packaged-mode path). All `.node` files are
unpacked from the asar automatically (`asarUnpack`), and the native
`serialport`/`usb` modules are N-API, so their prebuilt binaries load
under Electron without an ABI rebuild: macOS uses the `build/Release`
binaries compiled on the host, Windows/Linux use the bundled
`prebuilds/` (see above).

### Code signing (required on modern macOS)

An unsigned (ad-hoc only) build is treated as revoked by Gatekeeper and
**the app bundle gets deleted** — on macOS 26+ a copy dropped into
/Applications will vanish after launch. You need one of two signing paths:

#### Path A — local self-signed cert (this machine only, free)

A self-signed cert lives in this repo (`build/roto-cs-cert.pem` /
`build/roto-cs.p12`, password `roto`, CN `roto-config Local Build`,
valid to 2036). It makes the app survive on *this* Mac; it cannot be
notarized and is meaningless on any other machine.

One-time setup (already done on the dev machine):

```sh
# trust the cert in the system keychain (needs admin password)
sudo security add-trusted-cert -d -r trustRoot \
  -k /Library/Keychains/System.keychain build/roto-cs-cert.pem
```

…or in Keychain Access: open `build/roto-cs-cert.pem`, double-click the
cert, expand **Trust**, set "When using this certificate" → **Always Trust**.

Then every build:

```sh
export CSC_LINK="$(base64 -i build/roto-cs.p12)"
export CSC_KEY_PASSWORD=roto
npm run build:mac:local     # = electron-builder --mac --config.mac.notarize=false
```

electron-builder refuses to sign with an untrusted identity
(`CSSMERR_TP_NOT_TRUSTED`), so the trust step must precede the first build.
Note: the P12 is exported in legacy PKCS#12 form (RC2/SHA1) — `security`
import on Apple's keychains cannot parse AES/PBKDF2 P12s, so keep it that
way if you re-export. Verify success by copying the app to /Applications,
launching it, and confirming it's still there after a few minutes
(`spctl -a -t exec` may still print `rejected` — that CLI assessment is
stricter than the actual launch path; bundle survival is the test that
matters).

#### Path B — Developer ID + notarization (distributable)

To produce a trustworthy, distributable build the app must be signed with
a Developer ID certificate and notarized with Apple:

1. Apple Developer account (https://developer.apple.com, $99/yr) and a
   **Developer ID Application** certificate.
2. Export the cert + key as a `.p12`, base64-encode it, and provide:

   ```sh
   export CSC_LINK="$(base64 -i roto-config.p12)"   # or a file:// URL
   export CSC_KEY_PASSWORD="export-password"
   export CSC_NAME="Developer ID Application: Name (TEAMID)"
   ```

3. For notarization (the config has `mac.notarize: true`):

   ```sh
   export APPLE_ID="you@example.com"
   export APPLE_APP_SPECIFIC_PASSWORD="xxxx-xxxx-xxxx-xxxx"
   export APPLE_TEAM_ID="TEAMID"
   npm run build:mac
   ```

   Until notarization credentials exist, skip that step with
   `npm run build:mac -- --config.mac.notarize=false` — the result is
   Developer-ID-signed and opens after a one-time Privacy & Security
   approval, but is not notarized.

`build/entitlements.mac.plist` carries the hardened-runtime entitlements
(JIT for V8, and library-validation off for the ad-hoc-signed native
modules). Dev mode (`npx electron .`) is unaffected by all of the above.

## Project layout

```
backend/
  main.mjs              Electron app: windows, IPC channel registration, dialogs
  ipc-to-frontend.mjs   main → renderer bridge (events, log channel)
  connection-manager.mjs USB attach/detach watching, port polling, connect,
                        firmware version check
  device.mjs            serial port framing state machine, request queue,
                        all device request wrappers
  protocol.mjs          protocol constants + request encoders + response handlers
  firmware-manager.mjs  built-for firmware manifest (version check on connect)
  util.mjs              byte/string helpers
frontend/
  index.html            main window (MIDI / PLUGIN / MIX tabs, log panel)
  app.js                renderer logic (no framework; talks to main via `window.backend`)
  color-schemes.js      the device's 83 color schemes (verbatim from shipped build)
  asset/                device sprite, active-knob highlight, MI logo
  style.css
  ipc-to-backend.js     preload bridge (context isolation)
  dialog-text-input.html / dialog-color-picker.html / dialog-note-picker.html
firmware/
  manifest.json         { version, commitHash } — the firmware version this
                        app build was made for (checked on connect)
test/                   node:test suites (no hardware needed)
docs/
  smoke-checklist.md    real-device verification steps
  superpowers/specs/    design spec
  superpowers/plans/    implementation plan
```

## Design notes

- **Clean-room, TDD per task.** Each protocol command, the framing state
  machine and the connection manager were written test-first against fixed
  byte fixtures.
- **Injectable dependencies.** `connection-manager.init()` takes `usb`,
  `ports`, `PortClass` and `events` — the whole device lifecycle is
  testable without hardware.
- **No firmware flashing.** The app never talks to pico-boot and bundles no
  `.uf2`; a version mismatch is a warning, not an update. Flashing firmware
  is done with the shipped ROTO-SETUP or any RP2040 flasher.
- **Cross-platform app, macOS-first testing.** Installers ship for
  macOS (arm64), Windows (x64) and Linux (x64); hardware verification
  runs on macOS. The debug console port and the DAW-side
  (Ableton/Bitwig) scripts are out of scope.
- Full design: `docs/superpowers/specs/2026-11-22-roto-config-design.md`.
