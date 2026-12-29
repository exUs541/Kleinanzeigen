/**
 * Kleinanzeigen Plus - Popup Script
 * Manages configuration settings, tabs, blocked users, templates, and quick snippets.
 */

const STORAGE_KEYS = {
    SETTINGS: 'ka_settings',
    BLOCKED_USERS: 'ka_blocked_users',
    HIDDEN_ADS: 'ka_hidden_ads',
    SEEN_ADS: 'ka_seen_ads',
    TEMPLATES: 'ka_templates',
    NEW_FEATURES_SEEN: 'ka_new_features_seen',
    HIDDEN_META: 'ka_hidden_meta',
    WATCHLIST: 'ka_watchlist',
    NOTES: 'ka_notes',
    TAGS: 'ka_tags',
    AD_TAGS: 'ka_ad_tags',
    SEARCHES: 'ka_searches'
};

// Features that show a "Neu" tag in the popup until the user touches their switch once.
const NEW_FEATURES = ['hideNearbyResults', 'enableTitleFilter', 'showSellerRating', 'enableRatingFilter', 'fillPages', 'enableFavorites', 'enableCardMessages', 'enableTags', 'markSeenAds'];

const DEFAULT_SETTINGS = {
    hideSponsored: true,
    hideTopAds: false,
    shiftTopAdsBottom: true,
    enableTitleFilter: false,
    blacklistKeywords: [],
    enableImagePreviews: true,
    enableMaps: true,
    enablePriceCompare: true,
    enableNotes: true,
    markSeenAds: true,
    // How seen and favorite listings look (popup, tab "Hilfen").
    seenLabel: true,
    seenDim: true,
    seenColor: '#85b014',
    favoriteFrame: true,
    favoriteBadge: true,
    favoriteColor: '#e11d48',
    enableFavorites: true,
    enableCardMessages: true,
    enableTags: true,
    enableInfiniteScroll: true,
    hideNearbyResults: false,
    showSellerRating: false,
    enableRatingFilter: false,
    hiddenRatings: { top: false, ok: false, naja: false, none: false },
    fillPages: false,
    chatSnippets: [
        "Hallo, ist das noch zu haben?",
        "Ich habe Interesse daran. Wann könnte ich es abholen?",
        "Ist ein Versand möglich und was würde er kosten?",
        "Was wäre Ihr letzter Preis inkl. Versand?"
    ]
};

let currentSettings = { ...DEFAULT_SETTINGS };

const ICON_TRASH = kaIcon('trash', 15);

// Names, titles and categories come from kleinanzeigen.de, so they are never trusted as HTML.
function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

document.addEventListener('DOMContentLoaded', async () => {
    document.getElementById('version').textContent = 'v' + chrome.runtime.getManifest().version;
    initTabs();
    await loadSettings();
    await updateUI();
    bindSettingsControls();
    kaSetIconLabel(document.getElementById('add-snippet-btn'), 'plus', 'Antwort hinzufügen', 14);
    await initNewFeatureTags();
    await initMasterSwitch();
});

// 0. Master switch: while it is off the content script does nothing on kleinanzeigen.de.
// The content script reads the switch when a page loads, so a tab that is already open shows
// a small "reload" hint of its own as soon as the switch changes.
async function initMasterSwitch() {
    const toggle = document.getElementById('master-toggle');
    const note = document.getElementById('off-note');
    const noteText = document.getElementById('off-note-text');
    let changed = false;

    const render = (on) => {
        toggle.checked = on;
        document.body.classList.toggle('ext-off', !on);
        document.querySelector('.tabs-nav').inert = !on;
        document.querySelector('main').inert = !on;
        document.querySelector('.footer').inert = !on;
        note.hidden = on && !changed;
        noteText.textContent = on
            ? 'Kleinanzeigen Plus ist an. Geöffnete Seiten brauchen einmal "Neu laden".'
            : 'Kleinanzeigen Plus ist aus. Die Seiten bleiben, wie Kleinanzeigen sie zeigt.';
    };

    const stored = await chrome.storage.local.get('extensionEnabled');
    render(stored.extensionEnabled !== false);
    toggle.addEventListener('change', async () => {
        changed = true;
        await chrome.storage.local.set({ extensionEnabled: toggle.checked });
        render(toggle.checked);
    });
}

