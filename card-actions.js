/**
 * Kleinanzeigen Plus - Card actions
 * Favorites, notes and the message draft, on result cards and on the listing page.
 * Needs note-markdown.js. Loaded before content.js and uses its state (settings, favorites, notes, STORAGE_KEYS)
 * at call time.
 */

const KA_CONTACT_DRAFT_TTL_MS = 2 * 60 * 1000;
const KA_CONTACT_WAIT_MS = 15000;
const KA_CONTACT_RETRY_MS = 500;
const KA_CONTACT_SETTLE_MS = 1000;
const KA_TITLE_LINK_SELECTOR = '.aditem-main--middle--title-container a, h2 a, h3 a, a.ellipsis';

// The page opens a listing on a card click, so events of our controls must not reach the card.
function kaIsolate(element) {
    ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'keydown', 'keyup']
        .forEach(type => element.addEventListener(type, e => e.stopPropagation()));
}

function kaButton(className, iconName, text, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    kaSetIconLabel(btn, iconName, text, 14);
    btn.addEventListener('click', e => {
        e.preventDefault();
        onClick(btn);
    });
    return btn;
}

// Reads before writing, so entries saved in another tab are not lost.
async function kaUpdateEntry(key, adId, value) {
    const data = await chrome.storage.local.get(key);
    const map = data[key] || {};
    if (value) map[adId] = value;
    else delete map[adId];
    await chrome.storage.local.set({ [key]: map });
    return map;
}

/* ---------- Favorites ---------- */

async function kaToggleFavorite(adId, readInfo) {
    const entry = favorites[adId] ? null : { ...readInfo(), addedAt: Date.now() };
    favorites = await kaUpdateEntry(STORAGE_KEYS.FAVORITES, adId, entry);
    kaRefreshAll();
}

function kaRenderFavoriteButton(btn, isFavorite, size) {
    if (btn.dataset.kaFavorite === String(isFavorite)) return;
    btn.dataset.kaFavorite = String(isFavorite);
    btn.classList.toggle('ka-is-favorite', isFavorite);
    btn.setAttribute('aria-pressed', String(isFavorite));
    btn.title = isFavorite ? 'Aus den Favoriten entfernen' : 'Als Favorit merken';
    kaSetIconLabel(btn, 'heart', isFavorite ? 'Favorit' : 'Favorisieren', size);
}

function kaBuildDetailFavoriteButton(adId) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ka-detail-btn ka-detail-btn-favorite';
    btn.dataset.kaAdId = adId;
    btn.addEventListener('click', () => kaToggleFavorite(adId, kaReadDetailInfo));
    kaRenderFavoriteButton(btn, Boolean(favorites[adId]), 20);
    return btn;
}

function kaReadCardInfo(ad) {
    const link = ad.querySelector(KA_TITLE_LINK_SELECTOR);
    const price = ad.querySelector('.aditem-main--middle--price-shipping--price, p.text-secondary');
    const location = ad.querySelector('.aditem-main--top--left') ||
                     kaCardColumn(ad).firstElementChild?.firstElementChild;
    return {
        title: (link?.textContent.trim() || '').slice(0, 200),
        url: ad.dataset.href || link?.getAttribute('href') || '',
        price: (price?.textContent.trim().replace(/\s+/g, ' ') || '').slice(0, 40),
        // The first line only: further lines hold badges such as the seller rating.
        location: ((location?.innerText || '').split('\n')[0].trim()).slice(0, 80)
    };
}

function kaReadDetailInfo() {
    const titleEl = document.querySelector('#viewad-title');
    // Status words such as "Reserviert" sit in child elements; the title is the text itself.
    const ownText = Array.from(titleEl?.childNodes || [])
        .filter(node => node.nodeType === Node.TEXT_NODE)
        .map(node => node.textContent)
        .join(' ')
        .trim();
    const text = selector => (document.querySelector(selector)?.textContent || '').trim().replace(/\s+/g, ' ');
    return {
        title: (ownText || text('#viewad-title') || document.title).slice(0, 200),
        url: window.location.pathname,
        price: text('#viewad-price').slice(0, 40),
        location: text('#viewad-locality').slice(0, 80)
    };
}

/* ---------- Result cards ---------- */

function kaCardColumn(ad) {
    return ad.querySelector('.aditem-main') || ad.children[1] || ad;
}

