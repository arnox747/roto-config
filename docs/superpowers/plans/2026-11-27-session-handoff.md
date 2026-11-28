# Session handoff — 2026-11-27

State saved at end of day. Tree **clean, everything committed and pushed** to
the new private GitHub repo. `npm test` = **121/121 green**.

## What this session did

1. **Solved "macOS deletes the app / says it contains malware".**
   Root cause: ad-hoc-only signature → on macOS 26 Gatekeeper returns a
   "revoked" notarization verdict → "may contain malware" dialog → **bundle
   deleted after launch** (observed in both /Applications and dist/). Not
   actual malware; purely missing verifiable identity.
2. **Self-signed local signing path (this machine only):**
   - Cert in repo: `build/roto-cs-cert.pem` / `build/roto-cs.p12`
     (CN `roto-config Local Build`, valid to 2036, password `roto`).
     **Legacy PKCS12 form** (RC2/SHA1) — `security import` cannot parse
     AES/PBKDF2 P12s; keep `-legacy` if ever re-exporting.
   - Trusted in `/Library/Keychains/System.keychain` on the dev machine
     (user ran `sudo security add-trusted-cert -d -r trustRoot …`).
   - electron-builder refuses untrusted identities
     (`CSSMERR_TP_NOT_TRUSTED`), so the trust step must precede the first
     signed build.
   - New script `npm run build:mac:local` (signs, `notarize=false`).
   - Verified: /Applications copy launched and **alive at 3 min**, full
     process tree, `codesign -v --strict` passes, hardened runtime + all
     entitlements embedded, DMG/zip in `dist/` contain the signed app.
3. **Fixed a real startup crash found during verification:**
   `backend/firmware-manager.mjs` used `NODE_ENV !== 'production'` to pick
   dev vs packaged firmware path — electron-builder never sets `NODE_ENV`
   at runtime, so the packaged app always crashed at import with
   `ENOENT firmware/manifest.json` (inside app.asar). Now probes
   `process.resourcesPath/firmware/manifest.json` directly, falls back to
   the repo `firmware/` dir, and guards `process.resourcesPath` being
   undefined under plain Node (tests).
4. **Created the private GitHub repo** and pushed everything:
   **https://github.com/arnox747/roto-config** (PRIVATE, branch `main`
   tracks `origin/main`).

## Current state / what works

- Dev: `npm start` — unaffected by all of the above.
- Packaged (this machine): `CSC_LINK` + `CSC_KEY_PASSWORD` +
  `npm run build:mac:local` → app survives in /Applications indefinitely.
- A working signed build is installed at `/Applications/roto-config.app`.
- Repo is pushed; local `gh` is authenticated, so plain `git push` works.

## Machine-specific facts (dev Mac)

- macOS 26.7.3, Apple Silicon arm64. **No Apple Developer account,
  0 valid Developer ID identities** on this machine.
- `gh` CLI 2.106.0 installed, logged in as **arnox747**; token in
  `/Volumes/echo/proaudio/.config/gh/hosts.yml` (plain text).
- The SSH key at `/Volumes/echo/proaudio/.ssh/id_ed25519` is **not**
  registered with GitHub — git pushes go over HTTPS via the gh token.
- `github.com` added to `known_hosts` (verified against the official
  ed25519 fingerprint `SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU`).

## Gotchas

- `spctl -a -vvv -t exec` still prints **`rejected`** for the
  self-signed app — that CLI assessment is stricter than the real launch
  path. **Bundle survival after launch is the test that matters.**
  Don't chase the spctl verdict.
- Never pipe `npx electron-builder` into `head` — SIGPIPE kills the build
  mid-run and leaves `dist/mac-arm64` empty; just rebuild.
- `build/roto-cs.p12` is committed on purpose (the system-keychain trust
  is bound to this exact cert's hash; a fresh clone can't re-sign the same
  identity without it). The key is only meaningful on machines that trust
  the cert — but if this repo ever goes non-private, move the P12 out.
- Self-signed = **this machine only**: no notarization is possible with a
  non-Developer-ID cert, and other machines would need the same
  trust-in-system-keychain step.

## Future work / open items

- **Distributable DMG (for customers):** still needs an Apple Developer
  account ($99/yr) → Developer ID Application cert (export as .p12) →
  `CSC_LINK`/`CSC_KEY_PASSWORD`/`CSC_NAME` + `APPLE_ID`/
  `APPLE_APP_SPECIFIC_PASSWORD`/`APPLE_TEAM_ID` → `npm run build:mac`
  (config already has `hardenedRuntime`, entitlements, `notarize: true`).
  All documented in README §"Code signing" path B.
- Carry-over from 11-24: MIDI profile **save/load** was coded (now
  committed, `midiSetSetup` in `frontend/app.js`) but **not yet exercised
  on real hardware**.
- `frontend/dialog-note-picker.html` still has the old Cancel/OK layout,
  no Escape handling (color-picker treatment not ported).

## Run

- Tests: `npm test` (node --test test/)
- App: `npm start` (electron .) — **restart required** for `backend/`
  changes (main process); dialog HTML/CSS reloads per popup.
- Icon: `npm run icon` (Electron canvas capture → build/icon-1024.png).
- Signed app build:
  `export CSC_LINK="$(base64 -i build/roto-cs.p12 | tr -d '\n')" CSC_KEY_PASSWORD=roto`
  then `npm run build:mac:local`.
- Push: `git push` (or `gh` for repo admin).
