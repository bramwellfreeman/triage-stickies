// Renders build/logo.svg to build/icon.png (1024x1024). Run with: npm run icon
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const svg = fs.readFileSync(path.join(__dirname, 'logo.svg'), 'utf8');
const html = `<!doctype html><html><body style="margin:0;background:transparent">
<img style="display:block;width:1024px;height:1024px" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}">
</body></html>`;

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1024, height: 1024, show: false, transparent: true, frame: false,
    useContentSize: true, webPreferences: { offscreen: true },
  });
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  await new Promise(r => setTimeout(r, 300));
  const image = await win.webContents.capturePage();
  const out = path.join(__dirname, 'icon.png');
  fs.writeFileSync(out, image.resize({ width: 1024, height: 1024 }).toPNG());
  console.log(`wrote ${out}`);
  app.quit();
});
