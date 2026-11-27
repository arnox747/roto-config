// Renders tools/icon/icon.html in a transparent frameless window and
// writes the PNG to build/icon-1024.png. Run: npm run icon
//
// The capture may come out larger than 1024 on Retina displays
// (devicePixelRatio > 1); scale down with sips before building the .icns:
//   sips -z 1024 1024 build/icon-raw.png --out build/icon-1024.png

const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

app.whenReady().then(async () => {
    const win = new BrowserWindow({
        width: 1024, height: 1024,
        useContentSize: true,
        show: false,
        frame: false,
        transparent: true,
        backgroundColor: '#00000000',
        webPreferences: { contextIsolation: true },
    });
    win.webContents.on('console-message', (_e, level, msg) => process.stderr.write('[console] ' + msg + '\n'));
    await win.loadFile(path.join(__dirname, 'icon.html'));
    await new Promise((r) => setTimeout(r, 300)); // let the canvas draw settle
    const img = await win.webContents.capturePage();
    const dir = path.join(__dirname, '..', '..', 'build');
    fs.mkdirSync(dir, { recursive: true });
    const out = path.join(dir, 'icon-raw.png');
    fs.writeFileSync(out, img.toPNG());
    const size = img.getSize();
    console.log(`wrote ${out} (${size.width}x${size.height})`);
    app.quit();
}).catch((error) => {
    console.error(error);
    app.quit(1);
});
app.on('window-all-closed', () => app.quit());
