// End-to-end smoke test: drives a real note window with real input events.
// Usage: npm run smoke   (opens a note on screen for a few seconds)
const os = require('os');
const path = require('path');
const fs = require('fs');

const dir = process.env.SMOKE_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'triage-stickies-smoke-'));
const shots = process.env.SMOKE_SHOTS || dir;
process.env.POSTIT_DATA_DIR = dir;

const seed = {
  notes: [{
    id: 'seed',
    title: 'Launch checklist',
    html: '<h1>Launch checklist</h1><p>Ship the <b>v2 widget</b> — spec in <a href="https://example.com">Notion</a>.</p>'
      + ['Freeze the build', 'Write release notes', 'Test on Ubuntu']
        .map((t, i) => `<div class="li" data-kind="task" data-checked="${i === 0}"><span class="grip" contenteditable="false"></span><span class="mark" contenteditable="false"></span><span class="txt">${t}</span></div>`).join('')
      + '<div class="li" data-kind="bullet"><span class="grip" contenteditable="false"></span><span class="mark" contenteditable="false"></span><span class="txt">Tag the repo</span></div>',
    priority: 'medium', font: 'grotesk', size: 'm', onTop: false, allSpaces: false, open: true,
    bounds: { x: 120, y: 120, width: 350, height: 560 }, created: Date.now(), updated: Date.now(),
  }],
};
fs.writeFileSync(path.join(dir, 'notes.json'), JSON.stringify(seed));

