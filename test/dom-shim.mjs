// Minimal DOM shim for running frontend/app.js under node:test.
// Not a real DOM: no CSS, no geometry, no layout. Just enough for init,
// render, and event-wiring tests. Extend sparingly.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

class FakeEl {
    constructor(tag) {
        this.tagName = tag;
        this.children = [];
        this.attrs = {};
        this.style = {};
        this._class = new Set();
        this._text = '';
        this.parent = null;
        this.listeners = {};
        this._dataset = {};
        this.classList = {
            add: (c) => this._class.add(c),
            remove: (c) => this._class.delete(c),
            toggle: (c, on) => {
                const has = this._class.has(c);
                const want = on === undefined ? !has : !!on;
                want ? this._class.add(c) : this._class.delete(c);
                return want;
            },
            contains: (c) => this._class.has(c),
        };
    }
    get dataset() { return this._dataset; }
    get className() { return [...this._class].join(' '); }
    set className(v) { this._class = new Set(String(v).split(/\s+/).filter(Boolean)); }
    setAttribute(k, v) {
        this.attrs[k] = String(v);
        if (k === 'class') this._class = new Set(String(v).split(/\s+/).filter(Boolean));
    }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
    appendChild(c) { this.children.push(c); c.parent = this; return c; }
    replaceChildren(...cs) { this.children = cs; for (const c of cs) c.parent = this; }
    addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); }
    removeEventListener() {}
    dispatch(ev) { for (const fn of [...(this.listeners[ev] || [])]) fn({ target: this }); }
    querySelector(sel) { return findDeep(this, sel); }
    querySelectorAll(sel) { return findDeepAll(this, sel); }
    set textContent(v) { this._text = String(v); this.children = []; }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
    get value() {
        if (this.attrs.value !== undefined) return this.attrs.value;
        if (this.tagName === 'select') {
            const sel = this.children.find((o) => 'selected' in o.attrs);
            return (sel || this.children[0] || {}).attrs?.value ?? '';
        }
        return '';
    }
    set value(v) { this.attrs.value = String(v); }
    get checked() { return 'checked' in this.attrs; }
    get firstChild() { return this.children[0] || null; }
    get childElementCount() { return this.children.length; }
    remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); }
    focus() {}
    select() {}
}

function findDeep(root, sel) { return findDeepAll(root, sel)[0] ?? null; }
function findDeepAll(root, sel) {
    const sels = sel.split(',').map((s) => s.trim());
    const out = [];
    const walk = (n) => { for (const c of (n.children || [])) { for (const s of sels) if (matches(c, s)) { out.push(c); break; } walk(c); } };
    walk(root);
    return out;
}
// Supports: #id, .class, tag, [attr="value"], and "ancestor .class"/"tag child" compounds.
function matches(node, sel) {
    const attrMatch = sel.match(/^\[([\w-]+)="([^"]*)"\]$/);
    if (attrMatch) return node.attrs[attrMatch[1]] === attrMatch[2];
    if (sel.includes(' ')) {
        const parts = sel.split(' ');
        const last = parts[parts.length - 1];
        if (!matchesSimple(node, last)) return false;
        for (const anc of parts.slice(0, -1)) {
            let n = node.parent;
            let found = false;
            while (n) { if (matchesSimple(n, anc)) { found = true; break; } n = n.parent; }
            if (!found) return false;
        }
        return true;
    }
    return matchesSimple(node, sel);
}
function matchesSimple(node, sel) {
    if (sel.startsWith('#')) return node.attrs.id === sel.slice(1);
    if (sel.startsWith('.')) return node._class.has(sel.slice(1));
    if (sel.startsWith('[')) return node.getAttribute(sel.slice(1, -1)) !== null;
    return node.tagName === sel;
}

// Deep id search so getElementById finds dynamically rendered elements
// (e.g. #tpl-apply inside #templates) like a real document does.
function findById(root, id) {
    if (root.attrs && root.attrs.id === id) return root;
    for (const c of root.children || []) {
        const r = findById(c, id);
        if (r) return r;
    }
    return null;
}

