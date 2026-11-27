//
// roto-config renderer. No framework: one plain state object, DOM rendering,
// IPC via the preload-exposed `window.backend` (absent outside Electron).
//

const api = window.backend || null;
// Slot counts per mode, from the shipped app's device constants.
const MIDI_CONTROL_COUNT = 32;   // totalMidiKnobCount / totalMidiButtonCount
const MIDI_SETUP_COUNT = 32;     // totalMidiSetupCount
const PLUGIN_CONTROL_COUNT = 64; // totalPluginKnobCount / totalPluginButtonCount
const NAME_LENGTH = 13;
const STEP_COUNT = 16;

//
// Note names
//
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function noteName(n) {
    return NOTE_NAMES[n % 12] + (Math.floor(n / 12) - 1);
}

function hex(bytes) {
    return Array.from(bytes || []).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(s) {
    const out = [];
    for (let i = 0; i + 2 <= s.length; i += 2)
        out.push(parseInt(s.slice(i, i + 2), 16));
    return out;
}

//
// State
//

const state = {
    connected: false,
    firmwareMismatch: null, // { deviceVersion, expected } — set on a version mismatch
    version: null,
    mode: null,
    tab: 'midi',
    page: 0, // visible page; phase 1 renders page 0 only (slots 0-7)
    midi: { setupIndex: 0, setupName: '', knob: [], button: [] },
    midiSetups: [], // every MIDI setup on the device (enumerated)
    plugin: { hash: null, name: '', type: null, knob: [], button: [] },
    selected: null, // { scope: 'midi'|'plugin', kind: 'knob'|'button', index }
    // Template library: 8 stored knob configs + 8 stored button configs.
    // Each slot is null or { scope: 'midi'|'plugin', config }; the config
    // omits the control name and step names, which are unique per control.
    // The DAW-created mapping (param hash / CC) is stored but never applied
    // — apply only targets already-mapped controls, which keep their own.
    // UI state, never device state: persisted in localStorage (TEMPLATES_KEY)
    // so the library survives app restarts.
    templates: { knob: [], button: [] },
    selectedTemplate: null, // { kind: 'knob'|'button', index }
    pluginList: [], // every plugin stored on the device (enumerated)
    dawPluginHash: null, // hash the DAW has loaded (badge source)
    dawPluginName: '', // name the device display shows (the DAW owns it)
    dawPluginType: undefined,
    listOpen: false,
};

for (let i = 0; i < MIDI_CONTROL_COUNT; i++) {
    state.midi.knob.push(null);
    state.midi.button.push(null);
}
for (let i = 0; i < PLUGIN_CONTROL_COUNT; i++) {
    state.plugin.knob.push(null);
    state.plugin.button.push(null);
}

//
// DOM helpers
//

const $ = (id) => document.getElementById(id);

function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
        if (k === 'class') node.className = v;
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else if (v !== null && v !== undefined) node.setAttribute(k, v);
    }
    for (const c of children)
        if (c !== null && c !== undefined) node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    return node;
}

function logLine(line, cls) {
    const bar = $('logbar');
    // Two-column grid row (see #logbar .log-line): the timestamp prefix
    // gets its own column so message text — including wrapped lines —
    // lines up left at one position.
    const ts = new Date();
    const pad = (n, w = 2) => String(n).padStart(w, '0');
    const stamp = `${pad(ts.getHours())}:${pad(ts.getMinutes())}:${pad(ts.getSeconds())}.${pad(ts.getMilliseconds(), 3)}`;
    bar.appendChild(el('div', { class: 'log-line' + (cls ? ' ' + cls : '') },
        el('span', { class: 'log-ts' }, stamp),
        el('span', { class: 'log-msg' }, line)));
    while (bar.childElementCount > 500) bar.firstChild.remove();
    bar.scrollTop = bar.scrollHeight;
}

function toast(message, cls) {
    const t = el('div', { class: 'toast ' + (cls || '') }, message);
    $('toasts').appendChild(t);
    setTimeout(() => t.remove(), 4000);
}

// Run a list of device writes behind a progress modal; true on success.
async function runOps(ops, title) {
    if (!ops.length) { toast('Profile has no controls to load'); return true; }
    const modal = showModal({ title: `${title}…`, progress: 0 });
    try {
        for (let i = 0; i < ops.length; i++) {
            await ops[i]();
            modal.setProgress((i + 1) / ops.length);
        }
    } catch { modal.close(); return false; } // call() already toasted the failure
    modal.close();
    return true;
}

const profileEntryLoadable = (e) => e && Number.isInteger(e.controlIndex) && e.controlIndex >= 0 && e.controlIndex < PLUGIN_CONTROL_COUNT && typeof e.paramHash === 'string' && Array.isArray(e.stepNames);
const profileEntryToBytes = (e) => ({ ...e, paramHash: hexToBytes(e.paramHash), stepNames: [...e.stepNames, ...Array(16 - e.stepNames.length).fill('')] });

// Small modal: message with action buttons, or an auto-closing progress bar.
function showModal({ title, message = null, progress = null, buttons = null }) {
    const bar = progress !== null
        ? el('div', { class: 'progress-track' }, el('div', { class: 'progress-bar' }))
        : null;
    const actions = buttons
        ? el('div', { class: 'modal-actions' },
            ...buttons.map((b) => el('button', { class: 'modal-btn' + (b.primary ? ' primary' : '') }, b.label)))
        : null;
    const overlay = el('div', { class: 'modal-overlay' },
        el('div', { class: 'modal-card' },
            el('div', { class: 'modal-title' }, title),
            message ? el('div', { class: 'modal-message' }, message) : null,
            bar, actions));
    document.body.appendChild(overlay);
    if (actions)
        [...actions.children].forEach((btn, i) =>
            btn.addEventListener('click', async () => { overlay.remove(); await buttons[i].onClick?.(); }));
    return {
        setProgress(p) { if (bar) bar.children[0].style.width = Math.round(p * 100) + '%'; },
        close() { overlay.remove(); },
    };
}

async function call(fn, ...args) {
    // Every device call goes through here: toast + log on failure.
    try {
        return await fn(...args);
    } catch (error) {
        const message = error?.message || String(error);
        logLine(`Error: ${message}`, 'err');
        toast(message, 'err');
        throw error;
    }
}

//
// Device view — SVG overlay on the base artwork. Built once at init;
// renderDevice() updates text/fill; selection toggles .selected, which
// CSS turns into the highlight image.
//

const SVG_NS = 'http://www.w3.org/2000/svg';
const HIGHLIGHT_SRC = 'asset/device-active-knob.png';
const ENCODER_X = [272, 459, 647, 836, 1022, 1210, 1397, 1585];
const DISPLAY_X = [220, 406, 593, 780, 967, 1154, 1341, 1528];
const SWITCH_X = [0, 188, 375.5, 562.5, 749.5, 937.5, 1124, 1312];
const PANEL_BUTTONS = [
    ['button_mode', 0, 0], ['button_learn', 100, 0], ['button_func', 200, 0],
    ['button_wtf', 0, 100], ['button_sel', 100, 100], ['button_plus', 200, 100],
    ['button_left', 0, 200], ['button_right', 200, 200],
];

function elSvg(tag, attrs = {}) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
}

function screenElements() {
    // One screen: upper and lower 128px paths with centered text.
    return [
        elSvg('path', { class: 'upper-bg', fill: '#000', stroke: '#000', d: 'M0 34v-34h128v34' }),
        elSvg('text', { class: 'upper-text', x: 63, y: 18, 'font-size': 14, 'font-weight': 'bold', 'dominant-baseline': 'middle', 'text-anchor': 'middle' }),
        elSvg('path', { class: 'lower-bg', fill: '#000', stroke: '#000', d: 'M0 33v33h128v-33z' }),
        elSvg('text', { class: 'lower-text', x: 63, y: 52, 'font-size': 14, 'font-weight': 'bold', 'dominant-baseline': 'middle', 'text-anchor': 'middle' }),
    ];
}

function highlightElements(x, y) {
    const g = elSvg('g', { class: 'highlight' });
    g.appendChild(elSvg('image', { href: HIGHLIGHT_SRC, x, y, width: 160, height: 160 }));
    return g;
}

// Swap arrows: left/right chevrons that swap this control's config with its
// page neighbor. Rendered above the knob / below the switch, shown only when
// the control is selected and the neighbor exists within the page.
function swapArrows(kind, i, x, y) {
    const g = elSvg('g', { class: 'swap-arrows', transform: `translate(${x}, ${y})` });
    const make = (dx, dir) => {
        const a = elSvg('g', { class: 'swap-arrow', transform: `translate(${dx}, 0)`, visibility: 'hidden', 'pointer-events': 'none' });
        a.appendChild(elSvg('rect', { x: -13, y: -13, width: 26, height: 26, fill: 'none', stroke: 'none' }));
        a.appendChild(elSvg('path', { class: 'swap-path', d: dir === 'left' ? 'M5 -8 L-5 0 L5 8' : 'M-5 -8 L5 0 L-5 8', fill: 'none' }));
        a.addEventListener('click', () => void swapControls(kind, i, i + (dir === 'left' ? -1 : 1)));
        return a;
    };
    g.appendChild(make(-24, 'left'));
    g.appendChild(make(24, 'right'));
    return g;
}

