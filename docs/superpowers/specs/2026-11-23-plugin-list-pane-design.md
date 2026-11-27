# Plugin list pane — design (2026-11-23)

## Intent
The device stores control configs for many plugins (keyed by hash), but the UI
only ever shows the one the DAW currently has loaded. The shipped app can
enumerate them (its Export All loops `pluginGetFirstPlugin`/`pluginGetNextPlugin`).
This adds a left-edge pane listing every stored plugin so the user can switch
the editor to any of them — the mechanism for replacing an old plugin's control
definition with a new one (see profile overwrite feature).

## Constraints / facts
- Firmware iteration is supported: `PLUGIN_GET_FIRST_PLUGIN` / `PLUGIN_GET_NEXT_PLUGIN`
  answer with `{pluginHash, pluginName}` or an unconfigured error. The whole
  pipeline already exists: `plugin:getFirst`/`plugin:getNext` IPC →
  `api.pluginGetFirstPlugin`/`pluginGetNextPlugin`. No backend work.
- Every plugin read/write in the app is keyed by `state.plugin.hash`, so
  "selecting a plugin" is a UI-only retarget: no device write needed.
- `reloadConfigs('plugin')` re-runs `loadPluginInfo()` and would reset the
  target to the DAW's current plugin — selection must call `loadPluginConfigs()`
  directly after setting `state.plugin`.
- The DAW owns which plugin is *current*; the app cannot change that. Selecting
  a different plugin only changes what the UI edits/saves.

## Approaches considered
1. **Collapsible left column inside `#main`** (chosen). Matches the request
   ("new pane on the left side"), reuses the flex layout, closable with zero
   layout cost when hidden.
2. Always-visible third column — wastes ~230px most of the time; user explicitly
   wants it closable.
3. Dropdown/modal over the plugin pane — no scrolling room for 64 plugins, and
   the user asked for a pane.

## Design (agreed with user)
- `#plugin-list` column in `#main` before `#left`: ~230px, own scroll,
  hidden by default, `×` in its header closes it.
- "Plugins…" button in `#actions-plugin` (with Save/Load profile) opens/toggles
  it. Every open re-enumerates fresh (picks up plugins installed via
  profile overwrite, which refreshes the list while it's open).
- Enumerate: `pluginGetFirstPlugin` then `pluginGetNextPlugin` until
  `unconfigured` (safety cap 256 entries).
- Entry: plugin name + short hash; the DAW-current one gets a "current" badge;
  the selected (editor target) one is highlighted.
- Select an entry: `state.plugin.hash/name/type` ← entry, clear the 64+64 config
  slots, `state.selected = null`, `loadPluginConfigs()` (keyed by the new hash),
  re-render device/form/groups. Save / commit-on-edit / profile save-load then
  operate on the selected plugin automatically.
- "CURRENT PLUGIN" label relabelled to "PLUGIN" (it may not be the DAW's).
- New state: `pluginList[]`, `listOpen`, `dawPluginHash` (set by
  `loadPluginInfo`, used for the badge).

## Non-goals
- No renaming, no search, no per-plugin export (the shipped app has Export
  All; not requested here).
- No live update of the list while open (re-open refreshes; profile install/
  replace and entry removal re-enumerate while open).

> **Update (2026-11-27):** deleting plugins was originally a non-goal and is
> now implemented on request: each plugin entry has a × remove button
> (`PLUGIN_CLEAR_PLUGIN`), and a profile loaded for a different plugin
> REPLACES the current one (old store entry removed, profile's plugin
> installed, editor retargeted) instead of installing alongside it.

## Tests
- Shim: `pluginGetFirstPlugin`/`pluginGetNextPlugin` served from a per-test
  `pluginStore` queue, tailing `{unconfigured: true}`.
- Cases: open → pane lists stored plugins, DAW-current badged; select →
  `pluginGetKnobConfig` issued with the NEW hash and selection highlighted;
  close via `×` hides the pane.