const { app, clipboard, dialog } = require('electron');
// CI runners have no GPU; software rendering keeps capturePage working under Xvfb.
if (process.env.CI) app.disableHardwareAcceleration();
const main = require('../src/main.js');

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail && !ok ? `  — ${detail}` : ''}`);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

app.once('browser-window-created', (_e, win) => {
  const wc = win.webContents;
  const js = code => wc.executeJavaScript(code);
  const key = async (keyCode, modifiers = []) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    if (keyCode === 'Enter') wc.sendInputEvent({ type: 'char', keyCode: '\r', modifiers });
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    await sleep(60);
  };
  const type = async text => {
    for (const ch of text) {
      wc.insertText(ch);
      await sleep(15);
    }
    await sleep(60);
  };
  const shot = async name => {
    try {
      const img = await wc.capturePage();
      fs.writeFileSync(path.join(shots, `${name}.png`), img.toPNG());
    } catch (err) {
      console.log(`(screenshot ${name} skipped: ${err.message})`);
    }
  };
  const blocks = () => js(`[...document.getElementById('body').children].map(b => b.classList.contains('li') ? b.dataset.kind + (b.dataset.kind === 'task' ? '[' + b.dataset.checked + ']' : '') + ':' + b.textContent.replace(/\\u200B/g,'') : b.tagName.toLowerCase() + ':' + b.textContent.replace(/\\u200B/g,''))`);
  const stored = () => JSON.parse(fs.readFileSync(path.join(dir, 'notes.json'), 'utf8')).notes;

  wc.once('did-finish-load', async () => {
    try {
      await sleep(700);
      await shot('1-loaded');
      check('note loads seeded content', (await blocks()).length === 6);

      // Caret to end of the last row, then Enter twice: new bullet, then leave the list.
      await js(`(() => { const t = [...document.querySelectorAll('.txt')].pop(); const r = document.createRange(); r.selectNodeContents(t); r.collapse(false); document.getElementById('body').focus(); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
      await key('Enter');
      let b = await blocks();
      check('Enter in a list row continues the list', b[b.length - 1] === 'bullet:', b.slice(-2).join(' | '));
      await key('Enter');
      b = await blocks();
      check('Enter on an empty row exits the list', b[b.length - 1] === 'p:', b.slice(-2).join(' | '));

      await type('## Subheader');
      b = await blocks();
      check('"## " makes a subheading', b[b.length - 1] === 'h2:Subheader', b[b.length - 1]);

      await key('Enter');
      await type('[] buy milk');
      b = await blocks();
      check('"[] " makes a checkbox', b[b.length - 1] === 'task[false]:buy milk', b[b.length - 1]);

      await key('Enter');
      await key('Enter');
      await type('1. first');
      await key('Enter');
      await type('second');
      b = await blocks();
      check('"1. " makes a numbered list that continues', b.slice(-2).join('|') === 'num:first|num:second', b.slice(-2).join(' | '));
      const nums = await js(`[...document.querySelectorAll('.li[data-kind="num"] .mark')].map(m => m.dataset.n + '.')`);
      check('numbered rows count 1, 2', JSON.stringify(nums) === JSON.stringify(['1.', '2.']), JSON.stringify(nums));

      await key('Enter');
      await key('Enter');
      await type('make **this** bold and `x()` code ');
      const inline = await js(`(() => { const p = document.getElementById('body').lastElementChild; return [p.querySelector('b')?.textContent, p.querySelector('code')?.textContent]; })()`);
      check('**bold** and `code` convert inline', inline[0] === 'this' && inline[1] === 'x()', JSON.stringify(inline));

      // Click the checkbox of "Write release notes".
      const box = await js(`(() => { const r = document.querySelectorAll('.li[data-kind="task"] .mark')[1].getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
      wc.sendInputEvent({ type: 'mouseDown', x: box.x, y: box.y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: box.x, y: box.y, button: 'left', clickCount: 1 });
      await sleep(100);
      b = await blocks();
      check('clicking a checkbox ticks it', b.includes('task[true]:Write release notes'), b.join(' | '));

      // Drag "Test on Ubuntu" above "Freeze the build" by its grip.
      const drag = await js(`(() => { const g = document.querySelectorAll('.li[data-kind="task"] .grip')[2].getBoundingClientRect(); const t = document.querySelectorAll('.li[data-kind="task"]')[0].getBoundingClientRect(); return { x: Math.round(g.x + 4), y: Math.round(g.y + 7), ty: Math.round(t.top + 3) }; })()`);
      wc.sendInputEvent({ type: 'mouseMove', x: drag.x, y: drag.y });
      wc.sendInputEvent({ type: 'mouseDown', x: drag.x, y: drag.y, button: 'left', clickCount: 1 });
      for (let y = drag.y; y >= drag.ty; y -= 6) {
        wc.sendInputEvent({ type: 'mouseMove', x: drag.x, y, button: 'left', modifiers: ['leftButtonDown'] });
        await sleep(16);
      }
      wc.sendInputEvent({ type: 'mouseUp', x: drag.x, y: drag.ty, button: 'left', clickCount: 1 });
      await sleep(150);
      b = await blocks();
      const order = b.filter(x => x.startsWith('task')).slice(0, 3).map(x => x.split(':')[1]);
      check('dragging a grip reorders rows', order[0] === 'Test on Ubuntu', order.join(' | '));

      // Paste a URL, then a markdown block.
      await js(`(() => { const p = document.getElementById('body').lastElementChild; const r = document.createRange(); r.selectNodeContents(p); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
      await clipboard.writeText('https://example.org/docs');
      wc.paste();
      await sleep(120);
      const link = await js(`document.getElementById('body').lastElementChild.querySelector('a')?.getAttribute('href')`);
      check('pasting a URL makes a link', link === 'https://example.org/docs', String(link));

      await key('Enter');
      await clipboard.writeText('### Pasted\n- [ ] alpha\n- [x] beta\n- gamma');
      wc.paste();
      await sleep(120);
      b = await blocks();
      check('pasting markdown builds blocks', b.slice(-4).join('|') === 'h3:Pasted|task[false]:alpha|task[true]:beta|bullet:gamma', b.slice(-4).join(' | '));

      // Menu actions arrive from the native menu as IPC messages.
      wc.send('menu:action', { act: 'priority', val: 'high' });
      await sleep(350);
      check('priority High turns the note red', await js(`getComputedStyle(document.getElementById('note')).backgroundColor`) === 'rgb(255, 107, 107)');
      await shot('2-high');
      wc.send('menu:action', { act: 'priority', val: 'low' });
      await sleep(350);
      check('priority Low turns the note green', await js(`getComputedStyle(document.getElementById('note')).backgroundColor`) === 'rgb(140, 233, 154)');
      wc.send('menu:action', { act: 'font', val: 'mono' });
      await sleep(100);
      check('font switches', (await js(`getComputedStyle(document.getElementById('body')).fontFamily`)).includes('JetBrains Mono'));
      await shot('3-low-mono');
      wc.send('menu:action', { act: 'font', val: 'grotesk' });
      wc.send('menu:action', { act: 'priority', val: 'medium' });

      wc.send('menu:action', { act: 'copy-markdown' });
      await sleep(150);
      const md = await clipboard.readText();
      check('Copy as Markdown', md.startsWith('# Launch checklist') && md.includes('- [x] beta') && md.includes('**this**') && md.includes('1. first'), md);

      // Export: answer the save dialog with a file in the test folder.
      for (const fmt of ['txt', 'md', 'pdf']) {
        const out = path.join(shots, `export.${fmt}`);
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: out });
        wc.send('menu:action', { act: 'export', val: fmt });
        for (let i = 0; i < 40 && !fs.existsSync(out); i++) await sleep(100);
      }
      const txt = fs.existsSync(path.join(shots, 'export.txt')) ? fs.readFileSync(path.join(shots, 'export.txt'), 'utf8') : '';
      check('export .txt is plain text', txt.startsWith('LAUNCH CHECKLIST') && txt.includes('[x] beta') && txt.includes('• gamma') && !txt.includes('**'), txt);
      const mdFile = fs.existsSync(path.join(shots, 'export.md')) ? fs.readFileSync(path.join(shots, 'export.md'), 'utf8') : '';
      check('export .md is markdown', mdFile.startsWith('# Launch checklist') && mdFile.includes('- [x] beta') && mdFile.includes('**this**'), mdFile);
      const pdf = fs.existsSync(path.join(shots, 'export.pdf')) ? fs.readFileSync(path.join(shots, 'export.pdf')) : Buffer.alloc(0);
      check('export .pdf is a PDF', pdf.slice(0, 5).toString() === '%PDF-' && pdf.length > 5000, `${pdf.length} bytes`);

      const menu = main.noteContextMenu(win, {});
      const labels = menu.items.map(i => i.label || i.role || i.type);
      check('context menu has priority, text, style, list, font', ['Priority', 'Export', 'Text', 'Style', 'List', 'Font', 'Close Note'].every(l => labels.includes(l)), labels.join(', '));

      if (process.platform !== 'darwin') {
        // Frameless Linux windows have no menu bar, so Ctrl+N / Ctrl+W are handled in the note.
        const { BrowserWindow } = require('electron');
        const before = BrowserWindow.getAllWindows().length;
        await key('N', ['control']);
        await sleep(1500);
        const opened = BrowserWindow.getAllWindows().filter(w => w.noteId && w.noteId !== 'seed');
        check('Ctrl+N opens a new note (Linux)', BrowserWindow.getAllWindows().length === before + 1 && opened.length === 1);
        if (opened.length) {
          await new Promise(r => (opened[0].webContents.isLoading() ? opened[0].webContents.once('did-finish-load', r) : r()));
          await sleep(300);
          opened[0].webContents.sendInputEvent({ type: 'keyDown', keyCode: 'W', modifiers: ['control'] });
          await sleep(800);
          check('Ctrl+W closes a note (Linux)', opened[0].isDestroyed());
        }
        check('Linux window is opaque (no offset shadow)', await js(`document.body.classList.contains('opaque')`));
        win.focus();
      }

      await sleep(900);
      let n = stored().find(x => x.id === 'seed');
      check('autosaves to notes.json', n.html.includes('buy milk') && n.title === 'Launch checklist' && n.priority === 'medium');
      await shot('4-final');

      win.close();
      await sleep(800);
      n = stored().find(x => x.id === 'seed');
      check('closing hides the note but keeps it', n && n.open === false && n.html.includes('beta'));

      const lib = main.libraryItems().map(i => i.label);
      check('closed note is listed for recall', lib.some(l => l && l.includes('Launch checklist')), lib.join(', '));

      const reopened = main.openNote(main.findNote('seed'));
      await new Promise(r => reopened.webContents.once('did-finish-load', r));
      await sleep(500);
      const again = await reopened.webContents.executeJavaScript(`document.getElementById('body').textContent`);
      check('recalled note restores its content', again.includes('buy milk') && again.includes('gamma'));
    } catch (err) {
      check('smoke run finished without errors', false, err.stack);
    }
    const failed = results.filter(r => !r.ok).length;
    console.log(`\n${results.length - failed}/${results.length} passed. Data: ${dir}  Screenshots: ${shots}`);
    app.exit(failed ? 1 : 0);
  });
});
