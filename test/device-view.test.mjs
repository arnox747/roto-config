// Device view: structure (Task 1), rendering (Task 2), selection (Task 3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShim } from './dom-shim.mjs';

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
