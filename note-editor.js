/**
 * Kleinanzeigen Plus - Note editor
 * The note is edited the way it looks: formatted text with a toolbar. It is stored as
 * Markdown (note-markdown.js). Pasted or dropped content is inserted as plain text or as a
 * stored picture, so no foreign HTML ever gets into the editor.
 */

// label, icon, command
const KA_EDITOR_TOOLS = [
    ['Fett (Strg+B)', 'bold', 'bold'],
    ['Kursiv (Strg+I)', 'italic', 'italic'],
    ['Unterstrichen (Strg+U)', 'underline', 'underline'],
    ['Durchgestrichen', 'strikethrough', 'strikeThrough'],
    ['Überschrift', 'heading', 'heading'],
    ['Aufzählung', 'list', 'insertUnorderedList'],
    ['Nummerierte Liste', 'listOrdered', 'insertOrderedList'],
    ['Checkliste', 'listChecks', 'checklist'],
    ['Tabelle', 'table', 'table'],
    ['Link', 'link', 'link'],
    ['Bild', 'image', 'image']
];
const KA_EDITOR_STATES = ['bold', 'italic', 'underline', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList'];

function kaToolButton(label, iconName, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ka-tool';
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.insertAdjacentHTML('afterbegin', kaIcon(iconName, 15));
    // The text selection must survive the click.
    btn.addEventListener('mousedown', e => e.preventDefault());
    btn.addEventListener('click', e => {
        e.preventDefault();
        onClick(btn);
    });
    return btn;
}

/**
 * @param {string} adId          listing the note belongs to
 * @param {Function} [onSaved]   runs after the note was stored
 * @param {HTMLElement} [extra]  button shown below the editor
 * @returns {{element: HTMLElement, area: HTMLElement, setText: Function}}
 */
function kaCreateNoteEditor(adId, onSaved = () => {}, extra = null) {
    const element = document.createElement('div');
    element.className = 'ka-editor';

    const area = document.createElement('div');
    area.className = 'ka-editor-area ka-md';
    area.contentEditable = 'true';
    area.spellcheck = true;
    area.dataset.placeholder = 'Notiz zu diesem Inserat...';
    area.setAttribute('role', 'textbox');
    area.setAttribute('aria-multiline', 'true');
    area.setAttribute('aria-label', 'Notiz zu diesem Inserat');

    const status = document.createElement('span');
    status.className = 'ka-panel-hint';
    status.setAttribute('role', 'status');
    status.textContent = 'Wird automatisch gespeichert.';

    const save = async () => {
        kaPrepareTasks(area);
        try {
            notes = await kaUpdateEntry(STORAGE_KEYS.NOTES, adId, kaDomToMarkdown(area));
            onSaved();
        } catch (e) {
            status.textContent = 'Nicht gespeichert: Der Speicher der Erweiterung ist voll.';
        }
    };

    const setText = text => {
        area.replaceChildren(kaRenderMarkdown(text));
        if (!text) area.replaceChildren();
        kaPrepareTasks(area);
        kaKeepLineAfterTable(area);
    };

    /* ----- selection ----- */
    const selectionInside = () => {
        const selection = window.getSelection();
        return selection.rangeCount > 0 && area.contains(selection.anchorNode);
    };
    const placeCaret = (node, atEnd = true) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        range.collapse(!atEnd);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
    };
    const ensureSelection = () => {
        if (selectionInside()) return;
        area.focus();
        placeCaret(area);
    };
    const closest = selector => {
        if (!selectionInside()) return null;
        const node = window.getSelection().anchorNode;
        const found = (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement).closest(selector);
        return found && area.contains(found) && found !== area ? found : null;
    };
    const insertNode = node => {
        ensureSelection();
        const range = window.getSelection().getRangeAt(0);
        range.deleteContents();
        range.insertNode(node);
        range.setStartAfter(node);
        range.collapse(true);
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(range);
    };

    /* ----- pictures ----- */
    const plusHint = kaPlusHint('Formatieren, Listen, Tabellen und Bilder');
    plusHint.classList.add('ka-editor-plus');
    const addImages = async files => {
        if (!kaHasPlus()) {
            status.textContent = 'Bilder gibt es mit Plus.';
            return;
        }
        for (const file of files) {
            try {
                const id = await kaStoreNoteImage(file);
                insertNode(kaMdImage(`ka-img:${id}`, 'Bild'));
                await save();
            } catch (e) {
                status.textContent = 'Das Bild konnte nicht gespeichert werden.';
            }
        }
    };
    const imagesOf = data => Array.from(data?.files || []).filter(file => file.type.startsWith('image/'));
    const insertFrom = data => {
        const files = imagesOf(data);
        if (files.length > 0) addImages(files);
        else document.execCommand('insertText', false, data?.getData('text/plain') || '');
    };

    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = 'image/*';
    picker.multiple = true;
    picker.hidden = true;
    picker.addEventListener('change', () => {
        addImages(imagesOf(picker));
        picker.value = '';
    });

    /* ----- link ----- */
    const linkRow = document.createElement('div');
    linkRow.className = 'ka-editor-link';
    linkRow.hidden = true;
    const linkInput = document.createElement('input');
    linkInput.type = 'url';
    linkInput.placeholder = 'https://... und Enter';
    linkInput.setAttribute('aria-label', 'Adresse des Links');
    linkRow.appendChild(linkInput);
    let linkRange = null;
    linkInput.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
            e.stopImmediatePropagation();
            linkRow.hidden = true;
            area.focus();
        }
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const typed = linkInput.value.trim();
        const url = kaSafeUrl(/^[a-z]+:/i.test(typed) ? typed : `https://${typed}`);
        if (!typed || !url) return;
        linkRow.hidden = true;
        area.focus();
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(linkRange);
        if (linkRange.collapsed) {
            insertNode(kaMdLink(url, typed));
        } else {
            const link = kaMdLink(url);
            link.append(linkRange.extractContents());
            insertNode(link);
        }
        save();
    });

    /* ----- table ----- */
    const newCell = tag => kaMdElement(tag, document.createElement('br'));
    const insertTable = () => {
        ensureSelection();
        if (closest('table')) return;
        const table = document.createElement('table');
        for (let r = 0; r < 2; r += 1) {
            const row = table.insertRow();
            for (let c = 0; c < 2; c += 1) row.append(newCell(r === 0 ? 'th' : 'td'));
        }
        // After the block the caret is in, not inside it.
        let block = window.getSelection().anchorNode;
        while (block !== area && block.parentNode !== area) block = block.parentNode;
        if (block === area) area.appendChild(table);
        else block.after(table);
        kaKeepLineAfterTable(area);
        placeCaret(table.rows[0].cells[0], false);
        save();
    };
    const addRow = table => {
        const row = table.insertRow();
        for (let c = 0; c < table.rows[0].cells.length; c += 1) row.append(newCell('td'));
        return row;
    };
    const removeTable = table => {
        const next = table.nextElementSibling;
        table.remove();
        placeCaret(next || area, !next);
    };
    // Row and column of the caret's cell; removing the last one removes the table.
    const removeRow = table => {
        const cell = closest('td, th');
        if (!cell) return;
        if (table.rows.length === 1) return removeTable(table);
        const index = cell.parentElement.rowIndex;
        const column = cell.cellIndex;
        table.deleteRow(index);
        // The first row is the header, so the row that moves up takes over that role.
        if (index === 0) {
            Array.from(table.rows[0].cells).forEach(old => {
                const head = document.createElement('th');
                head.append(...old.childNodes);
                old.replaceWith(head);
            });
        }
        const row = table.rows[Math.min(index, table.rows.length - 1)];
        placeCaret(row.cells[Math.min(column, row.cells.length - 1)], false);
    };
    const removeColumn = table => {
        const cell = closest('td, th');
        if (!cell) return;
        if (table.rows[0].cells.length === 1) return removeTable(table);
        const column = cell.cellIndex;
        const row = cell.parentElement;
        Array.from(table.rows).forEach(each => {
            if (column < each.cells.length) each.deleteCell(column);
        });
        placeCaret(row.cells[Math.min(column, row.cells.length - 1)], false);
    };
    const tableTools = document.createElement('span');
    tableTools.className = 'ka-table-tools';
    tableTools.hidden = true;
    const tableButton = (label, action) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ka-tool ka-tool-text';
        btn.textContent = label;
        btn.addEventListener('mousedown', e => e.preventDefault());
        btn.addEventListener('click', e => {
            e.preventDefault();
            const table = closest('table');
            if (!table) return;
            action(table);
            updateStates();
            save();
        });
        return btn;
    };
    tableTools.append(
        tableButton('Zeile +', addRow),
        tableButton('Zeile −', removeRow),
        tableButton('Spalte +', table => Array.from(table.rows)
            .forEach((row, index) => row.append(newCell(index === 0 ? 'th' : 'td')))),
        tableButton('Spalte −', removeColumn),
        tableButton('Tabelle löschen', removeTable)
    );

    /* ----- checklist ----- */
    // The browser merges a new list with the one above or below, so the selected lines are
    // given a list of their own before they become (or stop being) a checklist.
    const ownList = () => {
        const range = window.getSelection().getRangeAt(0);
        const current = closest('li');
        if (!current) return null;
        const list = current.parentElement;
        const items = Array.from(list.children);
        const chosen = items.filter(item => item === current || range.intersectsNode(item));
        const last = items.indexOf(chosen[chosen.length - 1]);
        const saved = [range.startContainer, range.startOffset, range.endContainer, range.endOffset];
        const after = items.slice(last + 1);
        const moveToNewList = (moved, place) => {
            const next = list.cloneNode(false);
            next.append(...moved);
            place.after(next);
            return next;
        };
        let own = list;
        if (items.indexOf(chosen[0]) > 0) own = moveToNewList(chosen, list);
        if (after.length) moveToNewList(after, own);
        window.getSelection().setBaseAndExtent(...saved);
        return own;
    };
    const toggleChecklist = () => {
        const wasList = Boolean(closest('li'));
        if (!wasList) document.execCommand('insertUnorderedList');
        const list = ownList();
        if (!list || list.tagName !== 'UL') return;
        if (wasList && list.classList.contains('ka-md-checklist')) {
            list.querySelectorAll('input[type="checkbox"]').forEach(box => box.remove());
            list.classList.remove('ka-md-checklist');
            list.querySelectorAll('li').forEach(item => item.classList.remove('ka-md-task'));
        } else {
            list.classList.add('ka-md-checklist');
        }
    };
    // Enter on an empty checklist entry ends the list, as it does in other lists.
    const leaveChecklist = () => {
        const item = closest('ul.ka-md-checklist > li');
        if (!item || item.textContent.trim() || item.querySelector('img')) return false;
        item.querySelector(':scope > input')?.remove();
        item.classList.remove('ka-md-task');
        if (!item.querySelector('br')) item.appendChild(document.createElement('br'));
        placeCaret(item, false);
        const list = ownList();
        list.classList.remove('ka-md-checklist');
        document.execCommand('insertUnorderedList');
        return true;
    };

    /* ----- toolbar ----- */
    const run = command => {
        ensureSelection();
        if (command === 'image') {
            picker.click();
            return;
        }
        if (command === 'link') {
            linkRange = window.getSelection().getRangeAt(0).cloneRange();
            linkRow.hidden = false;
            linkInput.value = '';
            linkInput.focus();
            return;
        }
        if (command === 'table') {
            insertTable();
            updateStates();
            return;
        }
        if (command === 'heading') {
            document.execCommand('formatBlock', false, closest('h4, h5, h6') ? 'div' : 'h4');
        } else if (command === 'checklist') {
            toggleChecklist();
        } else {
            document.execCommand(command);
        }
        updateStates();
        save();
    };

    const toolbar = document.createElement('div');
    toolbar.className = 'ka-editor-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', 'Formatierung');
    const buttons = new Map();
    KA_EDITOR_TOOLS.forEach(([label, icon, command]) => {
        const btn = kaToolButton(label, icon, () => run(command));
        buttons.set(command, btn);
        toolbar.appendChild(btn);
    });
    toolbar.append(tableTools, picker);

    const updateStates = () => {
        const inside = selectionInside();
        KA_EDITOR_STATES.forEach(command => buttons.get(command)
            .setAttribute('aria-pressed', String(inside && document.queryCommandState(command))));
        tableTools.hidden = !closest('table');
    };

    /* ----- events ----- */
    area.addEventListener('input', save);
    area.addEventListener('change', save); // checklist boxes
    area.addEventListener('keyup', updateStates);
    area.addEventListener('mouseup', updateStates);
    area.addEventListener('paste', e => {
        e.preventDefault();
        insertFrom(e.clipboardData);
    });
    // Moving text within the editor stays native; anything from outside comes in as plain text.
    let draggingOwnContent = false;
    area.addEventListener('dragstart', () => { draggingOwnContent = true; });
    area.addEventListener('dragend', () => { draggingOwnContent = false; });
    area.addEventListener('drop', e => {
        if (draggingOwnContent) return;
        e.preventDefault();
        ensureSelection();
        insertFrom(e.dataTransfer);
    });
    area.addEventListener('click', e => {
        // Links open with Ctrl or Cmd, so their text can still be edited.
        const link = e.target.closest('a');
        if (link && (e.ctrlKey || e.metaKey)) window.open(link.href, '_blank', 'noopener');
    });
    area.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey && leaveChecklist()) {
            e.preventDefault();
            save();
            return;
        }
        const cell = closest('td, th');
        if (e.key !== 'Tab' || !cell) return;
        e.preventDefault();
        const table = cell.closest('table');
        const cells = Array.from(table.querySelectorAll('th, td'));
        let next = cells[cells.indexOf(cell) + (e.shiftKey ? -1 : 1)];
        if (!next && !e.shiftKey) {
            next = addRow(table).cells[0];
            save();
        }
        if (next) placeCaret(next);
    });

    const row = document.createElement('div');
    row.className = 'ka-panel-row';
    row.append(status);
    if (extra) row.append(extra);

    // Only one of toolbar and hint is visible (styles, class ka-free).
    element.append(toolbar, plusHint, linkRow, area, row);
    setText(notes[adId] || '');
    return { element, area, setText };
}

