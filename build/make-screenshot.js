// Captures three real note windows (high / medium / low) and composes build/screenshot.jpg.
// Run with: npx electron build/make-screenshot.js   (windows flash on screen briefly)
const os = require('os');
const fs = require('fs');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'triage-shot-'));
process.env.POSTIT_DATA_DIR = dir;

const row = (kind, text, checked) => `<div class="li" data-kind="${kind}"${kind === 'task' ? ` data-checked="${checked}"` : ''}><span class="grip" contenteditable="false"></span><span class="mark" contenteditable="false"></span><span class="txt">${text}</span></div>`;
const now = Date.now();
const note = (id, priority, html, x, y, h) => ({
  id, priority, html, title: '', font: 'grotesk', size: 'm', onTop: false, allSpaces: false, open: true,
  bounds: { x, y, width: 350, height: h }, created: now, updated: now,
});
fs.writeFileSync(path.join(dir, 'notes.json'), JSON.stringify({
  notes: [
    note('high', 'high', `<h1>Today</h1><p>Invoice due <b>Friday</b> — details in <a href="https://example.com">the portal</a>.</p>${row('task', 'Send the invoice', true)}${row('task', 'Call the venue', false)}${row('task', 'Book the piano tuner', false)}`, 40, 60, 330),
    note('medium', 'medium', `<h1>This week</h1><h3>Studio</h3>${row('num', 'Mix the quartet session')}${row('num', 'Export stems for Sam')}<h3>Errands</h3>${row('bullet', 'New XLR cables')}${row('bullet', 'Return the rental mic')}`, 420, 60, 360),
    note('low', 'low', `<h1>Someday</h1><p>Ideas worth keeping around.</p>${row('task', 'Learn the <code>Tab</code> shortcuts', false)}${row('task', 'Reorganise the sample library', false)}<blockquote>Small steps, every day.</blockquote>`, 800, 60, 330),
  ],
}));

const { app, BrowserWindow } = require('electron');
require('../src/main.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const wins = [];
app.on('browser-window-created', (_e, win) => wins.push(win));

app.whenReady().then(async () => {
  while (wins.length < 3 || wins.some(w => w.webContents.isLoading() || !w.noteId)) await sleep(100);
  await sleep(900);
  const shots = {};
  for (const w of wins) {
    await w.webContents.executeJavaScript('document.activeElement.blur(); getSelection().removeAllRanges()');
    await sleep(100);
    shots[w.noteId] = (await w.webContents.capturePage()).toDataURL();
  }

  const html = `<!doctype html><html><body style="margin:0;width:1600px;height:780px;overflow:hidden;
    background:
      linear-gradient(rgba(20,20,20,.055) 1px, transparent 1px) 0 0 / 40px 40px,
      linear-gradient(90deg, rgba(20,20,20,.055) 1px, transparent 1px) 0 0 / 40px 40px,
      radial-gradient(1100px 700px at 50% 30%, #f3efe7 0%, transparent 70%), #ddd9d1;">
    <img src="${shots.medium}" style="position:absolute;left:625px;top:185px;width:350px">
    <img src="${shots.high}" style="position:absolute;left:215px;top:265px;width:350px">
    <img src="${shots.low}" style="position:absolute;left:1035px;top:265px;width:350px">
  </body></html>`;
  const stage = new BrowserWindow({ width: 1600, height: 780, show: false, useContentSize: true, webPreferences: { offscreen: true } });
  await stage.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  await sleep(400);
  const img = await stage.webContents.capturePage();
  const out = path.join(__dirname, 'screenshot.jpg');
  fs.writeFileSync(out, img.resize({ width: 1600, height: 780 }).toJPEG(88));
  console.log(`wrote ${out}`);
  app.exit(0);
});