function kaRenderCardActions(ad, adId) {
    const column = kaCardColumn(ad);
    if (column.querySelector(':scope > .ka-card-actions')) return;

    // The buttons belong to result lists only. Elsewhere (similar ads, own ads) the card just
    // shows the favorite highlight and the note.
    if (!isSearchResultsPage()) {
        kaRefreshCard(ad, adId);
        return;
    }

    const bar = document.createElement('div');
    bar.className = 'ka-card-actions';
    kaIsolate(bar);

    if (settings.enableFavorites) {
        const favoriteBtn = document.createElement('button');
        favoriteBtn.type = 'button';
        favoriteBtn.className = 'ka-action ka-action-favorite';
        favoriteBtn.addEventListener('click', e => {
            e.preventDefault();
            kaToggleFavorite(adId, () => kaReadCardInfo(ad));
        });
        bar.appendChild(favoriteBtn);
    }
    if (settings.enableNotes) {
        bar.appendChild(kaButton('ka-action ka-action-note', 'pencil', 'Notiz',
            () => kaTogglePanel(ad, 'note', () => kaBuildNotePanel(ad, adId))));
    }
    const url = ad.dataset.href || ad.querySelector(KA_TITLE_LINK_SELECTOR)?.getAttribute('href');
    if (settings.enableCardMessages && url) {
        bar.appendChild(kaButton('ka-action ka-action-message', 'message', 'Anschreiben',
            () => kaTogglePanel(ad, 'message', () => kaBuildMessagePanel(adId, url))));
    }
    if (bar.children.length > 0) column.appendChild(bar);
    kaRefreshCard(ad, adId);
}

// Applies the stored favorite and note to a card. Safe to call repeatedly.
function kaRefreshCard(ad, adId) {
    const column = kaCardColumn(ad);
    const bar = column.querySelector(':scope > .ka-card-actions');

    const isFavorite = settings.enableFavorites && Boolean(favorites[adId]);
    ad.classList.toggle('ka-favorite', isFavorite);
    const favoriteBtn = bar?.querySelector('.ka-action-favorite');
    if (favoriteBtn) kaRenderFavoriteButton(favoriteBtn, isFavorite, 14);

    const heading = ad.querySelector('.aditem-main--middle--title-container, h2, h3');
    let badge = heading?.querySelector('.ka-favorite-badge');
    if (isFavorite && heading && !badge) {
        badge = document.createElement('span');
        badge.className = 'ka-favorite-badge';
        kaSetIconLabel(badge, 'heart', 'Favorit', 11);
        heading.prepend(badge);
    } else if (!isFavorite) {
        badge?.remove();
    }

    const text = settings.enableNotes ? notes[adId] : '';
    let note = column.querySelector(':scope > .ka-list-note');
    if (!text) {
        note?.remove();
        return;
    }
    if (!note) {
        note = document.createElement('div');
        note.className = 'ka-list-note';
        note.title = 'Notiz bearbeiten';
        kaIsolate(note);
        note.addEventListener('click', e => {
            // Links and pictures inside the note do their own thing.
            if (e.target.closest('a, img')) return;
            const open = column.querySelector(':scope > .ka-card-panel')?.dataset.type === 'note';
            if (!open) kaTogglePanel(ad, 'note', () => kaBuildNotePanel(ad, adId));
        });
        column.insertBefore(note, bar || null);
    }
    kaRenderNote(note, text);
}

// Rebuilt only when the text changed, so pictures do not flicker.
function kaRenderNote(container, text) {
    if (container.dataset.kaText === text) return;
    container.dataset.kaText = text;
    const label = document.createElement('strong');
    label.className = 'ka-note-label';
    label.textContent = 'Meine Notiz';
    const body = document.createElement('div');
    body.className = 'ka-md';
    body.append(kaRenderMarkdown(text));
    container.replaceChildren(label, body);
}

function kaRefreshAll() {
    document.querySelectorAll('article[data-ka-processed]').forEach(ad => {
        const adId = getAdId(ad);
        if (adId) kaRefreshCard(ad, adId);
    });
    document.querySelectorAll('.ka-detail-btn-favorite').forEach(btn =>
        kaRenderFavoriteButton(btn, Boolean(favorites[btn.dataset.kaAdId]), 20));
    document.querySelectorAll('.ka-note-section').forEach(section => {
        const adId = section.dataset.kaAdId;
        const textarea = section.querySelector('textarea');
        if (textarea !== document.activeElement) textarea.value = notes[adId] || '';
        kaRenderNote(section.querySelector('.ka-note-preview'), notes[adId] || '');
    });
}

