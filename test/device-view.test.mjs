// Device view: structure (Task 1), rendering (Task 2), selection (Task 3).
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

test('buildDevice creates the full device structure', async () => {
    const shim = await booted();
    const dev = shim.byId['device'];

    const svg = dev.querySelector('svg');
    assert.ok(svg, 'svg root exists');
    assert.equal(svg.getAttribute('viewBox'), '0 0 2002 581');

    // The bounds rect must not paint: default SVG fill is black and would
    // cover the base-artwork background (the "black box" bug).
    const bounds = svg.querySelector('.device-bounds');
    assert.equal(bounds.getAttribute('fill'), 'none', 'device-bounds fill is none');

    for (let i = 0; i < 8; i++) {
        const enc = dev.querySelector(`#encoder_${i}`);
        assert.ok(enc, `#encoder_${i} exists`);
        assert.equal(enc.querySelectorAll('.knob').length, 1, `encoder_${i} has .knob`);
        assert.equal(enc.querySelectorAll('.highlight').length, 1, `encoder_${i} has .highlight`);

        const disp = dev.querySelector(`#display_${i}`);
        assert.ok(disp, `#display_${i} exists`);
        for (const cls of ['upper-bg', 'upper-text', 'lower-bg', 'lower-text'])
            assert.equal(disp.querySelectorAll(`.${cls}`).length, 1, `display_${i} has .${cls}`);

        const sw = dev.querySelector(`#switch_${i}`);
        assert.ok(sw, `#switch_${i} exists`);
        assert.equal(sw.querySelectorAll('.button').length, 1, `switch_${i} has .button`);
        assert.equal(sw.querySelectorAll('.highlight').length, 1, `switch_${i} has .highlight`);
        assert.equal(sw.querySelector('.button').textContent.trim(), '32', `switch_${i} placeholder label`);
    }

    const main = dev.querySelector('#display_main');
    assert.ok(main, '#display_main exists');
    for (const cls of ['upper-bg', 'upper-text', 'lower-bg', 'lower-text'])
        assert.equal(main.querySelectorAll(`.${cls}`).length, 1, `main has .${cls}`);

    const panel = dev.querySelector('#control_panel');
    assert.ok(panel, '#control_panel exists');
    assert.equal(panel.querySelectorAll('.button').length, 8, 'control panel has 8 buttons');
});

async function connectedMidi() {
    const shim = await booted();
    await shim.fire.connected();
    await shim.tick();
    return shim;
}

const dev = (shim) => shim.byId['device'];
const screen = (shim, sel) => dev(shim).querySelector(sel);
const fill = (node) => node.getAttribute('fill');

function assertBlankScreen(shim, sel, label) {
    assert.equal(screen(shim, sel + ' .upper-text').textContent, '', `${label} upper text blank`);
    assert.equal(fill(screen(shim, sel + ' .upper-bg')), '#000', `${label} upper bg black`);
    assert.equal(screen(shim, sel + ' .lower-text').textContent, '', `${label} lower text blank`);
    assert.equal(fill(screen(shim, sel + ' .lower-bg')), '#000', `${label} lower bg black`);
}

test('getColorScheme clamps out-of-range indexes to scheme 0', () => {
    assert.deepEqual(palette(999), palette(0));
    assert.deepEqual(palette(-3), palette(0));
    assert.deepEqual(palette(NaN), palette(0));
    assert.deepEqual(palette(1), { bgColor: '#FFA529', fgColor: '#000' });
});

test('MIDI connect renders display 0 from config, blanks unconfigured', async () => {
    const shim = await connectedMidi();

    // display 0: knob 0 is configured ('Knob A', colorScheme 1)
    assert.equal(screen(shim, '#display_0 .upper-text').textContent, 'Knob A');
    assert.equal(fill(screen(shim, '#display_0 .upper-bg')), palette(1).bgColor);
    assert.equal(fill(screen(shim, '#display_0 .upper-text')), palette(1).fgColor);
    assert.equal(screen(shim, '#display_0 .lower-text').textContent, '', 'display 0 lower text blank');
    assert.equal(fill(screen(shim, '#display_0 .lower-bg')), '#000', 'display 0 lower bg black');

    // display 1+: unconfigured knobs/buttons
    assertBlankScreen(shim, '#display_1', 'display 1');
    assertBlankScreen(shim, '#display_7', 'display 7');

    // switch labels 1..8
    for (let i = 0; i < 8; i++)
        assert.equal(dev(shim).querySelector(`#switch_${i} text`).textContent, String(i + 1), `switch_${i} label`);

    // main display shows the setup name
    assert.equal(screen(shim, '#display_main .upper-text').textContent, 'My Setup');
});

test('disconnect blanks all displays and the main display', async () => {
    const shim = await connectedMidi();
    await shim.fire.disconnected();
    await shim.tick();
    for (let i = 0; i < 8; i++) {
        assertBlankScreen(shim, `#display_${i}`, `display ${i}`);
        assert.equal(dev(shim).querySelector(`#switch_${i} text`).textContent, '', `switch_${i} label blank`);
    }
    assert.equal(screen(shim, '#display_main .upper-text').textContent, '');
});

test('MIX mode renders blank displays', async () => {
    const shim = await connectedMidi();
    await shim.fire.mode({ mode: 'MIX' });
    await shim.tick();
    for (let i = 0; i < 8; i++)
        assertBlankScreen(shim, `#display_${i}`, `display ${i}`);
    assert.equal(screen(shim, '#display_main .upper-text').textContent, '');
    for (let i = 0; i < 8; i++)
        assert.equal(dev(shim).querySelector(`#switch_${i} text`).textContent, '', `switch_${i} label blank`);
});

test('PLUGIN mode renders plugin knob names in the plugin scheme', async () => {
    const shim = await connectedMidi();
    await shim.fire.mode({ mode: 'PLUGIN' });
    await shim.tick();
    assert.equal(screen(shim, '#display_0 .upper-text').textContent, 'Mix');
    assert.equal(fill(screen(shim, '#display_0 .upper-bg')), palette(56).bgColor);
    assert.equal(screen(shim, '#display_main .upper-text').textContent, 'MyPlugin');
});