function buildDevice() {
    const svg = elSvg('svg', { xmlns: SVG_NS, viewBox: '0 0 2002 581', 'font-size': 12, 'stroke-width': 1, 'font-weight': 'bold' });
    svg.appendChild(elSvg('rect', { class: 'device-bounds', x: 0.5, y: 0.5, width: 2000, height: 579, fill: 'none', stroke: 'none' }));

    const main = elSvg('g', { id: 'display_main', class: 'display', transform: 'translate(168, 112)' });
    for (const n of screenElements()) main.appendChild(n);
    svg.appendChild(main);
    deviceRefs.main = main;

    const panel = elSvg('g', { id: 'control_panel', transform: 'translate(82, 212)' });
    for (const [id, x, y] of PANEL_BUTTONS) {
        const g = elSvg('g', { id, class: 'button', 'pointer-events': 'all' });
        g.appendChild(elSvg('rect', { width: 100, height: 100, x, y, fill: 'none', stroke: 'none', rx: 11.5, ry: 11.5 }));
        panel.appendChild(g);
    }
    svg.appendChild(panel);

    const encoders = elSvg('g', { id: 'encoders', transform: 'translate(262, 157)' });
    for (let i = 0; i < 8; i++) {
        const enc = elSvg('g', { id: `encoder_${i}`, class: 'encoder', stroke: 'none', transform: `translate(${ENCODER_X[i]}, 0)` });
        const knob = elSvg('g', { class: 'knob', transform: 'rotate(-135, 0, 0)', 'pointer-events': 'all' });
        knob.appendChild(elSvg('circle', { cx: 0, cy: 0, r: 69, fill: 'none' }));
        knob.addEventListener('click', () => selectDeviceControl('knob', i));
        enc.appendChild(knob);
        enc.appendChild(highlightElements(-80, -80));
        deviceRefs.encSwap[i] = enc.appendChild(swapArrows('knob', i, 0, -112));
        encoders.appendChild(enc);
        deviceRefs.encoders[i] = enc;
    }
    svg.appendChild(encoders);

    const displays = elSvg('g', { id: 'displays', transform: 'translate(250, 273)' });
    for (let i = 0; i < 8; i++) {
        const disp = elSvg('g', { id: `display_${i}`, class: 'display', transform: `translate(${DISPLAY_X[i]}, 0)` });
        for (const n of screenElements()) disp.appendChild(n);
        displays.appendChild(disp);
        deviceRefs.displays[i] = disp;
    }
    svg.appendChild(displays);

    const switches = elSvg('g', { id: 'switches', transform: 'translate(483, 410)' });
    for (let i = 0; i < 8; i++) {
        const sw = elSvg('g', { id: `switch_${i}`, transform: `translate(${SWITCH_X[i]}, 0)` });
        const btn = elSvg('g', { class: 'button', 'pointer-events': 'all' });
        btn.appendChild(elSvg('rect', { width: 100, height: 100, fill: 'none', stroke: 'none', rx: 11.5, ry: 11.5 }));
        btn.addEventListener('click', () => selectDeviceControl('button', i));
        const label = elSvg('text', { x: 50, y: 79, 'text-anchor': 'middle', fill: '#fff', 'font-size': 44 });
        label.appendChild(document.createTextNode('32'));
        btn.appendChild(label);
        sw.appendChild(btn);
        sw.appendChild(highlightElements(-28.5, -30.5));
        deviceRefs.swSwap[i] = sw.appendChild(swapArrows('button', i, 50, 148));
        switches.appendChild(sw);
        deviceRefs.switches[i] = sw;
    }
    svg.appendChild(switches);

    $('device').appendChild(svg);
}

// buildDevice() stashes node references here so rendering avoids lookups.
const deviceRefs = { main: null, encoders: [], displays: [], switches: [], encSwap: [], swSwap: [] };

function paintScreen(screen, upper, lower) {
    screen.querySelector('.upper-bg').setAttribute('fill', upper.scheme.bgColor);
    const ut = screen.querySelector('.upper-text');
    ut.setAttribute('fill', upper.scheme.fgColor);
    ut.textContent = upper.text;
    screen.querySelector('.lower-bg').setAttribute('fill', lower.scheme.bgColor);
    const lt = screen.querySelector('.lower-text');
    lt.setAttribute('fill', lower.scheme.fgColor);
    lt.textContent = lower.text;
}

const BLANK_PART = () => ({ text: '', scheme: SCHEME.black });

// Page 0 of the active mode: 8 screens (upper = knob, lower = button),
// 8 switch labels, main display. MIX / disconnected render blank.
function renderDevice() {
    const mode = state.mode;
    const showing = state.connected && mode && mode !== 'MIX';
    const store = mode === 'PLUGIN' ? state.plugin : state.midi;
    const base = state.page * 8;
    for (let i = 0; i < 8; i++) {
        let upper = BLANK_PART();
        let lower = BLANK_PART();
        let label = '';
        if (showing) {
            const k = store.knob[base + i];
            const b = store.button[base + i];
            if (k && !k.unconfigured && k.controlName) upper = { text: k.controlName, scheme: getColorScheme(k.colorScheme) };
            if (b && !b.unconfigured && b.controlName) lower = { text: b.controlName, scheme: getColorScheme(b.colorScheme) };
            label = String(base + i + 1);
        }
        paintScreen(deviceRefs.displays[i], upper, lower);
        deviceRefs.switches[i].querySelector('text').textContent = label;
    }
    let mainText = '';
    if (state.connected && mode === 'MIDI') mainText = state.midi.setupName;
    // The physical display shows whatever the DAW has loaded — not the
    // plugin the app is editing (the DAW owns the device's current plugin).
    else if (state.connected && mode === 'PLUGIN') mainText = state.dawPluginName;
    paintScreen(deviceRefs.main, { text: mainText, scheme: SCHEME.black }, BLANK_PART());
    renderGroups();
}

// Group selector: 8 buttons of 8 controls each (64 total in plugin mode,
// 32 total in MIDI — the firmware only defines 32 MIDI controls).
function renderGroups() {
    const row = $('groups');
    const mode = state.mode;
    const showing = state.connected && mode && mode !== 'MIX';
    row.style.display = showing ? 'flex' : 'none';
    if (!showing) return;
    const count = mode === 'PLUGIN' ? PLUGIN_CONTROL_COUNT : MIDI_CONTROL_COUNT;
    const groups = count / 8;
    if (state.page >= groups) state.page = 0;
    row.replaceChildren(...Array.from({ length: groups }, (_, g) => {
        const b = el('button', { class: 'group' + (g === state.page ? ' active' : '') }, `${g * 8 + 1}-${g * 8 + 8}`);
        b.addEventListener('click', () => {
            if (state.page === g) return;
            state.page = g;
            clearDeviceSelection();
            state.selected = null;
            renderConfig();
            renderDevice();
        });
        return b;
    }));
}

//
// Status / tabs
//

function renderStatus() {
    const status = $('status');
    status.className = state.firmwareMismatch ? 'mismatch' : state.connected ? 'connected' : '';
    $('status-text').textContent =
        state.firmwareMismatch ? 'Connected — firmware mismatch'
        : state.connected ? 'Connected'
        : 'No Roto device connected';
    if (state.version)
        $('version').textContent = `firmware v${state.version.major}.${state.version.minor}.${state.version.patch} (${state.version.commit})`;
    else
        $('version').textContent = '';
    renderFirmwareWarning();
}

function renderFirmwareWarning() {
    const banner = $('firmware-warning');
    if (!state.firmwareMismatch) {
        banner.style.display = 'none';
        banner.textContent = '';
        return;
    }
    const d = state.firmwareMismatch.deviceVersion;
    const e = state.firmwareMismatch.expected;
    banner.textContent =
        `Firmware version mismatch: the device runs v${d.major}.${d.minor}.${d.patch} (${d.commit}), `
        + `but this app was built for ${e.version} (${e.commitHash}). `
        + 'The app may not function properly.';
    banner.style.display = '';
}

function renderTabs() {
    for (const name of ['midi', 'plugin', 'mix'])
        $('tab-' + name).classList.toggle('active', state.tab === name);
    // Reflect the device mode when known: MIX device mode shows the MIX tab.
    if (state.mode)
        $('tab-mix').classList.toggle('selected', state.mode === 'MIX');
}

function setTab(tab) {
    state.tab = tab;
    renderActions();
    renderTabs();
    if (tab === 'plugin') {
        loadDawCurrent(); // keep the DAW-current hint honest even if the device never reported PLUGIN mode
        if (state.plugin.hash && !state.plugin.knob.some((c) => c))
            loadPluginConfigs();
    }
    if (state.listOpen) refreshList(); // the pane lists what the tab edits
}

function renderActions() {
    for (const name of ['midi', 'plugin', 'mix'])
        $('actions-' + name).style.display = state.tab === name ? '' : 'none';
}

//
// MIDI panel
//

function renderMidi() {
    $('midi-setup-name').textContent = state.midi.setupName || '(unnamed setup)';
}

//
// PLUGIN panel
//