// One panel per card: the same button closes it again, the other one replaces it.
function kaTogglePanel(ad, type, build) {
    const column = kaCardColumn(ad);
    const open = column.querySelector(':scope > .ka-card-panel');
    const closeOnly = open?.dataset.type === type;
    open?.remove();
    if (closeOnly) return;

    const panel = build();
    panel.classList.add('ka-card-panel');
    panel.dataset.type = type;
    kaIsolate(panel);
    panel.addEventListener('keydown', e => {
        if (e.key === 'Escape') kaTogglePanel(ad, type, build);
    });
    column.appendChild(panel);
    panel.querySelector('textarea').focus();
}

function kaBuildNotePanel(ad, adId) {
    const panel = document.createElement('div');
    const done = kaButton('ka-action', 'check', 'Fertig',
        () => kaTogglePanel(ad, 'note', () => kaBuildNotePanel(ad, adId)));
    panel.append(...kaBuildNoteEditor(adId, () => kaRefreshCard(ad, adId), done));
    return panel;
}

// Text field plus "add picture" for a note. Saves while typing; pictures can also be pasted
// or dropped into the field. Returns the elements to place.
function kaBuildNoteEditor(adId, onSaved, extraButton = null) {
    const textarea = document.createElement('textarea');
    textarea.className = 'ka-note-textarea';
    textarea.placeholder = 'Notiz zu diesem Inserat... **fett**, - Liste, [Link](https://...), Bilder einfügen';
    textarea.setAttribute('aria-label', 'Notiz zu diesem Inserat (Markdown)');
    textarea.value = notes[adId] || '';

    const hint = document.createElement('span');
    hint.className = 'ka-panel-hint';
    hint.setAttribute('role', 'status');
    hint.textContent = 'Markdown. Wird automatisch gespeichert.';

    const save = async () => {
        try {
            notes = await kaUpdateEntry(STORAGE_KEYS.NOTES, adId, textarea.value.trim());
            onSaved();
        } catch (e) {
            hint.textContent = 'Nicht gespeichert: Der Speicher der Erweiterung ist voll.';
        }
    };
    textarea.addEventListener('input', save);

    const addImages = async files => {
        for (const file of files) {
            try {
                const id = await kaStoreNoteImage(file);
                kaInsertAtCursor(textarea, `![Bild](ka-img:${id})`);
                await save();
            } catch (e) {
                hint.textContent = 'Das Bild konnte nicht gespeichert werden.';
            }
        }
    };
    const imagesOf = data => Array.from(data?.files || []).filter(file => file.type.startsWith('image/'));
    const takeImages = (event, data) => {
        const files = imagesOf(data);
        if (files.length === 0) return;
        event.preventDefault();
        addImages(files);
    };
    textarea.addEventListener('paste', e => takeImages(e, e.clipboardData));
    textarea.addEventListener('drop', e => takeImages(e, e.dataTransfer));

    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = 'image/*';
    picker.multiple = true;
    picker.hidden = true;
    picker.addEventListener('change', () => {
        addImages(imagesOf(picker));
        picker.value = '';
    });

    const buttons = document.createElement('span');
    buttons.className = 'ka-panel-buttons';
    buttons.append(kaButton('ka-action', 'image', 'Bild', () => picker.click()), picker);
    if (extraButton) buttons.append(extraButton);

    const row = document.createElement('div');
    row.className = 'ka-panel-row';
    row.append(hint, buttons);
    return [textarea, row];
}

function kaInsertAtCursor(textarea, text) {
    const { selectionStart: start, selectionEnd: end, value } = textarea;
    const before = value.slice(0, start);
    const insert = (before && !before.endsWith('\n') ? '\n' : '') + text + '\n';
    textarea.setRangeText(insert, start, end, 'end');
}

/* ---------- Message to the seller ---------- */