test('clicking the PLUGIN tab re-renders the device view (no mode event needed)', async () => {
    const shim = await connectedMidi();
    assert.equal(screen(shim, '#display_main .upper-text').textContent, 'My Setup', 'starts in MIDI view');
    shim.byId['tab-plugin'].dispatch('click');
    await shim.tick();
    await shim.tick();
    assert.equal(shim.state.mode, 'PLUGIN', 'mode follows the clicked tab');
    assert.equal(screen(shim, '#display_0 .upper-text').textContent, 'Mix', 'knob displays show plugin configs');
    assert.equal(screen(shim, '#display_main .upper-text').textContent, 'MyPlugin', 'main display shows the plugin name');
});

test('clicking the MIDI tab re-renders the device view (no mode event needed)', async () => {
    const shim = await connectedPlugin();
    assert.equal(screen(shim, '#display_main .upper-text').textContent, 'MyPlugin', 'starts in PLUGIN view');
    shim.byId['tab-midi'].dispatch('click');
    await shim.tick();
    await shim.tick();
    assert.equal(shim.state.mode, 'MIDI', 'mode follows the clicked tab');
    assert.equal(screen(shim, '#display_main .upper-text').textContent, 'My Setup', 'main display shows the setup name');
});

test('clicking an encoder selects and highlights its knob', async () => {
    const shim = await connectedMidi();
    dev(shim).querySelector('#encoder_3 .knob').dispatch('click');
    assert.ok(dev(shim).querySelector('#encoder_3').classList.contains('selected'), 'encoder_3 highlighted');
    assert.deepEqual(shim.state.selected, { scope: 'midi', kind: 'knob', index: 3 });
    assert.equal(shim.byId['config-panel'].style.display, '', 'config panel shown');
    assert.equal(shim.byId['config-empty'].style.display, 'none', 'placeholder hidden');
});

test('clicking a switch selects and highlights its button', async () => {
    const shim = await connectedMidi();
    dev(shim).querySelector('#switch_2 .button').dispatch('click');
    assert.ok(dev(shim).querySelector('#switch_2').classList.contains('selected'), 'switch_2 highlighted');
    assert.deepEqual(shim.state.selected, { scope: 'midi', kind: 'button', index: 2 });
});

test('selecting another control moves the highlight', async () => {
    const shim = await connectedMidi();
    dev(shim).querySelector('#encoder_3 .knob').dispatch('click');
    dev(shim).querySelector('#encoder_5 .knob').dispatch('click');
    assert.ok(!dev(shim).querySelector('#encoder_3').classList.contains('selected'), 'previous cleared');
    assert.ok(dev(shim).querySelector('#encoder_5').classList.contains('selected'), 'new one highlighted');
    assert.deepEqual(shim.state.selected, { scope: 'midi', kind: 'knob', index: 5 });
});

test('clicks are ignored in MIX mode', async () => {
    const shim = await connectedMidi();
    await shim.fire.mode({ mode: 'MIX' });
    await shim.tick();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    assert.ok(!dev(shim).querySelector('#encoder_0').classList.contains('selected'));
    assert.equal(shim.state.selected, null);
});

test('clicks are ignored while disconnected', async () => {
    const shim = await connectedMidi();
    await shim.fire.disconnected();
    await shim.tick();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    assert.ok(!dev(shim).querySelector('#encoder_0').classList.contains('selected'));
    assert.equal(shim.state.selected, null);
});

test('changing page clears the highlight', async () => {
    const shim = await connectedMidi();
    dev(shim).querySelector('#encoder_1 .knob').dispatch('click');
    assert.ok(dev(shim).querySelector('#encoder_1').classList.contains('selected'));
    shim.byId['groups'].querySelectorAll('button')[1].dispatch('click');
    assert.ok(!dev(shim).querySelector('#encoder_1').classList.contains('selected'));
    assert.equal(shim.state.selected, null);
});

test('saving an unconfigured knob sends midiSetKnobConfig with page-0 global index', async () => {
    const shim = await connectedMidi();
    dev(shim).querySelector('#encoder_1 .knob').dispatch('click');
    shim.byId['config-panel'].querySelector('[data-field="Name"]').dispatch('change');
    await shim.tick();
    const save = shim.calls.find((c) => c[0] === 'midiSetKnobConfig');
    assert.ok(save, 'midiSetKnobConfig was called');
    assert.equal(save[1], 0, 'setup index');
    assert.equal(save[2], 1, 'control index');
    assert.equal(typeof save[3], 'object', 'config object');
});

const panelLabels = (shim) => shim.byId['config-panel'].querySelectorAll('label').map((l) => l.textContent);

async function connectedPlugin() {
    const shim = await connectedMidi();
    await shim.fire.mode({ mode: 'PLUGIN' });
    await shim.tick();
    return shim;
}

test('plugin knob config hides MIDI-only and protocol-only fields', async () => {
    const shim = await connectedPlugin();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    const labels = panelLabels(shim);
    for (const hidden of ['Mode', 'Channel', 'Mapped param', 'Macro param', 'Param hash (hex)'])
        assert.ok(!labels.includes(hidden), `${hidden} is not shown for plugin knobs`);
    assert.ok(shim.byId['config-panel'].querySelector('[data-color-field="Color scheme"]'), 'color scheme swatch shown');
    assert.ok(!shim.byId['config-panel'].querySelector('[data-color-field="LED on color"]'), 'no LED on/off colors on knobs');
});

test('editing a field commits the config to the device without clicking Save', async () => {
    const shim = await connectedPlugin();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    const name = shim.byId['config-panel'].querySelector('[data-field="Name"]');
    name.value = 'Filter';
    name.dispatch('change');
    await shim.tick();
    const save = shim.calls.find((c) => c[0] === 'pluginSetKnobConfig');
    assert.ok(save, 'name edit commits to the device');
    assert.equal(save[3].controlName, 'Filter');
});

test('group buttons switch between 8 groups of 8 controls', async () => {
    const shim = await connectedPlugin();
    const groups = shim.byId['groups'].querySelectorAll('.group');
    assert.equal(groups.length, 8, 'plugin mode: 8 groups (64 controls)');
    assert.ok(groups[0].classList.contains('active'), 'first group active initially');
    assert.equal(dev(shim).querySelector('#switch_0 text').textContent, '1');
    groups[1].dispatch('click');
    await shim.tick();
    const groups2 = shim.byId['groups'].querySelectorAll('.group');
    assert.ok(groups2[1].classList.contains('active'), 'second group active after click');
    assert.equal(dev(shim).querySelector('#switch_0 text').textContent, '9', 'switches relabeled 9-16');
    dev(shim).querySelector('#encoder_1 .knob').dispatch('click');
    assert.deepEqual(shim.state.selected, { scope: 'plugin', kind: 'knob', index: 9 }, 'selection uses group offset');
});