function renderPlugin() {
    $('plugin-name').textContent = state.plugin.name || 'no plugin loaded';
    // The device display follows the DAW, not our selection — say so when
    // they differ, so a saved value not appearing on the device isn't a mystery.
    const hint = $('plugin-hint');
    const followsDevice = !state.plugin.hash
        || (state.dawPluginHash && hex(state.plugin.hash) === hex(state.dawPluginHash));
    if (followsDevice) { hint.style.display = 'none'; hint.textContent = ''; }
    else {
        hint.textContent = state.dawPluginHash
            ? `Device shows “${state.dawPluginName}” (loaded in DAW)`
            : 'No plugin loaded in DAW — the device won’t display this one';
        hint.style.display = '';
    }
}

//
// Plugin list pane — every plugin stored on the device, selectable.
// Iteration: PLUGIN_GET_FIRST_PLUGIN / GET_NEXT until the firmware
// reports unconfigured (the shipped app's Export All uses the same loop).
//

async function enumeratePlugins() {
    const list = [];
    let p = await call(api.pluginGetFirstPlugin);
    while (p && !p.unconfigured && p.pluginHash && list.length < 256) {
        list.push(p);
        p = await call(api.pluginGetNextPlugin);
    }
    state.pluginList = list;
    return list;
}

// The pane lists what the active tab edits: plugins in the PLUGIN tab,
// MIDI setups in the MIDI tab. MIX keeps the last content (nothing to list).
function refreshList() {
    if (state.tab !== 'midi' && state.tab !== 'plugin') return;
    void (state.tab === 'midi' ? enumerateMidiSetups() : enumeratePlugins())
        .then(renderList)
        .catch(() => {});
}

function setListOpen(open) {
    state.listOpen = open;
    $('plugin-list').style.display = open ? '' : 'none';
    if (open) refreshList();
}

async function enumerateMidiSetups() {
    // No first/next iteration for setups (unlike plugins) — the device has a
    // fixed set of 32 slots, so read each one by index.
    const list = [];
    for (let i = 0; i < MIDI_SETUP_COUNT; i++)
        list.push(await call(api.midiGetSetup, i));
    state.midiSetups = list;
    return list;
}

function renderList() {
    const pane = $('plugin-list');
    pane.replaceChildren();
    const midi = state.tab === 'midi';
    const items = midi ? state.midiSetups : state.pluginList;
    pane.appendChild(el('div', { class: 'pl-header' },
        el('span', null, midi ? `MIDI SETUPS (${items.length})` : `PLUGINS (${items.length})`),
        el('button', { class: 'pl-close', title: 'Close list' }, '×')));
    if (!items.length)
        pane.appendChild(el('div', { class: 'pl-empty muted' }, midi ? 'No MIDI setups on the device.' : 'No plugins stored on the device.'));
    for (let i = 0; i < items.length; i++) {
        const it = items[i];
        // MIDI: one target (state.midi.setupIndex) — it is both the editor
        // target and the device's current setup, so it gets the "current"
        // badge. Plugins: the DAW's current one gets a "DAW" badge; the
        // editor target (which may differ) gets only the selection
        // rectangle, so two entries never both claim "current".
        const isTarget = midi
            ? it.setupIndex === state.midi.setupIndex
            : state.plugin.hash && hex(it.pluginHash) === hex(state.plugin.hash);
        const isDawCurrent = !midi && state.dawPluginHash && hex(it.pluginHash) === hex(state.dawPluginHash);
        const badge = midi ? (isTarget ? 'current' : null) : (isDawCurrent ? 'DAW' : null);
        const body = el('div', { class: 'pl-body' },
            el('div', { class: 'pl-name' },
                midi ? (it.setupName || `Setup ${it.setupIndex + 1}`) : (it.pluginName || hex(it.pluginHash)),
                badge ? el('span', { class: 'pl-badge' }, badge) : null),
            el('div', { class: midi ? 'pl-hash' : 'pl-hash pl-hash-indented' }, midi ? String(it.setupIndex + 1) : hex(it.pluginHash)));
        const entry = el('div', { class: 'pl-entry' + (isTarget ? ' selected' : '') + (midi ? '' : ' numbered') },
            midi ? null : el('span', { class: 'pl-num' }, String(i + 1)),
            body);
        if (!midi) {
            // Per-plugin removal (MIDI setups are fixed 32 slots — nothing to remove).
            const remove = el('button', { class: 'pl-remove', title: 'Remove plugin from device' }, '×');
            remove.addEventListener('click', (e) => { e.stopPropagation?.(); void removeListedPlugin(it); });
            entry.appendChild(remove);
        }
        entry.addEventListener('click', () => void (midi ? selectListedSetup(it.setupIndex) : selectListedPlugin(it)));
        pane.appendChild(entry);
    }
    pane.querySelector('.pl-close').addEventListener('click', () => setListOpen(false));
}

// Retarget the whole editor at the selected plugin. No device write is
// involved — every read/write is already keyed by state.plugin.hash.
async function selectListedPlugin(p) {
    state.plugin.hash = p.pluginHash;
    state.plugin.name = p.pluginName;
    state.plugin.type = p.pluginType ?? null;
    state.plugin.knob.fill(null);
    state.plugin.button.fill(null);
    // Deselect like page change and list selection do: the old highlight and
    // config panel would otherwise keep showing the previous plugin's control.
    clearDeviceSelection();
    state.selected = null;
    renderConfig();
    await loadPluginConfigs(); // keyed by the new hash; renders plugin/device/config
    renderGroups();
    renderList(); // refresh selection highlight
}

// Delete a stored plugin from the device: PLUGIN_CLEAR_PLUGIN drops its store
// entry and all 128 control configs. The DAW session is unaffected (the DAW
// owns which plugin is current). If the editor was targeting the removed
// plugin, retarget at the first remaining one — or clear the target.
async function removeListedPlugin(p) {
    const label = p.pluginName || hex(p.pluginHash);
    if (!confirm(`Remove “${label}” from the device? Its stored configuration will be erased.`)) return;
    try { await call(api.pluginClearPlugin, p.pluginHash); } catch { return; } // call() already toasted
    await enumeratePlugins();
    if (state.plugin.hash && hex(p.pluginHash) === hex(state.plugin.hash)) {
        if (state.pluginList.length) await selectListedPlugin(state.pluginList[0]);
        else {
            state.plugin.hash = null;
            state.plugin.name = '';
            state.plugin.knob.fill(null);
            state.plugin.button.fill(null);
            clearDeviceSelection();
            state.selected = null;
            renderPlugin();
            renderDevice();
            renderConfig();
        }
    }
    renderList();
}

// Retarget the editor at the selected setup. No device write is involved —
// the device stays on the setup it owns (a midi-setup-changed event resyncs),
// and every read/write is keyed by state.midi.setupIndex.
async function selectListedSetup(i) {
    state.midi.setupIndex = i;
    const s = state.midiSetups.find((x) => x.setupIndex === i);
    if (s) state.midi.setupName = s.setupName;
    // Also make the device show this setup. Configs are keyed by setup index,
    // so the load below targets the right setup even if the device refuses.
    await call(api.midiSetSetup, i).catch(() => {});
    state.midi.knob.fill(null);
    state.midi.button.fill(null);
    clearDeviceSelection();
    state.selected = null;
    renderConfig();
    await loadMidiConfigs();
    renderGroups();
    renderList(); // refresh selection highlight
}

//
// Profile files (JSON — format: roto-control-device-profiles/schema.md)
//

function buildPluginProfile() {
    const knobs = [];
    const buttons = [];
    for (let i = 0; i < PLUGIN_CONTROL_COUNT; i++) {
        const k = state.plugin.knob[i];
        if (k && !k.unconfigured)
            knobs.push({ controlIndex: i, mappedParam: k.mappedParam, paramHash: hex(k.paramHash), macroParam: k.macroParam, minValue: k.minValue, maxValue: k.maxValue, controlName: k.controlName, colorScheme: k.colorScheme, hapticMode: k.hapticMode, hapticIndent1: k.hapticIndent1, hapticIndent2: k.hapticIndent2, hapticSteps: k.hapticSteps, stepNames: k.stepNames.slice(0, STEP_COUNT) });
        const b = state.plugin.button[i];
        if (b && !b.unconfigured)
            buttons.push({ controlIndex: i, mappedParam: b.mappedParam, paramHash: hex(b.paramHash), minValue: b.minValue, maxValue: b.maxValue, controlName: b.controlName, colorScheme: b.colorScheme, ledOnColor: b.ledOnColor, ledOffColor: b.ledOffColor, hapticMode: b.hapticMode, hapticSteps: b.hapticSteps, stepNames: b.stepNames.slice(0, STEP_COUNT) });
    }
    return { version: 1, type: 'PLUGIN', name: state.plugin.name, hash: hex(state.plugin.hash), knobs, buttons };
}

