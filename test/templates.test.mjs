// Template library: structure, attribute rendering, selection gating, and
// the two-way flow between a selected control and a selected template.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createShim } from './dom-shim.mjs';

const palette = new Function(
    readFileSync(fileURLToPath(new URL('../frontend/color-schemes.js', import.meta.url)), 'utf8')
    + '; return { getColorScheme };')().getColorScheme;

async function booted() {
    const shim = createShim();
    shim.runFrontend();
    await shim.tick();
    return shim;
}

async function connectedMidi() {
    const shim = await booted();
    await shim.fire.connected();
    await shim.tick();
    return shim;
}

async function connectedPlugin() {
    const shim = await connectedMidi();
    await shim.fire.mode({ mode: 'PLUGIN' });
    await shim.tick();
    return shim;
}

const dev = (shim) => shim.byId['device'];
const tpl = (shim) => shim.byId['templates'];
const tplBtn = (shim, sel) => tpl(shim).querySelector(sel);
const cells = (shim, kind) => tpl(shim).querySelectorAll('.template-cell')
    .filter((c) => c.getAttribute('data-kind') === kind);
const toasts = (shim) => shim.byId['toasts'].textContent;

// The shape a MIDI knob template is stored in: no control name and no
// step names — those are unique to each control. The mapping values
// (channel 2, param 10) deliberately differ from the shim's target knob
// (channel 1, param 7) so tests can prove the target's mapping wins.
const storedMidiKnob = {
    type: 'MIDI', setupIndex: 0, controlIndex: 3, controlMode: 0, controlChannel: 2,
    controlParam: 10, nrpnAddress: 512, minValue: 0, maxValue: 127,
    colorScheme: 2, hapticMode: 1, hapticIndent1: 25, hapticIndent2: 128, hapticSteps: 8,
};

test('buildTemplates creates two rows of 8 empty, disabled cells', async () => {
    const shim = await connectedMidi();
    const root = tpl(shim);
    assert.equal(root.querySelectorAll('.tpl-row').length, 2, 'knob + button rows');
    assert.equal(root.querySelectorAll('.tpl-row-label').length, 2, 'row labels');
    assert.equal(cells(shim, 'knob').length, 8, '8 knob cells');
    assert.equal(cells(shim, 'button').length, 8, '8 button cells');
    for (const kind of ['knob', 'button'])
        for (const c of cells(shim, kind)) {
            assert.ok(c.querySelectorAll('.tpl-empty').length === 1, `${kind} cell shows empty`);
            assert.ok(!c.classList.contains('enabled'), `${kind} cell disabled`);
            assert.ok(!c.classList.contains('selected'), `${kind} cell unselected`);
        }
    assert.equal(tplBtn(shim, '#tpl-actions').style.display, 'none', 'action bar hidden');
});

test('a knob template renders its stored attributes', async () => {
    const shim = await connectedMidi();
    shim.state.templates.knob[2] = { scope: 'midi', config: { ...storedMidiKnob } };
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click'); // triggers render
    const cell = cells(shim, 'knob')[2];
    const text = cell.textContent;
    assert.ok(text.includes('STEP'), 'haptic type name');
    assert.ok(text.includes('min 0  max 127'), 'min/max');
    assert.ok(text.includes('8 steps'), 'step count');
    assert.ok(text.includes('indent 25 · 128'), 'indents');
    assert.ok(text.includes('MIDI'), 'source scope tag');
    const swatch = cell.querySelector('.tpl-swatch');
    assert.equal(swatch.getAttribute('style'), `background:${palette(2).bgColor}`, 'LCD color swatch');
});

test('indents of 255 render as off', async () => {
    const shim = await connectedMidi();
    shim.state.templates.knob[0] = {
        scope: 'midi',
        config: { ...storedMidiKnob, hapticMode: 0, hapticIndent1: 255, hapticIndent2: 255, hapticSteps: 0 },
    };
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    const text = cells(shim, 'knob')[0].textContent;
    assert.ok(text.includes('KNOB'), 'haptic type name');
    assert.ok(text.includes('indent off · off'), '255 indents shown as off');
});

test('a button template renders LCD and LED on/off colors plus type', async () => {
    const shim = await connectedMidi();
    shim.state.templates.button[0] = {
        scope: 'midi',
        config: {
            type: 'MIDI', setupIndex: 0, controlIndex: 4, controlMode: 0, controlChannel: 1,
            controlParam: 66, nrpnAddress: 0, minValue: 0, maxValue: 1,
            colorScheme: 3, hapticMode: 1, hapticSteps: 2, ledOnColor: 1, ledOffColor: 70,
        },
    };
    dev(shim).querySelector('#switch_4 .button').dispatch('click');
    const cell = cells(shim, 'button')[0];
    assert.ok(cell.textContent.includes('TOGGLE'), 'haptic type name');
    const led = cell.querySelector('.tpl-led');
    assert.ok(led, 'LED line present');
    const swatches = led.querySelectorAll('.tpl-swatch');
    assert.equal(swatches.length, 2, 'on + off swatches');
    assert.equal(swatches[0].getAttribute('style'), `background:${palette(1).bgColor}`, 'LED on color');
    assert.equal(swatches[1].getAttribute('style'), `background:${palette(70).bgColor}`, 'LED off color');
});

