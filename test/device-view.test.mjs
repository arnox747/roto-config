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