function buildMidiProfile() {
    const knobs = [];
    const buttons = [];
    for (let i = 0; i < MIDI_CONTROL_COUNT; i++) {
        const k = state.midi.knob[i];
        if (k && !k.unconfigured)
            knobs.push({ controlIndex: i, controlMode: k.controlMode, controlChannel: k.controlChannel, controlParam: k.controlParam, nrpnAddress: k.nrpnAddress, minValue: k.minValue, maxValue: k.maxValue, controlName: k.controlName, colorScheme: k.colorScheme, hapticMode: k.hapticMode, hapticIndent1: k.hapticIndent1, hapticIndent2: k.hapticIndent2, hapticSteps: k.hapticSteps, stepNames: k.stepNames.slice(0, STEP_COUNT) });
        const b = state.midi.button[i];
        if (b && !b.unconfigured)
            buttons.push({ controlIndex: i, controlMode: b.controlMode, controlChannel: b.controlChannel, controlParam: b.controlParam, nrpnAddress: b.nrpnAddress, minValue: b.minValue, maxValue: b.maxValue, controlName: b.controlName, colorScheme: b.colorScheme, ledOnColor: b.ledOnColor, ledOffColor: b.ledOffColor, hapticMode: b.hapticMode, hapticSteps: b.hapticSteps, stepNames: b.stepNames.slice(0, STEP_COUNT) });
    }
    return { version: 1, type: 'MIDI', name: state.midi.setupName, setupIndex: state.midi.setupIndex, knobs, buttons };
}

// MIDI entries have no paramHash (NRPN addressing instead), so the plugin
// helpers don't apply.
const midiEntryLoadable = (e) => e && Number.isInteger(e.controlIndex) && e.controlIndex >= 0 && e.controlIndex < MIDI_CONTROL_COUNT && Number.isInteger(e.nrpnAddress) && Array.isArray(e.stepNames);
const midiEntryToBytes = (e) => ({ ...e, stepNames: [...e.stepNames, ...Array(16 - e.stepNames.length).fill('')] });

//
// Config panel
//

function numField(label, value, min, max) {
    return el('div', { class: 'field' },
        el('label', {}, label),
        el('input', { type: 'number', 'data-field': label, min: String(min), max: String(max), value: String(value ?? 0) }));
}

function selectField(label, value, options) {
    const select = el('select', { 'data-field': label });
    for (const [val, text] of options)
        select.appendChild(el('option', { value: String(val), ...(String(val) === String(value) ? { selected: '' } : {}) }, text));
    return el('div', { class: 'field' }, el('label', {}, label), select);
}

function nameColorRow(name, colorIdx) {
    const idx = (typeof colorIdx === 'number' && colorIdx >= 0 && colorIdx < COLOR_SCHEMES.length) ? colorIdx : 0;
    const swatch = el('button', {
        class: 'scheme-swatch', 'data-color-field': 'Color scheme',
        title: 'Color scheme', style: `background:${COLOR_SCHEMES[idx].bgColor}`,
    });
    swatch.dataset.value = String(idx);
    swatch.addEventListener('click', async () => {
        const result = await call(api.showColorPickerDialog, 'Choose color scheme', idx);
        if (result && typeof result.response === 'number') {
            swatch.style.background = getColorScheme(result.response).bgColor;
            swatch.dataset.value = String(result.response);
            void saveCurrentControl();
        }
    });
    return el('div', { class: 'field' },
        el('label', {}, 'Name'),
        el('div', { style: 'display:flex;align-items:stretch;gap:12px' },
            el('input', { type: 'text', 'data-field': 'Name', maxlength: String(NAME_LENGTH), style: 'flex:1', value: name ?? '' }),
            swatch));
}

// [swatch] ON [swatch] OFF — one row for the button LED colors.
function ledColorRow(onIdx, offIdx) {
    const make = (label, idx) => {
        const i = (typeof idx === 'number' && idx >= 0 && idx < COLOR_SCHEMES.length) ? idx : 0;
        const swatch = el('button', {
            class: 'scheme-swatch', 'data-color-field': label,
            title: label, style: `background:${COLOR_SCHEMES[i].bgColor}`,
        });
        swatch.dataset.value = String(i);
        swatch.addEventListener('click', async () => {
            const result = await call(api.showColorPickerDialog, `Choose ${label.toLowerCase()}`, i);
            if (result && typeof result.response === 'number') {
                swatch.style.background = getColorScheme(result.response).bgColor;
                swatch.dataset.value = String(result.response);
                void saveCurrentControl();
            }
        });
        return swatch;
    };
    return el('div', { class: 'field', style: 'display:flex;align-items:center;gap:8px' },
        make('LED on color', onIdx), el('span', {}, 'ON'),
        make('LED off color', offIdx), el('span', {}, 'OFF'));
}

function noteField(label, value) {
    const wrap = el('div', { class: 'field' },
        el('label', {}, label),
        el('div', { style: 'display:flex;align-items:center' },
            el('span', { style: 'flex:1' }, noteName(value ?? 0)),
            el('button', { 'data-note-field': label }, 'Pick…')));
    wrap.querySelector(`[data-note-field="${label}"]`).addEventListener('click', async () => {
        const result = await call(api.showNotePickerDialog, `Choose note for ${label.toLowerCase()}`);
        if (result && typeof result.response === 'number') {
            wrap.querySelector('span').textContent = noteName(result.response);
            // Note is the same value as the CC/param field — keep them in sync.
            const cc = $('config-panel').querySelector('[data-field="CC / param"]');
            if (cc) cc.value = String(result.response);
            void saveCurrentControl();
        }
    });
    return wrap;
}

function stepsField(value, count) {
    const grid = el('div', { class: 'steps' });
    for (let i = 0; i < count; i++)
        grid.appendChild(el('input', { type: 'text', maxlength: String(NAME_LENGTH), value: (value && value[i]) || '', placeholder: `step ${i + 1}` }));
    return el('div', { class: 'field' }, el('label', {}, 'Step names'), grid);
}

// Checkbox + value: unchecked = 255 (off); checking defaults the value to 64,
// matching the shipped app. Indents validate 0-127.
function indentField(label, field, c) {
    const value = c ? c[field] : 255;
    const on = value !== 255;
    const wrap = el('label', { class: 'field indent' });
    wrap.appendChild(el('span', {}, label + ' '));
    const check = el('input', { type: 'checkbox', 'data-indent-on': label });
    if (on) check.setAttribute('checked', '');
    const num = el('input', { type: 'number', 'data-field': label, min: '0', max: '127', value: String(on ? value : 64) });
    if (!on) num.setAttribute('disabled', '');
    wrap.appendChild(check);
    wrap.appendChild(num);
    return wrap;
}

function readIndent(form, label, field, c) {
    const check = form.querySelector(`[data-indent-on="${label}"]`);
    const input = form.querySelector(`[data-field="${label}"]`);
    if (check && check.checked && input) {
        const v = parseInt(input.value, 10);
        if (!Number.isNaN(v)) return Math.min(127, Math.max(0, v));
    }
    return c ? c[field] : 255;
}

function renderConfig() {
    const panel = $('config-panel');
    const empty = $('config-empty');
    const sel = state.selected;
    if (!sel || !state.connected) {
        panel.style.display = 'none';
        empty.style.display = '';
        return;
    }
    empty.style.display = 'none';
    panel.style.display = '';

    const store = sel.scope === 'midi' ? state.midi : state.plugin;
    const config = store[sel.kind][sel.index];
    const isMidi = sel.scope === 'midi';
    const isKnob = sel.kind === 'knob';
    const c = config && !config.unconfigured ? config : null;

    const parts = [];
    parts.push(el('div', { class: 'muted' },
        `${isMidi ? 'MIDI setup' : 'Plugin'} · control ${sel.index} · ${sel.kind}` +
        (c ? '' : ' · unconfigured')));

    if (!c) {
        parts.push(el('div', { class: 'muted mt' }, 'This control has no configuration yet. Values below are defaults — save to apply.'));
    }

    parts.push(nameColorRow(c ? c.controlName : '', c ? c.colorScheme : 1));
    if (isMidi) {
        const channelOptions = Array.from({ length: 16 }, (_, i) => [i + 1, String(i + 1)]);
        parts.push(el('div', { class: 'field row2' },
            el('div', {}, selectField('Mode', c ? c.controlMode : 0, [[0, '0'], [1, '1'], [2, '2'], [3, '3']])),
            el('div', {}, selectField('Channel', c ? c.controlChannel : 1, channelOptions))));
        parts.push(el('div', { class: 'field row2' },
            el('div', {}, numField('CC / param', c ? c.controlParam : 0, 0, 127)),
            el('div', {}, numField('NRPN address', c ? c.nrpnAddress : 0, 0, 16383))));
    } else {
        // Plugin: Channel, Mode, mapped param, macro param and param hash are
        // not in the plugin config protocol — no UI, carried through on save.
    }
    parts.push(el('div', { class: 'field row2' },
        el('div', {}, numField('Min', c ? c.minValue : 0, 0, 65535)),
        el('div', {}, numField('Max', c ? c.maxValue : 0, 0, 65535))));

    if (!isKnob) {
        // Buttons (MIDI and plugin) have LED on/off colors.
        parts.push(ledColorRow(c ? c.ledOnColor : 0, c ? c.ledOffColor : 0));
        if (isMidi) parts.push(noteField('Note (param)', c ? c.controlParam : 0));
    }

    // The Type select decides which haptic fields are visible (matches the
    // shipped app): knobs KNOB (0) / STEP (1) / CENTER INDENT (2), buttons
    // PUSH (0) / TOGGLE (1).
    const maxSteps = isKnob ? (isMidi ? 16 : 24) : STEP_COUNT;
    const type = Number(c ? c.hapticMode : 0);
    parts.push(selectField('Type', type, isKnob
        ? [[0, 'KNOB'], [1, 'STEP'], [2, 'CENTER INDENT']]
        : [[0, 'PUSH'], [1, 'TOGGLE']]));
    if (type === 0) {
        // KNOB: min/max above plus indent 1/2. PUSH: off/on values only.
        // CENTER INDENT shows no extra fields: the firmware derives the
        // center between MIN and MAX, so there is nothing to display.
        if (isKnob) {
            parts.push(el('div', { class: 'field row2' },
                el('div', {}, indentField('Indent 1', 'hapticIndent1', c)),
                el('div', {}, indentField('Indent 2', 'hapticIndent2', c))));
        }
    } else if (type === 1) {
        // STEP / TOGGLE: step count. Plugin knobs allow up to 24 steps but the
        // protocol carries names for at most 16, so the step-names table is
        // hidden until the step count drops to 16 or less.
        const steps = c && c.hapticSteps >= 2 && c.hapticSteps <= maxSteps
            ? c.hapticSteps
            : (isKnob ? maxSteps : 2);
        parts.push(numField('Steps', steps, 2, maxSteps));
        if (steps <= STEP_COUNT) parts.push(stepsField(c ? c.stepNames : null, steps));
    }

    panel.replaceChildren(...parts);

    // Type and step count gate the visible fields: apply the new value to the
    // in-memory config, re-render, then commit.
    const typeSelect = panel.querySelector('[data-field="Type"]');
    if (typeSelect)
        typeSelect.addEventListener('change', () => {
            config.hapticMode = Number(typeSelect.value);
            renderConfig();
            void saveCurrentControl();
        });
    const stepsInput = panel.querySelector('[data-field="Steps"]');
    if (stepsInput)
        stepsInput.addEventListener('change', () => {
            const v = parseInt(stepsInput.value, 10);
            if (!Number.isNaN(v)) config.hapticSteps = v;
            renderConfig();
            void saveCurrentControl();
        });

    // Commit-on-edit: every field saves itself as soon as it changes —
    // there is no explicit Save button. Clearing a control's config and
    // deselecting it are not offered here either: selection is cleared by
    // page/mode change or disconnect, and profile load clears the controls
    // it does not cover.
    panel.querySelectorAll('input, select').forEach((n) => {
        if (n === typeSelect || n === stepsInput) return;
        n.addEventListener('change', () => void saveCurrentControl());
    });
}

