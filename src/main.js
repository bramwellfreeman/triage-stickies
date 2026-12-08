const {
  app, BrowserWindow, Menu, Tray, nativeImage, ipcMain, shell, dialog, clipboard, ClipboardItem, screen,
} = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const IS_MAC = process.platform === 'darwin';
// Transparent windows on Linux depend on the compositor, so Linux gets an opaque
// window and the note drops its offset shadow.
const TRANSPARENT = IS_MAC;
const SHADOW = TRANSPARENT ? 10 : 0;
const DEFAULT_SIZE = { width: 340 + SHADOW, height: 380 + SHADOW };
const PRIORITY_DOT = { high: '🔴', medium: '🟡', low: '🟢' };

const APP_NAME = 'Triage Stickies';
app.setName(APP_NAME);
if (process.env.POSTIT_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.POSTIT_DATA_DIR));
} else {
  app.setPath('userData', path.join(app.getPath('appData'), APP_NAME));
  // The app used to be called "Sticky": bring those notes over once, leaving the original as a backup.
  const oldFile = path.join(app.getPath('appData'), 'Sticky', 'notes.json');
  const newFile = path.join(app.getPath('userData'), 'notes.json');
  if (!fs.existsSync(newFile) && fs.existsSync(oldFile)) {
    fs.mkdirSync(path.dirname(newFile), { recursive: true });
    fs.copyFileSync(oldFile, newFile);
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}

/* ---------- storage ---------- */

const dataFile = () => path.join(app.getPath('userData'), 'notes.json');
let store = { notes: [] };
let writeTimer = null;

function loadStore() {
  const file = dataFile();
  if (!fs.existsSync(file)) return { notes: [] };
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data && Array.isArray(data.notes)) return data;
    throw new Error('unexpected shape');
  } catch (err) {
    // Keep the unreadable file instead of overwriting it on the next save.
    const backup = file.replace(/\.json$/, `.corrupt-${Date.now()}.json`);
    fs.renameSync(file, backup);
    console.error(`notes.json unreadable (${err.message}); moved to ${backup}`);
    return { notes: [] };
  }
}

function writeStore() {
  clearTimeout(writeTimer);
  writeTimer = null;
  const file = dataFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(store, null, 2));
  fs.renameSync(`${file}.tmp`, file);
  refreshTray();
}

function persist() {
  clearTimeout(writeTimer);
  writeTimer = setTimeout(writeStore, 300);
}

const findNote = id => store.notes.find(n => n.id === id);

function createNote(partial = {}) {
  const now = Date.now();
  const note = {
    id: crypto.randomUUID(),
    title: '',
    html: '<h1><br></h1>',
    priority: 'medium',
    font: 'grotesk',
    size: 'm',
    onTop: true,
    allSpaces: false,
    open: true,
    bounds: null,
    created: now,
    updated: now,
    ...partial,
  };
  store.notes.push(note);
  persist();
  return note;
}

/* ---------- windows ---------- */

const windows = new Map(); // note id -> BrowserWindow
let quitting = false;

function defaultBounds() {
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const step = 28 * (windows.size % 8);
  return {
    ...DEFAULT_SIZE,
    x: Math.round(area.x + area.width - DEFAULT_SIZE.width - 40 - step),
    y: Math.round(area.y + 40 + step),
  };
}

// Pull saved bounds back on screen if a monitor was unplugged since last run.
function visibleBounds(bounds) {
  const area = screen.getDisplayMatching(bounds).workArea;
  const width = Math.min(bounds.width, area.width);
  const height = Math.min(bounds.height, area.height);
  return {
    width,
    height,
    x: Math.min(Math.max(bounds.x, area.x), area.x + area.width - width),
    y: Math.min(Math.max(bounds.y, area.y), area.y + area.height - height),
  };
}

