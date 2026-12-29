/**
 * Kleinanzeigen Plus - Tags
 * Tags sort listings and searches, e.g. "Wohnung" or "für Freunde". All of it is stored
 * locally. Uses the state of content.js (tagNames, adTags, savedSearches) at call time.
 */

const KA_TAG_MAX_LENGTH = 30;
const KA_TAG_COLORS = 6;

// The same name always gets the same colour.
function kaTagColor(name) {
    let hash = 0;
    for (const char of name) hash = (hash * 31 + char.codePointAt(0)) % 997;
    return hash % KA_TAG_COLORS;
}

function kaTagChip(name, tagName = 'span') {
    const chip = document.createElement(tagName);
    chip.className = `ka-tag ka-tag-${kaTagColor(name)}`;
    chip.textContent = name;
    return chip;
}

async function kaRememberTag(name) {
    const data = await chrome.storage.local.get(STORAGE_KEYS.TAGS);
    const all = data[STORAGE_KEYS.TAGS] || [];
    if (!all.includes(name)) await chrome.storage.local.set({ [STORAGE_KEYS.TAGS]: [...all, name] });
    if (!tagNames.includes(name)) tagNames = [...tagNames, name];
}

/**
 * Chips of all known tags to switch on and off, plus a field for a new one.
 * @param {Function} getSelected  returns the tags that are on
 * @param {Function} setSelected  stores the new list
 */
function kaBuildTagPicker(getSelected, setSelected) {
    const picker = document.createElement('div');
    picker.className = 'ka-tag-picker';

    const chips = document.createElement('div');
    chips.className = 'ka-tag-row';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'ka-tag-input';
    input.placeholder = 'Neuer Tag, dann Enter';
    input.maxLength = KA_TAG_MAX_LENGTH;
    input.setAttribute('aria-label', 'Neuer Tag');

    const render = () => {
        const selected = getSelected();
        const names = [...tagNames, ...selected.filter(name => !tagNames.includes(name))];
        chips.replaceChildren(...names.map(name => {
            const chip = kaTagChip(name, 'button');
            chip.type = 'button';
            chip.setAttribute('aria-pressed', String(selected.includes(name)));
            chip.addEventListener('click', async e => {
                e.preventDefault();
                const current = getSelected();
                await setSelected(current.includes(name)
                    ? current.filter(tag => tag !== name)
                    : [...current, name]);
                render();
            });
            return chip;
        }));
    };

    input.addEventListener('keydown', async e => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const typed = input.value.trim().slice(0, KA_TAG_MAX_LENGTH);
        if (!typed) return;
        // "wohnung" means the existing tag "Wohnung".
        const name = tagNames.find(tag => tag.toLowerCase() === typed.toLowerCase()) || typed;
        input.value = '';
        await kaRememberTag(name);
        if (!getSelected().includes(name)) await setSelected([...getSelected(), name]);
        render();
    });

    render();
    picker.append(chips, input);
    picker.kaRender = render;
    return picker;
}

/* ---------- Changing tags everywhere ---------- */

// Applies a change to every list of tags: the known tags, the listings and the searches.
async function kaRewriteTags(change) {
    const data = await chrome.storage.local.get([STORAGE_KEYS.TAGS, STORAGE_KEYS.AD_TAGS, STORAGE_KEYS.SEARCHES]);
    const rewrite = list => [...new Set(change(list || []))];
    const listings = data[STORAGE_KEYS.AD_TAGS] || {};
    Object.entries(listings).forEach(([adId, entry]) => {
        entry.tags = rewrite(entry.tags);
        if (entry.tags.length === 0) delete listings[adId];
    });
    const searches = data[STORAGE_KEYS.SEARCHES] || {};
    Object.values(searches).forEach(entry => { entry.tags = rewrite(entry.tags); });
    tagNames = rewrite(data[STORAGE_KEYS.TAGS]);
    await chrome.storage.local.set({
        [STORAGE_KEYS.TAGS]: tagNames,
        [STORAGE_KEYS.AD_TAGS]: listings,
        [STORAGE_KEYS.SEARCHES]: searches
    });
}

// Renaming to a tag that already exists merges the two.
function kaRenameTag(from, to) {
    return kaRewriteTags(list => list.map(tag => (tag === from ? to : tag)));
}