function selectControl(scope, kind, index) {
    state.selected = { scope, kind, index };
    // A template only stays selected while a control of its kind is selected.
    if (state.selectedTemplate && state.selectedTemplate.kind !== kind) state.selectedTemplate = null;
    renderConfig();
    renderMidi();
    renderPlugin();
    renderDevice();
    renderTemplates();
}

// Device-shape selection: the clickable targets are the encoders (knobs) and
// switch buttons on page 0. MIX mode and disconnect are not selectable.
function selectDeviceControl(kind, i) {
    if (!state.connected || !state.mode || state.mode === 'MIX') return;
    for (const enc of deviceRefs.encoders) enc.classList.remove('selected');
    for (const sw of deviceRefs.switches) sw.classList.remove('selected');
    (kind === 'knob' ? deviceRefs.encoders[i] : deviceRefs.switches[i]).classList.add('selected');
    selectControl(state.tab, kind, state.page * 8 + i);
    updateSwapArrows();
}

function clearDeviceSelection() {
    state.selected = null;
    state.selectedTemplate = null;
    for (const enc of deviceRefs.encoders) enc.classList.remove('selected');
    for (const sw of deviceRefs.switches) sw.classList.remove('selected');
    updateSwapArrows();
    renderTemplates();
}

//
// Template library — 8 knob + 8 button slots under the device. Each slot
// stores a copy of a control config minus the parts unique to that control
// (control name, step names). Templates are UI state, never on the device:
// they live in localStorage so the library survives app restarts. A slot
// is selectable only while a device control of the same kind is selected;
// the pair is the target of the save/apply actions.
//

const TEMPLATE_COUNT = 8;
// Versioned storage key: a future shape change can start fresh instead of
// choking on old data (loadTemplates rejects entries it doesn't understand).
const TEMPLATES_KEY = 'roto-config.templates.v1';
const KNOB_TYPE_NAMES = { 0: 'KNOB', 1: 'STEP', 2: 'CENTER INDENT' };
const BUTTON_TYPE_NAMES = { 0: 'PUSH', 1: 'TOGGLE' };
const indentLabel = (v) => (v === 255 || v === undefined || v === null ? 'off' : String(v));

// buildTemplates() stashes node references here so rendering avoids lookups.
const templateRefs = { knob: [], button: [] };

function templateCellContent(kind, index, entry) {
    const top = el('div', { class: 'tpl-top' },
        el('span', { class: 'tpl-num' }, String(index + 1)));
    if (!entry || !entry.config)
        return [top, el('span', { class: 'tpl-empty' }, 'empty')];
    const cfg = entry.config;
    top.appendChild(el('span', { class: 'tpl-swatch', style: `background:${getColorScheme(cfg.colorScheme).bgColor}` }));
    top.appendChild(el('span', { class: 'tpl-scope' }, entry.scope === 'midi' ? 'MIDI' : 'PLUG'));
    const parts = [top];
    const typeName = kind === 'knob' ? KNOB_TYPE_NAMES[cfg.hapticMode] : BUTTON_TYPE_NAMES[cfg.hapticMode];
    parts.push(el('div', { class: 'tpl-line tpl-type' }, typeName ?? `type ${cfg.hapticMode}`));
    parts.push(el('div', { class: 'tpl-line' }, `min ${cfg.minValue}  max ${cfg.maxValue}`));
    if (kind === 'knob') {
        parts.push(el('div', { class: 'tpl-line' }, `${cfg.hapticSteps} steps`));
        parts.push(el('div', { class: 'tpl-line' }, `indent ${indentLabel(cfg.hapticIndent1)} · ${indentLabel(cfg.hapticIndent2)}`));
    } else {
        parts.push(el('div', { class: 'tpl-line tpl-led' },
            el('span', { class: 'tpl-swatch', style: `background:${getColorScheme(cfg.ledOnColor).bgColor}` }),
            'ON',
            el('span', { class: 'tpl-swatch', style: `background:${getColorScheme(cfg.ledOffColor).bgColor}` }),
            'OFF'));
    }
    return parts;
}

function buildTemplates() {
    const wrap = $('templates');
    wrap.appendChild(el('h2', null, 'Templates'));
    const mkRow = (kind, label) => {
        wrap.appendChild(el('div', { class: 'tpl-row-label' }, label));
        const row = el('div', { class: 'tpl-row', 'data-kind': kind });
        for (let i = 0; i < TEMPLATE_COUNT; i++) {
            const cell = el('div', { class: 'template-cell', 'data-kind': kind, 'data-index': String(i) });
            cell.addEventListener('click', () => selectTemplateCell(kind, i));
            row.appendChild(cell);
            templateRefs[kind].push(cell);
        }
        wrap.appendChild(row);
    };
    mkRow('knob', 'Knob templates');
    mkRow('button', 'Button templates');
    // Action bar: the two-way flow between the selected control and the
    // selected template. Shown only while a same-kind pair is selected.
    const bar = el('div', { class: 'tpl-actions', id: 'tpl-actions' });
    bar.style.display = 'none';
    templateRefs.saveBtn = el('button', { id: 'tpl-save' }, '');
    templateRefs.applyBtn = el('button', { id: 'tpl-apply', class: 'primary' }, '');
    templateRefs.saveBtn.addEventListener('click', () => saveControlToTemplate());
    templateRefs.applyBtn.addEventListener('click', () => void applyTemplateToControl());
    bar.appendChild(templateRefs.saveBtn);
    bar.appendChild(templateRefs.applyBtn);
    templateRefs.actions = bar;
    wrap.appendChild(bar);
    renderTemplates();
}

// Repaints every slot's attribute summary plus its enabled/selected state:
// enabled means a device control of that kind is selected.
function renderTemplates() {
    if (!templateRefs.knob.length) return; // not built yet (e.g. no backend bridge)
    for (const kind of ['knob', 'button']) {
        const enabled = !!(state.selected && state.selected.kind === kind);
        for (let i = 0; i < TEMPLATE_COUNT; i++) {
            const cell = templateRefs[kind][i];
            cell.classList.toggle('enabled', enabled);
            cell.classList.toggle('selected', !!(state.selectedTemplate
                && state.selectedTemplate.kind === kind && state.selectedTemplate.index === i));
            cell.replaceChildren(...templateCellContent(kind, i, state.templates[kind][i]));
        }
    }
    const pair = !!(state.selected && state.selectedTemplate
        && state.selected.kind === state.selectedTemplate.kind);
    templateRefs.actions.style.display = pair ? '' : 'none';
    if (pair) {
        const t = state.selectedTemplate;
        templateRefs.saveBtn.textContent = `Save control → template ${t.index + 1}`;
        templateRefs.applyBtn.textContent = `Apply template ${t.index + 1} → control`;
        // Nothing to apply while the slot is empty; saving into it enables
        // the button again (saveControlToTemplate re-renders).
        templateRefs.applyBtn.disabled = !state.templates[t.kind][t.index];
    }
}