test('MIDI mode shows 4 groups (32 MIDI controls)', async () => {
    const shim = await connectedMidi();
    assert.equal(shim.byId['groups'].querySelectorAll('.group').length, 4);
});

test('plugin button config shows LED on/off colors', async () => {
    const shim = await connectedPlugin();
    dev(shim).querySelector('#switch_0 .button').dispatch('click');
    const panel = shim.byId['config-panel'];
    assert.ok(panel.querySelector('[data-color-field="LED on color"]'), 'LED on swatch shown');
    assert.ok(panel.querySelector('[data-color-field="LED off color"]'), 'LED off swatch shown');
    assert.ok(!panelLabels(shim).includes('LED on color'), 'no labels, hex, or Pick links');
    assert.ok(!panelLabels(shim).includes('Note (param)'), 'note field is MIDI-only');
});

test('step names: one field per haptic step, capped at 16, hidden outside Stepped mode', async () => {
    const shim = await connectedMidi();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    assert.equal(shim.byId['config-panel'].querySelectorAll('.steps input').length, 0, 'no step names in Continuous mode');

    // Mutate the loaded config, reselect to re-render.
    const reselect = () => {
        dev(shim).querySelector('#encoder_1 .knob').dispatch('click');
        dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    };
    const knob = shim.state.midi.knob[0];
    knob.hapticMode = 1; knob.hapticSteps = 5;
    reselect();
    assert.equal(shim.byId['config-panel'].querySelectorAll('.steps input').length, 5, '5 fields for 5 steps');
    knob.hapticSteps = 20;
    reselect();
    assert.equal(shim.byId['config-panel'].querySelectorAll('.steps input').length, 16, 'capped at 16 fields');
});

test('knob Type select gates the visible fields: KNOB / STEP / CENTER INDENT', async () => {
    const shim = await connectedMidi();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    const panel = shim.byId['config-panel'];
    let knob = shim.state.midi.knob[0];
    const reselect = () => {
        dev(shim).querySelector('#encoder_1 .knob').dispatch('click');
        dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    };
    // configuredMidiKnob ships as hapticMode 0 (KNOB)
    assert.ok(panel.querySelector('[data-indent-on="Indent 1"]'), 'KNOB type shows indent checkbox');
    assert.ok(!panel.querySelector('[data-field="Steps"]'), 'KNOB type has no steps field');
    // Indent checkbox on + value saves the indent
    panel.querySelector('[data-indent-on="Indent 1"]').setAttribute('checked', '');
    panel.querySelector('[data-field="Indent 1"]').value = '40';
    panel.querySelector('[data-field="Indent 1"]').dispatch('change');
    await shim.tick();
    let save = shim.calls.find((c) => c[0] === 'midiSetKnobConfig');
    assert.equal(save[3].hapticIndent1, 40, 'checked indent saved');
    // saveConfig reloaded configs from the backend — re-fetch the store object.
    knob = shim.state.midi.knob[0];
    // STEP type
    knob.hapticMode = 1; knob.hapticSteps = 3;
    reselect();
    assert.equal(panel.querySelector('[data-field="Steps"]').value, '3', 'STEP type shows steps');
    assert.equal(panel.querySelectorAll('.steps input').length, 3, 'step names per step');
    assert.ok(!panel.querySelector('[data-indent-on="Indent 1"]'), 'STEP type hides indents');
    // CENTER INDENT: min/max only
    knob.hapticMode = 2;
    reselect();
    assert.ok(!panel.querySelector('[data-field="Steps"]'), 'CENTER INDENT hides steps');
    assert.ok(!panel.querySelector('[data-indent-on="Indent 1"]'), 'CENTER INDENT hides indents');
    assert.ok(panel.querySelector('[data-field="Min"]'), 'CENTER INDENT keeps min');
    assert.ok(panel.querySelector('[data-field="Max"]'), 'CENTER INDENT keeps max');
});

test('plugin knob STEP: 24 steps allowed (table hidden), 16 shows the table, save round-trips', async () => {
    const shim = await connectedPlugin();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    const panel = shim.byId['config-panel'];
    const knob = shim.state.plugin.knob[0];
    const reselect = () => {
        dev(shim).querySelector('#encoder_1 .knob').dispatch('click');
        dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    };
    knob.hapticMode = 1; knob.hapticSteps = 24;
    reselect();
    assert.equal(panel.querySelector('[data-field="Steps"]').value, '24', 'plugin knob allows 24 steps');
    assert.equal(panel.querySelectorAll('.steps input').length, 0, 'names table hidden above 16');
    knob.hapticSteps = 16;
    reselect();
    assert.equal(panel.querySelectorAll('.steps input').length, 16, 'names table shown at 16');
    knob.hapticSteps = 24;
    reselect();
    panel.querySelector('[data-field="Steps"]').dispatch('change');
    await shim.tick();
    const save = shim.calls.find((c) => c[0] === 'pluginSetKnobConfig');
    assert.equal(save[3].hapticSteps, 24, '24 steps saved');
    assert.equal(save[3].hapticMode, 1, 'STEP type saved');
    assert.equal(save[3].stepNames.length, 16, 'names padded to protocol width');
});

test('unconfigured button (PUSH) shows no steps field', async () => {
    const shim = await connectedMidi();
    dev(shim).querySelector('#switch_0 .button').dispatch('click');
    const panel = shim.byId['config-panel'];
    assert.ok(!panel.querySelector('[data-field="Steps"]'), 'PUSH has no steps');
    assert.ok(panel.querySelectorAll('.steps input').length === 0, 'PUSH has no step names');
});

