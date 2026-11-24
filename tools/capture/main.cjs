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
        document.querySelector('#plugin-list-btn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
        true;
    `);
    await new Promise((r) => setTimeout(r, 300));
    await win.webContents.executeJavaScript(`
        const entries = document.querySelectorAll('#plugin-list .pl-entry');
        entries[entries.length - 1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document.querySelector('#tab-plugin').dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document.querySelector('#encoder_0 .knob').dispatchEvent(new MouseEvent('click', { bubbles: true }));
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
