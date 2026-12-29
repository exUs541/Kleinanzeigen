/**
 * Kleinanzeigen Plus - Card actions
 * Favorites, notes and the message draft, on result cards and on the listing page.
 * Needs note-markdown.js, note-editor.js and tags.js. Loaded before content.js and uses its state (settings, favorites, notes, STORAGE_KEYS)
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
    if (settings.enableTags) {
        bar.appendChild(kaButton('ka-action ka-action-tags', 'tag', 'Tags',
            () => kaTogglePanel(ad, 'tags', () => kaBuildTagPanel(ad, adId))));
    }
    const url = ad.dataset.href || ad.querySelector(KA_TITLE_LINK_SELECTOR)?.getAttribute('href');
    if (settings.enableCardMessages && url) {
        bar.appendChild(kaButton('ka-action ka-action-message', 'message', 'Anschreiben',
            () => kaTogglePanel(ad, 'message', () => kaPlusOnly('Anschreiben aus der Liste', () => kaBuildMessagePanel(adId, url)))));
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

    kaRefreshCardTags(column, bar, adId);

    // While the note is being edited, the editor takes the place of the note.
    const editing = column.querySelector(':scope > .ka-card-panel[data-type="note"] .ka-editor');
    const text = settings.enableNotes && !editing ? notes[adId] : '';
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
            kaTogglePanel(ad, 'note', () => kaBuildNotePanel(ad, adId));
        });
        column.insertBefore(note, bar || null);
    }
    kaRenderNote(note, text);
}

function kaRefreshCardTags(column, bar, adId) {
    const tags = settings.enableTags ? kaTagsOfAd(adId) : [];
    let row = column.querySelector(':scope > .ka-card-tags');
    if (tags.length === 0) {
        row?.remove();
        return;
    }
    if (!row) {
        row = document.createElement('div');
        row.className = 'ka-tag-row ka-card-tags';
        column.insertBefore(row, column.querySelector(':scope > .ka-list-note') || bar || null);
    }
    if (row.dataset.kaTags === tags.join('\n')) return;
    row.dataset.kaTags = tags.join('\n');
    row.replaceChildren(...tags.map(name => kaTagChip(name)));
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
        const { kaEditor, dataset } = section;
        const text = notes[dataset.kaAdId] || '';
        // Never replace what is being typed.
        if (!kaEditor.area.contains(document.activeElement) && kaDomToMarkdown(kaEditor.area) !== text) {
            kaEditor.setText(text);
        }
    });
    document.querySelectorAll('.ka-detail-tags .ka-tag-picker').forEach(picker => {
        if (!picker.contains(document.activeElement)) picker.kaRender();
    });
}

// One panel per card: the same button closes it again, another one replaces it.
// The note editor sits where the note is shown, the other panels below the buttons.
function kaTogglePanel(ad, type, build) {
    const column = kaCardColumn(ad);
    const open = column.querySelector(':scope > .ka-card-panel');
    const closeOnly = open?.dataset.type === type;
    open?.remove();
    const adId = getAdId(ad);
    if (closeOnly) {
        kaRefreshCard(ad, adId);
        return;
    }

    const panel = build();
    panel.classList.add('ka-card-panel');
    panel.dataset.type = type;
    kaIsolate(panel);
    panel.addEventListener('keydown', e => {
        if (e.key === 'Escape') kaTogglePanel(ad, type, build);
    });
    const bar = column.querySelector(':scope > .ka-card-actions');
    if (type === 'note') column.insertBefore(panel, bar || null);
    else column.appendChild(panel);
    kaRefreshCard(ad, adId);
    (panel.querySelector('[contenteditable="true"]') || panel.querySelector('textarea, input'))?.focus();
}

// In the free version a locked panel only explains itself (plus.js).
function kaPlusOnly(feature, build) {
    if (kaHasPlus()) return build();
    const panel = document.createElement('div');
    panel.appendChild(kaPlusHint(feature));
    return panel;
}

function kaBuildNotePanel(ad, adId) {
    if (!kaHasPlus()) return kaPlusOnly('Notizen aus der Liste');
    const panel = document.createElement('div');
    const done = kaButton('ka-action', 'check', 'Fertig',
        () => kaTogglePanel(ad, 'note', () => kaBuildNotePanel(ad, adId)));
    panel.appendChild(kaCreateNoteEditor(adId, undefined, done).element);
    return panel;
}

function kaBuildTagPanel(ad, adId) {
    const panel = document.createElement('div');
    panel.appendChild(kaBuildTagPicker(
        () => kaTagsOfAd(adId),
        tags => kaSetAdTags(adId, () => kaReadCardInfo(ad), tags)));
    return panel;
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
    const tagChange = changes[STORAGE_KEYS.AD_TAGS];
    if (favoriteChange) favorites = favoriteChange.newValue || {};
    if (noteChange) notes = noteChange.newValue || {};
    if (tagChange) adTags = tagChange.newValue || {};
    if (changes[STORAGE_KEYS.TAGS]) tagNames = changes[STORAGE_KEYS.TAGS].newValue || [];
    if (changes[STORAGE_KEYS.SEARCHES]) {
        savedSearches = changes[STORAGE_KEYS.SEARCHES].newValue || {};
        kaRefreshSearchButton();
    }
    if (favoriteChange || noteChange || tagChange) kaRefreshAll();
    if (noteChange) handleWatchlistPage();
});

// Pictures of deleted notes are removed once per page view.
kaCleanupNoteImages().catch(e => console.debug('KA Plus: picture cleanup', e));

// A purchase (or a restored one) swaps the hints on the detail page for the real controls.
kaInitPlus(() => document.querySelectorAll('.ka-detail-tags').forEach(box => {
    box.replaceChildren(kaBuildTagPicker(
        () => kaTagsOfAd(box.dataset.kaAdId),
        tags => kaSetAdTags(box.dataset.kaAdId, kaReadDetailInfo, tags)));
}));