const PLUGIN_HASH = [1, 2, 3, 4, 5, 6, 7, 8];

function makeBackend(calls, listeners, profiles, pluginGet, pluginIter, pluginCurrent) {
    const ok = (v) => async () => v;
    const push = (name) => async (...a) => calls.push([name, ...a]);
    const configuredMidiKnob = (si, ci) => ({
        type: 'MIDI', setupIndex: si, controlIndex: ci, controlMode: 0, controlChannel: 1,
        controlParam: 7, nrpnAddress: 0, minValue: 0, maxValue: 127, controlName: 'Knob A',
        colorScheme: 1, hapticMode: 0, hapticIndent1: 255, hapticIndent2: 255, hapticSteps: 0,
        stepNames: Array(16).fill(''),
    });
    const pluginKnob = (h, ci) => ({
        type: 'PLUGIN', pluginHash: h, controlIndex: ci, mappedParam: 4,
        paramHash: [1, 1, 1, 1, 1, 1, 1, 1], macroParam: false, minValue: 0, maxValue: 16383,
        controlName: 'Mix', colorScheme: 56, hapticMode: 0, hapticIndent1: 255, hapticIndent2: 255,
        hapticSteps: 0, stepNames: Array(16).fill(''),
    });
    return {
        on: (ev, cb) => { (listeners[ev] ||= []).push(cb); },
        onFrontendReady: async () => calls.push('onFrontendReady'),
        getVersion: ok({ major: 4, minor: 0, patch: 0, commit: 'f4aa959' }),
        getMode: ok({ mode: 'MIDI', firstVisibleControlIndex: 0 }),
        setMode: push('setMode'),
        midiGetCurrentSetup: ok({ setupIndex: 0, setupName: 'My Setup' }),
        midiGetSetup: async (i) => ({ setupIndex: i, setupName: i === 0 ? 'My Setup' : '' }),
        midiSetSetup: push('midiSetSetup'),
        midiSetSetupName: push('midiSetSetupName'),
        midiGetKnobConfig: async (si, ci) => { calls.push(['midiGetKnobConfig', si, ci]); return ci === 0 ? configuredMidiKnob(si, ci) : { type: 'MIDI', setupIndex: si, controlIndex: ci, unconfigured: true }; },
        midiGetButtonConfig: async (si, ci) => { calls.push(['midiGetButtonConfig', si, ci]); return { type: 'MIDI', setupIndex: si, controlIndex: ci, unconfigured: true }; },
        midiSetKnobConfig: push('midiSetKnobConfig'),
        midiSetButtonConfig: push('midiSetButtonConfig'),
        midiClearKnobConfig: push('midiClearKnobConfig'),
        midiClearButtonConfig: push('midiClearButtonConfig'),
        pluginGetCurrentPlugin: async () => { calls.push(['pluginGetCurrentPlugin']); return pluginCurrent.result; },
        pluginGetFirstPlugin: async () => {
            calls.push(['pluginGetFirstPlugin']);
            pluginIter.cursor = 1;
            return pluginIter.entries.length ? pluginIter.entries[0] : { unconfigured: true };
        },
        pluginGetNextPlugin: async () => {
            calls.push(['pluginGetNextPlugin']);
            return pluginIter.entries[pluginIter.cursor++] || { unconfigured: true };
        },
        pluginGetPlugin: async (h) => { calls.push(['pluginGetPlugin', h]); return pluginGet.result; },
        pluginGetKnobConfig: async (h, ci) => { calls.push(['pluginGetKnobConfig', h, ci]); return pluginKnob(h, ci); },
        pluginGetButtonConfig: async (h, ci) => { calls.push(['pluginGetButtonConfig', h, ci]); return { type: 'PLUGIN', pluginHash: h, controlIndex: ci, unconfigured: true }; },
        pluginSetKnobConfig: push('pluginSetKnobConfig'),
        pluginSetButtonConfig: push('pluginSetButtonConfig'),
        pluginClearKnobConfig: push('pluginClearKnobConfig'),
        pluginClearButtonConfig: push('pluginClearButtonConfig'),
        saveProfile: async (name, text) => { calls.push(['saveProfile', name, text]); return name; },
        loadProfile: async () => { calls.push('loadProfile'); return profiles.length ? profiles.shift() : null; },
        // The fake store stays self-consistent like the device's: adding a
        // plugin lists it for first/next, clearing it drops it.
        pluginAddPlugin: async (h, name) => {
            calls.push(['pluginAddPlugin', h, name]);
            if (!pluginIter.entries.some((e) => JSON.stringify(e.pluginHash) === JSON.stringify(h)))
                pluginIter.entries.push({ pluginHash: h, pluginName: name, pluginType: 0 });
        },
        pluginSetPluginName: push('pluginSetPluginName'),
        pluginClearPlugin: async (h) => {
            calls.push(['pluginClearPlugin', h]);
            pluginIter.entries = pluginIter.entries.filter((e) => JSON.stringify(e.pluginHash) !== JSON.stringify(h));
        },
        factoryReset: push('factoryReset'),
        showTextInputDialog: ok({ response: 'NewName' }),
        showColorPickerDialog: ok({ response: 5 }),
        showNotePickerDialog: ok({ response: 60 }),
        dialogGetConfig: () => ({}),
        dialogCancel: () => {},
        dialogOk: push('dialogOk'),
        openUrl: push('openUrl'),
    };
}

