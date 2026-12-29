/**
 * Kleinanzeigen Plus - Notes: Markdown and pictures
 * Shared by the content script and the popup.
 *
 * Note text is user input. It is turned into DOM nodes one by one and never parsed as HTML.
 * Pasted pictures are kept in their own storage entries; the note only refers to them
 * (![Bild](ka-img:<id>)), so the text stays readable.
 */

const KA_NOTE_IMAGE_PREFIX = 'ka_note_img_';
const KA_NOTE_IMAGE_INDEX = 'ka_note_images'; // { id: time it was added }
const KA_NOTE_IMAGE_MAX_SIDE = 1200;
const KA_NOTE_IMAGE_QUALITY = 0.82;
const KA_NOTE_IMAGE_KEEP_MS = 24 * 60 * 60 * 1000;

/* ---------- Rendering ---------- */

// Order matters: escapes and code first, then pictures before links, bold before italic.
const KA_MD_INLINE = new RegExp([
    /\\([\\`*_~[\]()!#>.+|-])/.source,                                   // 1 escaped character
    /`([^`\n]+)`/.source,                                               // 2 code
    /!\[([^\]\n]*)\]\(\s*([^()\s]+)\s*\)/.source,                       // 3, 4 picture
    /\[((?:[^[\]\n]|\[[^\]\n]*\])+)\]\(\s*((?:[^()\s]|\([^()\s]*\))+)\s*\)/.source, // 5, 6 link
    /((?:https?:\/\/|www\.)[^\s<>]*[^\s<>.,;:!?"')\]*_~])/.source,      // 7 bare address
    /\*\*(?=\S)([\s\S]*?\S)\*\*(?!\*)/.source,                          // 8 bold
    /__(?=\S)([\s\S]*?\S)__/.source,                                    // 9 bold
    /~~(?=\S)([\s\S]*?\S)~~/.source,                                    // 10 struck through
    /\*(?=[^\s*])([^*]*[^\s*])\*/.source,                               // 11 italic
    /(?<![\p{L}\p{N}])_(?=[^\s_])([^_]*[^\s_])_(?![\p{L}\p{N}])/.source, // 12 italic
    /\*\*\*(?=\S)([\s\S]*?\S)\*\*\*/.source,                            // 13 bold italic
    /\+\+(?=\S)([\s\S]*?\S)\+\+/.source                                   // 14 underlined
].join('|'), 'u');

// Returns the address if it may be used, else null. Scripts and local files are never allowed.
function kaSafeUrl(raw, isImage = false) {
    const value = raw.startsWith('www.') ? `https://${raw}` : raw;
    if (isImage && /^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i.test(value)) return value;
    try {
        const url = new URL(value);
        const allowed = isImage ? ['http:', 'https:'] : ['http:', 'https:', 'mailto:', 'tel:'];
        return allowed.includes(url.protocol) ? url.href : null;
    } catch (e) {
        return null;
    }
}

function kaMdElement(tag, ...children) {
    const element = document.createElement(tag);
    element.append(...children);
    return element;
}

function kaMdLink(href, ...children) {
    const link = kaMdElement('a', ...children);
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
}

function kaMdImage(source, alt) {
    const storedId = source.startsWith('ka-img:') ? source.slice('ka-img:'.length) : null;
    const url = storedId ? null : kaSafeUrl(source, true);
    if (!storedId && !url) return null;

    const image = document.createElement('img');
    image.className = 'ka-md-img';
    image.alt = alt;
    image.title = 'Zum Vergrößern anklicken';
    image.referrerPolicy = 'no-referrer';
    image.addEventListener('click', () => image.classList.toggle('ka-md-img-large'));
    if (url) {
        image.dataset.kaSrc = url;
        image.src = url;
    } else {
        image.dataset.kaImage = storedId;
        const key = KA_NOTE_IMAGE_PREFIX + storedId;
        chrome.storage.local.get(key).then(data => {
            if (data[key]) image.src = data[key];
            else image.alt = `${alt} (Bild nicht mehr vorhanden)`;
        });
    }
    return image;
}

// Appends one piece of text with its inline formatting to the parent.
function kaMdInline(parent, text) {
    let rest = text;
    while (rest) {
        const match = KA_MD_INLINE.exec(rest);
        if (!match) break;
        if (match.index > 0) parent.append(rest.slice(0, match.index));
        const [whole, escaped, code, alt, imageSource, label, href, bare, bold, bold2, struck, italic, italic2, boldItalic, underlined] = match;
        const nested = (tag, content) => {
            const element = document.createElement(tag);
            kaMdInline(element, content);
            return element;
        };
        let node = null;
        if (escaped !== undefined) {
            node = escaped;
        } else if (code !== undefined) {
            node = kaMdElement('code', code);
        } else if (imageSource !== undefined) {
            node = kaMdImage(imageSource, alt);
        } else if (href !== undefined) {
            const url = kaSafeUrl(href);
            if (url) {
                node = kaMdLink(url);
                kaMdInline(node, label);
            }
        } else if (bare !== undefined) {
            const url = kaSafeUrl(bare);
            if (url) node = kaMdLink(url, bare);
        } else if (boldItalic !== undefined) {
            node = kaMdElement('strong', nested('em', boldItalic));
        } else if (underlined !== undefined) {
            node = nested('u', underlined);
        } else if (bold !== undefined || bold2 !== undefined) {
            node = nested('strong', bold ?? bold2);
        } else if (struck !== undefined) {
            node = nested('del', struck);
        } else {
            node = nested('em', italic ?? italic2);
        }
        // Anything that may not be turned into an element stays visible as typed.
        parent.append(node ?? whole);
        rest = rest.slice(match.index + whole.length);
    }
    if (rest) parent.append(rest);
}

const KA_MD_LIST_ITEM = /^\s*(?:([-*+])|\d{1,9}[.)])\s+(.*)$/;
const KA_MD_TABLE_RULE = /^\s*\|(\s*:?-+:?\s*\|)+\s*$/;
const KA_MD_BLOCK_START = /^(\s*\||\s*```|#{1,6}\s|\s*>|\s*(?:[-*+]|\d{1,9}[.)])\s|\s*(?:-{3,}|\*{3,})\s*$)/;

function kaMdListItem(content) {
    const item = document.createElement('li');
    const task = content.match(/^\[([ xX])\]\s+(.*)$/);
    if (task) {
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.disabled = true;
        box.checked = task[1] !== ' ';
        item.className = 'ka-md-task';
        item.append(box);
    }
    kaMdInline(item, task ? task[2] : content);
    return item;
}

function kaMdCells(line) {
    return line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim());
}

function kaMdTable(rows) {
    const table = document.createElement('table');
    rows.forEach((cells, rowIndex) => {
        const row = table.insertRow();
        cells.forEach(text => {
            const cell = document.createElement(rowIndex === 0 ? 'th' : 'td');
            kaMdInline(cell, text);
            if (!cell.childNodes.length) cell.append(document.createElement('br'));
            row.append(cell);
        });
    });
    return table;
}

/** Turns a note into a DOM fragment: headings, lists, quotes, code, links, pictures. */
function kaRenderMarkdown(source) {
    const fragment = document.createDocumentFragment();
    const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        const heading = line.match(/^(#{1,6})\s+(.*)$/);
        const listItem = line.match(KA_MD_LIST_ITEM);
        if (!line.trim()) {
            fragment.append(kaMdElement('p', document.createElement('br')));
            i += 1;
        } else if (/^\s*\|/.test(line) && KA_MD_TABLE_RULE.test(lines[i + 1] || '')) {
            const rows = [kaMdCells(line)];
            for (i += 2; i < lines.length && /^\s*\|/.test(lines[i]); i += 1) rows.push(kaMdCells(lines[i]));
            fragment.append(kaMdTable(rows));
        } else if (/^\s*```/.test(line)) {
            const code = [];
            for (i += 1; i < lines.length && !/^\s*```/.test(lines[i]); i += 1) code.push(lines[i]);
            i += 1;
            fragment.append(kaMdElement('pre', kaMdElement('code', code.join('\n'))));
        } else if (heading) {
            const element = document.createElement(`h${Math.min(heading[1].length + 3, 6)}`);
            kaMdInline(element, heading[2]);
            fragment.append(element);
            i += 1;
        } else if (/^\s*(?:-{3,}|\*{3,})\s*$/.test(line)) {
            fragment.append(document.createElement('hr'));
            i += 1;
        } else if (/^\s*>/.test(line)) {
            const quoted = [];
            for (; i < lines.length && /^\s*>/.test(lines[i]); i += 1) quoted.push(lines[i].replace(/^\s*>\s?/, ''));
            fragment.append(kaMdElement('blockquote', kaRenderMarkdown(quoted.join('\n'))));
        } else if (listItem) {
            const ordered = !listItem[1];
            const list = document.createElement(ordered ? 'ol' : 'ul');
            if (ordered) list.start = parseInt(line.trim(), 10);
            // Checklist entries and plain entries form lists of their own.
            const isTask = content => /^\[[ xX]\]\s/.test(content);
            const tasks = !ordered && isTask(listItem[2]);
            if (tasks) list.className = 'ka-md-checklist';
            for (; i < lines.length; i += 1) {
                const item = lines[i].match(KA_MD_LIST_ITEM);
                if (!item || !item[1] !== ordered || (!ordered && isTask(item[2]) !== tasks)) break;
                list.append(kaMdListItem(item[2]));
            }
            fragment.append(list);
        } else {
            const paragraph = document.createElement('p');
            const text = [line];
            for (i += 1; i < lines.length && lines[i].trim() && !KA_MD_BLOCK_START.test(lines[i]); i += 1) {
                text.push(lines[i]);
            }
            text.forEach((part, index) => {
                if (index > 0) paragraph.append(document.createElement('br'));
                kaMdInline(paragraph, part);
            });
            fragment.append(paragraph);
        }
    }
    return fragment;
}

/* ---------- Writing back ---------- */

const KA_MD_MARKS = { STRONG: '**', B: '**', EM: '*', I: '*', U: '++', S: '~~', DEL: '~~', STRIKE: '~~' };
const KA_MD_BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI',
    'TABLE', 'BLOCKQUOTE', 'PRE', 'HR']);
const KA_MD_HEADING_LEVELS = { H1: 1, H2: 1, H3: 1, H4: 1, H5: 2, H6: 3 };

// Keeps spaces outside the markers, and marks every line on its own.
function kaMdWrap(text, mark) {
    return text.split('\n').map(line => {
        const [, lead, core, trail] = line.match(/^(\s*)([\s\S]*?)(\s*)$/);
        return core ? lead + mark + core + mark + trail : line;
    }).join('\n');
}

function kaMdWriteInline(nodes) {
    const list = Array.from(nodes);
    let out = '';
    for (let i = 0; i < list.length; i += 1) {
        const node = list[i];
        if (node.nodeType === Node.TEXT_NODE) {
            out += node.textContent.replace(/\n/g, ' ');
            continue;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const tag = node.tagName;
        const mark = KA_MD_MARKS[tag];
        if (mark) {
            // Neighbours with the same format become one run.
            const children = Array.from(node.childNodes);
            while (list[i + 1]?.nodeType === Node.ELEMENT_NODE && KA_MD_MARKS[list[i + 1].tagName] === mark) {
                i += 1;
                children.push(...list[i].childNodes);
            }
            out += kaMdWrap(kaMdWriteInline(children), mark);
        } else if (tag === 'BR') {
            out += '\n';
        } else if (tag === 'IMG') {
            const source = node.dataset.kaImage ? `ka-img:${node.dataset.kaImage}` : node.dataset.kaSrc;
            if (source) out += `![${node.alt.replace(/[[\]\n]/g, '').replace(/ \(Bild nicht mehr vorhanden\)$/, '') || 'Bild'}](${source})`;
        } else if (tag === 'A') {
            const href = (node.getAttribute('href') || '').replace(/ /g, '%20');
            const text = kaMdWriteInline(node.childNodes);
            out += kaSafeUrl(text) === kaSafeUrl(href) ? text : `[${text}](${href})`;
        } else if (tag === 'CODE') {
            out += `\`${node.textContent}\``;
        } else if (tag !== 'INPUT') {
            let inner = kaMdWriteInline(node.childNodes);
            // The browser sometimes formats with styled spans instead of tags.
            const style = node.style;
            if (style.fontWeight === 'bold' || Number(style.fontWeight) >= 600) inner = kaMdWrap(inner, '**');
            if (style.fontStyle === 'italic') inner = kaMdWrap(inner, '*');
            if (style.textDecoration.includes('underline')) inner = kaMdWrap(inner, '++');
            if (style.textDecoration.includes('line-through')) inner = kaMdWrap(inner, '~~');
            out += inner;
        }
    }
    return out;
}

// A trailing line break only keeps an empty line open in the editor.
function kaMdWriteRun(nodes) {
    return kaMdWriteInline(nodes).replace(/\n$/, '');
}

function kaMdWriteList(list) {
    const ordered = list.tagName === 'OL';
    let number = ordered ? list.start : 0;
    const lines = [];
    Array.from(list.children).forEach(child => {
        if (child.tagName === 'UL' || child.tagName === 'OL') {
            lines.push(...kaMdWriteList(child));
            return;
        }
        const nested = Array.from(child.children).filter(el => el.tagName === 'UL' || el.tagName === 'OL');
        const own = Array.from(child.childNodes).filter(node => !nested.includes(node));
        const box = child.querySelector(':scope > input[type="checkbox"]');
        const task = box ? `[${box.checked ? 'x' : ' '}] ` : '';
        const text = kaMdWriteInline(own).replace(/\n+/g, ' ').trim();
        if (text) lines.push(`${ordered ? `${number++}. ` : '- '}${task}${text}`);
        nested.forEach(sublist => lines.push(...kaMdWriteList(sublist)));
    });
    return lines;
}

function kaMdWriteBlock(element) {
    const tag = element.tagName;
    if (KA_MD_HEADING_LEVELS[tag]) {
        const text = kaMdWriteRun(element.childNodes).replace(/\n/g, ' ');
        return [text ? `${'#'.repeat(KA_MD_HEADING_LEVELS[tag])} ${text}` : ''];
    }
    if (tag === 'UL' || tag === 'OL') return kaMdWriteList(element);
    if (tag === 'HR') return ['---'];
    if (tag === 'PRE') return ['```', element.textContent.replace(/\n$/, ''), '```'];
    if (tag === 'BLOCKQUOTE') return kaMdWriteBlocks(element).join('\n').split('\n').map(line => `> ${line}`);
    if (tag === 'TABLE') {
        const rows = Array.from(element.rows, row => Array.from(row.cells, cell =>
            kaMdWriteRun(cell.childNodes).replace(/\n+/g, ' ').trim().replace(/\|/g, '\\|')));
        if (rows.length === 0) return [];
        const line = cells => `| ${cells.join(' | ')} |`;
        return [line(rows[0]), line(rows[0].map(() => '---')), ...rows.slice(1).map(line)];
    }
    const hasBlocks = Array.from(element.children).some(child => KA_MD_BLOCK_TAGS.has(child.tagName));
    return hasBlocks ? kaMdWriteBlocks(element) : [kaMdWriteRun(element.childNodes)];
}

function kaMdWriteBlocks(parent) {
    const lines = [];
    let run = [];
    const flush = () => {
        if (run.length) lines.push(kaMdWriteRun(run));
        run = [];
    };
    parent.childNodes.forEach(node => {
        if (node.nodeType === Node.ELEMENT_NODE && KA_MD_BLOCK_TAGS.has(node.tagName)) {
            flush();
            lines.push(...kaMdWriteBlock(node));
        } else {
            run.push(node);
        }
    });
    flush();
    return lines;
}

/** Turns the content of the editor back into Markdown. */
function kaDomToMarkdown(root) {
    return kaMdWriteBlocks(root).join('\n').replace(/\u00a0/g, ' ').replace(/^\n+|\s+$/g, '');
}

/* ---------- Pictures ---------- */

function kaNoteImageIds(text) {
    return Array.from(String(text ?? '').matchAll(/\(\s*ka-img:([\w-]+)\s*\)/g), match => match[1]);
}

// Scaled down before saving: extension storage is limited.
async function kaStoreNoteImage(file) {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, KA_NOTE_IMAGE_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();

    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const data = await chrome.storage.local.get(KA_NOTE_IMAGE_INDEX);
    await chrome.storage.local.set({
        [KA_NOTE_IMAGE_PREFIX + id]: canvas.toDataURL('image/webp', KA_NOTE_IMAGE_QUALITY),
        [KA_NOTE_IMAGE_INDEX]: { ...data[KA_NOTE_IMAGE_INDEX], [id]: Date.now() }
    });
    return id;
}

// Removes pictures no note refers to any more. New ones are kept for a day, so cutting and
// pasting a reference while editing loses nothing.
async function kaCleanupNoteImages(notesKey = 'ka_notes') {
    const data = await chrome.storage.local.get([KA_NOTE_IMAGE_INDEX, notesKey]);
    const index = data[KA_NOTE_IMAGE_INDEX] || {};
    const used = new Set(Object.values(data[notesKey] || {}).flatMap(kaNoteImageIds));
    const unused = Object.keys(index)
        .filter(id => !used.has(id) && Date.now() - index[id] > KA_NOTE_IMAGE_KEEP_MS);
    if (unused.length === 0) return;

    unused.forEach(id => delete index[id]);
    await chrome.storage.local.remove(unused.map(id => KA_NOTE_IMAGE_PREFIX + id));
    await chrome.storage.local.set({ [KA_NOTE_IMAGE_INDEX]: index });
}