// A template is selectable only while a device control of the same kind is
// selected; clicking the active slot again deselects it.
function selectTemplateCell(kind, index) {
    if (!state.selected || state.selected.kind !== kind) return;
    if (state.selectedTemplate && state.selectedTemplate.kind === kind && state.selectedTemplate.index === index)
        state.selectedTemplate = null;
    else
        state.selectedTemplate = { kind, index };
    renderTemplates();
}

// Two-way flow between the selected control and the selected template.
// A template stores a full copy of a control config plus the scope (MIDI or
// plugin) it came from. Applying across scopes is refused: the write
// protocols differ (MIDI addresses vs mapped param/param hash), and a
// partial config would corrupt the control. Applying is also refused while
// the target has no DAW-created mapping, and the target's own mapping is
// never overwritten.

// Copies a control config for template storage. The control name and step
// names are unique to each control and are never stored; on apply, the
// target control's own values ride along instead.
function copyConfig(cfg) {
    const copy = { ...cfg };
    delete copy.controlName;
    delete copy.stepNames;
    if (cfg.paramHash) copy.paramHash = [...cfg.paramHash];
    return copy;
}

// Restores the template library from localStorage at startup. Empty slots
// serialize as null and load back as undefined; entries that don't match
// the expected shape are dropped so a corrupt or stale store degrades to
// an empty library instead of crashing the UI.
function loadTemplates() {
    let raw = null;
    try {
        raw = window.localStorage.getItem(TEMPLATES_KEY);
    } catch {
        return; // no storage available: run without persistence
    }
    if (raw === null) return; // first launch: nothing stored yet
    let data = null;
    try {
        data = JSON.parse(raw);
    } catch {
        data = null;
    }
    const usable = data && typeof data === 'object'
        && (data.knob === undefined || Array.isArray(data.knob))
        && (data.button === undefined || Array.isArray(data.button));
    if (!usable) {
        logLine('Stored templates unreadable; starting with an empty template library', 'warn');
        return;
    }
    for (const kind of ['knob', 'button'])
        (data[kind] || []).forEach((entry, i) => {
            if (entry && (entry.scope === 'midi' || entry.scope === 'plugin')
                && entry.config && typeof entry.config === 'object' && !Array.isArray(entry.config))
                state.templates[kind][i] = entry;
        });
}

// Writes every slot; called whenever a slot is filled.
function persistTemplates() {
    try {
        window.localStorage.setItem(TEMPLATES_KEY, JSON.stringify(state.templates));
    } catch {
        // Storage full or unavailable: the in-session library still works.
    }
}

// control → template: store a copy of the selected control in the selected
// template (works on an empty template — that is how a template gets filled).
function saveControlToTemplate() {
    const sel = state.selected, tpl = state.selectedTemplate;
    if (!sel || !tpl || sel.kind !== tpl.kind) return;
    const cur = (sel.scope === 'midi' ? state.midi : state.plugin)[sel.kind][sel.index];
    if (!cur || cur.unconfigured) { toast('Selected control has no configuration to save', 'warn'); return; }
    state.templates[tpl.kind][tpl.index] = { scope: sel.scope, config: copyConfig(cur) };
    persistTemplates();
    renderTemplates();
    toast(`Saved ${sel.kind} ${sel.index + 1} → template ${tpl.index + 1}`);
}

// A template only applies to a control that already has a DAW-created
// mapping: any configured address (CC/NRPN/...) in MIDI mode, a non-zero
// param hash in plugin mode (an all-zero hash is the unmapped form).
function mappingMissing(cur, scope) {
    if (!cur || cur.unconfigured) return true;
    if (scope === 'plugin')
        return !(Array.isArray(cur.paramHash) && cur.paramHash.some((b) => b !== 0));
    return false;
}

// template → control: write the stored template to the selected control.
// The protocol always writes a name and the step names, and templates
// deliberately hold none — so the target's own values are carried over.
// The target's DAW-created mapping likewise rides along, never the
// template's, and applying to an unmapped control is refused.
async function applyTemplateToControl() {
    const sel = state.selected, tpl = state.selectedTemplate;
    if (!sel || !tpl || sel.kind !== tpl.kind) return;
    const entry = state.templates[tpl.kind][tpl.index];
    if (!entry) return; // apply button is disabled for an empty template
    if (entry.scope !== sel.scope) {
        toast(`Template ${tpl.index + 1} holds a ${entry.scope} config — select a ${entry.scope} ${sel.kind}`, 'warn');
        return;
    }
    const cur = (sel.scope === 'midi' ? state.midi : state.plugin)[sel.kind][sel.index];
    if (mappingMissing(cur, sel.scope)) {
        toast(sel.scope === 'midi'
            ? `${sel.kind} ${sel.index + 1} has no CC/NRPN mapping — configure it first`
            : `${sel.kind} ${sel.index + 1} has no param mapping — assign a plugin param first`, 'warn');
        return;
    }
    const out = copyConfig(entry.config);
    // The target's own mapping, name and step names ride along; everything
    // else (range, color, haptics, LED) comes from the template.
    if (sel.scope === 'midi') {
        out.controlMode = cur.controlMode;
        out.controlChannel = cur.controlChannel;
        out.controlParam = cur.controlParam;
        out.nrpnAddress = cur.nrpnAddress;
    } else {
        out.mappedParam = cur.mappedParam;
        out.paramHash = [...cur.paramHash];
        out.macroParam = cur.macroParam;
    }
    out.controlName = cur.controlName ?? '';
    out.stepNames = Array.isArray(cur.stepNames) ? [...cur.stepNames] : Array(STEP_COUNT).fill('');
    await saveConfig(sel, out);
}

// Show the swap chevrons for the selected control, one side per existing
// in-page neighbor (no swapping across page boundaries).
function updateSwapArrows() {
    const sel = state.selected;
    const setSide = (a, on) => {
        a.setAttribute('visibility', on ? 'visible' : 'hidden');
        a.setAttribute('pointer-events', on ? 'all' : 'none');
    };
    for (let i = 0; i < 8; i++) {
        const idx = state.page * 8 + i;
        setSide(deviceRefs.encSwap[i].children[0], sel && sel.kind === 'knob' && sel.index === idx && i > 0);
        setSide(deviceRefs.encSwap[i].children[1], sel && sel.kind === 'knob' && sel.index === idx && i < 7);
        setSide(deviceRefs.swSwap[i].children[0], sel && sel.kind === 'button' && sel.index === idx && i > 0);
        setSide(deviceRefs.swSwap[i].children[1], sel && sel.kind === 'button' && sel.index === idx && i < 7);
    }
}

// Swap the configs of two adjacent in-page controls (whole-config swap:
// configured+configured → write both; configured+empty → move; empty+empty → nothing).
async function swapControls(kind, a, b) {
    if (!state.connected || a < 0 || b < 0 || a > 7 || b > 7 || a === b) return;
    const scope = state.tab;
    if (scope === 'plugin' && !state.plugin.hash) {
        toast('No plugin selected — pick one from the Plugins list', 'err');
        return;
    }
    const store = scope === 'midi' ? state.midi : state.plugin;
    const isMidi = scope === 'midi';
    const set = isMidi ? (kind === 'knob' ? api.midiSetKnobConfig : api.midiSetButtonConfig)
        : (kind === 'knob' ? api.pluginSetKnobConfig : api.pluginSetButtonConfig);
    const clear = isMidi ? (kind === 'knob' ? api.midiClearKnobConfig : api.midiClearButtonConfig)
        : (kind === 'knob' ? api.pluginClearKnobConfig : api.pluginClearButtonConfig);
    const ctx = isMidi ? state.midi.setupIndex : state.plugin.hash;
    const arr = store[kind];
    const cfg = (c) => c && !c.unconfigured ? c : null;
    const A = cfg(arr[a]), B = cfg(arr[b]);
    if (A && B) {
        await call(set, ctx, a, B);
        await call(set, ctx, b, A);
    } else if (A) {
        await call(set, ctx, b, A);
        await call(clear, ctx, a);
    } else if (B) {
        await call(set, ctx, a, B);
        await call(clear, ctx, b);
    }
    const tmp = arr[a]; arr[a] = arr[b]; arr[b] = tmp; // in-memory swap; reload below is authoritative
    toast('Swapped');
    if (scope === 'midi') await loadMidi(); else await loadPluginConfigs(); // no DAW snap-back (see saveConfig)
    selectDeviceControl(kind, b); // selection follows the moved config
}

async function saveConfig(sel, configOut) {
    if (sel.scope === 'midi')
        await call(sel.kind === 'knob' ? api.midiSetKnobConfig : api.midiSetButtonConfig, state.midi.setupIndex, sel.index, configOut);
    else
        await call(sel.kind === 'knob' ? api.pluginSetKnobConfig : api.pluginSetButtonConfig, state.plugin.hash, sel.index, configOut);
    toast('Saved');
    // Reload without snapping the edit target back to the DAW's current
    // plugin (reloadConfigs would re-run loadPluginInfo and undo a
    // list selection made while the DAW has nothing / something else loaded).
    if (sel.scope === 'midi') await loadMidi();
    else await loadPluginConfigs();
    renderConfig(); // reflect reloaded values (step-name table show/hide)
}