test('changing Type re-renders fields and commits to the device', async () => {
    const shim = await connectedPlugin();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    const panel = shim.byId['config-panel'];
    assert.ok(panel.querySelector('[data-indent-on="Indent 1"]'), 'KNOB type visible initially');
    const type = panel.querySelector('[data-field="Type"]');
    type.value = '1';
    type.dispatch('change');
    assert.ok(panel.querySelector('[data-field="Steps"]'), 'STEP fields appear after type change');
    assert.ok(!panel.querySelector('[data-indent-on="Indent 1"]'), 'indents hidden in STEP');
    assert.equal(shim.state.plugin.knob[0].hapticMode, 1, 'in-memory config updated');
    const save = shim.calls.find((c) => c[0] === 'pluginSetKnobConfig');
    assert.ok(save, 'type change commits to the device');
    assert.equal(save[3].hapticMode, 1, 'saved config has new type');
    // Step count gates the names table live: 16 -> table shows
    const steps = panel.querySelector('[data-field="Steps"]');
    steps.value = '16';
    steps.dispatch('change');
    assert.equal(panel.querySelectorAll('.steps input').length, 16, 'table shown at 16 steps');
    steps.value = '24';
    steps.dispatch('change');
    assert.equal(panel.querySelectorAll('.steps input').length, 0, 'table hidden at 24 steps');
    assert.equal(shim.state.plugin.knob[0].hapticSteps, 24, 'step count committed');
});

test('color scheme swatch sits by the name field and opens the picker', async () => {
    const shim = await connectedPlugin();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    const panel = shim.byId['config-panel'];
    const swatch = panel.querySelector('[data-color-field="Color scheme"]');
    assert.ok(swatch, 'swatch present');
    assert.equal(swatch.dataset.value, '56', 'starts at the loaded scheme');
    assert.ok(!panelLabels(shim).includes('Color scheme'), 'no Color scheme label, hex, or Pick link');
    swatch.dispatch('click');
    await shim.tick();
    assert.equal(swatch.dataset.value, '5', 'picker result applied to swatch');
});

test('swap arrows: chevrons above the selected knob, bounded to the page', async () => {
    const shim = await connectedPlugin();
    const d = dev(shim);
    const visible = (n) => n.getAttribute('visibility') === 'visible';
    assert.ok(!d.querySelectorAll('.swap-arrow').some(visible), 'no visible arrows before selection');
    d.querySelector('#encoder_0 .knob').dispatch('click');
    const a0 = d.querySelectorAll('#encoder_0 .swap-arrow');
    assert.equal(a0.length, 2, 'knob arrows on the selected knob only');
    assert.equal(a0[0].getAttribute('visibility'), 'hidden', 'no left swap at position 1');
    assert.equal(a0[1].getAttribute('visibility'), 'visible', 'right swap at position 1');
    assert.ok(!d.querySelectorAll('#encoder_1 .swap-arrow, #switch_0 .swap-arrow').some(visible), 'arrows on other cells stay hidden');
    d.querySelector('#encoder_7 .knob').dispatch('click');
    const a7 = d.querySelectorAll('#encoder_7 .swap-arrow');
    assert.equal(a7[0].getAttribute('visibility'), 'visible', 'left swap at position 8');
    assert.equal(a7[1].getAttribute('visibility'), 'hidden', 'no right swap at position 8');
});

test('swapping a knob writes both neighbor slots', async () => {
    const shim = await connectedPlugin();
    const d = dev(shim);
    d.querySelector('#encoder_2 .knob').dispatch('click');
    d.querySelectorAll('#encoder_2 .swap-arrow')[1].dispatch('click'); // swap right
    await shim.tick();
    const sets = shim.calls.filter((c) => c[0] === 'pluginSetKnobConfig');
    assert.ok(sets.find((c) => c[2] === 2), 'slot 2 written');
    assert.ok(sets.find((c) => c[2] === 3), 'slot 3 written');
    assert.ok(!shim.calls.find((c) => c[0] === 'pluginClearKnobConfig'), 'no clears when both configured');
    assert.deepEqual(shim.state.selected, { scope: 'plugin', kind: 'knob', index: 3 }, 'selection follows the move');
});

test('swapping a configured knob into an empty slot moves the config', async () => {
    const shim = await connectedMidi();
    const d = dev(shim);
    d.querySelector('#encoder_0 .knob').dispatch('click'); // slot 0 configured, slot 1 empty
    d.querySelectorAll('#encoder_0 .swap-arrow')[1].dispatch('click');
    await shim.tick();
    assert.ok(shim.calls.find((c) => c[0] === 'midiSetKnobConfig' && c[2] === 1), 'neighbor receives the config');
    assert.ok(shim.calls.find((c) => c[0] === 'midiClearKnobConfig' && c[2] === 0), 'origin slot cleared');
    assert.deepEqual(shim.state.selected, { scope: 'midi', kind: 'knob', index: 1 }, 'selection follows the move');
});

test('swap arrows below the selected switch swap button configs', async () => {
    const shim = await connectedPlugin();
    const d = dev(shim);
    d.querySelector('#switch_3 .button').dispatch('click');
    const a = d.querySelectorAll('#switch_3 .swap-arrow');
    assert.equal(a.length, 2);
    assert.equal(a[0].getAttribute('visibility'), 'visible', 'left swap on position 4');
    a[0].dispatch('click'); // swap left with empty slot
    await shim.tick();
    assert.ok(!shim.calls.find((c) => c[0] === 'pluginSetButtonConfig'), 'nothing to move: both slots empty');
    assert.deepEqual(shim.state.selected, { scope: 'plugin', kind: 'button', index: 2 }, 'selection still follows the move');
});

//
// Plugin profile load/save (JSON, roto-control-device-profiles format)
//

test('saving a plugin profile writes schema-format JSON of the current plugin', async () => {
    const shim = await connectedPlugin();
    shim.byId['profile-save'].dispatch('click');
    await shim.tick();
    const save = shim.calls.find((c) => c[0] === 'saveProfile');
    assert.ok(save, 'save dialog invoked');
    assert.equal(save[1], 'MyPlugin.json', 'default filename from plugin name');
    const profile = JSON.parse(save[2]);
    assert.equal(profile.version, 1);
    assert.equal(profile.type, 'PLUGIN');
    assert.equal(profile.name, 'MyPlugin');
    assert.equal(profile.hash, '0102030405060708', 'plugin hash as hex string');
    assert.equal(profile.knobs.length, 64, 'all shim knobs are configured');
    assert.equal(profile.buttons.length, 0, 'unconfigured buttons skipped');
    const k0 = profile.knobs[0];
    assert.equal(k0.controlIndex, 0);
    assert.equal(k0.paramHash, '0101010101010101', 'paramHash as hex string');
    assert.equal(k0.controlName, 'Mix');
    assert.equal(k0.macroParam, false);
    assert.equal(k0.hapticIndent1, 255);
    assert.equal(k0.stepNames.length, 16);
});