function openNote(note) {
  let win = windows.get(note.id);
  if (win) {
    win.show();
    win.focus();
    return win;
  }

  note.open = true;
  persist();

  win = new BrowserWindow({
    ...(note.bounds ? visibleBounds(note.bounds) : defaultBounds()),
    minWidth: 220 + SHADOW,
    minHeight: 180 + SHADOW,
    title: note.title || APP_NAME,
    frame: false,
    transparent: TRANSPARENT,
    resizable: !TRANSPARENT, // transparent windows resize via the in-note grip
    hasShadow: false,
    backgroundColor: TRANSPARENT ? '#00000000' : '#121212',
    alwaysOnTop: note.onTop,
    maximizable: false,
    fullscreenable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  win.noteId = note.id;
  windows.set(note.id, win);

  if (note.allSpaces) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'), {
    query: { platform: process.platform, shadow: String(SHADOW) },
  });
  win.once('ready-to-show', () => win.show());

  const rememberBounds = () => {
    const n = findNote(win.noteId);
    if (n && !win.isDestroyed()) {
      n.bounds = win.getBounds();
      persist();
    }
  };
  win.on('move', rememberBounds);
  win.on('resize', rememberBounds);

  win.on('close', () => {
    // Closing a note hides it but keeps it in the library. Quitting the app
    // leaves the open flag alone so the note comes back on next launch.
    const n = findNote(win.noteId);
    if (n && !quitting) {
      n.open = false;
      persist();
    }
  });
  win.on('closed', () => windows.delete(note.id));

  // Links never navigate the note; they go to the default browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    openExternal(url);
  });

  return win;
}

function newNote() {
  return openNote(createNote());
}

function openExternal(url) {
  if (/^(https?:|mailto:)/i.test(url)) shell.openExternal(url);
}

async function deleteNote(win) {
  const note = findNote(win.noteId);
  if (!note) return;
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    buttons: ['Delete', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    message: `Delete “${note.title || 'Untitled'}”?`,
    detail: 'This removes the note permanently. Closing a note keeps it.',
  });
  if (response !== 0) return;
  store.notes = store.notes.filter(n => n.id !== note.id);
  writeStore();
  win.destroy();
}

function showAllOpen() {
  const open = store.notes.filter(n => n.open);
  if (!open.length) return newNote();
  open.forEach(openNote);
}

/* ---------- menus ---------- */

const truncate = (s, n = 34) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const noteLabel = n => `${PRIORITY_DOT[n.priority] || ''}  ${truncate(n.title || 'Untitled')}`;

function libraryItems() {
  const sorted = [...store.notes].sort((a, b) => b.updated - a.updated);
  const open = sorted.filter(n => windows.has(n.id));
  const closed = sorted.filter(n => !windows.has(n.id));
  const items = [];
  if (open.length) {
    items.push({ label: 'On screen', enabled: false });
    open.forEach(n => items.push({ label: noteLabel(n), click: () => openNote(n) }));
  }
  if (closed.length) {
    if (items.length) items.push({ type: 'separator' });
    items.push({ label: 'Closed — click to reopen', enabled: false });
    closed.slice(0, 25).forEach(n => items.push({ label: noteLabel(n), click: () => openNote(n) }));
  }
  if (!items.length) items.push({ label: 'No notes yet', enabled: false });
  return items;
}

