/* Markdown <-> note DOM. Only the subset the note can display. */
(() => {
  const ZWSP = /​/g;
  const URL_RE = /\b((?:https?:\/\/|www\.)[^\s<>"']+[^\s<>"'.,;:!?)\]])/gi;

  const escapeHtml = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const normalizeUrl = url => (/^www\./i.test(url) ? `https://${url}` : url);
  const safeHref = url => (/^(https?:|mailto:)/i.test(url) ? url : null);

  function linkify(text) {
    return text.replace(URL_RE, url => `<a href="${escapeHtml(normalizeUrl(url))}">${url}</a>`);
  }

  // Inline markdown -> HTML. Input is raw text; output is safe HTML.
  function inline(text) {
    const codes = [];
    let s = escapeHtml(text).replace(/`([^`]+)`/g, (_, c) => {
      codes.push(c);
      return `\u0000${codes.length - 1}\u0000`;
    });
    const links = [];
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
      const href = safeHref(normalizeUrl(url.replace(/&amp;/g, '&')));
      links.push(href ? `<a href="${escapeHtml(href)}">${label}</a>` : label);
      return `\u0001${links.length - 1}\u0001`;
    });
    s = linkify(s)
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/__([^_]+)__/g, '<b>$1</b>')
      .replace(/~~([^~]+)~~/g, '<s>$1</s>')
      .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, '$1<i>$2</i>')
      .replace(/(^|[^_\w])_([^_\s][^_]*?)_(?!\w)/g, '$1<i>$2</i>');
    return s
      .replace(/\u0001(\d+)\u0001/g, (_, i) => links[i])
      .replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${escapeHtml(codes[i])}</code>`);
  }

  function listRow(kind, html, checked = false) {
    const row = document.createElement('div');
    row.className = 'li';
    row.dataset.kind = kind;
    if (kind === 'task') row.dataset.checked = String(checked);
    row.innerHTML = '<span class="grip" contenteditable="false"></span>'
      + '<span class="mark" contenteditable="false"></span><span class="txt"></span>';
    row.querySelector('.txt').innerHTML = html;
    return row;
  }

  function block(tag, html) {
    const el = document.createElement(tag);
    el.innerHTML = html || '<br>';
    return el;
  }

  // Markdown text -> array of block elements.
  function toBlocks(md) {
    const out = [];
    for (const raw of md.replace(/\r\n?/g, '\n').split('\n')) {
      const line = raw.replace(/\s+$/, '');
      let m;
      if (!line.trim()) continue;
      if ((m = line.match(/^(#{1,3})\s+(.*)$/))) out.push(block(`h${m[1].length}`, inline(m[2])));
      else if ((m = line.match(/^\s*[-*+]\s+\[( |x|X)\]\s*(.*)$/))) out.push(listRow('task', inline(m[2]), m[1] !== ' '));
      else if ((m = line.match(/^\s*\[( |x|X)?\]\s+(.*)$/))) out.push(listRow('task', inline(m[2]), !!m[1] && m[1] !== ' '));
      else if (/^\s*(-{3,}|\*{3,}|_{3,})$/.test(line)) out.push(document.createElement('hr'));
      else if ((m = line.match(/^\s*[-*+•]\s+(.*)$/))) out.push(listRow('bullet', inline(m[1])));
      else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) out.push(listRow('num', inline(m[1])));
      else if ((m = line.match(/^>\s?(.*)$/))) out.push(block('blockquote', inline(m[1])));
      else out.push(block('p', inline(line)));
    }
    return out;
  }

  // Inline DOM -> markdown text.
  function inlineMd(node, plain = false) {
    let s = '';
    for (const n of node.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) { s += n.nodeValue.replace(ZWSP, ''); continue; }
      if (n.nodeType !== Node.ELEMENT_NODE) continue;
      if (n.classList.contains('grip') || n.classList.contains('mark')) continue;
      const inner = inlineMd(n, plain);
      if (plain) { s += n.tagName === 'BR' ? '\n' : (n.tagName === 'CODE' ? n.textContent.replace(ZWSP, '') : inner); continue; }
      switch (n.tagName) {
        case 'B': case 'STRONG': s += inner.trim() ? `**${inner}**` : inner; break;
        case 'I': case 'EM': s += inner.trim() ? `*${inner}*` : inner; break;
        case 'S': case 'STRIKE': case 'DEL': s += inner.trim() ? `~~${inner}~~` : inner; break;
        case 'CODE': s += `\`${n.textContent.replace(ZWSP, '')}\``; break;
        case 'A': {
          const href = n.getAttribute('href') || '';
          s += href && href !== inner ? `[${inner}](${href})` : inner;
          break;
        }
        case 'BR': s += '\n'; break;
        default: s += inner;
      }
    }
    return s;
  }

  // Block DOM (note body or a copied fragment) -> markdown document.
  function fromDom(root, plain = false) {
    const lines = [];
    let num = 0;
    let loose = '';
    const flushLoose = () => {
      if (loose.trim()) lines.push(loose.trim());
      loose = '';
    };
    for (const n of root.childNodes) {
      const isEl = n.nodeType === Node.ELEMENT_NODE;
      const isBlock = isEl && (/^(H[1-6]|P|DIV|BLOCKQUOTE|HR)$/.test(n.tagName));
      if (!isBlock) {
        // Partial selections can hand us bare inline content.
        const wrap = document.createElement('span');
        wrap.appendChild(n.cloneNode(true));
        loose += inlineMd(wrap, plain);
        continue;
      }
      flushLoose();
      const kind = n.classList.contains('li') ? n.dataset.kind : null;
      num = kind === 'num' ? num + 1 : 0;
      const text = inlineMd(n.classList.contains('li') ? (n.querySelector('.txt') || n) : n, plain).trim();
      if (plain) {
        if (n.tagName === 'H1') lines.push(text.toUpperCase());
        else if (n.tagName === 'HR') lines.push('----------');
        else if (n.tagName === 'BLOCKQUOTE') lines.push(`“${text}”`);
        else if (kind === 'task') lines.push(`[${n.dataset.checked === 'true' ? 'x' : ' '}] ${text}`);
        else if (kind === 'bullet') lines.push(`• ${text}`);
        else if (kind === 'num') lines.push(`${num}. ${text}`);
        else if (text) lines.push(text);
        continue;
      }
      switch (n.tagName) {
        case 'H1': lines.push(`# ${text}`); break;
        case 'H2': lines.push(`## ${text}`); break;
        case 'H3': lines.push(`### ${text}`); break;
        case 'BLOCKQUOTE': lines.push(`> ${text}`); break;
        case 'HR': lines.push('---'); break;
        default:
          if (kind === 'task') lines.push(`- [${n.dataset.checked === 'true' ? 'x' : ' '}] ${text}`);
          else if (kind === 'bullet') lines.push(`- ${text}`);
          else if (kind === 'num') lines.push(`${num}. ${text}`);
          else if (text) lines.push(text);
      }
    }
    flushLoose();
    // Blank line between blocks, except inside a run of list rows.
    return lines.reduce((acc, line, i) => {
      if (i === 0) return line;
      const isList = l => /^(- |\d+\. |• |\[[ x]\] )/.test(l);
      return acc + (isList(line) && isList(lines[i - 1]) ? '\n' : '\n\n') + line;
    }, '');
  }

  window.Markdown = { toBlocks, fromDom, toPlain: root => fromDom(root, true), inline, linkify, listRow, escapeHtml, safeHref, normalizeUrl, URL_RE };
})();