test('template clicks are ignored while no control is selected', async () => {
    const shim = await connectedMidi();
    cells(shim, 'knob')[0].dispatch('click');
    assert.equal(shim.state.selectedTemplate, null, 'knob click ignored');
    cells(shim, 'button')[0].dispatch('click');
    assert.equal(shim.state.selectedTemplate, null, 'button click ignored');
});

test('selecting a knob enables only the knob row', async () => {
    const shim = await connectedMidi();
    dev(shim).querySelector('#encoder_3 .knob').dispatch('click');
    for (const c of cells(shim, 'knob')) assert.ok(c.classList.contains('enabled'), 'knob cell enabled');
    for (const c of cells(shim, 'button')) assert.ok(!c.classList.contains('enabled'), 'button cell disabled');
    cells(shim, 'button')[1].dispatch('click');
    assert.equal(shim.state.selectedTemplate, null, 'button template not selectable from a knob');
});

test('selecting a button enables only the button row', async () => {
    const shim = await connectedMidi();
    dev(shim).querySelector('#switch_2 .button').dispatch('click');
    for (const c of cells(shim, 'button')) assert.ok(c.classList.contains('enabled'), 'button cell enabled');
    for (const c of cells(shim, 'knob')) assert.ok(!c.classList.contains('enabled'), 'knob cell disabled');
});

test('clicking a template selects it; clicking again deselects it', async () => {
    const shim = await connectedMidi();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    cells(shim, 'knob')[2].dispatch('click');
    assert.deepEqual(shim.state.selectedTemplate, { kind: 'knob', index: 2 });
    assert.ok(cells(shim, 'knob')[2].classList.contains('selected'), 'cell highlighted');
    assert.equal(tplBtn(shim, '#tpl-save').textContent, 'Save control → template 3', 'save label');
    assert.equal(tplBtn(shim, '#tpl-apply').textContent, 'Apply template 3 → control', 'apply label');
    assert.equal(tplBtn(shim, '#tpl-apply').disabled, true, 'apply disabled while the slot is empty');
    cells(shim, 'knob')[2].dispatch('click');
    assert.equal(shim.state.selectedTemplate, null, 'deselected');
    assert.ok(!cells(shim, 'knob')[2].classList.contains('selected'));
    assert.equal(tplBtn(shim, '#tpl-actions').style.display, 'none', 'action bar hidden again');
});

test('switching control kind clears the template selection', async () => {
    const shim = await connectedMidi();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    cells(shim, 'knob')[2].dispatch('click');
    dev(shim).querySelector('#switch_1 .button').dispatch('click');
    assert.equal(shim.state.selectedTemplate, null, 'knob template cleared on kind switch');
    for (const c of cells(shim, 'knob')) assert.ok(!c.classList.contains('selected'));
    for (const c of cells(shim, 'button')) assert.ok(c.classList.contains('enabled'), 'button row now enabled');
    assert.equal(tplBtn(shim, '#tpl-actions').style.display, 'none');
});

test('the template selection persists across same-kind control changes', async () => {
    const shim = await connectedMidi();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    cells(shim, 'knob')[2].dispatch('click');
    dev(shim).querySelector('#encoder_5 .knob').dispatch('click');
    assert.deepEqual(shim.state.selectedTemplate, { kind: 'knob', index: 2 });
    assert.ok(cells(shim, 'knob')[2].classList.contains('selected'));
});

test('changing page clears the template selection', async () => {
    const shim = await connectedMidi();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    cells(shim, 'knob')[0].dispatch('click');
    shim.byId['groups'].querySelectorAll('button')[1].dispatch('click');
    assert.equal(shim.state.selected, null);
    assert.equal(shim.state.selectedTemplate, null);
    for (const c of cells(shim, 'knob'))
        assert.ok(!c.classList.contains('enabled') && !c.classList.contains('selected'));
});

test('disconnect clears the template selection', async () => {
    const shim = await connectedMidi();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    cells(shim, 'knob')[0].dispatch('click');
    await shim.fire.disconnected();
    await shim.tick();
    assert.equal(shim.state.selectedTemplate, null);
    for (const c of cells(shim, 'knob'))
        assert.ok(!c.classList.contains('enabled') && !c.classList.contains('selected'));
});