// "Neu" tags: shown next to a new feature until its switch is touched once.
async function initNewFeatureTags() {
    const data = await chrome.storage.local.get(STORAGE_KEYS.NEW_FEATURES_SEEN);
    const seen = new Set(data[STORAGE_KEYS.NEW_FEATURES_SEEN] || []);

    document.querySelectorAll('.new-tag[data-feature]').forEach(tag => {
        const feature = tag.dataset.feature;
        if (!NEW_FEATURES.includes(feature) || seen.has(feature)) return;
        tag.hidden = false;

        const input = tag.closest('.toggle-container')?.querySelector('input');
        input?.addEventListener('change', async () => {
            tag.hidden = true;
            seen.add(feature);
            await chrome.storage.local.set({ [STORAGE_KEYS.NEW_FEATURES_SEEN]: [...seen] });
        }, { once: true });
    });
}

// The keyword list is only editable while the title filter is switched on.
function renderTitleFilterState() {
    const on = document.getElementById('opt-title-filter').checked;
    document.getElementById('title-filter-fields').classList.toggle('is-disabled', !on);
    document.getElementById('blacklist-input').disabled = !on;
}

// 1. Tab Switching Logic
function initTabs() {
    const tabs = document.querySelectorAll('.tab-btn');
    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            tabs.forEach(t => {
                t.classList.remove('active');
                t.setAttribute('aria-selected', 'false');
            });
            document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));

            tab.classList.add('active');
            tab.setAttribute('aria-selected', 'true');
            const targetId = tab.dataset.tab;
            document.getElementById(targetId).classList.add('active');
        });
    });
}

// 2. Load settings from storage
async function loadSettings() {
    const data = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
    if (data[STORAGE_KEYS.SETTINGS]) {
        currentSettings = { ...DEFAULT_SETTINGS, ...data[STORAGE_KEYS.SETTINGS] };
    } else {
        currentSettings = { ...DEFAULT_SETTINGS };
        await saveSettings();
    }
}

// 3. Save settings to storage
async function saveSettings() {
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: currentSettings });
}

// The rating groups can only be chosen while the rating filter is switched on.
function renderRatingFilterState() {
    const on = document.getElementById('opt-rating-filter').checked;
    const fields = document.getElementById('rating-filter-fields');
    fields.classList.toggle('is-disabled', !on);
    fields.disabled = !on;
}

// The look of a marker can only be chosen while the marker is switched on. The preview shows
// what a listing with that marker looks like right now.
function renderLookState() {
    const seenOn = document.getElementById('opt-mark-seen').checked;
    const favoriteOn = document.getElementById('opt-enable-favorites').checked;
    [['seen-look', seenOn], ['favorite-look', favoriteOn]].forEach(([id, on]) => {
        const fields = document.getElementById(id);
        fields.classList.toggle('is-disabled', !on);
        fields.disabled = !on;
    });

    const look = currentSettings;
    const seen = document.querySelector('[data-preview="seen"]');
    seen.style.setProperty('--preview-color', look.seenColor);
    seen.classList.toggle('is-dimmed', seenOn && look.seenDim);
    seen.querySelector('.preview-badge').hidden = !(seenOn && look.seenLabel);

    const favorite = document.querySelector('[data-preview="favorite"]');
    favorite.style.setProperty('--preview-color', look.favoriteColor);
    favorite.classList.toggle('is-framed', favoriteOn && look.favoriteFrame);
    const badge = favorite.querySelector('.preview-badge');
    kaSetIconLabel(badge, 'heart', 'Gemerkt', 10);
    badge.hidden = !(favoriteOn && look.favoriteBadge);
    const heart = favorite.querySelector('.preview-heart');
    kaSetIconLabel(heart, 'heart', 'Gemerkt', 11);
    heart.hidden = !favoriteOn;
}

// Filling pages only works without infinite scroll (that list has no pages to fill).
function renderFillPagesState() {
    const scrollOn = document.getElementById('opt-infinite-scroll').checked;
    document.getElementById('opt-fill-pages').disabled = scrollOn;
    document.getElementById('fill-pages-row').classList.toggle('is-disabled', scrollOn);
    document.getElementById('fill-pages-hint').hidden = !scrollOn;
}