// Commit-on-edit: read the live form and save the selected control.
function buildConfigOut() {
    const sel = state.selected;
    const store = sel.scope === 'midi' ? state.midi : state.plugin;
    const config = store[sel.kind][sel.index];
    const isMidi = sel.scope === 'midi';
    const isKnob = sel.kind === 'knob';
    const c = config && !config.unconfigured ? config : null;
    const form = $('config-panel');
    const value = (label) => {
        const node = form.querySelector(`[data-field="${label}"]`);
        return node ? node.value : undefined;
    };
    const number = (label, fallback) => {
        const v = parseInt(value(label), 10);
        return Number.isNaN(v) ? fallback : v;
    };
    const colorValue = (label, fallback) => {
        const node = form.querySelector(`[data-color-field="${label}"]`);
        return node ? parseInt(node.dataset.value, 10) : fallback;
    };
    const configOut = {
        controlMode: number('Mode', 0),
        minValue: number('Min', 0),
        maxValue: number('Max', 0),
        controlName: value('Name') || '',
        colorScheme: colorValue('Color scheme', 1),
        hapticMode: number('Type', 0),
        hapticSteps: 0,
        stepNames: c && c.stepNames ? c.stepNames.slice() : Array(STEP_COUNT).fill(''),
    };
    if (isMidi) {
        configOut.controlChannel = number('Channel', 1);
        configOut.controlParam = number('CC / param', 0);
        configOut.nrpnAddress = number('NRPN address', 0);
        if (!isKnob) {
            configOut.ledOnColor = colorValue('LED on color', 0);
            configOut.ledOffColor = colorValue('LED off color', 0);
        }
    } else {
        // Not in the plugin config protocol (see renderConfig) — carry
        // through the device's current values.
        configOut.mappedParam = c ? c.mappedParam : 0;
        configOut.macroParam = c ? !!c.macroParam : false;
        configOut.paramHash = c ? c.paramHash : [0, 0, 0, 0, 0, 0, 0, 0];
        if (!isKnob) {
            configOut.ledOnColor = colorValue('LED on color', 0);
            configOut.ledOffColor = colorValue('LED off color', 0);
        }
    }
    // Indents only exist in KNOB type; other types keep the device values.
    if (isKnob) {
        const showIndents = configOut.hapticMode === 0;
        configOut.hapticIndent1 = showIndents ? readIndent(form, 'Indent 1', 'hapticIndent1', c) : (c ? c.hapticIndent1 : 255);
        configOut.hapticIndent2 = showIndents ? readIndent(form, 'Indent 2', 'hapticIndent2', c) : (c ? c.hapticIndent2 : 255);
    }
    // Steps field only exists in STEP (knob) / TOGGLE (button) type.
    if (configOut.hapticMode === 1) {
        const maxSteps = isKnob ? (isMidi ? 16 : 24) : STEP_COUNT;
        configOut.hapticSteps = number('Steps', isKnob ? maxSteps : 2);
        const stepInputs = Array.from(form.querySelectorAll('.steps input'));
        if (stepInputs.length)
            configOut.stepNames = stepInputs.map((i) => i.value);
    }
    configOut.stepNames = configOut.stepNames
        .concat(Array(STEP_COUNT).fill('')).slice(0, STEP_COUNT);
    return configOut;
}

async function saveCurrentControl() {
    if (!state.selected) return;
    if (state.selected.scope === 'plugin' && !state.plugin.hash) {
        toast('No plugin selected — pick one from the Plugins list', 'err');
        return;
    }
    await saveConfig(state.selected, buildConfigOut());
}

//
// Loading from the device
//

async function loadVersion() {
    state.version = await call(api.getVersion);
    renderStatus();
}

async function loadMidi() {
    const current = await call(api.midiGetCurrentSetup);
    state.midi.setupIndex = current.setupIndex;
    state.midi.setupName = current.setupName;
    await loadMidiConfigs();
}

// Configs for state.midi.setupIndex (which may be a setup the device is not
// currently on, like a selected plugin) — no getCurrentSetup retarget.
async function loadMidiConfigs() {
    await Promise.all(Array.from({ length: MIDI_CONTROL_COUNT }, (_, i) => Promise.all([
        api.midiGetKnobConfig(state.midi.setupIndex, i).then((c) => { state.midi.knob[i] = c; }).catch(() => { state.midi.knob[i] = null; }),
        api.midiGetButtonConfig(state.midi.setupIndex, i).then((c) => { state.midi.button[i] = c; }).catch(() => { state.midi.button[i] = null; }),
    ])));
    renderMidi();
    renderDevice();
    renderConfig();
}

async function loadDawCurrent() {
    // What the DAW has loaded right now — the device display follows this,
    // and it's independent of which stored plugin we're editing.
    const current = await call(api.pluginGetCurrentPlugin);
    if (current && !current.unconfigured && current.pluginHash) {
        state.dawPluginHash = current.pluginHash;
        state.dawPluginName = current.pluginName;
        state.dawPluginType = current.pluginType;
    } else {
        state.dawPluginHash = null;
        state.dawPluginName = '';
        state.dawPluginType = undefined;
    }
    renderPlugin();
    renderDevice();
}

async function loadPluginInfo() {
    await loadDawCurrent();
    if (state.dawPluginHash) {
        state.plugin.hash = state.dawPluginHash;
        state.plugin.name = state.dawPluginName;
        state.plugin.type = state.dawPluginType;
    } else {
        state.plugin.hash = null;
        state.plugin.name = '';
    }
    renderPlugin();
    renderDevice();
}

async function loadPluginConfigs() {
    if (!state.plugin.hash) return;
    await Promise.all(Array.from({ length: PLUGIN_CONTROL_COUNT }, (_, i) => Promise.all([
        api.pluginGetKnobConfig(state.plugin.hash, i).then((c) => { state.plugin.knob[i] = c; }).catch(() => { state.plugin.knob[i] = null; }),
        api.pluginGetButtonConfig(state.plugin.hash, i).then((c) => { state.plugin.button[i] = c; }).catch(() => { state.plugin.button[i] = null; }),
    ])));
    renderPlugin();
    renderDevice();
    renderConfig();
}

async function reloadConfigs(scope) {
    if (scope === 'midi') await loadMidi();
    else { await loadPluginInfo(); await loadPluginConfigs(); }
}

// Switch (or be switched) into a mode: sync the tab, load what the mode can
// serve, and re-render. The device doesn't reliably echo a mode change after
// setMode, so tab clicks call this directly as well (the shipped app
// re-renders right after its setMode, too).
async function enterMode(mode) {
    state.mode = mode;
    if (mode) {
        const tab = mode.toLowerCase();
        if (tab !== state.tab) setTab(tab);
    }
    renderTabs();
    if (mode === 'MIDI')
        await loadMidi();
    else if (mode === 'PLUGIN') {
        await loadPluginInfo().catch(() => {});
        await loadPluginConfigs().catch(() => {});
    }
    renderDevice();
}

//
// Connection events
//

async function onConnected() {
    state.connected = true;
    state.firmwareMismatch = null; // a mismatch event (if any) follows this one
    logLine('Device connected');
    renderStatus();
    await loadVersion();
    try {
        const mode = await call(api.getMode);
        state.mode = mode.mode;
    } catch {
        logLine('Could not read device mode; not loading configs.', 'warn');
        renderTabs();
        return;
    }
    renderTabs();
    // The device only answers a mode's config reads while in that mode
    // (MIX reads both), so load only what the current mode can serve.
    if (state.mode === 'PLUGIN')
        await loadPluginInfo().catch(() => {});
    else if (state.mode === 'MIDI')
        await loadMidi();
    else
        await Promise.all([loadMidi(), loadPluginInfo().catch(() => {})]);
}

function onDisconnected() {
    state.connected = false;
    state.firmwareMismatch = null;
    state.version = null;
    state.mode = null;
    state.selected = null;
    clearDeviceSelection();
    for (const list of [state.midi.knob, state.midi.button, state.plugin.knob, state.plugin.button])
        list.fill(null);
    state.plugin.hash = null;
    state.plugin.name = '';
    logLine('Device disconnected');
    renderStatus();
    renderMidi();
    renderPlugin();
    renderDevice();
    renderConfig();
}

//
// Init
//

