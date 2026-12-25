// Generates build/icon.ico (multi-size, PNG-compressed entries, valid for
// Windows Vista+) from build/icon-1024.png.
//
// Run with:
//   env -u ELECTRON_RUN_AS_NODE npx electron tools/icon/make-ico.cjs
//
// (Electron is used only for its nativeImage resizing; the ICO container is
// written by hand: ICONDIR + one 16-byte ICONDIRENTRY per size + PNG blobs.)

const { app, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');

const SIZES = [16, 24, 32, 48, 64, 128, 256];

app.whenReady().then(() => {
  const root = path.join(__dirname, '..', '..');
  const src = path.join(root, 'build', 'icon-1024.png');
  const out = path.join(root, 'build', 'icon.ico');

  const base = nativeImage.createFromPath(src);
  if (base.isEmpty()) {
    console.error('failed to load', src);
    app.exit(1);
    return;
  }

  const blobs = SIZES.map((size) => ({
    size,
    png: base.resize({ width: size, height: size, quality: 'best' }).toPNG(),
  }));

  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = icon
  header.writeUInt16LE(blobs.length, 4);

  const dir = Buffer.alloc(blobs.length * 16);
  let offset = header.length + dir.length;
  blobs.forEach((b, i) => {
    const o = i * 16;
    dir.writeUInt8(b.size >= 256 ? 0 : b.size, o); // width (0 encodes 256)
    dir.writeUInt8(b.size >= 256 ? 0 : b.size, o + 1); // height
    dir.writeUInt8(0, o + 2); // palette color count
    dir.writeUInt8(0, o + 3); // reserved
    dir.writeUInt16LE(1, o + 4); // planes
    dir.writeUInt16LE(32, o + 6); // bits per pixel
    dir.writeUInt32LE(b.png.length, o + 8); // payload size
    dir.writeUInt32LE(offset, o + 12); // payload offset
    offset += b.png.length;
  });

  fs.writeFileSync(out, Buffer.concat([header, dir, ...blobs.map((b) => b.png)]));
  console.log('wrote', out, fs.statSync(out).size, 'bytes,', blobs.length, 'sizes');
  app.exit(0);
});