// 4. Update UI Fields and Lists
async function updateUI() {
    // A. Bind Checkboxes and Textarea with values
    document.getElementById('opt-hide-sponsored').checked = currentSettings.hideSponsored;
    document.getElementById('opt-hide-top').checked = currentSettings.hideTopAds;
    document.getElementById('opt-shift-top').checked = currentSettings.shiftTopAdsBottom;
    document.getElementById('opt-hide-nearby').checked = currentSettings.hideNearbyResults;
    document.getElementById('opt-title-filter').checked = currentSettings.enableTitleFilter;
    document.getElementById('blacklist-input').value = currentSettings.blacklistKeywords.join('\n');
    renderTitleFilterState();
    document.getElementById('opt-show-rating').checked = currentSettings.showSellerRating;
    document.getElementById('opt-rating-filter').checked = currentSettings.enableRatingFilter;
    const hiddenRatings = { ...DEFAULT_SETTINGS.hiddenRatings, ...currentSettings.hiddenRatings };
    document.querySelectorAll('#rating-filter-fields input[data-rating]').forEach(input => {
        input.checked = Boolean(hiddenRatings[input.dataset.rating]);
    });
    renderRatingFilterState();

    document.getElementById('opt-image-previews').checked = currentSettings.enableImagePreviews;
    document.getElementById('opt-enable-maps').checked = currentSettings.enableMaps;
    document.getElementById('opt-price-compare').checked = currentSettings.enablePriceCompare;
    document.getElementById('opt-enable-notes').checked = currentSettings.enableNotes;
    document.getElementById('opt-mark-seen').checked = currentSettings.markSeenAds;
    document.querySelectorAll('input[data-look]').forEach(input => {
        input.checked = Boolean(currentSettings[input.dataset.look]);
    });
    document.querySelectorAll('.swatch input').forEach(input => {
        input.checked = input.value === currentSettings[input.name];
    });
    document.getElementById('opt-infinite-scroll').checked = currentSettings.enableInfiniteScroll;
    document.getElementById('opt-enable-favorites').checked = currentSettings.enableFavorites;
    document.getElementById('opt-card-messages').checked = currentSettings.enableCardMessages;
    document.getElementById('opt-enable-tags').checked = currentSettings.enableTags;
    document.getElementById('opt-fill-pages').checked = currentSettings.fillPages;
    renderFillPagesState();
    renderLookState();

    // B. Fetch other stored data counts
    const data = await chrome.storage.local.get([
        STORAGE_KEYS.BLOCKED_USERS,
        STORAGE_KEYS.HIDDEN_ADS,
        STORAGE_KEYS.SEEN_ADS,
        STORAGE_KEYS.TEMPLATES,
        STORAGE_KEYS.HIDDEN_META,
        STORAGE_KEYS.WATCHLIST,
        STORAGE_KEYS.NOTES,
        STORAGE_KEYS.TAGS,
        STORAGE_KEYS.AD_TAGS,
        STORAGE_KEYS.SEARCHES
    ]);

    const blocked = data[STORAGE_KEYS.BLOCKED_USERS] || [];
    const hidden = data[STORAGE_KEYS.HIDDEN_ADS] || [];
    const seen = data[STORAGE_KEYS.SEEN_ADS] || [];
    const templates = data[STORAGE_KEYS.TEMPLATES] || [];

    // C. Update Counts in UI
    document.getElementById('count-seen').innerText = seen.length;
    document.getElementById('count-hidden').innerText = hidden.length;

    // D. Render Blocked List and hidden listings
    renderBlockedList(blocked);
    renderHiddenList(hidden, data[STORAGE_KEYS.HIDDEN_META] || {});

    renderCollection(data);

    // E. Render Templates List
    renderTemplatesList(templates);

    // F. Render Chat Snippets
    renderSnippetsList();
}