function noteContextMenu(win, state) {
  const note = findNote(win.noteId);
  if (!note) return null;
  const send = (act, val) => () => win.webContents.send('menu:action', { act, val });
  const mod = IS_MAC ? 'Cmd' : 'Ctrl';
  const radio = (label, act, val, current) => ({
    label, type: 'radio', checked: current === val, click: send(act, val),
  });

  return Menu.buildFromTemplate([
    {
      label: 'Priority',
      submenu: [
        radio('🔴  High', 'priority', 'high', note.priority),
        radio('🟡  Medium', 'priority', 'medium', note.priority),
        radio('🟢  Low', 'priority', 'low', note.priority),
      ],
    },
    { type: 'separator' },
    { role: 'cut' },
    { role: 'copy' },
    { role: 'paste' },
    { label: 'Copy Note as Markdown', click: send('copy-markdown') },
    {
      label: 'Export',
      submenu: [
        { label: 'Text (.txt)…', click: send('export', 'txt') },
        { label: 'Markdown (.md)…', click: send('export', 'md') },
        { label: 'PDF…', click: send('export', 'pdf') },
      ],
    },
    { type: 'separator' },
    {
      label: 'Text',
      submenu: [
        { label: 'Bold', accelerator: `${mod}+B`, registerAccelerator: false, click: send('bold') },
        { label: 'Italic', accelerator: `${mod}+I`, registerAccelerator: false, click: send('italic') },
        { label: 'Underline', accelerator: `${mod}+U`, registerAccelerator: false, click: send('underline') },
        { label: 'Strikethrough', accelerator: `${mod}+Shift+X`, registerAccelerator: false, click: send('strike') },
        { label: 'Inline Code', accelerator: `${mod}+E`, registerAccelerator: false, click: send('code') },
        { type: 'separator' },
        { label: 'Clear Formatting', click: send('clear') },
      ],
    },
    {
      label: 'Style',
      submenu: [
        { label: 'Heading', accelerator: `${mod}+1`, registerAccelerator: false, click: send('block', 'h1') },
        { label: 'Subheading', accelerator: `${mod}+2`, registerAccelerator: false, click: send('block', 'h2') },
        { label: 'Section Label', accelerator: `${mod}+3`, registerAccelerator: false, click: send('block', 'h3') },
        { label: 'Body Text', accelerator: `${mod}+0`, registerAccelerator: false, click: send('block', 'p') },
        { label: 'Quote', click: send('block', 'blockquote') },
      ],
    },
    {
      label: 'List',
      submenu: [
        { label: 'Checklist', click: send('list', 'task') },
        { label: 'Bulleted List', click: send('list', 'bullet') },
        { label: 'Numbered List', click: send('list', 'num') },
        { type: 'separator' },
        { label: 'Divider', click: send('divider') },
      ],
    },
    {
      label: 'Font',
      submenu: [
        radio('Grotesk', 'font', 'grotesk', note.font),
        radio('Mono', 'font', 'mono', note.font),
        radio('Serif', 'font', 'serif', note.font),
        radio('System', 'font', 'system', note.font),
        { type: 'separator' },
        radio('Small', 'size', 's', note.size),
        radio('Medium', 'size', 'm', note.size),
        radio('Large', 'size', 'l', note.size),
      ],
    },
    ...(state.link
      ? [
        { label: 'Open Link', click: () => openExternal(state.link) },
        { label: 'Edit Link…', click: send('link') },
        { label: 'Remove Link', click: send('unlink') },
      ]
      : [{ label: 'Add Link…', accelerator: `${mod}+K`, registerAccelerator: false, click: send('link') }]),
    { type: 'separator' },
    { label: 'New Note', accelerator: `${mod}+N`, registerAccelerator: false, click: newNote },
    { label: 'All Notes', submenu: libraryItems() },
    {
      label: 'Keep on Top',
      type: 'checkbox',
      checked: note.onTop,
      click: item => {
        note.onTop = item.checked;
        win.setAlwaysOnTop(item.checked);
        persist();
      },
    },
    {
      label: 'Show on All Desktops',
      type: 'checkbox',
      checked: note.allSpaces,
      click: item => {
        note.allSpaces = item.checked;
        win.setVisibleOnAllWorkspaces(item.checked, { visibleOnFullScreen: true });
        persist();
      },
    },
    { type: 'separator' },
    { label: 'Close Note', accelerator: `${mod}+W`, registerAccelerator: false, click: () => win.close() },
    { label: 'Delete Note…', click: () => deleteNote(win) },
  ]);
}

function appMenu() {
  return Menu.buildFromTemplate([
    ...(IS_MAC ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Note', accelerator: 'CmdOrCtrl+N', click: newNote },
        { label: 'Show All Notes', click: showAllOpen },
        { type: 'separator' },
        { label: 'Close Note', accelerator: 'CmdOrCtrl+W', role: 'close' },
        ...(IS_MAC ? [] : [{ role: 'quit' }]),
      ],
    },
    { role: 'editMenu' },
    ...(app.isPackaged ? [] : [{ label: 'Develop', submenu: [{ role: 'toggleDevTools' }, { role: 'reload' }] }]),
    { role: 'windowMenu' },
  ]);
}

/* ---------- tray ---------- */

let tray = null;

// Draws a tiny note: outlined square with a solid header bar.
function trayIcon() {
  const scale = IS_MAC ? 2 : 1;
  const size = (IS_MAC ? 16 : 22) * scale;
  const px = Buffer.alloc(size * size * 4);
  const pad = 2 * scale;
  const line = Math.max(2, 1.5 * scale);
  const bar = 5 * scale;
  const paint = (x, y, [r, g, b, a]) => {
    const i = (y * size + x) * 4;
    px[i] = b; px[i + 1] = g; px[i + 2] = r; px[i + 3] = a; // BGRA
  };
  const ink = [18, 18, 18, 255];
  const paper = [255, 212, 59, 255];
  for (let y = pad; y < size - pad; y++) {
    for (let x = pad; x < size - pad; x++) {
      const edge = x < pad + line || x >= size - pad - line || y < pad + line || y >= size - pad - line;
      if (edge || y < pad + bar) paint(x, y, ink);
      else if (!IS_MAC) paint(x, y, paper);
    }
  }
  const img = nativeImage.createFromBitmap(px, { width: size, height: size, scaleFactor: scale });
  if (IS_MAC) img.setTemplateImage(true);
  return img;
}

