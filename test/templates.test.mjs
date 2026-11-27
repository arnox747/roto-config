// Template library: structure, attribute rendering, and selection gating.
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

const dev = (shim) => shim.byId['device'];
const tpl = (shim) => shim.byId['templates'];
const cells = (shim, kind) => tpl(shim).querySelectorAll('.template-cell')
    .filter((c) => c.getAttribute('data-kind') === kind);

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
});

test('a knob template renders its stored attributes', async () => {
    const shim = await connectedMidi();
    shim.state.templates.knob[2] = midiKnobCfg('Filter');
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click'); // triggers render
    const cell = cells(shim, 'knob')[2];
    const text = cell.textContent;
    assert.ok(text.includes('Filter'), 'control name');
    assert.ok(text.includes('STEP'), 'haptic type name');
    assert.ok(text.includes('min 0  max 127'), 'min/max');
    assert.ok(text.includes('8 steps'), 'step count');
    assert.ok(text.includes('indent 25 · 128'), 'indents');
    const swatch = cell.querySelector('.tpl-swatch');
    assert.equal(swatch.getAttribute('style'), `background:${palette(2).bgColor}`, 'LCD color swatch');
});

test('indents of 255 render as off', async () => {
    const shim = await connectedMidi();
    shim.state.templates.knob[0] = { ...midiKnobCfg('Trim'), hapticMode: 0, hapticIndent1: 255, hapticIndent2: 255, hapticSteps: 0 };
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    const text = cells(shim, 'knob')[0].textContent;
    assert.ok(text.includes('KNOB'), 'haptic type name');
    assert.ok(text.includes('indent off · off'), '255 indents shown as off');
});

test('a button template renders LCD and LED on/off colors plus type', async () => {
    const shim = await connectedMidi();
    shim.state.templates.button[0] = {
        type: 'MIDI', setupIndex: 0, controlIndex: 4, controlMode: 0, controlChannel: 1,
        controlParam: 66, nrpnAddress: 0, minValue: 0, maxValue: 1, controlName: 'Tap',
        colorScheme: 3, hapticMode: 1, hapticSteps: 2, ledOnColor: 1, ledOffColor: 70,
        stepNames: Array(16).fill(''),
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
    cells(shim, 'knob')[2].dispatch('click');
    assert.equal(shim.state.selectedTemplate, null, 'deselected');
    assert.ok(!cells(shim, 'knob')[2].classList.contains('selected'));
});

test('switching control kind clears the template selection', async () => {
    const shim = await connectedMidi();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    cells(shim, 'knob')[2].dispatch('click');
    dev(shim).querySelector('#switch_1 .button').dispatch('click');
    assert.equal(shim.state.selectedTemplate, null, 'knob template cleared on kind switch');
    for (const c of cells(shim, 'knob')) assert.ok(!c.classList.contains('selected'));
    for (const c of cells(shim, 'button')) assert.ok(c.classList.contains('enabled'), 'button row now enabled');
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