// 5. Bind input event listeners to save settings on-the-fly
function bindSettingsControls() {
    const bindToggle = (id, key) => {
        const el = document.getElementById(id);
        el.onchange = async () => {
            currentSettings[key] = el.checked;
            await saveSettings();
        };
    };

    bindToggle('opt-hide-sponsored', 'hideSponsored');
    bindToggle('opt-hide-top', 'hideTopAds');
    bindToggle('opt-shift-top', 'shiftTopAdsBottom');
    bindToggle('opt-hide-nearby', 'hideNearbyResults');
    document.getElementById('opt-title-filter').addEventListener('change', renderTitleFilterState);
    bindToggle('opt-title-filter', 'enableTitleFilter');
    bindToggle('opt-show-rating', 'showSellerRating');
    document.getElementById('opt-rating-filter').addEventListener('change', renderRatingFilterState);
    bindToggle('opt-rating-filter', 'enableRatingFilter');
    document.querySelectorAll('#rating-filter-fields input[data-rating]').forEach(input => {
        input.onchange = async () => {
            currentSettings.hiddenRatings = {
                ...DEFAULT_SETTINGS.hiddenRatings,
                ...currentSettings.hiddenRatings,
                [input.dataset.rating]: input.checked
            };
            await saveSettings();
        };
    });
    
    bindToggle('opt-image-previews', 'enableImagePreviews');
    bindToggle('opt-enable-maps', 'enableMaps');
    bindToggle('opt-price-compare', 'enablePriceCompare');
    bindToggle('opt-enable-notes', 'enableNotes');
    bindToggle('opt-mark-seen', 'markSeenAds');
    ['opt-mark-seen', 'opt-enable-favorites'].forEach(id =>
        document.getElementById(id).addEventListener('change', renderLookState));
    document.querySelectorAll('input[data-look]').forEach(input => {
        input.onchange = async () => {
            currentSettings[input.dataset.look] = input.checked;
            renderLookState();
            await saveSettings();
        };
    });
    document.querySelectorAll('.swatch input').forEach(input => {
        input.onchange = async () => {
            currentSettings[input.name] = input.value;
            renderLookState();
            await saveSettings();
        };
    });
    bindToggle('opt-enable-favorites', 'enableFavorites');
    bindToggle('opt-card-messages', 'enableCardMessages');
    bindToggle('opt-enable-tags', 'enableTags');
    bindToggle('opt-infinite-scroll', 'enableInfiniteScroll');
    document.getElementById('opt-infinite-scroll').addEventListener('change', renderFillPagesState);
    bindToggle('opt-fill-pages', 'fillPages');

    const blacklistInput = document.getElementById('blacklist-input');
    blacklistInput.oninput = async () => {
        currentSettings.blacklistKeywords = blacklistInput.value
            .split('\n')
            .map(s => s.trim())
            .filter(s => s.length > 0);
        await saveSettings();
    };

    // Add snippet button
    document.getElementById('add-snippet-btn').onclick = async () => {
        currentSettings.chatSnippets.push("Neue Antwort");
        await saveSettings();
        renderSnippetsList();
    };

    // Clear lists & settings buttons
    const clearSeen = document.getElementById('clear-seen');
    clearSeen.onclick = () => kaArmConfirm(clearSeen, {
        label: 'Gesehen-Liste leeren',
        onConfirm: async () => {
            await chrome.storage.local.set({ [STORAGE_KEYS.SEEN_ADS]: [] });
            await updateUI();
        }
    });

    const clearHidden = document.getElementById('clear-hidden');
    clearHidden.onclick = () => kaArmConfirm(clearHidden, {
        label: 'Ausblend-Liste leeren',
        onConfirm: async () => {
            await chrome.storage.local.set({ [STORAGE_KEYS.HIDDEN_ADS]: [], [STORAGE_KEYS.HIDDEN_META]: {} });
            await updateUI();
        }
    });

    const resetBtn = document.getElementById('reset-settings');
    resetBtn.onclick = () => kaArmConfirm(resetBtn, {
        label: 'Einstellungen und Vorlagen zurücksetzen',
        prompt: 'Wirklich zurücksetzen?',
        onConfirm: async () => {
            currentSettings = { ...DEFAULT_SETTINGS };
            await saveSettings();
            await chrome.storage.local.set({ [STORAGE_KEYS.TEMPLATES]: [] });
            await updateUI();
        }
    });

    // The "Ausgeblendet" tile leads to the list of hidden listings.
    const hiddenTile = document.getElementById('hidden-stat');
    const openHiddenList = () => {
        document.querySelector('.tab-btn[data-tab="tab-blocked"]').click();
        document.getElementById('hidden-list-heading').scrollIntoView({ block: 'start', behavior: 'smooth' });
    };
    hiddenTile.onclick = openHiddenList;
    hiddenTile.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openHiddenList();
        }
    };
}

