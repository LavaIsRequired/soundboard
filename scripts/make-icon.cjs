// Renders build/icon.svg to icon.png and a multi-size icon.ico. Run with: npm run icon
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), path = require('node:path');
const dir = path.join(__dirname, '..', 'build'), sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
app.setPath('userData', path.join(app.getPath('temp'), 'soundboard-icon'));
app.whenReady().then(async () => {
  const svg = fs.readFileSync(path.join(dir, 'icon.svg')).toString('base64');
  const win = new BrowserWindow({ show: false });
  await win.loadURL('about:blank');
  const pngs = await win.webContents.executeJavaScript(`(async () => {
    const img = new Image(); img.src = 'data:image/svg+xml;base64,${svg}'; await img.decode();
    return ${JSON.stringify([...sizes, 512])}.map((s) => { const c = document.createElement('canvas'); c.width = c.height = s; const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, s, s); return c.toDataURL('image/png').split(',')[1]; });
  })()`).then((l) => l.map((x) => Buffer.from(x, 'base64')));
  fs.writeFileSync(path.join(dir, 'icon.png'), pngs.pop());
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let at = head.length;
  sizes.forEach((s, i) => { const o = 6 + i * 16; head[o] = head[o + 1] = s % 256; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(pngs[i].length, o + 8); head.writeUInt32LE(at, o + 12); at += pngs[i].length; });
  fs.writeFileSync(path.join(dir, 'icon.ico'), Buffer.concat([head, ...pngs]));
  const W = 420, H = 220;
  const px = Buffer.from(await win.webContents.executeJavaScript(`(async () => {
    const img = new Image(); img.src = 'data:image/svg+xml;base64,${svg}'; await img.decode();
    const c = document.createElement('canvas'); c.width = ${W}; c.height = ${H}; const g = c.getContext('2d');
    g.fillStyle = '#14262c'; g.fillRect(0, 0, ${W}, ${H}); g.imageSmoothingQuality = 'high'; g.drawImage(img, 162, 34, 96, 96);
    g.textAlign = 'center'; g.fillStyle = '#e8f1ef'; g.font = '600 22px Bahnschrift, "Segoe UI"'; g.fillText('Soundboard', 210, 166);
    g.fillStyle = '#a6c0c1'; g.font = '14px "Segoe UI"'; g.fillText('Opening…', 210, 190);
    return btoa(Array.from(g.getImageData(0, 0, ${W}, ${H}).data, (x) => String.fromCharCode(x)).join(''));
  })()`), 'base64');
  const row = Math.ceil((W * 3) / 4) * 4, bmp = Buffer.alloc(54 + row * H);
  bmp.write('BM'); bmp.writeUInt32LE(bmp.length, 2); bmp.writeUInt32LE(54, 10); bmp.writeUInt32LE(40, 14); bmp.writeInt32LE(W, 18); bmp.writeInt32LE(H, 22); bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(24, 28); bmp.writeUInt32LE(row * H, 34);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4, o = 54 + (H - 1 - y) * row + x * 3; bmp[o] = px[i + 2]; bmp[o + 1] = px[i + 1]; bmp[o + 2] = px[i]; }
  fs.writeFileSync(path.join(dir, 'splash.bmp'), bmp);
  app.exit();
});