function kaDeleteTag(name) {
    return kaRewriteTags(list => list.filter(tag => tag !== name));
}

/* ---------- Listings ---------- */

function kaTagsOfAd(adId) {
    return adTags[adId]?.tags || [];
}

async function kaSetAdTags(adId, readInfo, tags) {
    const entry = tags.length
        ? { addedAt: Date.now(), ...adTags[adId], ...readInfo(), tags }
        : null;
    adTags = await kaUpdateEntry(STORAGE_KEYS.AD_TAGS, adId, entry);
    kaRefreshAll();
}

/* ---------- Searches ---------- */

// Every result page of a search counts as the same search.
function kaSearchKey() {
    return window.location.pathname.replace(/\/seite:\d+/, '') + window.location.search;
}

function kaSearchName() {
    const value = selector => (document.querySelector(selector)?.value || '').trim();
    const query = value('#site-search-query, input[name="keywords"]');
    const place = value('#site-search-area, input[name="locationStr"]');
    return [query, place].filter(Boolean).join(' in ') ||
           document.title.replace(/\s*[|-]?\s*kleinanzeigen\.de\s*$/i, '').trim() ||
           'Suche';
}

async function kaSaveSearch(changes) {
    const key = kaSearchKey();
    const entry = changes && {
        name: kaSearchName().slice(0, 120), tags: [], addedAt: Date.now(),
        ...savedSearches[key], ...changes
    };
    savedSearches = await kaUpdateEntry(STORAGE_KEYS.SEARCHES, key, entry);
    kaRefreshSearchButton();
}

function kaRefreshSearchButton() {
    const btn = document.querySelector('.ka-search-btn');
    if (!btn) return;
    const saved = savedSearches[kaSearchKey()];
    // While the panel is open, its picker shows the tags; the button does not repeat them.
    const tags = saved && btn.getAttribute('aria-expanded') !== 'true' ? saved.tags : [];
    const state = saved ? `saved:${tags.join()}` : 'new';
    if (btn.dataset.kaState === state) return;
    btn.dataset.kaState = state;
    kaSetIconLabel(btn, saved ? 'check' : 'tag',
        saved ? ['Suche gemerkt', ...tags].join(' · ') : 'Suche merken', 14);
}

// Button next to the CSV export; opens a small panel to name and tag the search.
function kaInjectSearchButton(container) {
    if (!settings.enableTags || container.querySelector('.ka-search-btn')) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ka-export-btn ka-search-btn';
    btn.setAttribute('aria-expanded', 'false');
    btn.addEventListener('click', async () => {
        const open = container.querySelector('.ka-search-panel');
        if (open) {
            open.remove();
            btn.setAttribute('aria-expanded', 'false');
            kaRefreshSearchButton();
            return;
        }
        if (!savedSearches[kaSearchKey()]) await kaSaveSearch({});
        container.appendChild(kaBuildSearchPanel(btn));
        btn.setAttribute('aria-expanded', 'true');
        kaRefreshSearchButton();
    });
    container.prepend(btn);
    kaRefreshSearchButton();
}

function kaBuildSearchPanel(btn) {
    const panel = document.createElement('div');
    panel.className = 'ka-search-panel';
    kaIsolate(panel);

    const name = document.createElement('input');
    name.type = 'text';
    name.className = 'ka-tag-input';
    name.value = savedSearches[kaSearchKey()]?.name || kaSearchName();
    name.setAttribute('aria-label', 'Name der Suche');
    name.addEventListener('change', () => kaSaveSearch({ name: name.value.trim() || kaSearchName() }));

    const picker = kaBuildTagPicker(
        () => savedSearches[kaSearchKey()]?.tags || [],
        tags => kaSaveSearch({ tags }));

    const close = () => {
        panel.remove();
        btn.setAttribute('aria-expanded', 'false');
        kaRefreshSearchButton();
    };
    const row = document.createElement('div');
    row.className = 'ka-panel-row';
    row.append(
        kaButton('ka-action', 'trash', 'Nicht mehr merken', async () => {
            await kaSaveSearch(null);
            close();
        }),
        kaButton('ka-action ka-action-primary', 'check', 'Fertig', close));

    panel.append(name, picker, row);
    return panel;
}
