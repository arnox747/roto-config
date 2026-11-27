const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

ipcMain.on('dbg-log', (_e, msg) => process.stderr.write('[renderer] ' + msg + '\n'));

app.whenReady().then(async () => {
    const win = new BrowserWindow({
        width: 1200, height: 800, show: false,
        webPreferences: {
            preload: path.join(__dirname, 'preload.cjs'),
            contextIsolation: true,
        },
    });
    win.webContents.on('console-message', (_e, level, msg) => process.stderr.write('[console] ' + msg + '\n'));
    await win.loadFile(path.join(__dirname, '..', '..', 'frontend', 'index.html'));
    await new Promise((r) => setTimeout(r, 2500)); // let connect + renders settle
    await win.webContents.executeJavaScript(`
        // Seed the template library (backend starts in PLUGIN mode, so the
        // live knob is a plugin one; the MIDI entries are synthetic). Stored
        // entries carry no control name and no step names — those stay
        // unique to each control.
        state.templates.knob[0] = (function () {
            const c = structuredClone(state.plugin.knob[0]);
            delete c.controlName; delete c.stepNames;
            return { scope: 'plugin', config: c };
        })();
        state.templates.knob[1] = { scope: 'midi', config: {
            type: 'MIDI', setupIndex: 0, controlIndex: 0, controlMode: 0, controlChannel: 1,
            controlParam: 7, nrpnAddress: 0, minValue: 0, maxValue: 127,
            colorScheme: 2, hapticMode: 1, hapticIndent1: 25, hapticIndent2: 128, hapticSteps: 8,
        } };
        state.templates.button[1] = { scope: 'midi', config: {
            type: 'MIDI', colorScheme: 3, hapticMode: 1,
            minValue: 0, maxValue: 1, ledOnColor: 1, ledOffColor: 70,
        } };
        document.querySelector('#encoder_0 .knob').dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document.querySelector('#templates .template-cell[data-kind="knob"][data-index="0"]')
            .dispatchEvent(new MouseEvent('click', { bubbles: true }));
        true;
    `);
    await new Promise((r) => setTimeout(r, 300));
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(__dirname, '..', '..', 'capture-out.png'), img.toPNG());
    // Dump the built SVG so we can see if nodes actually exist in the DOM.
    const info = await win.webContents.executeJavaScript(`
        (() => {
            const svg = document.querySelector('#device svg');
            const out = { hasSvg: !!svg };
        const ta = document.getElementById('tpl-actions');
        out.actionsVisible = !!(ta && ta.style.display !== 'none');
        out.actionsText = ta ? [...ta.querySelectorAll('button')].map((b) => b.textContent) : null;
        out.applyDisabled = ta ? ta.querySelector('#tpl-apply').disabled : null;
        const cp = document.getElementById('config-panel');
        out.configPanelVisible = !!(cp && cp.style.display !== 'none');
        out.configPanelButtons = cp ? [...cp.querySelectorAll('button')].map((b) => b.id) : null;
            if (svg) {
                out.children = [...svg.children].map((c) => c.tagName + (c.id ? '#' + c.id : '') + (c.getAttribute && c.getAttribute('class') ? '.' + c.getAttribute('class') : ''));
                out.svgOuterStart = svg.outerHTML.slice(0, 300);
                const dev = document.getElementById('device');
                out.deviceRect = (r => ({ w: r.width, h: r.height }))(dev.getBoundingClientRect());
                out.svgRect = (r => ({ w: r.width, h: r.height }))(svg.getBoundingClientRect());
                out.boundsFill = svg.querySelector('.device-bounds') && svg.querySelector('.device-bounds').getAttribute('fill');
                out.textCount = svg.querySelectorAll('text').length;
                const sw = svg.querySelector('#switch_0 text');
                out.switch0Text = sw && { text: sw.textContent, fill: sw.getAttribute('fill') };
            }
            return out;
        })()
    `);
    console.log('INFO', JSON.stringify(info, null, 2));
    app.quit();
});
app.on('window-all-closed', () => app.quit());
