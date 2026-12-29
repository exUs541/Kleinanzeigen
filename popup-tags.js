/**
 * Kleinanzeigen Plus - Popup: managing tags
 * The list of all tags (rename, merge, delete, add) and the editor of a single entry in the
 * collection. Needs tags.js; uses STORAGE_KEYS, updateUI and the collection state of popup.js.
 */

let tagManagerOpen = false;

function renderTagManager(data) {
    const toggle = document.getElementById('manage-tags');
    const panel = document.getElementById('tag-manager');
    kaSetIconLabel(toggle, tagManagerOpen ? 'check' : 'pencil', tagManagerOpen ? 'Fertig' : 'Tags verwalten', 13);
    toggle.setAttribute('aria-expanded', String(tagManagerOpen));
    toggle.onclick = () => {
        tagManagerOpen = !tagManagerOpen;
        renderCollection(data);
    };
    panel.hidden = !tagManagerOpen;
    if (!tagManagerOpen) {
        panel.replaceChildren();
        return;
    }
    // The manager lists the tags itself, so the filter chips are not shown twice.
    document.getElementById('tag-filter').hidden = true;

    const tags = data[STORAGE_KEYS.TAGS] || [];
    const entries = [...Object.values(data[STORAGE_KEYS.AD_TAGS] || {}), ...Object.values(data[STORAGE_KEYS.SEARCHES] || {})];
    const uses = name => entries.filter(entry => entry.tags?.includes(name)).length;
    panel.replaceChildren(...tags.map(name => buildTagRow(name, uses(name), tags)), buildNewTagRow(tags));
}

// "wohnung" means an existing tag "Wohnung".
function findTag(tags, typed, except) {
    return tags.find(tag => tag !== except && tag.toLowerCase() === typed.toLowerCase());
}

function buildTagInput(value, label) {
    const input = document.createElement('input');
    input.type = 'text';
    input.value = value;
    input.maxLength = KA_TAG_MAX_LENGTH;
    input.setAttribute('aria-label', label);
    return input;
}

async function renameTag(from, to) {
    if (collectionTag === from) collectionTag = to;
    await kaRenameTag(from, to);
    await updateUI();
}

function buildTagRow(name, count, tags) {
    const row = document.createElement('div');
    row.className = 'tag-manager-row';

    const dot = document.createElement('span');
    dot.className = `tag-dot ka-tag-${kaTagColor(name)}`;

    // Saved with Enter or on leaving the field.
    const input = buildTagInput(name, `Tag „${name}“ umbenennen`);
    input.addEventListener('change', () => {
        row.querySelector('.tag-merge')?.remove();
        const typed = input.value.trim();
        if (!typed) input.value = name;
        if (!typed || typed === name) return;
        const twin = findTag(tags, typed, name);
        if (twin) row.append(buildMergeQuestion(input, name, twin));
        else renameTag(name, typed);
    });
    input.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        e.preventDefault(); // keeps the popup open
        input.value = name;
        input.blur();
    });

    const uses = document.createElement('span');
    uses.className = 'tag-count';
    uses.textContent = count === 1 ? '1 Eintrag' : `${count} Einträge`;

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn-icon';
    remove.title = `Tag „${name}“ löschen`;
    remove.setAttribute('aria-label', remove.title);
    remove.innerHTML = ICON_TRASH;
    remove.onclick = () => kaArmConfirm(remove, {
        label: `Tag „${name}“ löschen`,
        onConfirm: async () => {
            await kaDeleteTag(name); // listings and searches themselves stay
            await updateUI();
        }
    });

    row.append(dot, input, uses, remove);
    return row;
}

function buildMergeQuestion(input, from, into) {
    const question = document.createElement('div');
    question.className = 'tag-merge';
    const text = document.createElement('span');
    text.textContent = `„${into}“ gibt es schon.`;
    const merge = document.createElement('button');
    merge.type = 'button';
    merge.className = 'link-btn';
    merge.textContent = 'Zusammenführen';
    merge.onclick = () => renameTag(from, into);
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'link-btn';
    cancel.textContent = 'Abbrechen';
    cancel.onclick = () => {
        input.value = from;
        question.remove();
    };
    question.append(text, merge, cancel);
    return question;
}

function buildNewTagRow(tags) {
    const row = document.createElement('div');
    row.className = 'tag-manager-row';
    const input = buildTagInput('', 'Neuer Tag');
    input.placeholder = 'Neuer Tag, dann Enter';
    input.addEventListener('keydown', async e => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const typed = input.value.trim();
        if (!typed || findTag(tags, typed)) return;
        await kaRememberTag(typed);
        await updateUI();
        document.querySelector('#tag-manager [aria-label="Neuer Tag"]')?.focus();
    });
    row.append(input);
    return row;
}

/**
 * Pencil button on an entry of the collection: opens its tags (and, for a search, its name)
 * right below the entry.
 * @param {HTMLElement} item  the list item
 * @param {Object} entry      title, tags and the editor's save functions
 */
function addEntryEditor(item, entry) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn-icon edit-entry-btn';
    button.title = 'Bearbeiten';
    button.setAttribute('aria-label', `${entry.title} bearbeiten`);
    button.innerHTML = kaIcon('pencil', 14);

    const actions = document.createElement('div');
    actions.className = 'entry-actions';
    const removeButton = item.querySelector('.remove-entry-btn');
    actions.append(button, ...(removeButton ? [removeButton] : []));
    item.append(actions);

    button.onclick = () => {
        if (item.querySelector('.entry-editor')) {
            updateUI();
            return;
        }
        item.closest('.list-container').classList.add('is-editing');
        // The editor shows the tags and the name itself, so they are not on screen twice.
        item.querySelector('.ka-tag-row')?.remove();
        item.append(buildEntryEditor(entry));
        if (entry.editor.saveName) {
            // The name field takes the place of the title.
            const title = item.querySelector('.list-item-title');
            title.hidden = true;
            title.before(buildNameInput(entry));
        }
        item.querySelector('input').focus();
    };
}

function buildNameInput(entry) {
    const name = document.createElement('input');
    name.type = 'text';
    name.value = entry.editor.name;
    name.maxLength = 120;
    name.setAttribute('aria-label', 'Name der Suche');
    name.addEventListener('change', () => {
        const typed = name.value.trim();
        if (typed) entry.editor.saveName(typed);
        else name.value = entry.editor.name;
    });
    return name;
}

function buildEntryEditor(entry) {
    const editor = document.createElement('div');
    editor.className = 'entry-editor';

    let selected = entry.tags || [];
    editor.append(kaBuildTagPicker(() => selected, async tags => {
        selected = tags;
        await entry.editor.saveTags(tags);
    }));

    const done = document.createElement('button');
    done.type = 'button';
    done.className = 'link-btn';
    done.textContent = 'Fertig';
    done.onclick = () => updateUI();
    editor.append(done);
    return editor;
}