test('save control → template stores the config without name or step names', async () => {
    const shim = await connectedMidi();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click'); // knob 1: configured 'Knob A'
    cells(shim, 'knob')[1].dispatch('click');
    tplBtn(shim, '#tpl-save').dispatch('click');
    const entry = shim.state.templates.knob[1];
    assert.ok(entry, 'template 2 filled');
    assert.equal(entry.scope, 'midi');
    assert.ok(!('controlName' in entry.config), 'control name not stored');
    assert.ok(!('stepNames' in entry.config), 'step names not stored');
    const expected = { ...shim.state.midi.knob[0] };
    delete expected.controlName;
    delete expected.stepNames;
    assert.deepEqual(entry.config, expected, 'the rest of the config copied');
    assert.ok(toasts(shim).includes('Saved knob 1 → template 2'), 'confirmation toast');
    assert.equal(tplBtn(shim, '#tpl-apply').disabled, false, 'apply enabled now that the slot holds a config');
});

test('saving a plugin control deep-copies the paramHash', async () => {
    const shim = await connectedPlugin();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    cells(shim, 'knob')[1].dispatch('click');
    tplBtn(shim, '#tpl-save').dispatch('click');
    const entry = shim.state.templates.knob[1];
    assert.equal(entry.scope, 'plugin');
    assert.ok(!('controlName' in entry.config) && !('stepNames' in entry.config),
        'name and step names not stored');
    // The copy is independent: mutating it must not touch the device state.
    entry.config.paramHash[0] = 99;
    assert.equal(shim.state.plugin.knob[0].paramHash[0], 1, 'paramHash not shared');
});

test('saving an unconfigured control into a template is refused', async () => {
    const shim = await connectedMidi();
    dev(shim).querySelector('#encoder_3 .knob').dispatch('click'); // knob 3: unconfigured
    cells(shim, 'knob')[5].dispatch('click');
    tplBtn(shim, '#tpl-save').dispatch('click');
    assert.equal(shim.state.templates.knob[5], undefined, 'template stays empty');
    assert.ok(toasts(shim).includes('no configuration to save'));
});

test('apply template → control keeps the target mapping, name and step names', async () => {
    const shim = await connectedMidi();
    shim.state.templates.knob[1] = { scope: 'midi', config: { ...storedMidiKnob } };

    // Configured target: the template's values apply, its own CC mapping
    // is never overwritten by the template's.
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    cells(shim, 'knob')[1].dispatch('click');
    tplBtn(shim, '#tpl-apply').dispatch('click');
    await shim.tick();
    let save = shim.calls.find((c) => c[0] === 'midiSetKnobConfig');
    assert.ok(save, 'midiSetKnobConfig was called');
    assert.equal(save[1], 0, 'setup index');
    assert.equal(save[2], 0, 'control index');
    assert.equal(save[3].colorScheme, 2, 'template values written');
    assert.equal(save[3].hapticSteps, 8, 'template values written');
    assert.equal(save[3].controlChannel, 1, 'target keeps its own CC channel');
    assert.equal(save[3].controlParam, 7, 'target keeps its own CC number');
    assert.equal(save[3].nrpnAddress, 0, 'target keeps its own NRPN address');
    assert.equal(save[3].controlName, 'Knob A', 'target keeps its own name');
    assert.deepEqual(save[3].stepNames, Array(16).fill(''), 'target step names carried');
    assert.ok(toasts(shim).includes('Saved'), 'save toast');

    // Unmapped target (no CC/NRPN): refused, nothing written.
    dev(shim).querySelector('#encoder_3 .knob').dispatch('click');
    tplBtn(shim, '#tpl-apply').dispatch('click');
    await shim.tick();
    assert.equal(shim.calls.filter((c) => c[0] === 'midiSetKnobConfig').length, 1, 'unmapped target not written');
    assert.ok(toasts(shim).includes('no CC/NRPN mapping'), 'explanatory toast');
});

test('applying a MIDI template to a plugin control is refused', async () => {
    const shim = await connectedMidi();
    shim.state.templates.knob[0] = { scope: 'midi', config: { ...storedMidiKnob } };
    await shim.fire.mode({ mode: 'PLUGIN' });
    await shim.tick();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click'); // now a plugin knob
    cells(shim, 'knob')[0].dispatch('click');
    tplBtn(shim, '#tpl-apply').dispatch('click');
    await shim.tick();
    assert.ok(!shim.calls.find((c) => c[0] === 'pluginSetKnobConfig'), 'no plugin write');
    assert.ok(toasts(shim).includes('holds a midi config'), 'explanatory toast');
});