function init() {
    if (!api) {
        logLine('Backend bridge not available (running outside Electron). UI is display-only.', 'warn');
        $('status-text').textContent = 'Backend unavailable';
        return;
    }

    loadTemplates();
    buildDevice();
    buildTemplates();

    api.on('log', (line) => logLine(line));
    api.on('connected', onConnected);
    api.on('disconnected', onDisconnected);
    api.on('mode', (info) => enterMode(info.mode));
    api.on('midi-setup-changed', async (setupIndex) => {
        state.midi.setupIndex = setupIndex;
        if (state.mode !== 'PLUGIN') {
            await loadMidi();
            const s = state.midiSetups.find((x) => x.setupIndex === setupIndex);
            if (s) s.setupName = state.midi.setupName; // the device is the name's source of truth
            if (state.listOpen && state.tab === 'midi') renderList();
        }
    });
    api.on('midi-control-learned', (info) => {
        logLine(`Learned MIDI ${info.controlType} ${info.controlIndex}`);
        if (info.setupIndex === state.midi.setupIndex && state.mode !== 'PLUGIN') loadMidi();
    });
        api.on('plugin-changed', async (pluginHash) => {
        state.plugin.hash = pluginHash;
        if (state.mode === 'MIDI') return;
        await loadPluginInfo();
        await loadPluginConfigs();
        if (state.listOpen && state.tab === 'plugin') { await enumeratePlugins().catch(() => {}); renderList(); }
    });
    api.on('plugin-control-learned', (info) => {
        logLine(`Learned plugin ${info.controlType} ${info.controlIndex}`);
        if (state.mode !== 'MIDI') loadPluginConfigs();
    });
    api.on('firmware-version-mismatch', (info) => {
        state.firmwareMismatch = info;
        renderStatus();
    });

    // Mode tabs switch the device mode.
    for (const name of ['MIDI', 'PLUGIN', 'MIX'])
        $('tab-' + name.toLowerCase()).addEventListener('click', async () => {
            setTab(name.toLowerCase());
            if (state.connected) {
                await call(api.setMode, name, 0);
                await enterMode(name); // re-render now; don't wait for a mode echo
            }
        });

    // MIDI panel actions
    $('midi-setup-rename').addEventListener('click', async () => {
        const result = await call(api.showTextInputDialog, 'Setup name', state.midi.setupName);
        if (result && result.response) {
            await call(api.midiSetSetupName, state.midi.setupIndex, result.response);
            state.midi.setupName = result.response;
            const s = state.midiSetups.find((x) => x.setupIndex === state.midi.setupIndex);
            if (s) s.setupName = result.response; // the list pane keeps its own copy
            renderMidi();
            renderDevice();
            if (state.listOpen && state.tab === 'midi') renderList();
        }
    });

    // Plugin profile save/load (JSON, roto-control-device-profiles format)
        $('plugin-list-btn').addEventListener('click', () => setListOpen(!state.listOpen));
        $('midi-setups-btn').addEventListener('click', () => setListOpen(!state.listOpen));

    $('profile-save').addEventListener('click', async () => {
        if (!state.plugin.hash) { toast('No plugin loaded', 'err'); return; }
        const name = (state.plugin.name || 'plugin').replace(/[/\\:*?"<>|]/g, '_') + '.json';
        const saved = await call(api.saveProfile, name, JSON.stringify(buildPluginProfile(), null, 4));
        if (saved) toast(`Saved ${saved}`);
    });

    $('profile-load').addEventListener('click', async () => {
        if (!state.plugin.hash) { toast('No plugin loaded', 'err'); return; }
        const opened = await call(api.loadProfile);
        if (!opened) return; // dialog cancelled
        let profile;
        try { profile = JSON.parse(opened.text); }
        catch { toast(`Invalid JSON in ${opened.filePath}`, 'err'); return; }
        if (profile.version !== 1 || profile.type !== 'PLUGIN' || !Array.isArray(profile.knobs) || !Array.isArray(profile.buttons)) {
            toast('Not a version 1 plugin profile', 'err');
            return;
        }
        const loadable = profileEntryLoadable;
        const withBytes = profileEntryToBytes;
        if (profile.hash !== hex(state.plugin.hash)) {
            // The device stores configs per plugin hash and the DAW owns which
            // plugin is current, so a profile for a different plugin REPLACES
            // the current mapping: the old plugin's store entry is removed and
            // the profile's plugin is installed in its place.
            const target = hexToBytes(profile.hash);
            showModal({
                title: 'Replace plugin?',
                message: `This profile is for “${profile.name || profile.hash}”, not the current plugin (“${state.plugin.name}”). Replace the current plugin? It will be removed from the device and the profile installed under “${profile.name || profile.hash}”.`,
                buttons: [
                    { label: 'Cancel' },
                    { label: 'Replace', primary: true, onClick: async () => {
                        const ops = [];
                        const current = await call(api.pluginGetPlugin, state.plugin.hash);
                        if (!current.unconfigured) ops.push(() => call(api.pluginClearPlugin, state.plugin.hash)); // drop the old mapping
                        const existing = await call(api.pluginGetPlugin, target);
                        if (!existing.unconfigured) ops.push(() => call(api.pluginClearPlugin, target));
                        ops.push(() => call(api.pluginAddPlugin, target, profile.name || ''));
                        for (const k of profile.knobs.filter(loadable))
                            ops.push(() => call(api.pluginSetKnobConfig, target, k.controlIndex, withBytes(k)));
                        for (const b of profile.buttons.filter(loadable))
                            ops.push(() => call(api.pluginSetButtonConfig, target, b.controlIndex, withBytes(b)));
                        if (await runOps(ops, `Replacing plugin with “${profile.name || profile.hash}”`)) {
                            toast('Profile installed');
                            await enumeratePlugins(); // store changed: refresh the list
                            // The editor follows the installed plugin.
                            const entry = state.pluginList.find((p) => hex(p.pluginHash) === profile.hash);
                            await selectListedPlugin(entry ?? { pluginHash: target, pluginName: profile.name || '' });
                        }
                    } },
                ],
            });
            return;
        }
        if (!confirm(`Overwrite the current plugin's configuration with "${profile.name || opened.filePath}"?`)) return;
        // Replace: clear configured slots the file doesn't cover, then write the file's entries.
        const knobs = profile.knobs.filter(loadable);
        const buttons = profile.buttons.filter(loadable);
        const ops = [];
        const knobIdx = new Set(knobs.map((k) => k.controlIndex));
        const buttonIdx = new Set(buttons.map((b) => b.controlIndex));
        for (let i = 0; i < PLUGIN_CONTROL_COUNT; i++) {
            const k = state.plugin.knob[i];
            if (k && !k.unconfigured && !knobIdx.has(i)) ops.push(() => call(api.pluginClearKnobConfig, state.plugin.hash, i));
            const b = state.plugin.button[i];
            if (b && !b.unconfigured && !buttonIdx.has(i)) ops.push(() => call(api.pluginClearButtonConfig, state.plugin.hash, i));
        }
        for (const k of knobs) ops.push(() => call(api.pluginSetKnobConfig, state.plugin.hash, k.controlIndex, withBytes(k)));
        for (const b of buttons) ops.push(() => call(api.pluginSetButtonConfig, state.plugin.hash, b.controlIndex, withBytes(b)));
        if (await runOps(ops, `Loading “${profile.name || opened.filePath}”`)) {
            toast('Profile loaded');
            await reloadConfigs('plugin');
        }
    });

    // MIDI setup profile save/load (JSON, same file format — type: 'MIDI')
    $('midi-profile-save').addEventListener('click', async () => {
        const name = (state.midi.setupName || 'setup').replace(/[/\\:*?"<>|]/g, '_') + '.json';
        const saved = await call(api.saveProfile, name, JSON.stringify(buildMidiProfile(), null, 4));
        if (saved) toast(`Saved ${saved}`);
    });

    $('midi-profile-load').addEventListener('click', async () => {
        const opened = await call(api.loadProfile);
        if (!opened) return; // dialog cancelled
        let profile;
        try { profile = JSON.parse(opened.text); }
        catch { toast(`Invalid JSON in ${opened.filePath}`, 'err'); return; }
        if (profile.version !== 1 || profile.type !== 'MIDI' || !Array.isArray(profile.knobs) || !Array.isArray(profile.buttons)) {
            toast('Not a version 1 MIDI setup profile', 'err');
            return;
        }
        const target = state.midi.setupIndex;
        if (!confirm(`Overwrite setup ${target + 1} (“${state.midi.setupName || 'unnamed'}”) with “${profile.name || opened.filePath}”?`)) return;
        const knobs = profile.knobs.filter(midiEntryLoadable);
        const buttons = profile.buttons.filter(midiEntryLoadable);
        // Replace: rename, clear configured slots the file doesn't cover, then write the file's entries.
        const ops = [];
        ops.push(() => call(api.midiSetSetupName, target, profile.name || ''));
        const knobIdx = new Set(knobs.map((k) => k.controlIndex));
        const buttonIdx = new Set(buttons.map((b) => b.controlIndex));
        for (let i = 0; i < MIDI_CONTROL_COUNT; i++) {
            const k = state.midi.knob[i];
            if (k && !k.unconfigured && !knobIdx.has(i)) ops.push(() => call(api.midiClearKnobConfig, target, i));
            const b = state.midi.button[i];
            if (b && !b.unconfigured && !buttonIdx.has(i)) ops.push(() => call(api.midiClearButtonConfig, target, i));
        }
        for (const k of knobs) ops.push(() => call(api.midiSetKnobConfig, target, k.controlIndex, midiEntryToBytes(k)));
        for (const b of buttons) ops.push(() => call(api.midiSetButtonConfig, target, b.controlIndex, midiEntryToBytes(b)));
        if (await runOps(ops, `Loading “${profile.name || opened.filePath}”`)) {
            toast('Profile loaded');
            await reloadConfigs('midi');
        }
    });

    // Maintenance
    $('factory-reset').addEventListener('click', async () => {
        if (!confirm('Factory reset the Roto Control? This erases all setups, plugins and control configs.')) return;
        await call(api.factoryReset);
        toast('Factory reset sent');
        await loadMidi();
    });

    setTab('midi');
    api.onFrontendReady();
}

init();
