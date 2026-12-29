/**
 * Kleinanzeigen Plus - Watch list
 * The heart on a result card puts the listing on Kleinanzeigen's own watch list ("Merkliste").
 * `favorites` (content.js) is a local copy of that list, so cards can be marked and the popup
 * can show it. Kleinanzeigen stays the source: the copy is refreshed on every result list.
 */

const KA_WATCHLIST_GET = 'redWeb.watchlist.getWatchlist';
const KA_WATCHLIST_EDIT = 'searchResultPageWeb.watchlist.editWatchlist';
const KA_LOGIN_PATH = '/m-einloggen.html';

const kaPendingAds = new Set();
let kaWatchlistEdits = 0; // a sync that started before an edit is out of date

// Kleinanzeigen's page scripts answer in the "devalue" format: a flat array in which objects
// and lists hold the positions of their values.
function kaDecodeDevalue(values) {
    const decoded = new Array(values.length);
    const read = position => {
        if (position < 0) return undefined; // undefined, NaN and friends
        if (position in decoded) return decoded[position];
        const value = values[position];
        if (value === null || typeof value !== 'object') return (decoded[position] = value);
        if (Array.isArray(value)) {
            if (typeof value[0] === 'string') return (decoded[position] = value[1]); // e.g. ["Date", "..."]
            const list = (decoded[position] = []);
            value.forEach(index => list.push(read(index)));
            return list;
        }
        const object = (decoded[position] = {});
        Object.entries(value).forEach(([key, index]) => { object[key] = read(index); });
        return object;
    };
    return read(0);
}

// The same request the site's own buttons send.
async function kaSiteAction(name, input) {
    const headers = { Accept: 'application/json' };
    if (input) headers['Content-Type'] = 'application/json';
    const response = await fetch(new URL(`/_actions/${name}/`, window.location.origin), {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: input && JSON.stringify(input)
    });
    if (!response.ok) throw new Error(`HTTP error ${response.status}`);
    return kaDecodeDevalue(await response.json());
}

async function kaSyncWatchlist() {
    const editsBefore = kaWatchlistEdits;
    try {
        const { items } = await kaSiteAction(KA_WATCHLIST_GET);
        if (!Array.isArray(items) || editsBefore !== kaWatchlistEdits) return; // e.g. not signed in
        const stored = await chrome.storage.local.get(STORAGE_KEYS.WATCHLIST);
        const known = stored[STORAGE_KEYS.WATCHLIST] || {};
        const now = Date.now();
        favorites = Object.fromEntries(items.map((item, index) => [String(item.id), {
            title: String(item.title || '').slice(0, 200),
            url: item.seoLink || '',
            price: item.price?.formatted || '',
            location: item.locationName || '',
            addedAt: known[item.id]?.addedAt || now - index // the site lists the newest first
        }]));
        if (JSON.stringify(favorites) !== JSON.stringify(known)) {
            await chrome.storage.local.set({ [STORAGE_KEYS.WATCHLIST]: favorites });
        }
        kaRefreshAll();
    } catch (e) {
        logFailureOnce('Watch list could not be loaded', e);
    }
}

// Adds or removes a listing on the watch list. Returns false when the site did not accept it.
async function kaToggleWatchlist(adId, readInfo) {
    if (kaPendingAds.has(adId)) return true;
    kaPendingAds.add(adId);
    const watched = Boolean(favorites[adId]);
    try {
        const result = await kaSiteAction(KA_WATCHLIST_EDIT, {
            adId: Number(adId),
            action: watched ? 'del' : 'store',
            targetUrl: window.location.pathname + window.location.search
        });
        if (result.status === 'NOT_AUTHENTICATED') {
            const login = new URL(result.message || KA_LOGIN_PATH, window.location.origin);
            window.location.href = login.origin === window.location.origin ? login.href : KA_LOGIN_PATH;
            return true;
        }
        if (result.status !== 'OK') throw new Error(`Watch list answered ${result.status}`);
        kaWatchlistEdits++;
        favorites = await kaUpdateEntry(STORAGE_KEYS.WATCHLIST, adId,
            watched ? null : { ...readInfo(), addedAt: Date.now() });
        kaRefreshAll();
        return true;
    } catch (e) {
        logFailureOnce('Watch list could not be changed', e);
        return false;
    } finally {
        kaPendingAds.delete(adId);
    }
}