// localStorage stand-in. Backed by a plain object so a test can pass the
// same `storage` to two shims to simulate an app restart.
function makeStorage(backing) {
    return {
        getItem: (k) => (k in backing ? backing[k] : null),
        setItem: (k, v) => { backing[k] = String(v); },
        removeItem: (k) => { delete backing[k]; },
        clear: () => { for (const k of Object.keys(backing)) delete backing[k]; },
    };
}

export function createShim(opts = {}) {
    const calls = [];
    const listeners = {};
    const storage = opts.storage || {};
    const profiles = []; // test-injected files for loadProfile (shift order)
    const pluginGet = { result: { unconfigured: true } }; // mutable per-test
    const pluginIter = { entries: [], cursor: 0 }; // per-test plugin store for first/next
    const pluginCurrent = { result: { pluginHash: PLUGIN_HASH, pluginName: 'MyPlugin', pluginType: 0 } }; // mutable per-test
    const backend = makeBackend(calls, listeners, profiles, pluginGet, pluginIter, pluginCurrent);
    const byId = {};
    const document = {
        getElementById: (id) => {
            if (byId[id]) return byId[id];
            for (const root of Object.values(byId)) {
                const found = findById(root, id);
                if (found) return found;
            }
            return (byId[id] = new FakeEl('div'));
        },
        createElement: (tag) => new FakeEl(tag),
        createElementNS: (ns, tag) => new FakeEl(tag),
        createTextNode: (t) => { const n = new FakeEl('#text'); n._text = String(t); return n; },
    };
    document.body = new FakeEl('body');
    const window = { backend, localStorage: makeStorage(storage) };

    let state = null;
    const runFrontend = () => {
        const dir = dirname(fileURLToPath(import.meta.url));
        const read = (f) => readFileSync(join(dir, '..', 'frontend', f), 'utf8');
        // Mirrors index.html: color-schemes.js and app.js share global scope.
        const src = read('color-schemes.js') + '\n' + read('app.js') + '\n;return { state };';
        const fn = new Function('window', 'document', 'confirm', 'setTimeout', src);
        // Delayed timers are parked (never fire): keeps toast auto-removal out
        // of assertions while zero-delay timers still flush async chains.
        ({ state } = fn(window, document, () => true, (f, ms) => { if (!ms) f(); }));
    };
    const tick = () => new Promise((r) => setTimeout(r, 10));
    const fire = {
        connected: async () => { for (const cb of listeners['connected'] || []) await cb(); },
        disconnected: async () => { for (const cb of listeners['disconnected'] || []) await cb(); },
        mode: async (info) => { for (const cb of listeners['mode'] || []) await cb(info); },
    };
    return {
        byId, calls, listeners, fire, tick, runFrontend, document, window, profiles, pluginGet, pluginIter, pluginCurrent, storage,
        get state() { return state; },
    };
}