// Kleinanzeigen does not allow its pages inside frames and protects sending with its own
// checks. So the text is written here, the listing opens with the site's message window
// already filled in, and the user sends it there.
function kaBuildMessagePanel(adId, url) {
    const panel = document.createElement('div');

    const textarea = document.createElement('textarea');
    textarea.className = 'ka-note-textarea';
    textarea.placeholder = 'Nachricht an den Verkäufer...';
    textarea.setAttribute('aria-label', 'Nachricht an den Verkäufer');

    const snippets = document.createElement('div');
    snippets.className = 'ka-panel-snippets';
    (settings.chatSnippets || []).filter(Boolean).forEach(snippet => {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'ka-snippet-pill';
        pill.textContent = snippet;
        pill.addEventListener('click', () => {
            textarea.value = textarea.value ? `${textarea.value.trimEnd()} ${snippet}` : snippet;
            textarea.focus();
        });
        snippets.appendChild(pill);
    });

    const row = document.createElement('div');
    row.className = 'ka-panel-row';
    const hint = document.createElement('span');
    hint.className = 'ka-panel-hint';
    hint.setAttribute('role', 'status');
    hint.textContent = 'Öffnet das Nachrichtenfenster mit deinem Text. Dort nur noch senden.';
    row.append(hint, kaButton('ka-action ka-action-primary', 'message', 'Nachricht öffnen', async () => {
        const text = textarea.value.trim();
        if (!text) {
            textarea.focus();
            return;
        }
        if (!await kaOpenContactWindow(adId, url, text)) {
            hint.textContent = 'Das Fenster wurde blockiert. Bitte Pop-ups für kleinanzeigen.de erlauben.';
        }
    }));

    panel.append(snippets, textarea, row);
    return panel;
}

async function kaOpenContactWindow(adId, url, text) {
    const target = new URL(url, window.location.origin);
    if (target.origin !== window.location.origin) return false;
    await chrome.storage.local.set({
        [STORAGE_KEYS.CONTACT_DRAFT]: { adId, text, createdAt: Date.now() }
    });
    const opened = window.open(target.href, 'ka-contact', 'popup,width=1100,height=850');
    opened?.focus();
    return Boolean(opened);
}

let kaContactDraftChecked = false;

// Listing page: if a message was written on a result card for this ad, fill it in.
async function kaRunContactDraft(adId) {
    if (kaContactDraftChecked) return;
    kaContactDraftChecked = true;

    const key = STORAGE_KEYS.CONTACT_DRAFT;
    const draft = (await chrome.storage.local.get(key))[key];
    if (!draft || draft.adId !== adId) return;
    await chrome.storage.local.remove(key);
    if (Date.now() - draft.createdAt > KA_CONTACT_DRAFT_TTL_MS) return;

    let field = await kaOpenMessageField();
    if (!field) {
        kaShowDraftFallback(draft.text);
        return;
    }
    kaFillField(field, draft.text);
    // The form can still be loading and replace the field; fill it once more then.
    await kaDelay(KA_CONTACT_SETTLE_MS);
    field = kaFindMessageField();
    if (field && !field.value) kaFillField(field, draft.text);
}

function kaDelay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function kaFindMessageField() {
    return Array.from(document.querySelectorAll('dialog textarea, [role="dialog"] textarea'))
        .find(field => field.getClientRects().length > 0) || null;
}

// The site's button only reacts once its own script has loaded, so it is clicked until the
// message field shows up.
async function kaOpenMessageField() {
    const deadline = Date.now() + KA_CONTACT_WAIT_MS;
    while (Date.now() < deadline) {
        const field = kaFindMessageField();
        if (field) return field;
        document.querySelector('#viewad-contact-button')?.click();
        await kaDelay(KA_CONTACT_RETRY_MS);
    }
    return null;
}

function kaFillField(field, text) {
    // The native setter plus an input event is what the page's form framework listens to.
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.focus();
}

function kaShowDraftFallback(text) {
    const bar = document.createElement('div');
    bar.className = 'ka-draft-fallback';
    bar.setAttribute('role', 'status');
    const message = document.createElement('span');
    message.textContent = 'Das Nachrichtenfenster ließ sich nicht öffnen. Bist du angemeldet?';
    const copy = kaButton('ka-action', 'clipboardList', 'Text kopieren', async btn => {
        await navigator.clipboard.writeText(text);
        kaSetIconLabel(btn, 'check', 'Kopiert', 14);
    });
    const close = kaButton('ka-action', 'x', 'Schließen', () => bar.remove());
    bar.append(message, copy, close);
    document.body.appendChild(bar);
}

// Favorites and notes changed in another tab or in the popup show up without a reload.
chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !isInitialized) return;
    const favoriteChange = changes[STORAGE_KEYS.FAVORITES];
    const noteChange = changes[STORAGE_KEYS.NOTES];
    if (favoriteChange) favorites = favoriteChange.newValue || {};
    if (noteChange) notes = noteChange.newValue || {};
    if (favoriteChange || noteChange) kaRefreshAll();
});

// Pictures of deleted notes are removed once per page view.
kaCleanupNoteImages().catch(e => console.debug('KA Plus: picture cleanup', e));