function refreshTray() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'New Note', click: newNote },
    { label: 'Show All Notes', click: showAllOpen },
    { type: 'separator' },
    ...libraryItems(),
    { type: 'separator' },
    { label: 'Open Data Folder', click: () => shell.openPath(app.getPath('userData')) },
    { label: `Quit ${APP_NAME}`, click: () => app.quit() },
  ]));
}

/* ---------- IPC ---------- */

const senderNote = event => {
  const win = BrowserWindow.fromWebContents(event.sender);
  return win ? findNote(win.noteId) : null;
};

function applySave(event, data) {
  const note = senderNote(event);
  if (!note) return; // deleted notes are never re-created by a late save
  for (const key of ['html', 'title', 'priority', 'font', 'size']) {
    if (typeof data[key] === 'string') note[key] = data[key];
  }
  note.updated = Date.now();
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win) win.setTitle(note.title || APP_NAME);
}

ipcMain.handle('note:get', event => senderNote(event));
ipcMain.on('note:save', (event, data) => {
  applySave(event, data);
  persist();
});
ipcMain.on('note:save-sync', (event, data) => {
  applySave(event, data);
  writeStore();
  event.returnValue = true;
});
ipcMain.on('menu:popup', (event, state) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const menu = win && noteContextMenu(win, state || {});
  if (menu) menu.popup({ window: win });
});
ipcMain.on('note:new', () => newNote());
ipcMain.on('note:close', event => BrowserWindow.fromWebContents(event.sender)?.close());
ipcMain.on('link:open', (_event, url) => openExternal(String(url)));
ipcMain.on('clipboard:write', (_event, { text, html }) => {
  clipboard.write([new ClipboardItem({ 'text/plain': String(text), 'text/html': String(html) })])
    .catch(err => console.error('clipboard write failed:', err));
});
const EXPORT_TYPES = {
  txt: { name: 'Text', extensions: ['txt'] },
  md: { name: 'Markdown', extensions: ['md'] },
  pdf: { name: 'PDF', extensions: ['pdf'] },
};

ipcMain.handle('note:export', async (event, { format, text }) => {
  const type = EXPORT_TYPES[format];
  const win = BrowserWindow.fromWebContents(event.sender);
  const note = senderNote(event);
  if (!type || !win || !note) return null;
  const base = (note.title || 'Untitled note').replace(/[\\/:*?"<>|\n\r]+/g, ' ').trim().slice(0, 60) || 'Untitled note';
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: `Export note as ${type.name}`,
    defaultPath: path.join(app.getPath('documents'), `${base}.${format}`),
    filters: [type],
  });
  if (canceled || !filePath) return null;
  if (format === 'pdf') {
    const letter = /^en-(US|CA)$/i.test(app.getLocale());
    const pdf = await event.sender.printToPDF({
      printBackground: true,
      pageSize: letter ? 'Letter' : 'A4',
      margins: { marginType: 'default' },
    });
    fs.writeFileSync(filePath, pdf);
  } else {
    fs.writeFileSync(filePath, String(text), 'utf8');
  }
  return filePath;
});

ipcMain.on('window:resize', (event, { width, height }) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const [minW, minH] = win.getMinimumSize();
  win.setSize(Math.max(minW, Math.round(width)), Math.max(minH, Math.round(height)));
});

/* ---------- lifecycle ---------- */

app.whenReady().then(() => {
  store = loadStore();
  Menu.setApplicationMenu(appMenu());

  if (IS_MAC && !app.isPackaged) {
    const icon = path.join(__dirname, '..', 'build', 'icon.png');
    if (fs.existsSync(icon)) app.dock.setIcon(icon);
  }

  tray = new Tray(trayIcon());
  tray.setToolTip(APP_NAME);
  refreshTray();

  const open = store.notes.filter(n => n.open);
  if (open.length) open.forEach(openNote);
  else if (store.notes.length) openNote([...store.notes].sort((a, b) => b.updated - a.updated)[0]);
  else newNote();
});

app.on('second-instance', () => {
  if (windows.size) windows.forEach(w => { w.show(); w.focus(); });
  else newNote();
});

app.on('activate', () => {
  if (!windows.size) showAllOpen();
});

app.on('before-quit', () => { quitting = true; });

// Notes live in the background: closing every note keeps the app in the tray.
app.on('window-all-closed', () => {});

app.on('will-quit', () => {
  if (writeTimer) writeStore();
});

// Used by test/smoke.js.
module.exports = { noteContextMenu, libraryItems, openNote, findNote };