test('apply template → plugin control keeps the target mapping, name and step names', async () => {
    const shim = await connectedPlugin();
    // Template mapping (param 9, 9-hash) deliberately differs from the
    // shim's knob 2 (param 4, 1-hash) so the target's mapping must win.
    const cfg = {
        type: 'PLUGIN', pluginHash: [1, 2, 3, 4, 5, 6, 7, 8], controlIndex: 1, mappedParam: 9,
        paramHash: [9, 9, 9, 9, 9, 9, 9, 9], macroParam: true, minValue: 0, maxValue: 16383,
        colorScheme: 4, hapticMode: 0, hapticIndent1: 255, hapticIndent2: 255, hapticSteps: 0,
    };
    shim.state.templates.knob[0] = { scope: 'plugin', config: cfg };
    dev(shim).querySelector('#encoder_1 .knob').dispatch('click');
    cells(shim, 'knob')[0].dispatch('click');
    tplBtn(shim, '#tpl-apply').dispatch('click');
    await shim.tick();
    const save = shim.calls.find((c) => c[0] === 'pluginSetKnobConfig');
    assert.ok(save, 'pluginSetKnobConfig was called');
    assert.equal(save[2], 1, 'control index');
    assert.equal(save[3].colorScheme, 4, 'template values written');
    assert.equal(save[3].maxValue, 16383, 'template values written');
    assert.equal(save[3].mappedParam, 4, 'target keeps its own mapped param');
    assert.deepEqual(save[3].paramHash, [1, 1, 1, 1, 1, 1, 1, 1], 'target keeps its own param hash');
    assert.equal(save[3].macroParam, false, 'target keeps its own macro param');
    assert.equal(save[3].controlName, 'Mix', 'target keeps its own name');
    assert.deepEqual(save[3].stepNames, Array(16).fill(''), 'target step names carried');

    // Unmapped target (all-zero hash is the unmapped form): refused.
    shim.state.plugin.knob[2] = { ...shim.state.plugin.knob[2], mappedParam: 0, paramHash: Array(8).fill(0) };
    dev(shim).querySelector('#encoder_2 .knob').dispatch('click');
    tplBtn(shim, '#tpl-apply').dispatch('click');
    await shim.tick();
    assert.equal(shim.calls.filter((c) => c[0] === 'pluginSetKnobConfig').length, 1, 'unmapped target not written');
    assert.ok(toasts(shim).includes('no param mapping'), 'explanatory toast');
});

test('saved templates persist across an app restart', async () => {
    const storage = {};
    const first = createShim({ storage });
    first.runFrontend();
    await first.tick();
    await first.fire.connected();
    await first.tick();

    // Both kinds get a slot; the save persists every slot, filled or not.
    first.state.templates.button[0] = { scope: 'midi', config: { ...storedMidiKnob } };
    dev(first).querySelector('#encoder_0 .knob').dispatch('click');
    cells(first, 'knob')[1].dispatch('click');
    tplBtn(first, '#tpl-save').dispatch('click');
    assert.ok(first.state.templates.knob[1], 'template 2 filled in the first run');
    assert.ok(storage['roto-config.templates.v1'], 'state written to localStorage');

    // Second run: a fresh app state sharing the same storage.
    const second = createShim({ storage });
    second.runFrontend();
    await second.tick();
    await second.fire.connected();
    await second.tick();
    const entry = second.state.templates.knob[1];
    assert.ok(entry, 'knob template reloaded');
    assert.equal(entry.scope, 'midi');
    assert.ok(!('controlName' in entry.config), 'still stored without a control name');
    assert.ok(second.state.templates.button[0], 'button template reloaded');
    dev(second).querySelector('#encoder_0 .knob').dispatch('click'); // triggers a render
    assert.ok(cells(second, 'knob')[1].textContent.includes('min 0  max 127'), 'reloaded config renders');
    assert.ok(cells(second, 'knob')[2].querySelector('.tpl-empty'), 'untouched slots stay empty');
});

test('corrupt, malformed or missing template storage never crashes startup', async () => {
    const cases = {
        'corrupt JSON': '{not json',
        'wrong shape': JSON.stringify({ knob: 'nope' }),
        'bad entry': JSON.stringify({ knob: [{ scope: 'midi', config: 'not an object' }], button: [null] }),
    };
    for (const [label, raw] of Object.entries(cases)) {
        const shim = createShim({ storage: { 'roto-config.templates.v1': raw } });
        shim.runFrontend();
        await shim.tick();
        assert.equal(shim.state.templates.knob.length, 0, `${label}: no knob template loaded`);
        assert.equal(shim.state.templates.button.length, 0, `${label}: no button template loaded`);
    }
    // No storage object at all (a context where localStorage is absent).
    const bare = createShim();
    delete bare.window.localStorage;
    bare.runFrontend();
    await bare.tick();
    assert.equal(bare.state.templates.knob.length, 0, 'missing localStorage: empty library, no crash');
});