// Checklist entries (also new ones made with Enter) get a box that can be ticked.
function kaPrepareTasks(area) {
    area.querySelectorAll('li.ka-md-task').forEach(item => item.parentElement.classList.add('ka-md-checklist'));
    area.querySelectorAll('ul.ka-md-checklist > li').forEach(item => {
        item.classList.add('ka-md-task');
        let box = item.querySelector(':scope > input[type="checkbox"]');
        if (!box) {
            box = document.createElement('input');
            box.type = 'checkbox';
            const selection = window.getSelection();
            const caretAtStart = selection.rangeCount > 0 && selection.anchorNode === item && selection.anchorOffset === 0;
            item.prepend(box);
            if (caretAtStart) selection.collapse(item, 1);
        }
        box.disabled = false;
        box.contentEditable = 'false';
    });
    // A list that is no checklist any more must not keep the styling.
    area.querySelectorAll('li.ka-md-task').forEach(item => {
        if (!item.querySelector(':scope > input[type="checkbox"]')) item.classList.remove('ka-md-task');
    });
}

// Without a line after it, the caret cannot be placed below a table at the end.
function kaKeepLineAfterTable(area) {
    if (area.lastElementChild?.tagName === 'TABLE') {
        area.appendChild(kaMdElement('p', document.createElement('br')));
    }
}
