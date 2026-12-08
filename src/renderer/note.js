(() => {
  const { Markdown: MD, postit } = window;
  const $ = id => document.getElementById(id);
  const note = $('note');
  const body = $('body');
  const statusEl = $('status');
  const linkbar = $('linkbar');
  const linkInput = $('linkInput');

  const params = new URLSearchParams(location.search);
  const IS_MAC = params.get('platform') === 'darwin';
  if (params.get('shadow') === '0') document.body.classList.add('opaque');

  const PRIORITY_LABEL = { high: 'High priority', medium: 'Medium priority', low: 'Low priority' };
  const BLOCK_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'P', 'BLOCKQUOTE', 'HR', 'DIV']);
  const ZWSP = /​/g;
  const textOf = el => (el ? el.textContent.replace(ZWSP, '') : '');

  document.execCommand('defaultParagraphSeparator', false, 'p');

  /* ---------- saving ---------- */

  let saveTimer = null;
  let dirty = false;

  function noteTitle() {
    for (const el of body.children) {
      const t = textOf(contentOf(el)).trim();
      if (t) return t.slice(0, 80);
    }
    return '';
  }

  function snapshot() {
    return {
      html: body.innerHTML,
      title: noteTitle(),
      priority: note.dataset.priority,
      font: note.dataset.font,
      size: note.dataset.size,
    };
  }

  function setStatus(text) { statusEl.textContent = text; }

  function save() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!dirty) return;
    dirty = false;
    postit.save(snapshot());
    setStatus('Saved');
  }

  function changed() {
    dirty = true;
    setStatus('Editing…');
    renumber();
    refreshEmpty();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 400);
  }

  window.addEventListener('blur', save);
  window.addEventListener('beforeunload', () => {
    if (!dirty) return;
    dirty = false;
    postit.saveSync(snapshot());
  });

  // Numbered rows restart after anything that isn't a numbered row.
  function renumber() {
    let n = 0;
    for (const el of body.children) {
      if (isRow(el) && el.dataset.kind === 'num') {
        n += 1;
        const mark = el.querySelector('.mark');
        if (mark && mark.dataset.n !== String(n)) mark.dataset.n = String(n);
      } else {
        n = 0;
      }
    }
  }

  function refreshEmpty() {
    const empty = !textOf(body).trim() && !body.querySelector('.li, hr') && body.children.length <= 1;
    body.classList.toggle('is-empty', empty);
  }

  function setPriority(p, persist = true) {
    if (!PRIORITY_LABEL[p]) p = 'medium';
    note.dataset.priority = p;
    $('priLabel').textContent = PRIORITY_LABEL[p];
    if (persist) changed();
  }

  /* ---------- selection & block helpers ---------- */

  const sel = () => window.getSelection();
  let lastRange = null;

  document.addEventListener('selectionchange', () => {
    const s = sel();
    if (s.rangeCount && body.contains(s.anchorNode)) lastRange = s.getRangeAt(0).cloneRange();
  });

  function restoreRange() {
    body.focus({ preventScroll: true });
    if (lastRange && body.contains(lastRange.startContainer)) {
      sel().removeAllRanges();
      sel().addRange(lastRange);
    }
  }

  function placeCaret(el, atEnd = true) {
    body.focus({ preventScroll: true });
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(!atEnd);
    sel().removeAllRanges();
    sel().addRange(r);
  }

  // Run a DOM rewrite that moves (not clones) nodes, then put the caret back.
  function preserveCaret(fn) {
    const s = sel();
    const node = s.rangeCount ? s.anchorNode : null;
    const offset = s.anchorOffset;
    fn();
    if (node && node.isConnected && body.contains(node)) {
      const max = node.nodeType === Node.TEXT_NODE ? node.length : node.childNodes.length;
      const r = document.createRange();
      r.setStart(node, Math.min(offset, max));
      r.collapse(true);
      s.removeAllRanges();
      s.addRange(r);
    }
  }

  function topBlock(node) {
    if (!node || !body.contains(node) || node === body) return null;
    while (node.parentNode !== body) node = node.parentNode;
    return node;
  }

  function boundaryBlock(container, offset) {
    if (container === body) return body.childNodes[Math.min(offset, body.childNodes.length - 1)] || null;
    return topBlock(container);
  }

  function caretBlock() {
    const s = sel();
    return s.rangeCount ? boundaryBlock(s.anchorNode, s.anchorOffset) : null;
  }

  function selectedBlocks() {
    const s = sel();
    if (!s.rangeCount) return [];
    const r = s.getRangeAt(0);
    const start = boundaryBlock(r.startContainer, r.startOffset);
    const end = boundaryBlock(r.endContainer, r.endOffset) || start;
    if (!start) return [];
    const out = [];
    for (let n = start; n; n = n.nextSibling) {
      if (n.nodeType === Node.ELEMENT_NODE) out.push(n);
      if (n === end) break;
    }
    return out;
  }

  const isRow = el => el && el.classList && el.classList.contains('li');
  const contentOf = el => (isRow(el) ? el.querySelector('.txt') : el);

  function textBeforeCaret(container) {
    const s = sel();
    const r = document.createRange();
    r.selectNodeContents(container);
    r.setEnd(s.anchorNode, s.anchorOffset);
    return r.toString().replace(ZWSP, '').replace(/ /g, ' ');
  }

  function textAfterCaret(container) {
    const s = sel();
    const r = document.createRange();
    r.selectNodeContents(container);
    r.setStart(s.focusNode, s.focusOffset);
    return r.toString().replace(ZWSP, '');
  }

  function newRow(kind, checked = false) {
    return MD.listRow(kind, '<br>', checked);
  }

  // Empty blocks need a <br> to keep their height, or the caret can't land in them.
  function ensureFilled(el) {
    if (!el.textContent && !el.querySelector('br, img, hr')) el.innerHTML = '<br>';
  }

  // Turn any top-level block into another block type or list row, keeping its content.
  function convertBlock(blk, tag, kind) {
    if (blk.tagName === 'HR') return blk;
    const src = contentOf(blk) || blk;
    let el;
    let dest;
    if (kind) {
      el = MD.listRow(kind, '', kind === 'task' && blk.dataset.kind === 'task' && blk.dataset.checked === 'true');
      dest = el.querySelector('.txt');
    } else {
      el = document.createElement(tag);
      dest = el;
    }
    while (src.firstChild) dest.appendChild(src.firstChild);
    ensureFilled(dest);
    blk.replaceWith(el);
    return el;
  }

  /* ---------- formatting actions ---------- */

  function applyBlock(tag) {
    const blocks = selectedBlocks().filter(b => b.tagName !== 'HR');
    if (!blocks.length) return;
    const target = blocks.every(b => b.tagName === tag.toUpperCase() && !isRow(b)) && tag !== 'p' ? 'p' : tag;
    preserveCaret(() => blocks.forEach(b => convertBlock(b, target)));
    changed();
  }

  function applyList(kind) {
    const blocks = selectedBlocks().filter(b => b.tagName !== 'HR');
    if (!blocks.length) return;
    const undo = blocks.every(b => isRow(b) && b.dataset.kind === kind);
    preserveCaret(() => blocks.forEach(b => convertBlock(b, undo ? 'p' : null, undo ? null : kind)));
    changed();
  }

  function insertDivider() {
    const blk = caretBlock() || body.lastElementChild;
    const hr = document.createElement('hr');
    const p = document.createElement('p');
    p.innerHTML = '<br>';
    if (blk) blk.after(hr, p);
    else body.append(hr, p);
    placeCaret(p, false);
    changed();
  }

  function toggleCode() {
    const s = sel();
    if (!s.rangeCount) return;
    const r = s.getRangeAt(0);
    const startEl = r.startContainer.nodeType === Node.TEXT_NODE ? r.startContainer.parentElement : r.startContainer;
    const inCode = startEl && startEl.closest('code');
    if (inCode && body.contains(inCode)) {
      preserveCaret(() => inCode.replaceWith(...inCode.childNodes));
      changed();
      return;
    }
    if (r.collapsed || topBlock(r.startContainer) !== topBlock(r.endContainer)) return;
    const code = document.createElement('code');
    code.appendChild(r.extractContents());
    r.insertNode(code);
    s.selectAllChildren(code);
    changed();
  }

  function exec(cmd) {
    document.execCommand(cmd);
    changed();
  }

  /* ---------- links ---------- */

  let linkRange = null;

  function currentLink() {
    const s = sel();
    if (!s.rangeCount) return null;
    const n = s.anchorNode;
    const el = n && (n.nodeType === Node.TEXT_NODE ? n.parentElement : n);
    const a = el && el.closest('a');
    return a && body.contains(a) ? a : null;
  }

  function openLinkBar() {
    const a = currentLink();
    if (a) {
      const r = document.createRange();
      r.selectNodeContents(a);
      sel().removeAllRanges();
      sel().addRange(r);
    }
    const s = sel();
    linkRange = s.rangeCount ? s.getRangeAt(0).cloneRange() : null;
    linkInput.value = a ? a.getAttribute('href') : '';
    linkbar.hidden = false;
    linkInput.focus();
    linkInput.select();
  }

  function closeLinkBar(apply) {
    if (linkbar.hidden) return;
    linkbar.hidden = true;
    const raw = linkInput.value.trim();
    body.focus({ preventScroll: true });
    if (linkRange) {
      sel().removeAllRanges();
      sel().addRange(linkRange);
    }
    if (!apply) return;
    if (!raw) {
      if (currentLink()) document.execCommand('unlink');
      changed();
      return;
    }
    let url = MD.normalizeUrl(raw);
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = url.includes('@') && !url.includes('/') ? `mailto:${url}` : `https://${url}`;
    if (!MD.safeHref(url)) return;
    if (sel().isCollapsed) {
      document.execCommand('insertHTML', false, `<a href="${MD.escapeHtml(url)}">${MD.escapeHtml(raw)}</a>`);
    } else {
      document.execCommand('createLink', false, url);
    }
    changed();
  }

  linkbar.addEventListener('submit', e => {
    e.preventDefault();
    closeLinkBar(true);
  });
  linkInput.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeLinkBar(false);
    }
  });
  linkInput.addEventListener('blur', () => closeLinkBar(false));

  function unlink() {
    const a = currentLink();
    if (!a) return;
    const r = document.createRange();
    r.selectNodeContents(a);
    sel().removeAllRanges();
    sel().addRange(r);
    document.execCommand('unlink');
    changed();
  }

  // Cmd/Ctrl-click opens links; a plain click just places the caret for editing.
  const modDown = e => (IS_MAC ? e.metaKey : e.ctrlKey);
  body.addEventListener('click', e => {
    const a = e.target.closest('a');
    if (a && modDown(e)) {
      e.preventDefault();
      postit.openLink(a.getAttribute('href'));
    }
  });
  body.addEventListener('mouseover', e => {
    body.title = e.target.closest('a') ? `${IS_MAC ? '⌘' : 'Ctrl'}-click to open ${e.target.closest('a').getAttribute('href')}` : '';
  });
  const trackMod = e => document.body.classList.toggle('mod-down', modDown(e));
  window.addEventListener('keydown', trackMod);
  window.addEventListener('keyup', trackMod);
  window.addEventListener('blur', () => document.body.classList.remove('mod-down'));

  /* ---------- keyboard ---------- */

  body.addEventListener('keydown', e => {
    if (e.isComposing) return;
    const mod = modDown(e);
    const key = e.key.toLowerCase();

    if (mod && !e.altKey) {
      const shortcuts = {
        k: () => openLinkBar(),
        e: () => toggleCode(),
        1: () => applyBlock('h1'),
        2: () => applyBlock('h2'),
        3: () => applyBlock('h3'),
        0: () => applyBlock('p'),
      };
      if (e.shiftKey && key === 'x') {
        e.preventDefault();
        exec('strikeThrough');
        return;
      }
      if (!e.shiftKey && shortcuts[key]) {
        e.preventDefault();
        shortcuts[key]();
        return;
      }
      // On macOS the app menu owns these; frameless Linux windows have no menu bar.
      if (!IS_MAC && !e.shiftKey && key === 'n') { e.preventDefault(); save(); postit.newNote(); return; }
      if (!IS_MAC && !e.shiftKey && key === 'w') { e.preventDefault(); save(); postit.closeNote(); return; }
    }

    const blk = caretBlock();
    if (!blk) return;
    const s = sel();

    if (e.key === 'Enter' && !e.shiftKey) {
      if (isRow(blk)) {
        e.preventDefault();
        const txt = contentOf(blk);
        if (!textOf(txt).trim() && !txt.querySelector('a, code')) {
          const p = convertBlock(blk, 'p');
          placeCaret(p, false);
        } else {
          if (!s.isCollapsed) document.execCommand('delete');
          const r = document.createRange();
          r.selectNodeContents(txt);
          r.setStart(sel().focusNode, sel().focusOffset);
          const tail = r.extractContents();
          const row = newRow(blk.dataset.kind);
          const dest = row.querySelector('.txt');
          if (tail.textContent.replace(ZWSP, '')) {
            dest.innerHTML = '';
            dest.appendChild(tail);
          }
          ensureFilled(txt);
          blk.after(row);
          placeCaret(dest, false);
        }
        changed();
        return;
      }
      if (/^(H[1-6]|BLOCKQUOTE)$/.test(blk.tagName) && s.isCollapsed && !textAfterCaret(blk)) {
        e.preventDefault();
        const p = document.createElement('p');
        p.innerHTML = '<br>';
        blk.after(p);
        placeCaret(p, false);
        changed();
      }
      return;
    }

    if (e.key === 'Backspace' && s.isCollapsed) {
      const target = isRow(blk) || /^(H[1-6]|BLOCKQUOTE)$/.test(blk.tagName) ? blk : null;
      if (target && !textBeforeCaret(contentOf(target))) {
        e.preventDefault();
        const p = convertBlock(target, 'p');
        placeCaret(p, false);
        changed();
      }
    }
  });

  /* ---------- markdown as you type ---------- */

  const BLOCK_RULES = [
    [/^#\s$/, el => convertBlock(el, 'h1')],
    [/^##\s$/, el => convertBlock(el, 'h2')],
    [/^###\s$/, el => convertBlock(el, 'h3')],
    [/^>\s$/, el => convertBlock(el, 'blockquote')],
    [/^(?:[-*+]\s)?\[\s?\]\s$/, el => convertBlock(el, null, 'task')],
    [/^(?:[-*+]\s)?\[[xX]\]\s$/, el => { const row = convertBlock(el, null, 'task'); row.dataset.checked = 'true'; return row; }],
    [/^[-*+]\s$/, el => convertBlock(el, null, 'bullet')],
    [/^\d+[.)]\s$/, el => convertBlock(el, null, 'num')],
  ];

  function blockShortcut() {
    const blk = caretBlock();
    if (!blk || !sel().isCollapsed) return;
    const container = contentOf(blk);
    const before = textBeforeCaret(container);
    // Inside a bullet row, "[ ] " upgrades it to a checklist row.
    const rules = isRow(blk)
      ? (blk.dataset.kind === 'task' ? [] : BLOCK_RULES.slice(4, 6))
      : (blk.tagName === 'P' ? BLOCK_RULES : []);
    for (const [re, make] of rules) {
      if (!re.test(before)) continue;
      const r = document.createRange();
      r.selectNodeContents(container);
      r.setEnd(sel().anchorNode, sel().anchorOffset);
      r.deleteContents();
      const el = make(blk);
      placeCaret(contentOf(el), false);
      return;
    }
  }

  const INLINE_RULES = [
    [/\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, 'b', 2],
    [/~~([^~\s](?:[^~]*[^~\s])?)~~$/, 's', 2],
    [/`([^`]+)`$/, 'code', 1],
    [/(?:^|[^*\w])\*([^*\s](?:[^*]*[^*\s])?)\*$/, 'i', 1],
    [/(?:^|[^_\w])_([^_\s](?:[^_]*[^_\s])?)_$/, 'i', 1],
  ];

  function inlineShortcut() {
    const s = sel();
    const node = s.anchorNode;
    if (!s.isCollapsed || !node || node.nodeType !== Node.TEXT_NODE) return;
    if (node.parentElement.closest('code')) return;
    const text = node.nodeValue.slice(0, s.anchorOffset);
    for (const [re, tag, delim] of INLINE_RULES) {
      const m = text.match(re);
      if (!m) continue;
      const start = s.anchorOffset - (m[1].length + delim * 2);
      const r = document.createRange();
      r.setStart(node, start);
      r.setEnd(node, s.anchorOffset);
      r.deleteContents();
      const el = document.createElement(tag);
      el.textContent = m[1];
      r.insertNode(el);
      // A zero-width space lets the caret leave the new element.
      const after = document.createTextNode('​');
      el.after(after);
      const c = document.createRange();
      c.setStart(after, 1);
      c.collapse(true);
      s.removeAllRanges();
      s.addRange(c);
      return;
    }
  }

  body.addEventListener('input', e => {
    if (e.inputType === 'insertText' && e.data) {
      const last = e.data.slice(-1);
      if (last === ' ') blockShortcut();
      else if ('*_`~'.includes(last)) inlineShortcut();
    }
    tidy();
    changed();
  });

  /* ---------- keep the DOM in shape after native edits ---------- */

  const isBlockNode = n => n.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has(n.tagName);
  const unwrap = el => el.replaceWith(...el.childNodes);

  function rowIsBroken(row) {
    const k = row.children;
    return row.childNodes.length !== 3 || k.length !== 3
      || !k[0].classList.contains('grip') || !k[1].classList.contains('mark') || !k[2].classList.contains('txt')
      || !!k[2].querySelector('p, div, h1, h2, h3, blockquote');
  }

  function fixRow(row) {
    let txt = row.querySelector(':scope > .txt');
    if (!txt) {
      txt = document.createElement('span');
      txt.className = 'txt';
    }
    [...row.childNodes].forEach(n => {
      if (n === txt || (n.classList && (n.classList.contains('grip') || n.classList.contains('mark')))) return;
      txt.appendChild(n);
    });
    txt.querySelectorAll('p, div, h1, h2, h3, blockquote').forEach(unwrap);
    row.querySelectorAll(':scope > .grip, :scope > .mark').forEach(n => n.remove());
    const fresh = MD.listRow(row.dataset.kind || 'bullet', '');
    row.prepend(fresh.querySelector('.grip'), fresh.querySelector('.mark'));
    row.appendChild(txt);
    ensureFilled(txt);
  }

  function needsTidy() {
    if (!body.firstChild) return true;
    if ([...body.childNodes].some(n => !isBlockNode(n))) return true;
    if (body.querySelector('[style], font, span:not(.grip):not(.mark):not(.txt), div:not(.li)')) return true;
    if (body.querySelector(':not(.li) > .grip, :not(.li) > .mark, :not(.li) > .txt')) return true;
    return [...body.querySelectorAll('.li')].some(rowIsBroken);
  }

  function tidy() {
    if (!needsTidy()) return;
    preserveCaret(() => {
      body.querySelectorAll('[style]').forEach(n => n.removeAttribute('style'));
      body.querySelectorAll('font, span:not(.grip):not(.mark):not(.txt)').forEach(unwrap);
      body.querySelectorAll(':not(.li) > .grip, :not(.li) > .mark').forEach(n => n.remove());
      body.querySelectorAll(':not(.li) > .txt').forEach(unwrap);
      body.querySelectorAll('div:not(.li)').forEach(div => {
        const p = document.createElement('p');
        while (div.firstChild) p.appendChild(div.firstChild);
        div.replaceWith(p);
      });
      let p = null;
      [...body.childNodes].forEach(n => {
        if (isBlockNode(n)) { p = null; return; }
        if (n.nodeType === Node.TEXT_NODE && /^\s*\n\s*$/.test(n.nodeValue)) { n.remove(); return; }
        if (n.nodeType === Node.COMMENT_NODE) { n.remove(); return; }
        if (!p) {
          p = document.createElement('p');
          body.insertBefore(p, n);
        }
        p.appendChild(n);
      });
      body.querySelectorAll('.li').forEach(row => { if (rowIsBroken(row)) fixRow(row); });
      if (!body.firstElementChild) body.innerHTML = '<p><br></p>';
    });
    if (!body.contains(sel().anchorNode)) placeCaret(body.lastElementChild);
  }

  /* ---------- clipboard ---------- */

  function onCopy(e, cut) {
    const s = sel();
    if (!s.rangeCount || s.isCollapsed) return;
    const holder = document.createElement('div');
    holder.appendChild(s.getRangeAt(0).cloneContents());
    const multiBlock = [...holder.childNodes].some(isBlockNode);
    const text = multiBlock ? MD.fromDom(holder) : s.toString().replace(ZWSP, '');
    holder.querySelectorAll('.grip, .mark').forEach(n => n.remove());
    e.preventDefault();
    e.clipboardData.setData('text/plain', text);
    e.clipboardData.setData('text/html', holder.innerHTML.replace(ZWSP, ''));
    if (cut) {
      document.execCommand('delete');
      tidy();
      changed();
    }
  }
  body.addEventListener('copy', e => onCopy(e, false));
  body.addEventListener('cut', e => onCopy(e, true));

  // Pastes are always taken as text: URLs become links, multi-line text is read as markdown.
  body.addEventListener('paste', e => {
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    const trimmed = text.trim();

    if (/^(https?:\/\/|www\.|mailto:)\S+$/i.test(trimmed)) {
      const href = MD.normalizeUrl(trimmed);
      if (!sel().isCollapsed) document.execCommand('createLink', false, href);
      else document.execCommand('insertHTML', false, `<a href="${MD.escapeHtml(href)}">${MD.escapeHtml(trimmed)}</a>&nbsp;`);
      changed();
      return;
    }

    if (!/\n/.test(trimmed)) {
      document.execCommand('insertHTML', false, MD.linkify(MD.escapeHtml(text)));
      tidy();
      changed();
      return;
    }

    if (!sel().isCollapsed) document.execCommand('delete');
    const blocks = MD.toBlocks(text);
    if (!blocks.length) return;
    const cur = caretBlock();
    if (cur && !textOf(cur).trim() && !cur.querySelector('hr') && cur.tagName !== 'HR') cur.replaceWith(...blocks);
    else if (cur && !textBeforeCaret(contentOf(cur) || cur)) cur.before(...blocks);
    else if (cur) cur.after(...blocks);
    else body.append(...blocks);
    const last = blocks[blocks.length - 1];
    placeCaret(contentOf(last) || last);
    tidy();
    changed();
  });

  /* ---------- checkboxes ---------- */

  body.addEventListener('mousedown', e => {
    const mark = e.target.closest('.li[data-kind="task"] > .mark');
    if (!mark || e.button !== 0) return;
    e.preventDefault();
    const row = mark.parentElement;
    row.dataset.checked = row.dataset.checked === 'true' ? 'false' : 'true';
    changed();
  });

  /* ---------- drag to reorder ---------- */

  body.addEventListener('pointerdown', e => {
    const grip = e.target.closest('.grip');
    if (!grip || e.button !== 0) return;
    e.preventDefault();
    const row = grip.parentElement;
    row.classList.add('dragging');
    document.body.classList.add('reordering');

    const move = ev => {
      const box = body.getBoundingClientRect();
      if (ev.clientY < box.top + 24) body.scrollTop -= 10;
      else if (ev.clientY > box.bottom - 24) body.scrollTop += 10;
      const others = [...body.children].filter(b => b !== row);
      const before = others.find(b => {
        const r = b.getBoundingClientRect();
        return ev.clientY < r.top + r.height / 2;
      });
      if (before) {
        if (row.nextElementSibling !== before) body.insertBefore(row, before);
      } else if (body.lastElementChild !== row) {
        body.appendChild(row);
      }
    };
    const end = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', end);
      document.removeEventListener('pointercancel', end);
      row.classList.remove('dragging');
      document.body.classList.remove('reordering');
      changed();
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', end);
    document.addEventListener('pointercancel', end);
  });

  /* ---------- window resize grip ---------- */

  const resizeGrip = $('resize');
  resizeGrip.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    resizeGrip.setPointerCapture(e.pointerId);
    const start = { x: e.screenX, y: e.screenY, w: window.outerWidth, h: window.outerHeight };
    resizeGrip.onpointermove = ev => postit.resize(start.w + ev.screenX - start.x, start.h + ev.screenY - start.y);
    resizeGrip.onpointerup = () => { resizeGrip.onpointermove = null; };
  });

  /* ---------- right-click menu (native, built in the main process) ---------- */

  document.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (body.contains(e.target) || e.target === body) {
      const s = sel();
      if (s.rangeCount && body.contains(s.anchorNode)) lastRange = s.getRangeAt(0).cloneRange();
    }
    const a = (e.target.closest && e.target.closest('a')) || currentLink();
    postit.showMenu({ link: a ? a.getAttribute('href') : null });
  });

  postit.onMenuAction(({ act, val }) => {
    restoreRange();
    switch (act) {
      case 'priority': setPriority(val); break;
      case 'font': note.dataset.font = val; changed(); break;
      case 'size': note.dataset.size = val; changed(); break;
      case 'bold': exec('bold'); break;
      case 'italic': exec('italic'); break;
      case 'underline': exec('underline'); break;
      case 'strike': exec('strikeThrough'); break;
      case 'code': toggleCode(); break;
      case 'clear': exec('removeFormat'); break;
      case 'block': applyBlock(val); break;
      case 'list': applyList(val); break;
      case 'divider': insertDivider(); break;
      case 'link': openLinkBar(); break;
      case 'unlink': unlink(); break;
      case 'copy-markdown': {
        const clean = body.cloneNode(true);
        clean.querySelectorAll('.grip, .mark').forEach(n => n.remove());
        postit.copy(MD.fromDom(body), clean.innerHTML.replace(ZWSP, ''));
        setStatus('Copied as Markdown');
        setTimeout(() => setStatus(dirty ? 'Editing…' : 'Saved'), 1600);
        break;
      }
      case 'export': {
        save();
        const text = val === 'md' ? `${MD.fromDom(body)}\n` : val === 'txt' ? `${MD.toPlain(body)}\n` : null;
        postit.exportNote(val, text).then(file => {
          if (!file) return;
          setStatus(`Exported ${file.split(/[\\/]/).pop()}`);
          setTimeout(() => setStatus(dirty ? 'Editing…' : 'Saved'), 2500);
        });
        break;
      }
      default: break;
    }
  });

  /* ---------- boot ---------- */

  postit.getNote().then(data => {
    if (!data) return;
    body.innerHTML = data.html || '<h1><br></h1>';
    note.dataset.font = data.font || 'grotesk';
    note.dataset.size = data.size || 'm';
    setPriority(data.priority, false);
    $('date').textContent = new Date(data.created)
      .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' })
      .toUpperCase();
    tidy();
    renumber();
    refreshEmpty();
    if (body.classList.contains('is-empty')) placeCaret(body.firstElementChild, false);
  });
})();