// 6. Blocked Users rendering
function renderBlockedList(blocked) {
    const list = document.getElementById('blocked-list');
    if (blocked.length === 0) {
        list.innerHTML = '<div class="empty-state">Keine Verkäufer blockiert</div>';
        return;
    }

    list.innerHTML = '';
    blocked.forEach(user => {
        const item = document.createElement('div');
        item.className = 'list-item';
        item.innerHTML = `
            <span class="list-item-title" title="${escapeHtml(user.name)}">${escapeHtml(user.name)}</span>
            <button class="btn-icon unblock-btn" data-id="${escapeHtml(user.id)}">Entsperren</button>
        `;
        list.appendChild(item);
    });

    list.querySelectorAll('.unblock-btn').forEach(btn => {
        btn.onclick = async () => {
            const id = btn.dataset.id;
            const data = await chrome.storage.local.get(STORAGE_KEYS.BLOCKED_USERS);
            const listData = data[STORAGE_KEYS.BLOCKED_USERS] || [];
            const filtered = listData.filter(u => u.id !== id);
            await chrome.storage.local.set({ [STORAGE_KEYS.BLOCKED_USERS]: filtered });
            updateUI();
        };
    });
}

// Hidden listings: newest first, with an undo button per entry.
// Listings hidden before titles were recorded only have an ID; they link to the ad by ID.
function renderHiddenList(hiddenIds, meta) {
    const list = document.getElementById('hidden-list');
    if (hiddenIds.length === 0) {
        list.innerHTML = '<div class="empty-state">Keine Anzeigen ausgeblendet</div>';
        return;
    }

    list.innerHTML = '';
    [...hiddenIds].reverse().forEach(id => {
        const info = meta[id] || {};
        const title = info.title || `Anzeige ${id}`;
        const path = info.url || `/s-anzeige/x/${encodeURIComponent(id)}`;
        const url = new URL(path, 'https://www.kleinanzeigen.de');
        if (url.origin !== 'https://www.kleinanzeigen.de') return; // never link anywhere else

        const item = document.createElement('div');
        item.className = 'list-item';
        item.innerHTML = `
            <a class="list-item-title hidden-ad-link" href="${escapeHtml(url.href)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(title)}">${escapeHtml(title)}</a>
            <button class="btn-icon restore-btn" data-id="${escapeHtml(id)}" title="Wieder anzeigen" aria-label="Wieder anzeigen">${kaIcon('undo', 15)}</button>
        `;
        list.appendChild(item);
    });

    list.querySelectorAll('.restore-btn').forEach(btn => {
        btn.onclick = async () => {
            const id = btn.dataset.id;
            const data = await chrome.storage.local.get([STORAGE_KEYS.HIDDEN_ADS, STORAGE_KEYS.HIDDEN_META]);
            const remaining = (data[STORAGE_KEYS.HIDDEN_ADS] || []).filter(x => x !== id);
            const metaData = data[STORAGE_KEYS.HIDDEN_META] || {};
            delete metaData[id];
            await chrome.storage.local.set({
                [STORAGE_KEYS.HIDDEN_ADS]: remaining,
                [STORAGE_KEYS.HIDDEN_META]: metaData
            });
            await updateUI();
        };
    });
}

// Collection: saved searches and listings (watch list and tagged ones), filtered by tag.
let collectionTag = null;

// Only links to kleinanzeigen.de are offered.
function siteUrl(path) {
    const url = new URL(path, 'https://www.kleinanzeigen.de');
    return url.origin === 'https://www.kleinanzeigen.de' ? url.href : null;
}

