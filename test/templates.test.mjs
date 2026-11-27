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

const midiKnobCfg = (name) => ({
    type: 'MIDI', setupIndex: 0, controlIndex: 3, controlMode: 0, controlChannel: 1,
    controlParam: 7, nrpnAddress: 0, minValue: 0, maxValue: 127, controlName: name,
    colorScheme: 2, hapticMode: 1, hapticIndent1: 25, hapticIndent2: 128, hapticSteps: 8,
    stepNames: Array(16).fill(''),
});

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
    shim.state.templates.knob[2] = { scope: 'midi', config: midiKnobCfg('Filter') };
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click'); // triggers render
    const cell = cells(shim, 'knob')[2];
    const text = cell.textContent;
    assert.ok(text.includes('Filter'), 'control name');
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
        config: { ...midiKnobCfg('Trim'), hapticMode: 0, hapticIndent1: 255, hapticIndent2: 255, hapticSteps: 0 },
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
            controlParam: 66, nrpnAddress: 0, minValue: 0, maxValue: 1, controlName: 'Tap',
            colorScheme: 3, hapticMode: 1, hapticSteps: 2, ledOnColor: 1, ledOffColor: 70,
            stepNames: Array(16).fill(''),
        },
    };
    dev(shim).querySelector('#switch_4 .button').dispatch('click');
    const cell = cells(shim, 'button')[0];
    assert.ok(cell.textContent.includes('Tap'), 'control name');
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

test('closing the config panel clears the template selection', async () => {
    const shim = await connectedMidi();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    cells(shim, 'knob')[0].dispatch('click');
    shim.byId['config-panel'].querySelector('#config-close').dispatch('click');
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

test('save control → template stores a deep copy of the config', async () => {
    const shim = await connectedMidi();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click'); // knob 0: configured 'Knob A'
    cells(shim, 'knob')[1].dispatch('click');
    tplBtn(shim, '#tpl-save').dispatch('click');
    const entry = shim.state.templates.knob[1];
    assert.ok(entry, 'template 2 filled');
    assert.equal(entry.scope, 'midi');
    assert.deepEqual(entry.config, shim.state.midi.knob[0], 'full config copy');
    // The copy is independent: mutating it must not touch the device state.
    entry.config.stepNames[0] = 'mutated';
    entry.config.controlName = 'mutated';
    assert.equal(shim.state.midi.knob[0].stepNames[0], '', 'stepNames not shared');
    assert.equal(shim.state.midi.knob[0].controlName, 'Knob A', 'source untouched');
    assert.ok(toasts(shim).includes('Saved knob 1 → template 2'), 'confirmation toast');
    assert.ok(cells(shim, 'knob')[1].textContent.includes('Knob A'), 'cell now shows the stored config');
});

test('saving an unconfigured control into a template is refused', async () => {
    const shim = await connectedMidi();
    dev(shim).querySelector('#encoder_3 .knob').dispatch('click'); // knob 3: unconfigured
    cells(shim, 'knob')[5].dispatch('click');
    tplBtn(shim, '#tpl-save').dispatch('click');
    assert.equal(shim.state.templates.knob[5], undefined, 'template stays empty');
    assert.ok(toasts(shim).includes('no configuration to save'));
});

test('apply template → control writes through midiSetKnobConfig', async () => {
    const shim = await connectedMidi();
    shim.state.templates.knob[1] = { scope: 'midi', config: midiKnobCfg('From Tpl') };
    dev(shim).querySelector('#encoder_3 .knob').dispatch('click'); // unconfigured target
    cells(shim, 'knob')[1].dispatch('click');
    tplBtn(shim, '#tpl-apply').dispatch('click');
    await shim.tick();
    const save = shim.calls.find((c) => c[0] === 'midiSetKnobConfig');
    assert.ok(save, 'midiSetKnobConfig was called');
    assert.equal(save[1], 0, 'setup index');
    assert.equal(save[2], 3, 'control index');
    assert.equal(save[3].controlName, 'From Tpl', 'template config sent');
    assert.deepEqual(save[3].stepNames, midiKnobCfg('From Tpl').stepNames);
    assert.ok(toasts(shim).includes('Saved'), 'save toast');
});

test('applying a MIDI template to a plugin control is refused', async () => {
    const shim = await connectedMidi();
    shim.state.templates.knob[0] = { scope: 'midi', config: midiKnobCfg('MIDI only') };
    await shim.fire.mode({ mode: 'PLUGIN' });
    await shim.tick();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click'); // now a plugin knob
    cells(shim, 'knob')[0].dispatch('click');
    tplBtn(shim, '#tpl-apply').dispatch('click');
    await shim.tick();
    assert.ok(!shim.calls.find((c) => c[0] === 'pluginSetKnobConfig'), 'no plugin write');
    assert.ok(toasts(shim).includes('holds a midi config'), 'explanatory toast');
});

test('apply template → plugin control writes through pluginSetKnobConfig', async () => {
    const shim = await connectedPlugin();
    const cfg = {
        type: 'PLUGIN', pluginHash: [1, 2, 3, 4, 5, 6, 7, 8], controlIndex: 1, mappedParam: 9,
        paramHash: [1, 1, 1, 1, 1, 1, 1, 1], macroParam: true, minValue: 0, maxValue: 16383,
        controlName: 'Plugged', colorScheme: 4, hapticMode: 0, hapticIndent1: 255,
        hapticIndent2: 255, hapticSteps: 0, stepNames: Array(16).fill(''),
    };
    shim.state.templates.knob[0] = { scope: 'plugin', config: cfg };
    dev(shim).querySelector('#encoder_1 .knob').dispatch('click');
    cells(shim, 'knob')[0].dispatch('click');
    tplBtn(shim, '#tpl-apply').dispatch('click');
    await shim.tick();
    const save = shim.calls.find((c) => c[0] === 'pluginSetKnobConfig');
    assert.ok(save, 'pluginSetKnobConfig was called');
    assert.equal(save[2], 1, 'control index');
    assert.equal(save[3].controlName, 'Plugged');
    assert.equal(save[3].mappedParam, 9);
    assert.deepEqual(save[3].paramHash, [1, 1, 1, 1, 1, 1, 1, 1]);
});