test('loading a plugin profile replaces the current plugin configuration', async () => {
    const shim = await connectedPlugin();
    shim.profiles.push({ filePath: 'p.json', text: JSON.stringify({
        version: 1, type: 'PLUGIN', name: 'MyPlugin', hash: '0102030405060708',
        knobs: [{ controlIndex: 3, mappedParam: 7, paramHash: 'a1b2c3d4e5f60708', macroParam: false, minValue: 1, maxValue: 100, controlName: 'Loaded', colorScheme: 2, hapticMode: 1, hapticIndent1: 64, hapticIndent2: 255, hapticSteps: 4, stepNames: ['a', 'b'] }],
        buttons: [{ controlIndex: 1, mappedParam: 8, paramHash: '0102030405060708', minValue: 0, maxValue: 127, controlName: 'Btn', colorScheme: 3, ledOnColor: 4, ledOffColor: 5, hapticMode: 0, hapticSteps: 0, stepNames: [] }],
    }) });
    shim.byId['profile-load'].dispatch('click');
    await shim.tick();
    const hash = [1, 2, 3, 4, 5, 6, 7, 8];
    const setK = shim.calls.find((c) => c[0] === 'pluginSetKnobConfig');
    assert.ok(setK, 'file knob written');
    assert.deepEqual(setK[1], hash);
    assert.equal(setK[2], 3, 'knob at the file controlIndex');
    assert.deepEqual(setK[3].paramHash, [0xa1, 0xb2, 0xc3, 0xd4, 0xe5, 0xf6, 0x07, 0x08], 'paramHash hex → bytes');
    assert.equal(setK[3].controlName, 'Loaded');
    assert.equal(setK[3].stepNames.length, 16, 'stepNames padded to 16');
    assert.equal(setK[3].stepNames[0], 'a');
    const setB = shim.calls.find((c) => c[0] === 'pluginSetButtonConfig');
    assert.ok(setB && setB[2] === 1, 'file button written');
    // Replace semantics: the other 63 configured knobs and all 64 buttons get cleared.
    const clearedK = shim.calls.filter((c) => c[0] === 'pluginClearKnobConfig');
    assert.equal(clearedK.length, 63, 'configured knobs not in the file are cleared');
    assert.ok(!clearedK.find((c) => c[2] === 3), 'knob 3 not cleared (file covers it)');
    assert.equal(shim.calls.filter((c) => c[0] === 'pluginClearButtonConfig').length, 0, 'unconfigured buttons have nothing to clear');
    assert.ok(shim.calls.filter((c) => c[0] === 'pluginGetKnobConfig').length > 64, 'configs reloaded after import');
    assert.equal(shim.document.body.children.length, 0, 'progress modal closed after load');
});

test('mismatched plugin profile offers cancel or replace', async () => {
    const shim = await connectedPlugin();
    shim.pluginGet.result = { unconfigured: false, pluginName: 'MyPlugin' }; // current plugin is stored
    const profile = {
        version: 1, type: 'PLUGIN', name: 'Other', hash: 'ffffffffffffffff',
        knobs: [{ controlIndex: 0, mappedParam: 1, paramHash: '0000000000000000', controlName: 'X', stepNames: [] }],
        buttons: [],
    };
    shim.profiles.push({ filePath: 'other.json', text: JSON.stringify(profile) });
    shim.byId['profile-load'].dispatch('click');
    await shim.tick();
    assert.ok(!shim.calls.find((c) => c[0] === 'pluginSetKnobConfig'), 'no writes for a mismatched hash');
    assert.ok(!shim.calls.find((c) => c[0] === 'pluginAddPlugin'), 'no install until Replace');
    const overlay = shim.document.body.querySelector('.modal-overlay');
    assert.ok(overlay, 'mismatch modal shown');
    assert.match(overlay.querySelector('.modal-title').textContent, /Replace plugin/);
    assert.match(overlay.querySelector('.modal-message').textContent, /not the current plugin/);
    assert.match(overlay.querySelector('.modal-message').textContent, /MyPlugin/, 'names both plugins');

    // Cancel: no device writes.
    const btns = overlay.querySelectorAll('.modal-btn');
    assert.deepEqual(btns.map((b) => b.textContent), ['Cancel', 'Replace'], 'cancel + replace options');
    btns[0].dispatch('click');
    await shim.tick();
    assert.equal(shim.document.body.children.length, 0, 'modal closes on Cancel');
    assert.ok(!shim.calls.find((c) => c[0] === 'pluginClearPlugin'), 'Cancel writes nothing');

    // Replace: removes the current plugin and installs the profile under the FILE's hash.
    shim.profiles.push({ filePath: 'other.json', text: JSON.stringify(profile) });
    shim.byId['profile-load'].dispatch('click');
    await shim.tick();
    shim.document.body.querySelector('.modal-overlay').querySelectorAll('.modal-btn')[1].dispatch('click'); // Replace
    await shim.tick();
    const target = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
    const current = [1, 2, 3, 4, 5, 6, 7, 8];
    const clears = shim.calls.filter((c) => c[0] === 'pluginClearPlugin');
    assert.deepEqual(clears[0][1], current, 'current plugin removed from the store first');
    assert.deepEqual(clears[1][1], target, 'pre-existing target cleared before re-add');
    const add = shim.calls.find((c) => c[0] === 'pluginAddPlugin');
    assert.deepEqual(add[1], target, 'plugin registered under the file hash');
    assert.equal(add[2], 'Other', 'file name used');
    const setK = shim.calls.find((c) => c[0] === 'pluginSetKnobConfig');
    assert.ok(setK, 'profile knob written');
    assert.deepEqual(setK[1], target, 'written to the file hash, not the current plugin');
    assert.equal(setK[2], 0);
    assert.deepEqual(shim.state.plugin.hash, target, 'editor retargeted at the installed plugin');
    assert.equal(shim.byId['plugin-name'].textContent, 'Other', 'pane name follows the new plugin');
    assert.equal(shim.document.body.children.length, 0, 'progress modal closed');

    shim.profiles.push({ filePath: 'bad.json', text: '{not json' });
    const before = shim.calls.length;
    shim.byId['profile-load'].dispatch('click');
    await shim.tick();
    assert.ok(!shim.calls.slice(before).find((c) => c[0] === 'pluginSetKnobConfig'), 'invalid JSON rejected');
});