function renderCollection(data) {
    const favorites = data[STORAGE_KEYS.WATCHLIST] || {};
    const adTags = data[STORAGE_KEYS.AD_TAGS] || {};
    const notes = data[STORAGE_KEYS.NOTES] || {};
    const searches = data[STORAGE_KEYS.SEARCHES] || {};
    const tags = data[STORAGE_KEYS.TAGS] || [];
    if (!tags.includes(collectionTag)) collectionTag = null;
    renderTagFilter(tags, data);

    const matches = entry => !collectionTag || (entry.tags || []).includes(collectionTag);
    const newestFirst = entries => entries.sort(([, a], [, b]) => (b.addedAt || 0) - (a.addedAt || 0));

    renderCollectionList('searches-list', 'Keine Suchen gemerkt',
        newestFirst(Object.entries(searches).filter(([, entry]) => matches(entry))),
        ([key, entry]) => ({
            url: siteUrl(key),
            title: entry.name || key,
            tags: entry.tags,
            removeLabel: 'Suche entfernen',
            remove: () => removeEntry(STORAGE_KEYS.SEARCHES, key)
        }));

    const listings = {};
    Object.entries(favorites).forEach(([id, info]) => { listings[id] = { ...info, favorite: true }; });
    Object.entries(adTags).forEach(([id, info]) => { listings[id] = { ...info, ...listings[id], tags: info.tags }; });

    renderCollectionList('favorites-list', 'Keine Inserate gespeichert',
        newestFirst(Object.entries(listings).filter(([, entry]) => matches(entry))),
        ([id, info]) => ({
            url: siteUrl(info.url || `/s-anzeige/x/${encodeURIComponent(id)}`),
            title: info.title || `Anzeige ${id}`,
            favorite: info.favorite,
            details: [info.price, info.location].filter(Boolean).join(' · '),
            tags: info.tags,
            note: notes[id],
            // Watch list entries are removed on Kleinanzeigen; only the tags live here.
            removeLabel: info.tags ? 'Tags entfernen' : '',
            remove: () => removeEntry(STORAGE_KEYS.AD_TAGS, id)
        }));
}

async function removeEntry(key, id) {
    const data = await chrome.storage.local.get(key);
    const map = data[key] || {};
    delete map[id];
    await chrome.storage.local.set({ [key]: map });
}

function renderTagFilter(tags, data) {
    const row = document.getElementById('tag-filter');
    row.hidden = tags.length === 0;
    const chips = [null, ...tags].map(name => {
        const chip = name ? kaTagChip(name, 'button') : document.createElement('button');
        if (!name) {
            chip.className = 'ka-tag ka-tag-all';
            chip.textContent = 'Alle';
        }
        chip.type = 'button';
        chip.setAttribute('aria-pressed', String(name === collectionTag));
        chip.onclick = () => {
            collectionTag = name;
            renderCollection(data);
        };
        return chip;
    });
    row.replaceChildren(...chips);

    const deleteBtn = document.getElementById('delete-tag');
    deleteBtn.hidden = !collectionTag;
    deleteBtn.textContent = collectionTag ? `Tag „${collectionTag}“ löschen` : '';
    deleteBtn.onclick = () => kaArmConfirm(deleteBtn, {
        label: 'Tag löschen',
        onConfirm: () => deleteTag(collectionTag)
    });
}

// Removes the tag everywhere; listings and searches themselves stay.
async function deleteTag(name) {
    const data = await chrome.storage.local.get([STORAGE_KEYS.TAGS, STORAGE_KEYS.AD_TAGS, STORAGE_KEYS.SEARCHES]);
    const without = list => (list || []).filter(tag => tag !== name);
    const adTags = data[STORAGE_KEYS.AD_TAGS] || {};
    Object.entries(adTags).forEach(([id, entry]) => {
        entry.tags = without(entry.tags);
        if (entry.tags.length === 0) delete adTags[id];
    });
    const searches = data[STORAGE_KEYS.SEARCHES] || {};
    Object.values(searches).forEach(entry => { entry.tags = without(entry.tags); });
    await chrome.storage.local.set({
        [STORAGE_KEYS.TAGS]: without(data[STORAGE_KEYS.TAGS]),
        [STORAGE_KEYS.AD_TAGS]: adTags,
        [STORAGE_KEYS.SEARCHES]: searches
    });
    await updateUI();
}