test('replacing removes the current plugin and installs the profile plugin (one entry per hash)', async () => {
    const shim = await connectedPlugin();
    shim.pluginGet.result = { unconfigured: false, pluginName: 'Old Version' }; // hashes already on the device
    shim.profiles.push({ filePath: 'other.json', text: JSON.stringify({
        version: 1, type: 'PLUGIN', name: 'Other', hash: 'ffffffffffffffff',
        knobs: [{ controlIndex: 2, mappedParam: 1, paramHash: '0000000000000000', controlName: 'X', stepNames: [] }],
        buttons: [],
    }) });
    shim.byId['profile-load'].dispatch('click');
    await shim.tick();
    shim.document.body.querySelector('.modal-overlay').querySelectorAll('.modal-btn')[1].dispatch('click'); // Replace
    await shim.tick();
    const sameHash = (h, ref) => JSON.stringify(h) === JSON.stringify(ref);
    const current = [1, 2, 3, 4, 5, 6, 7, 8];
    const target = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
    const clears = shim.calls.filter((c) => c[0] === 'pluginClearPlugin');
    assert.deepEqual(clears[0][1], current, 'the replaced plugin is cleared from the store');
    assert.deepEqual(clears[1][1], target, 'stored target cleared before re-add');
    const clearAt = shim.calls.findIndex((c) => c[0] === 'pluginClearPlugin');
    const addAt = shim.calls.findIndex((c) => c[0] === 'pluginAddPlugin');
    assert.ok(addAt !== -1 && clearAt < addAt, 'clears ordered before add — one entry per hash');
    const touch = (c) => ['pluginSetKnobConfig', 'pluginClearKnobConfig', 'pluginSetButtonConfig', 'pluginClearButtonConfig'].includes(c[0]) && sameHash(c[1], current);
    assert.ok(!shim.calls.find(touch), 'current plugin config slots untouched (only its store entry removed)');
    assert.deepEqual(shim.state.plugin.hash, target, 'editor now targets the installed plugin');
    assert.equal(shim.byId['plugin-name'].textContent, 'Other', 'pane name follows the installed plugin');
});

test('plugin list pane enumerates stored plugins, retargets the editor, and closes', async () => {
    const shim = await connectedPlugin();
    shim.pluginIter.entries = [
        { pluginHash: [1, 2, 3, 4, 5, 6, 7, 8], pluginName: 'MyPlugin', pluginType: 0 },
        { pluginHash: [9, 9, 9, 9, 9, 9, 9, 9], pluginName: 'Vintage Delay', pluginType: 0 },
    ];
    shim.byId['plugin-list-btn'].dispatch('click');
    await shim.tick();
    const pane = shim.byId['plugin-list'];
    assert.equal(pane.style.display, '', 'pane visible after open');
    const entries = pane.querySelectorAll('.pl-entry');
    assert.equal(entries.length, 2, 'both stored plugins listed');
    assert.match(entries[0].textContent, /MyPlugin/);
    assert.equal(entries[0].querySelector('.pl-badge')?.textContent, 'DAW', 'DAW-current plugin tagged DAW');
    assert.ok(!entries[1].querySelector('.pl-badge'), 'other plugin not badged');
    assert.match(entries[1].textContent, /0909090909090909/, 'hash shown');
    assert.equal(entries[0].querySelector('.pl-num').textContent, '1', 'first plugin numbered 1');
    assert.equal(entries[1].querySelector('.pl-num').textContent, '2', 'second plugin numbered 2');
    assert.match(entries[0].querySelector('.pl-hash').className, /pl-hash-indented/, 'plugin hash indented');

    // Selecting a different plugin retargets all reads at its hash.
    const before = shim.calls.length;
    entries[1].dispatch('click');
    await shim.tick();
    const target = [9, 9, 9, 9, 9, 9, 9, 9];
    const sameHash = (h) => JSON.stringify(h) === JSON.stringify(target);
    const gets = shim.calls.slice(before).filter((c) => c[0] === 'pluginGetKnobConfig');
    assert.equal(gets.length, 64, 'all 64 knob configs re-read');
    assert.ok(gets.every((c) => sameHash(c[1])), 're-read against the selected hash');
    assert.equal(shim.byId['plugin-name'].textContent, 'Vintage Delay', 'pane name follows selection');
    assert.match(pane.querySelectorAll('.pl-entry')[1].className, /selected/, 'selection highlighted');

    // Close hides the pane again.
    pane.querySelector('.pl-close').dispatch('click');
    await shim.tick();
    assert.equal(pane.style.display, 'none', 'pane hidden after close');
});

test('selecting a non-DAW plugin shows only the selection rectangle, not a second badge', async () => {
    const shim = await connectedPlugin();
    shim.pluginIter.entries = [
        { pluginHash: [1, 2, 3, 4, 5, 6, 7, 8], pluginName: 'MyPlugin', pluginType: 0 },
        { pluginHash: [9, 9, 9, 9, 9, 9, 9, 9], pluginName: 'Vintage Delay', pluginType: 0 },
    ];
    shim.byId['plugin-list-btn'].dispatch('click');
    await shim.tick();
    const pane = shim.byId['plugin-list'];
    pane.querySelectorAll('.pl-entry')[1].dispatch('click'); // select the non-DAW plugin
    await shim.tick();

    const entries = pane.querySelectorAll('.pl-entry');
    assert.match(entries[1].className, /selected/, 'selected entry highlighted');
    assert.ok(!entries[1].querySelector('.pl-badge'), 'selected non-DAW plugin carries no badge');
    assert.equal(entries[0].querySelector('.pl-badge')?.textContent, 'DAW', 'DAW plugin keeps its DAW tag');
    assert.equal(pane.querySelectorAll('.pl-badge').length, 1, 'exactly one badge in the list');
});

test('selecting a different plugin clears the previous plugin\'s control selection', async () => {
    const shim = await connectedPlugin();
    shim.pluginIter.entries = [
        { pluginHash: [1, 2, 3, 4, 5, 6, 7, 8], pluginName: 'MyPlugin', pluginType: 0 },
        { pluginHash: [9, 9, 9, 9, 9, 9, 9, 9], pluginName: 'Vintage Delay', pluginType: 0 },
    ];
    dev(shim).querySelector('#encoder_2 .knob').dispatch('click'); // select a control on the first plugin
    await shim.tick();
    assert.ok(dev(shim).querySelector('#encoder_2').classList.contains('selected'), 'control selected before switch');
    shim.byId['plugin-list-btn'].dispatch('click');
    await shim.tick();
    shim.byId['plugin-list'].querySelectorAll('.pl-entry')[1].dispatch('click'); // switch plugin
    await shim.tick();
    assert.ok(!dev(shim).querySelector('#encoder_2').classList.contains('selected'), 'stale selection rectangle removed');
    assert.equal(shim.state.selected, null, 'selection state cleared');
    assert.equal(shim.byId['config-panel'].style.display, 'none', 'stale config panel hidden');
});

test('removing a plugin from the list pane deletes it from the device store', async () => {
    const shim = await connectedPlugin();
    shim.pluginIter.entries = [
        { pluginHash: [1, 2, 3, 4, 5, 6, 7, 8], pluginName: 'MyPlugin', pluginType: 0 },
        { pluginHash: [9, 9, 9, 9, 9, 9, 9, 9], pluginName: 'Vintage Delay', pluginType: 0 },
    ];
    shim.byId['plugin-list-btn'].dispatch('click');
    await shim.tick();
    const pane = shim.byId['plugin-list'];
    const entries = pane.querySelectorAll('.pl-entry');
    assert.equal(entries.length, 2, 'both stored plugins listed');
    assert.equal(pane.querySelectorAll('.pl-remove').length, 2, 'each plugin entry has a remove button');

    // Editor is on the first plugin: removing the second only re-lists.
    const before = shim.calls.length;
    entries[1].querySelector('.pl-remove').dispatch('click');
    await shim.tick();
    const clear = shim.calls.slice(before).find((c) => c[0] === 'pluginClearPlugin');
    assert.deepEqual(clear[1], [9, 9, 9, 9, 9, 9, 9, 9], 'removed plugin cleared from the device');
    assert.deepEqual(shim.pluginIter.entries.map((e) => e.pluginName), ['MyPlugin'], 'store no longer lists the plugin');
    assert.equal(pane.querySelectorAll('.pl-entry').length, 1, 'list re-enumerated after removal');
    assert.deepEqual(shim.state.plugin.hash, [1, 2, 3, 4, 5, 6, 7, 8], 'editor target unchanged (not the removed one)');
});

test('removing the plugin the editor targets retargets the editor at the first remaining', async () => {
    const shim = await connectedPlugin();
    shim.pluginIter.entries = [
        { pluginHash: [1, 2, 3, 4, 5, 6, 7, 8], pluginName: 'MyPlugin', pluginType: 0 },
        { pluginHash: [9, 9, 9, 9, 9, 9, 9, 9], pluginName: 'Vintage Delay', pluginType: 0 },
    ];
    shim.byId['plugin-list-btn'].dispatch('click');
    await shim.tick();
    shim.byId['plugin-list'].querySelectorAll('.pl-entry')[1].dispatch('click'); // select Vintage Delay
    await shim.tick();
    shim.byId['plugin-list'].querySelectorAll('.pl-entry')[0].querySelector('.pl-remove').dispatch('click'); // remove MyPlugin
    await shim.tick();
    assert.deepEqual(shim.calls.find((c) => c[0] === 'pluginClearPlugin')[1], [1, 2, 3, 4, 5, 6, 7, 8], 'targeted plugin cleared from the device');
    assert.deepEqual(shim.state.plugin.hash, [9, 9, 9, 9, 9, 9, 9, 9], 'editor retargeted at the remaining plugin');
    assert.equal(shim.byId['plugin-name'].textContent, 'Vintage Delay', 'pane name follows the retarget');
});

test('MIDI tab list pane enumerates the device setups and retargets the editor', async () => {
    const shim = await connectedMidi();
    shim.pluginIter.entries = [
        { pluginHash: [1, 2, 3, 4, 5, 6, 7, 8], pluginName: 'MyPlugin', pluginType: 0 },
    ];
    shim.byId['midi-setups-btn'].dispatch('click');
    await shim.tick();
    const pane = shim.byId['plugin-list'];
    assert.match(pane.querySelector('.pl-header').textContent, /MIDI SETUPS \(32\)/, 'header says MIDI setups');
    const entries = pane.querySelectorAll('.pl-entry');
    assert.equal(entries.length, 32, 'all 32 setup slots listed');
    assert.match(entries[0].textContent, /My Setup/);
    assert.ok(/current/.test(entries[0].textContent), 'current setup badged');
    assert.ok(!/current/.test(entries[3].textContent), 'other setup not badged');
    assert.equal(entries[0].querySelector('.pl-num'), null, 'MIDI setups are not numbered');
    assert.ok(!/pl-hash-indented/.test(entries[0].querySelector('.pl-hash').className), 'MIDI slot number not indented');
    assert.equal(pane.querySelectorAll('.pl-remove').length, 0, 'MIDI setups are not removable (fixed 32 slots)');

    // Selecting another setup retargets the editor at its configs.
    const before = shim.calls.length;
    entries[3].dispatch('click');
    await shim.tick();
    assert.equal(shim.state.midi.setupIndex, 3, 'editor targets the selected setup');
    const gets = shim.calls.slice(before).filter((c) => c[0] === 'midiGetKnobConfig');
    assert.equal(gets.length, 32, 'all 32 knob configs re-read');
    assert.ok(gets.every((c) => c[1] === 3), 're-read against the selected setup');
    assert.match(pane.querySelectorAll('.pl-entry')[3].className, /selected/, 'selection highlighted');

    // Switching to the PLUGIN tab re-lists plugins in the same pane.
    shim.byId['tab-plugin'].dispatch('click');
    await shim.tick();
    await shim.tick();
    assert.match(pane.querySelector('.pl-header').textContent, /PLUGINS \(1\)/, 'pane follows the tab');
    assert.equal(pane.querySelectorAll('.pl-entry').length, 1, 'plugin list restored');
});

test('renaming the current setup updates the name and the setups list', async () => {
    const shim = await connectedMidi();
    shim.byId['midi-setups-btn'].dispatch('click'); // open the list first
    await shim.tick();
    shim.byId['midi-setup-rename'].dispatch('click'); // shim dialog answers 'NewName'
    await shim.tick();
    assert.equal(shim.state.midi.setupName, 'NewName', 'state name updated');
    assert.equal(shim.byId['midi-setup-name'].textContent, 'NewName', 'panel name updated');
    assert.equal(shim.state.midiSetups[0].setupName, 'NewName', 'list data updated');
    assert.match(shim.byId['plugin-list'].querySelector('.pl-entry .pl-name').textContent, /NewName/, 'list entry updated');
});