function renderCollectionList(listId, emptyText, entries, describe) {
    const list = document.getElementById(listId);
    list.innerHTML = '';
    entries.map(describe).filter(entry => entry.url).forEach(entry => {
        const item = document.createElement('div');
        item.className = 'list-item';
        item.innerHTML = `
            <div class="favorite-text">
                <a class="list-item-title hidden-ad-link" href="${escapeHtml(entry.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(entry.title)}">${entry.favorite ? kaIcon('heart', 12, 'favorite-mark') : ''}${escapeHtml(entry.title)}</a>
                ${entry.details ? `<div class="template-details">${escapeHtml(entry.details)}</div>` : ''}
            </div>
            ${entry.removeLabel ? `<button class="btn-icon remove-entry-btn" title="${escapeHtml(entry.removeLabel)}" aria-label="${escapeHtml(entry.removeLabel)}">${ICON_TRASH}</button>` : ''}
        `;
        const text = item.querySelector('.favorite-text');
        if (entry.tags?.length) {
            const row = document.createElement('div');
            row.className = 'ka-tag-row';
            row.append(...entry.tags.map(name => kaTagChip(name)));
            text.append(row);
        }
        if (entry.note) {
            const note = document.createElement('div');
            note.className = 'favorite-note ka-md';
            note.append(kaRenderMarkdown(entry.note));
            text.append(note);
        }
        const removeBtn = item.querySelector('.remove-entry-btn');
        if (removeBtn) removeBtn.onclick = () => kaArmConfirm(removeBtn, {
            label: entry.removeLabel,
            onConfirm: async () => {
                await entry.remove();
                await updateUI();
            }
        });
        list.appendChild(item);
    });
    if (!list.children.length) {
        list.innerHTML = `<div class="empty-state">${escapeHtml(emptyText)}</div>`;
    }
}

// 7. Templates List rendering
function renderTemplatesList(templates) {
    const list = document.getElementById('templates-list');
    if (templates.length === 0) {
        list.innerHTML = '<div class="empty-state">Keine Vorlagen gespeichert</div>';
        return;
    }

    list.innerHTML = '';
    templates.forEach((tpl, index) => {
        const item = document.createElement('div');
        item.className = 'template-item';
        
        // Truncate description for display
        const descText = tpl.description ? tpl.description.substring(0, 45) + '...' : 'Keine Beschreibung';
        const priceText = tpl.price ? `${tpl.price} €` : 'VB';

        item.innerHTML = `
            <div class="template-row">
                <span class="list-item-title">${escapeHtml(tpl.title || 'Ohne Titel')}</span>
                <button class="btn-icon delete-tpl-btn" data-index="${index}" title="Vorlage löschen" aria-label="Vorlage löschen">${ICON_TRASH}</button>
            </div>
            <div class="template-details">
                ${escapeHtml(tpl.category || 'Unbekannt')} · ${escapeHtml(priceText)}
            </div>
        `;
        list.appendChild(item);
    });

    list.querySelectorAll('.delete-tpl-btn').forEach(btn => {
        btn.onclick = () => kaArmConfirm(btn, {
            label: 'Vorlage löschen',
            onConfirm: async () => {
                const idx = parseInt(btn.dataset.index, 10);
                const data = await chrome.storage.local.get(STORAGE_KEYS.TEMPLATES);
                const currentTemplates = data[STORAGE_KEYS.TEMPLATES] || [];
                currentTemplates.splice(idx, 1);
                await chrome.storage.local.set({ [STORAGE_KEYS.TEMPLATES]: currentTemplates });
                updateUI();
            }
        });
    });
}

// 8. Chat Snippets rendering
function renderSnippetsList() {
    const list = document.getElementById('snippets-list');
    if (!currentSettings.chatSnippets || currentSettings.chatSnippets.length === 0) {
        list.innerHTML = '<div class="empty-state">Keine Antworten vorhanden</div>';
        return;
    }

    list.innerHTML = '';
    currentSettings.chatSnippets.forEach((snippet, index) => {
        const item = document.createElement('div');
        item.className = 'snippet-item';
        item.innerHTML = `
            <input type="text" class="snippet-input" value="${escapeHtml(snippet)}" data-index="${index}" aria-label="Chat-Antwort ${index + 1}">
            <button class="btn-icon delete-snippet-btn" data-index="${index}" title="Antwort löschen" aria-label="Antwort löschen">${ICON_TRASH}</button>
        `;
        list.appendChild(item);
    });

    // Snippet input changes
    list.querySelectorAll('.snippet-input').forEach(input => {
        input.addEventListener('change', async () => {
            const idx = parseInt(input.dataset.index, 10);
            currentSettings.chatSnippets[idx] = input.value.trim();
            await saveSettings();
        });
    });

    // Snippet deletes
    list.querySelectorAll('.delete-snippet-btn').forEach(btn => {
        btn.onclick = async () => {
            const idx = parseInt(btn.dataset.index, 10);
            currentSettings.chatSnippets.splice(idx, 1);
            await saveSettings();
            renderSnippetsList();
        };
    });
}