test('selecting a setup from the list switches the device to it', async () => {
    const shim = await connectedMidi();
    shim.byId['midi-setups-btn'].dispatch('click');
    await shim.tick();
    shim.byId['plugin-list'].querySelectorAll('.pl-entry')[2].dispatch('click');
    await shim.tick();
    const c = shim.calls.find((x) => x[0] === 'midiSetSetup');
    assert.ok(c, 'midiSetSetup sent to the device');
    assert.equal(c[1], 2, 'device told to show setup 3');
});

test('saving the current setup writes a version 1 MIDI profile', async () => {
    const shim = await connectedMidi();
    shim.byId['midi-profile-save'].dispatch('click');
    await shim.tick();
    const save = shim.calls.find((x) => x[0] === 'saveProfile');
    assert.ok(save, 'saveProfile called');
    assert.match(save[1], /^My Setup\.json$/, 'file named after the setup');
    const profile = JSON.parse(save[2]);
    assert.equal(profile.version, 1);
    assert.equal(profile.type, 'MIDI');
    assert.equal(profile.setupIndex, 0);
    assert.equal(profile.name, 'My Setup');
    assert.equal(profile.knobs.length, 1, 'configured knob 0 included');
    assert.equal(profile.knobs[0].controlIndex, 0);
    assert.deepEqual(profile.buttons, [], 'no configured buttons');
});

test('loading a MIDI profile overwrites the current setup', async () => {
    const shim = await connectedMidi();
    shim.profiles.push({ filePath: 's.json', text: JSON.stringify({
        version: 1, type: 'MIDI', name: 'Loaded', setupIndex: 5,
        knobs: [{ controlIndex: 3, controlMode: 0, controlChannel: 1, controlParam: 7, nrpnAddress: 1, minValue: 0, maxValue: 100, controlName: 'Vol', colorScheme: 2, hapticMode: 0, hapticIndent1: 0, hapticIndent2: 0, hapticSteps: 0, stepNames: ['a', 'b'] }],
        buttons: [],
    }) });
    shim.byId['midi-profile-load'].dispatch('click');
    await shim.tick();
    assert.ok(shim.calls.some((c) => c[0] === 'midiSetSetupName' && c[1] === 0 && c[2] === 'Loaded'), 'renamed to the profile name');
    assert.ok(shim.calls.some((c) => c[0] === 'midiSetKnobConfig' && c[1] === 0 && c[2] === 3), 'profile knob 3 written to the current setup');
    assert.ok(shim.calls.some((c) => c[0] === 'midiClearKnobConfig' && c[1] === 0 && c[2] === 0), 'uncovered configured knob 0 cleared');
    const set = shim.calls.find((c) => c[0] === 'midiSetKnobConfig' && c[2] === 3);
    assert.equal(set[3].stepNames.length, 16, 'step names padded to 16');
});

test('saving does not snap the edit target back to the DAW current plugin', async () => {
    const shim = await connectedPlugin();
    shim.pluginIter.entries = [
        { pluginHash: [1, 2, 3, 4, 5, 6, 7, 8], pluginName: 'MyPlugin', pluginType: 0 },
        { pluginHash: [9, 9, 9, 9, 9, 9, 9, 9], pluginName: 'Vintage Delay', pluginType: 0 },
    ];
    shim.byId['plugin-list-btn'].dispatch('click');
    await shim.tick();
    shim.byId['plugin-list'].querySelectorAll('.pl-entry')[1].dispatch('click'); // select Vintage Delay
    await shim.tick();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click'); // select a control
    await shim.tick();
    const before = shim.calls.length;
    shim.byId['config-panel'].querySelector('[data-field="Name"]').dispatch('change');
    await shim.tick();
    await shim.tick();
    const target = [9, 9, 9, 9, 9, 9, 9, 9];
    const sameHash = (h) => JSON.stringify(h) === JSON.stringify(target);
    assert.ok(shim.calls.slice(before).find((c) => c[0] === 'pluginSetKnobConfig' && sameHash(c[1])), 'save wrote the selected hash');
    assert.ok(shim.calls.slice(before).every((c) => c[0] !== 'pluginGetKnobConfig' || sameHash(c[1])), 'post-save re-read stays on the selected hash (no snap-back)');
    assert.equal(shim.byId['plugin-name'].textContent, 'Vintage Delay', 'selection survives the save');
});

test('saving with no plugin selected fails cleanly instead of throwing in the protocol', async () => {
    const shim = await connectedMidi();
    shim.pluginCurrent.result = { unconfigured: true }; // DAW closed: no current plugin
    await shim.fire.mode({ mode: 'PLUGIN' });
    await shim.tick();
    dev(shim).querySelector('#encoder_0 .knob').dispatch('click');
    await shim.tick();
    const before = shim.calls.length;
    shim.byId['config-panel'].querySelector('[data-field="Name"]').dispatch('change');
    await shim.tick();
    assert.ok(!shim.calls.slice(before).find((c) => c[0] === 'pluginSetKnobConfig'), 'no device write');
    assert.match(shim.byId['toasts'].textContent, /No plugin selected/);
});

test('device mock display shows the DAW current plugin, not the selection', async () => {
    const shim = await connectedPlugin();
    shim.pluginIter.entries = [
        { pluginHash: [1, 2, 3, 4, 5, 6, 7, 8], pluginName: 'MyPlugin', pluginType: 0 },
        { pluginHash: [9, 9, 9, 9, 9, 9, 9, 9], pluginName: 'Vintage Delay', pluginType: 0 },
    ];
    assert.equal(screen(shim, '#display_main .upper-text').textContent, 'MyPlugin', 'DAW current shown before selection');
    shim.byId['plugin-list-btn'].dispatch('click');
    await shim.tick();
    shim.byId['plugin-list'].querySelectorAll('.pl-entry')[1].dispatch('click');
    await shim.tick();
    assert.equal(screen(shim, '#display_main .upper-text').textContent, 'MyPlugin', 'display stays on the DAW plugin');
    assert.equal(shim.byId['plugin-name'].textContent, 'Vintage Delay', 'editor targets the selection');
    assert.match(shim.byId['plugin-hint'].textContent, /Device shows “MyPlugin”/);
});
