/**
 * Kleinanzeigen Plus - Content Script
 * Implements ad filtering, hover previews, notes, map links, price checks, templates, and exporter.
 */

const STORAGE_KEYS = {
    SETTINGS: 'ka_settings',
    BLOCKED_USERS: 'ka_blocked_users',
    HIDDEN_ADS: 'ka_hidden_ads',
    SEEN_ADS: 'ka_seen_ads',
    TEMPLATES: 'ka_templates',
    NOTES: 'ka_notes',
    HIDDEN_META: 'ka_hidden_meta',
    WATCHLIST: 'ka_watchlist',
    CONTACT_DRAFT: 'ka_contact_draft',
    TAGS: 'ka_tags',
    AD_TAGS: 'ka_ad_tags',
    SEARCHES: 'ka_searches'
};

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

let settings = { ...DEFAULT_SETTINGS };
let blockedUsers = [];
let hiddenAds = [];
let seenAds = [];
let templates = [];
let notes = {};
let favorites = {};
let tagNames = [];
let adTags = {};
let savedSearches = {};

// One request per ad detail page, shared by the hover slideshow and the seller rating queue.
// Detail pages are large (~1.7 MB), so each one is fetched at most once per page view.
const adDetailRequests = new Map();
const hoverTimers = new Map();
let infiniteScrollInitialized = false;

// Fetches cut off by leaving the page fail with "Failed to fetch"; those are not errors.
let pageIsUnloading = false;
window.addEventListener('pagehide', () => { pageIsUnloading = true; });

// Network failures are expected now and then (rate limits, leaving the page). They are logged
// once per kind at debug level, so the extension's error page is not filled with them.
const loggedFailures = new Set();
function logFailureOnce(kind, error) {
    if (pageIsUnloading || loggedFailures.has(kind)) return;
    loggedFailures.add(kind);
    console.debug(`KA Plus: ${kind}`, error);
}
let isInitialized = false;

// Initialize all data from storage
async function init() {
    console.log("KA Plus: Content script loaded, initializing...");
    try {
        const data = await chrome.storage.local.get([
            STORAGE_KEYS.SETTINGS,
            STORAGE_KEYS.BLOCKED_USERS,
            STORAGE_KEYS.HIDDEN_ADS,
            STORAGE_KEYS.SEEN_ADS,
            STORAGE_KEYS.TEMPLATES,
            STORAGE_KEYS.NOTES,
            STORAGE_KEYS.WATCHLIST,
            STORAGE_KEYS.TAGS,
            STORAGE_KEYS.AD_TAGS,
            STORAGE_KEYS.SEARCHES,
            'extensionEnabled'
        ]);
        
        // Master switch (popup toggle): while it is off nothing below runs, so the page stays
        // exactly as Kleinanzeigen made it. isInitialized stays false, which keeps the
        // MutationObserver and handleAdLists() idle as well.
        if (data.extensionEnabled === false) {
            console.log("KA Plus: switched off, doing nothing.");
            return;
        }

        settings = { ...DEFAULT_SETTINGS, ...data[STORAGE_KEYS.SETTINGS] };
        blockedUsers = data[STORAGE_KEYS.BLOCKED_USERS] || [];
        hiddenAds = data[STORAGE_KEYS.HIDDEN_ADS] || [];
        seenAds = data[STORAGE_KEYS.SEEN_ADS] || [];
        templates = data[STORAGE_KEYS.TEMPLATES] || [];
        notes = data[STORAGE_KEYS.NOTES] || {};
        favorites = data[STORAGE_KEYS.WATCHLIST] || {};
        tagNames = data[STORAGE_KEYS.TAGS] || [];
        adTags = data[STORAGE_KEYS.AD_TAGS] || {};
        savedSearches = data[STORAGE_KEYS.SEARCHES] || {};
        
        console.log("KA Plus: Settings loaded successfully:", settings);
        
        if (redirectToFirstPage()) return;
        applyAppearance(settings);
        isInitialized = true;
        processPage();
        refreshWatchlist();
    } catch (e) {
        console.error("KA Plus: Error during initialization:", e);
    }
}

// Settings of the seen and favorite markers take effect in open tabs; all others need a reload.
const LIVE_SETTINGS = ['markSeenAds', 'seenLabel', 'seenDim', 'seenColor',
    'enableFavorites', 'favoriteFrame', 'favoriteBadge', 'favoriteColor'];

function applyLiveSettings(next) {
    const watchlistSwitchedOn = next.enableFavorites && !settings.enableFavorites;
    LIVE_SETTINGS.forEach(key => { settings[key] = next[key]; });
    if (watchlistSwitchedOn) refreshWatchlist();
    applyAppearance(settings);
    document.querySelectorAll('article[data-ka-processed]:not([data-ka-watch])').forEach(ad => {
        const adId = getAdId(ad);
        if (adId) refreshSeenMarker(ad, adId);
    });
    kaRefreshAll();
}

// Reads Kleinanzeigen's watch list on the pages whose listings carry its mark, and on the list
// itself so the popup stays current.
function refreshWatchlist() {
    const listed = isSearchResultsPage() || window.location.pathname.startsWith('/m-merkliste');
    if (settings.enableFavorites && listed) kaSyncWatchlist();
}

// Puts the "Gesehen" marker on a card or takes it off again. Safe to call repeatedly.
function refreshSeenMarker(ad, adId) {
    const seen = settings.markSeenAds && seenAds.includes(adId);
    ad.classList.toggle('ka-seen', seen);
    const titleContainer = ad.querySelector('.aditem-main--middle--title-container') || ad.querySelector('h2') || ad.querySelector('h3');
    const indicator = titleContainer?.querySelector('.ka-seen-indicator');
    if (!seen) {
        indicator?.remove();
    } else if (titleContainer && !indicator) {
        const marker = document.createElement('span');
        marker.className = 'ka-seen-indicator';
        marker.innerText = 'Gesehen';
        titleContainer.prepend(marker);
    }
}

// Styles read these root classes and colours.
function applyAppearance(look) {
    const root = document.documentElement;
    root.classList.toggle('ka-no-seen-label', !look.seenLabel);
    root.classList.toggle('ka-no-seen-dim', !look.seenDim);
    root.classList.toggle('ka-no-fav-frame', !look.favoriteFrame);
    root.classList.toggle('ka-no-fav-badge', !look.favoriteBadge);
    root.style.setProperty('--ka-seen-color', look.seenColor);
    root.style.setProperty('--ka-fav-color', look.favoriteColor);
}

// Route to proper handlers based on URL
function processPage() {
    const path = window.location.pathname;
    console.log("KA Plus: Processing page path:", path);
    
    // 1. Create/Edit Ad Page
    if (path.includes('/s-anzeige-aufgeben.html')) {
        handleCreateListingPage();
    }
    // 2. Chat / Messenger
    else if (path.includes('/m-nachrichten.html')) {
        handleChatPage();
    }
    // 3. Ad Detail Page
    else if (path.includes('/s-anzeige/')) {
        handleAdDetailPage();
    }
    // 4. My Ads Page
    else if (path.includes('/m-meine-anzeigen.html')) {
        handleMyAdsPage();
    }
    
    // Always process search results / ad lists (present on many pages)
    handleAdLists();
    handleWatchlistPage();
}

// Kleinanzeigen's own watch list has its own card markup without ad IDs. Each card gets a
// note button and shows the note. Safe to call repeatedly: the site renders this list itself.
function handleWatchlistPage() {
    if (!window.location.pathname.startsWith('/m-merkliste') || !settings.enableNotes) return;
    document.querySelectorAll('article').forEach(card => {
        const column = card.querySelector('h2')?.parentElement;
        const adId = column && getAdId(card);
        if (!adId || column.querySelector(':scope > .ka-card-actions')) return;

        // Marks for kaCardColumn and kaRefreshAll (card-actions.js).
        card.dataset.kaWatch = 'true';
        card.dataset.kaProcessed = 'true';
        const bar = document.createElement('div');
        bar.className = 'ka-card-actions';
        kaIsolate(bar);
        bar.appendChild(kaButton('ka-action ka-action-note', 'pencil', 'Notiz',
            () => kaTogglePanel(card, 'note', () => kaBuildNotePanel(card, adId))));
        // Above the row with the card's own buttons.
        column.insertBefore(bar, column.lastElementChild);
        kaRefreshCard(card, adId);
    });
}

/**
 * ==========================================
 * SEARCH LISTS & INDEX PAGE HELPERS
 * ==========================================
 */
/**
 * Real ad containers only. Generic patterns such as [class*="banner"] must not be used here:
 * they also match the page frame (the side columns "site-base--left-banner" and
 * "site-base--right-banner" are cells of the page grid) and the cookie consent dialog.
 */
const AD_SLOT_SELECTORS = [
    '[data-liberty-position-name]',   // ad slots between the listings and above the results
    '.sticky-advertisement',          // skyscrapers left and right of the page
    '#viewad-sidebar-banner',         // banner in the sidebar of the detail page
    '.outbrain', '.google-ad', 'div[class*="advertisement"]', 'iframe[id*="google_ads"]',
    '.ad-placeholder', 'div[id*="ad-slot"]', 'ins.adsbygoogle', '.banner-desktop',
    '.banner-mobile', 'div.ad-item', '.badvertisement', '.srchrslt-adtable-featured'
];

// Consent dialog and dialogs in general are never hidden.
const PROTECTED_SELECTOR = '[id*="gdpr"], [class*="gdpr"], [id*="consent"], [class*="consent"], ' +
                           '[id*="cookie"], [class*="cookie"], [role="dialog"], [aria-modal="true"]';

function canHideAdSlot(el) {
    if (el === document.body || el === document.documentElement) return false;
    if (el.closest(PROTECTED_SELECTOR)) return false;
    // Anything that holds real page content is not an ad slot.
    return !el.querySelector('main, form, input, select, textarea, article[data-adid], article.aditem');
}

function hideAdSlot(el) {
    if (el.dataset.kaAdChecked) return;
    el.dataset.kaAdChecked = 'true';
    if (!canHideAdSlot(el)) return;

    // A cell of a CSS grid must keep its place: with display:none the neighbouring cells slide
    // into its column and the whole page shifts. visibility:hidden only removes the content.
    const parent = el.parentElement;
    const isGridCell = !!parent && getComputedStyle(parent).display.includes('grid');
    el.classList.add(isGridCell ? 'ka-ad-collapsed' : 'ka-hidden');
}

// Search result pages (and seller listings) - not ad detail pages, which only show a few similar ads.
function isSearchResultsPage() {
    const path = window.location.pathname;
    return path.startsWith('/s-') && !path.startsWith('/s-anzeige');
}

function handleAdLists() {
    if (!isInitialized) return;

    injectBlockNextToName();
    if (window.location.pathname.includes('/s-anzeige/')) handleAdDetailPage();

    const onSearchPage = isSearchResultsPage();

    // Set up Infinite Scroll dynamically when container is ready in DOM
    if (onSearchPage && settings.enableInfiniteScroll && !infiniteScrollInitialized) {
        const container = getAdContainer();
        if (container) {
            infiniteScrollInitialized = true;
            setupInfiniteScroll();
            restoreListPosition();
        }
    }

    const parentContainer = getAdContainer();

    // Hide ad placeholders / banner rows between the listings. Rows with a listing or with
    // real content (links, buttons, text) are left alone.
    if (parentContainer) {
        Array.from(parentContainer.children).forEach(li => {
            const hasArticle = li.querySelector('article[data-adid], article.aditem') ||
                               li.tagName === 'ARTICLE' ||
                               li.classList.contains('aditem');
            if (hasArticle) return;

            const hasClassBanner = li.className.includes('banner') ||
                                   li.className.includes('placeholder') ||
                                   li.className.includes('advertisement') ||
                                   li.id.includes('banner') ||
                                   li.id.includes('ad-');

            const hasInnerAd = li.querySelector('iframe, [data-liberty-position-name], [data-liberty-subarea], div[class*="banner"], div[class*="ad-"], div[id*="banner"], div[id*="ad-"], div[class*="placeholder"]');
            const text = li.textContent.trim();
            const hasLogoText = text.toLowerCase() === 'kleinanzeigen' || (text.toLowerCase().includes('anzeige') && text.length < 50 && !li.querySelector('a'));
            const isEmptyRow = !text && !li.querySelector('a, button, input, select, textarea');

            if (hasClassBanner || hasInnerAd || hasLogoText || isEmptyRow) {
                li.style.display = 'none';
                li.classList.add('ka-hidden');
            }
        });
    }

    // Hide general page ad boxes (outside listings)
    if (settings.hideSponsored) {
        AD_SLOT_SELECTORS.forEach(sel => {
            document.querySelectorAll(sel).forEach(hideAdSlot);
        });
    }

    // Results outside the chosen radius ("Weitere Ergebnisse in anderen Orten")
    if (onSearchPage && settings.hideNearbyResults) {
        hideNearbyResults();
    }

    // 1. Inject search exporter button if list exists and button not present (search pages only)
    if (onSearchPage && parentContainer && !document.getElementById('ka-export-results-btn')) {
        injectExporterButton();
    }

    if (onSearchPage && isPageFillActive()) initPageFill();

    const ads = document.querySelectorAll('article[data-adid], article.aditem');

    ads.forEach(ad => {
        if (ad.dataset.kaProcessed) return;
        
        const adId = getAdId(ad);
        if (!adId) return;

        const titleEl = ad.querySelector('.aditem-main--middle--title-container a, h2 a, h3 a, a.ellipsis');
        const titleText = titleEl ? titleEl.textContent.trim() : '';
        const lowerTitle = titleText.toLowerCase();

        // 2. Blacklist Keywords Filter
        const matchesBlacklist = settings.enableTitleFilter && settings.blacklistKeywords.some(keyword =>
            lowerTitle.includes(keyword.toLowerCase())
        );

        // 3. Sponsored Ads Filter
        // Sponsored ads have special classes, text like "Anzeige" or are in banner slots
        const isSponsored = ad.classList.contains('aditem-featured') || 
                            ad.querySelector('.aditem-main--top--right')?.textContent.includes('Anzeige') ||
                            ad.closest('.ad-listitem--banner') ||
                            ad.classList.contains('ad-placeholder') ||
                            ad.innerHTML.includes('sponsored');

        // 4. Top Ads Filter
        const isTopAd = ad.querySelector('.aditem-main--top--right')?.textContent.includes('Top-Anzeige') || 
                         ad.classList.contains('is-topad');

        // Get user details
        const userIdLink = ad.querySelector('a[href*="userId="]');
        let userId = ad.dataset.userid;
        if (userIdLink) {
            try {
                const urlObj = new URL(userIdLink.href, window.location.origin);
                userId = urlObj.searchParams.get('userId') || userId;
            } catch (e) {}
        }
        const userName = ad.querySelector('.aditem-main--user--name')?.innerText.trim() || 'Verkäufer';

        // Check if user is blocked or listing is hidden
        const isUserBlocked = userId && blockedUsers.some(u => u.id === userId);
        const isAdHidden = hiddenAds.includes(adId);

        // Hide logic
        if (isAdHidden || isUserBlocked || wasShownOnEarlierPage(adId) || (isSponsored && settings.hideSponsored) || (isTopAd && settings.hideTopAds) || matchesBlacklist) {
            hideListingElement(ad);
            return;
        }

        // Shift Top Ads to Bottom
        if (isTopAd && settings.shiftTopAdsBottom && parentContainer && !ad.dataset.kaShifted) {
            ad.dataset.kaShifted = "true";
            // Find parent li
            const li = ad.closest('li');
            if (li) {
                parentContainer.appendChild(li); // Appends to the bottom of the list
            } else {
                parentContainer.appendChild(ad);
            }
            return;
        }

        // 5. Mark Seen Ads
        refreshSeenMarker(ad, adId);

        // 6. Map Link: the location itself opens Google Maps
        if (settings.enableMaps) {
            linkLocationToMap(ad);
        }

        // 7. Inject Listing Cards Controls
        injectListingControls(ad, adId, userId, userName);

        // 8. Image slideshow on hover
        if (settings.enableImagePreviews) {
            setupHoverPreview(ad, adId, titleEl?.href);
        }

        // 8b. Seller rating (chip and/or filter), loaded when the card comes near the viewport
        if (onSearchPage) {
            watchSellerRating(ad, adId, titleEl?.href);
        }

        // 9. Favorite, note and message buttons, favorite highlight and saved note
        kaRenderCardActions(ad, adId);

        ad.dataset.kaProcessed = "true";
    });

    // Auto-check if we need to pre-fetch pages due to hidden/filtered ads
    if (settings.enableInfiniteScroll && nextPageUrl) {
        checkScrollTrigger(true);
    }
}

/**
 * Kleinanzeigen appends listings from outside the search radius below the real results,
 * under the heading "Weitere Ergebnisse in anderen Orten". The list itself has a stable id
 * (#srchrslt-adtable-altads); the heading sits in a sibling block without a stable hook.
 * So we climb from the list to the wrapper that holds both, stopping before the block that
 * also holds the real results (#srchrslt-adtable).
 */
const NEARBY_LIST_SELECTOR = '#srchrslt-adtable-altads';
const MAIN_LIST_SELECTOR = '#srchrslt-adtable';

function getNearbyResultsSection(rootDoc = document) {
    const nearbyList = rootDoc.querySelector(NEARBY_LIST_SELECTOR);
    if (!nearbyList) return null;

    let section = nearbyList;
    while (section.parentElement &&
           section.parentElement.id !== 'srchrslt-results' &&
           section.parentElement.tagName !== 'MAIN' &&
           !section.parentElement.querySelector(MAIN_LIST_SELECTOR)) {
        section = section.parentElement;
    }
    // Never hide a block that contains the real results.
    return section.querySelector(MAIN_LIST_SELECTOR) ? nearbyList : section;
}

function hideNearbyResults() {
    const section = getNearbyResultsSection();
    if (!section || section.classList.contains('ka-nearby-hidden')) return;
    section.classList.add('ka-hidden', 'ka-nearby-hidden');
}

function getAdId(element) {
    if (element.dataset.adid) return element.dataset.adid;
    const link = element.querySelector('a[href*="/s-anzeige/"]');
    if (link) {
        const match = link.getAttribute('href').match(/\/s-anzeige\/.*?\/(\d+)/);
        return match ? match[1] : null;
    }
    return null;
}

function hideListingElement(ad) {
    const listItem = ad.closest('li.ad-listitem') || ad.closest('.ad-listitem') || ad.closest('li') || ad;
    listItem.classList.add('ka-hidden');
    listItem.style.display = 'none';
    schedulePageFill();
}

/**
 * ==========================================
 * PAGE FILL (search pages without infinite scroll)
 * ==========================================
 * Listings hidden by the extension are replaced with the first listings of the following
 * page(s), so every page keeps the number of listings Kleinanzeigen gave it. Listings pulled
 * forward are remembered per search in sessionStorage (search URL without the page segment)
 * with the page they were shown on; later pages hide them and fill up in turn.
 * Limitation: this only works when the pages are opened in order. Jumping straight to a
 * later page cannot know what earlier, unseen pages would have pulled forward.
 */
const FILL_MAX_EXTRA_PAGES = 5;
const FILL_DEBOUNCE_MS = 500;
const PULLED_KEY_PREFIX = 'ka_pulled:';

let fillTarget = null;     // number of listings on the page before the extension hid any
let fillRunning = false;
let fillFinished = false;
let fillTimer = null;
let fillQueue = [];        // listing rows of the last fetched page that were not used yet
let fillNextUrl = null;    // next page to fetch for filling (from the real pagination links)
let fillPagesFetched = 0;
let pulledMap = null;      // adId -> page number it was shown on

function isPageFillActive() {
    return settings.fillPages && !settings.enableInfiniteScroll && isSearchResultsPage();
}

function getCurrentPageNumber() {
    const match = window.location.pathname.match(/\/(?:s-)?seite:(\d+)(?=\/|$)/);
    return match ? Number(match[1]) : 1;
}

function getFirstPagePath() {
    return window.location.pathname
        .replace(/\/s-seite:\d+\//, '/s-')
        .replace(/\/seite:\d+(?=\/|$)/, '');
}

function getPulledKey() {
    return PULLED_KEY_PREFIX + getFirstPagePath() + window.location.search;
}

function getPulledMap() {
    if (!pulledMap) {
        try {
            pulledMap = JSON.parse(sessionStorage.getItem(getPulledKey())) || {};
        } catch (e) {
            pulledMap = {};
        }
    }
    return pulledMap;
}

function savePulledMap() {
    try {
        sessionStorage.setItem(getPulledKey(), JSON.stringify(getPulledMap()));
    } catch (e) {
        // Storage full or blocked: filling still works for this page view.
    }
}

// True for a listing that an earlier page of this search already showed (pulled forward).
function wasShownOnEarlierPage(adId) {
    if (!isPageFillActive()) return false;
    const page = getPulledMap()[adId];
    return page !== undefined && page < getCurrentPageNumber();
}

function getMainListArticles(container = getAdContainer()) {
    if (!container) return [];
    return Array.from(container.querySelectorAll('article[data-adid], article.aditem'))
        .filter(article => !article.closest(NEARBY_LIST_SELECTOR));
}

function isListingVisible(article) {
    const row = article.closest('.ka-hidden');
    return !row && article.style.display !== 'none';
}

function initPageFill() {
    if (fillTarget !== null) return;
    const container = getAdContainer();
    if (!container) return;
    fillTarget = getMainListArticles(container).length;
    const nextBtn = getNextPageButton();
    const href = nextBtn ? getHrefFromElement(nextBtn) : null;
    fillNextUrl = href ? new URL(href, window.location.origin).href : null;
    schedulePageFill();
}

function schedulePageFill() {
    if (!isPageFillActive() || fillTarget === null || fillFinished) return;
    clearTimeout(fillTimer);
    fillTimer = setTimeout(fillPage, FILL_DEBOUNCE_MS);
}

async function fetchSearchDocument(url) {
    const fetchUrl = new URL(url, window.location.origin);
    fetchUrl.protocol = window.location.protocol;
    fetchUrl.host = window.location.host;
    const res = await fetch(fetchUrl.href, { credentials: 'same-origin' });
    if (!res.ok) throw new Error("HTTP error " + res.status);
    return new DOMParser().parseFromString(await res.text(), 'text/html');
}

// Loads the next page for filling. Returns false when there is nothing more to take from.
async function loadFillPage() {
    if (!fillNextUrl || fillPagesFetched >= FILL_MAX_EXTRA_PAGES) return false;
    const url = fillNextUrl;
    fillNextUrl = null;
    fillPagesFetched++;
    let doc;
    try {
        doc = await fetchSearchDocument(url);
    } catch (e) {
        logFailureOnce("Next page for filling could not be loaded", e);
        return false;
    }
    const container = getAdContainer(doc);
    fillQueue = container ? Array.from(container.children).filter(row =>
        (row.tagName === 'ARTICLE' || row.querySelector('article[data-adid], article.aditem')) &&
        !row.closest(NEARBY_LIST_SELECTOR)) : [];
    // Only real pagination links, never a guessed URL (a wrong guess ends in a 404 or a redirect loop).
    const nextBtn = getNextPageButton(doc);
    const href = nextBtn ? getHrefFromElement(nextBtn) : null;
    const candidate = href ? new URL(href, window.location.origin).href : null;
    fillNextUrl = candidate && candidate !== url ? candidate : null;
    return fillQueue.length > 0;
}

async function fillPage() {
    if (!isPageFillActive() || fillRunning || fillFinished || fillTarget === null) return;
    const container = getAdContainer();
    if (!container) return;
    fillRunning = true;
    const page = getCurrentPageNumber();
    const pulled = getPulledMap();
    try {
        while (getMainListArticles(container).filter(isListingVisible).length < fillTarget) {
            if (fillQueue.length === 0 && !(await loadFillPage())) {
                fillFinished = true;
                break;
            }
            const row = fillQueue.shift();
            if (!row) continue;
            const article = row.tagName === 'ARTICLE' ? row : row.querySelector('article[data-adid], article.aditem');
            const adId = getAdId(article);
            if (!adId) continue;
            const onPage = getMainListArticles(container).some(a => getAdId(a) === adId);
            if (onPage || (pulled[adId] !== undefined && pulled[adId] < page)) continue;

            container.appendChild(row);
            pulled[adId] = page;
            handleAdLists(); // runs the normal processing and filters on the new listing
            if (!isListingVisible(article)) {
                // Hidden by a filter: not counted and not remembered.
                delete pulled[adId];
                row.remove();
            }
        }
    } finally {
        savePulledMap();
        fillRunning = false;
    }
}

// Turns the location line of a result card into a link to Google Maps.
function linkLocationToMap(ad) {
    const line = ad.querySelector('.aditem-main--top--left') ||
                 kaCardColumn(ad).firstElementChild?.firstElementChild;
    // The line holds an icon, the location and possibly badges; only the location is linked.
    const target = Array.from(line?.querySelectorAll('span') || [])
        .find(span => !span.classList.contains('ka-rating-chip') && span.textContent.trim()) || line;
    if (!target || target.querySelector('.ka-map-link')) return;

    const text = target.textContent.trim().replace(/\s+/g, ' ');
    const place = text.replace(/\([^)]*km[^)]*\)/i, '').trim();
    if (!/\d{5}/.test(place)) return;

    const link = document.createElement('a');
    link.className = 'ka-map-link';
    link.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.title = 'In Google Maps öffnen';
    link.textContent = text;
    link.onclick = (e) => e.stopPropagation();
    target.replaceChildren(link);
}

function injectListingControls(ad, adId, userId, userName) {
    const mainContent = ad.querySelector('.aditem-main') || ad.children[1] || ad;
    if (!mainContent) return;

    const controls = document.createElement('div');
    controls.className = 'ka-controls-container';

    // Hide Button
    const hideBtn = document.createElement('div');
    hideBtn.className = 'ka-btn ka-btn-hide';
    kaSetIconLabel(hideBtn, 'eyeOff', 'Ausblenden', 13);
    hideBtn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        hideAd(adId, ad);
    };
    ad.appendChild(hideBtn);

    // Block Button
    if (userId) {
        const blockBtn = document.createElement('div');
        blockBtn.className = 'ka-btn ka-btn-block';
        kaSetIconLabel(blockBtn, 'userX', 'User blockieren', 13);
        blockBtn.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            blockUser(userId, userName, blockBtn, 'Blockieren?');
        };
        controls.appendChild(blockBtn);
    }

    // Without a block button the container would only add an empty gap below every listing.
    if (controls.children.length > 0) {
        mainContent.appendChild(controls);
    }
}

// Hover image preview: while the mouse is over a listing image, all images of the ad are
// shown one after another. The dots below the image show the position; pointing at a dot
// pauses the slideshow on that image.
const PREVIEW_START_DELAY_MS = 250;
const PREVIEW_INTERVAL_MS = 900;
const IMAGE_CONTAINER_SELECTOR = '[data-image-container], .aditem-image, .aditem-image-container, .imagebox';

function setupHoverPreview(ad, adId, detailUrl) {
    const imgContainer = ad.querySelector(IMAGE_CONTAINER_SELECTOR);
    if (!imgContainer || !detailUrl) return;

    const imgEl = imgContainer.querySelector('img');
    if (!imgEl) return;

    imgContainer.style.position = 'relative';

    let hovering = false;
    let startTimer = null;
    let slideTimer = null;
    let dotsDiv = null;
    let current = 0;
    let paused = false;

    const showImage = (images, index) => {
        current = index;
        imgEl.removeAttribute('srcset'); // srcset would override the src we set below
        imgEl.src = images[index];
        dotsDiv?.querySelectorAll('.ka-image-dot').forEach((dot, i) => {
            dot.classList.toggle('active', i === index);
        });
    };

    const stop = () => {
        hovering = false;
        clearTimeout(startTimer);
        clearInterval(slideTimer);
        slideTimer = null;
        dotsDiv?.remove();
        dotsDiv = null;
        if (imgEl.dataset.originalSrc) {
            imgEl.src = imgEl.dataset.originalSrc;
            if (imgEl.dataset.originalSrcset) imgEl.setAttribute('srcset', imgEl.dataset.originalSrcset);
        }
    };

    imgContainer.addEventListener('mouseenter', () => {
        hovering = true;
        startTimer = setTimeout(async () => {
            let data;
            try {
                data = await getAdDetails(adId, detailUrl);
            } catch (e) {
                logFailureOnce("Image preview could not be loaded", e);
                return;
            }
            const images = data.images;
            if (!hovering || !images || images.length < 2) return;

            if (!imgEl.dataset.originalSrc) {
                imgEl.dataset.originalSrc = imgEl.currentSrc || imgEl.src;
                imgEl.dataset.originalSrcset = imgEl.getAttribute('srcset') || '';
            }
            images.forEach(url => { new Image().src = url; }); // preload for smooth switching

            dotsDiv = renderImagePreviewDots(imgContainer, images, (index) => {
                paused = true;
                showImage(images, index);
            });
            dotsDiv.addEventListener('mouseleave', () => { paused = false; });
            showImage(images, 0);

            slideTimer = setInterval(() => {
                if (paused) return;
                showImage(images, (current + 1) % images.length);
            }, PREVIEW_INTERVAL_MS);
        }, PREVIEW_START_DELAY_MS);
    });

    imgContainer.addEventListener('mouseleave', () => {
        paused = false;
        stop();
    });
}

// The ad page passes its data to the page's components as JSON in the "props" attribute of
// <astro-island> elements (Astro serialization: [0, value] = value, [1, array] = array).
// That data holds the complete image list of the ad, while the gallery on the page only
// loads its images one by one.
function decodeAstroProps(value) {
    if (Array.isArray(value) && value.length === 2 && typeof value[0] === 'number') {
        return value[0] === 1 ? value[1].map(decodeAstroProps) : decodeAstroProps(value[1]);
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decodeAstroProps(v)]));
    }
    return value;
}

// Seller satisfaction levels as the page data names them (badge "rating").
const RATING_LEVELS = [0, 1, 2]; // 0 = Naja, 1 = OK, 2 = TOP

function readRatingLevel(userBadges) {
    if (!Array.isArray(userBadges)) return null;
    const level = userBadges.find(b => b && b.name === 'rating')?.level;
    return RATING_LEVELS.includes(level) ? level : null;
}

// Older detail page layout (still served for some ads): the rating is a badge in the seller box,
// e.g. <span class="userbadges-profile-rating"><i class="icon-rating-tag-1"></i>OK Zufriedenheit</span>.
function readRatingFromMarkup(doc) {
    const badge = doc.querySelector('.userbadges-profile-rating');
    if (!badge) return null;
    const level = Number(badge.querySelector('[class*="icon-rating-tag-"]')?.className.match(/icon-rating-tag-(\d)/)?.[1]);
    if (RATING_LEVELS.includes(level)) return level;
    const text = badge.textContent.toLowerCase();
    if (text.includes('top')) return 2;
    if (text.includes('ok')) return 1;
    if (text.includes('naja')) return 0;
    return null;
}

// Image list and seller rating from the page data. rating: 0, 1, 2 or null (no rating).
function extractAdPageData(doc) {
    const result = { images: [], fullImages: [], rating: null, found: false };
    for (const island of doc.querySelectorAll('astro-island[props]')) {
        const raw = island.getAttribute('props');
        if (!raw.includes('imageDetails')) continue;
        try {
            const details = decodeAstroProps(JSON.parse(raw))?.data?.imageDetails;
            if (!details) continue;
            const list = details.imageList;
            if (Array.isArray(list) && list.length > 0) {
                const pick = (item, ...keys) => keys.map(k => item[k]).find(Boolean);
                result.images = list.map(i => pick(i, 'xLargeUrl', 'largeUrl')).filter(Boolean);
                result.fullImages = list.map(i => pick(i, 'xxLargeUrl', 'xLargeUrl', 'largeUrl')).filter(Boolean);
            }
            result.rating = readRatingLevel(details.userBadges);
            result.found = true;
            return result;
        } catch (e) {
            console.warn("KA Plus: Could not read the page data", e);
        }
    }
    return result;
}

async function fetchDetailData(url) {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) throw new Error("HTTP error " + res.status);
    const html = await res.text();
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');

    // Images: the complete list from the page data, else whatever the gallery shows
    let { images: uniqueImages, fullImages, rating, found } = extractAdPageData(doc);
    // A block or captcha page must not be read as "seller has no rating".
    if (!found && !doc.querySelector('#viewad-title, #viewad-contact, .userprofile-vip, #viewad-main')) {
        throw new Error("Not an ad page");
    }
    if (uniqueImages.length === 0) {
        const imgEls = doc.querySelectorAll('.imagegallery-image img, .imagegallery-slide img, #viewad-image, .imagegallery img');
        uniqueImages = Array.from(new Set(Array.from(imgEls)
            .map(img => img.src || img.dataset.src || img.getAttribute('data-img-src'))
            .filter(Boolean)
            .map(toFullSizeImageUrl)));
        fullImages = uniqueImages;
    }
    if (rating === null) rating = readRatingFromMarkup(doc);

    return { images: uniqueImages, fullImages, rating };
}

// Fetches an ad's detail data once; parallel callers share the same request.
function getAdDetails(adId, url) {
    let request = adDetailRequests.get(adId);
    if (!request) {
        request = fetchDetailData(url).then(data => {
            cacheRating(adId, data.rating);
            return data;
        });
        request.catch(() => adDetailRequests.delete(adId)); // allow a retry after a failure
        adDetailRequests.set(adId, request);
    }
    return request;
}

/**
 * ==========================================
 * SELLER RATING (search result cards)
 * ==========================================
 * The rating is only on the detail page, so cards are queued when they come near the
 * viewport and fetched a few at a time. Results are kept per tab in sessionStorage.
 */
const RATING_CACHE_KEY = 'ka_seller_ratings';
const RATING_MAX_PARALLEL = 2;
const RATING_PAUSE_MS = 150;
const RATING_ROOT_MARGIN = '600px 0px';
const RATING_RETRY_DELAY_MS = 3000;
const RATING_CHIPS = {
    2: { group: 'top', label: 'TOP', icon: 'smile' },
    1: { group: 'ok', label: 'OK', icon: 'meh' },
    0: { group: 'naja', label: 'Naja', icon: 'frown' }
};

let ratingCache = null;
let ratingObserver = null;
let ratingActive = 0;
const ratingQueue = [];
const ratingTargets = new WeakMap(); // card -> { adId, url, retried }

function needsSellerRating() {
    return settings.showSellerRating || settings.enableRatingFilter;
}

function getRatingCache() {
    if (!ratingCache) {
        try {
            ratingCache = JSON.parse(sessionStorage.getItem(RATING_CACHE_KEY)) || {};
        } catch (e) {
            ratingCache = {};
        }
    }
    return ratingCache;
}

// undefined = not loaded yet, null = seller has no rating, 0-2 = level
function getCachedRating(adId) {
    const cache = getRatingCache();
    return Object.prototype.hasOwnProperty.call(cache, adId) ? cache[adId] : undefined;
}

function cacheRating(adId, rating) {
    const cache = getRatingCache();
    cache[adId] = rating ?? null;
    try {
        sessionStorage.setItem(RATING_CACHE_KEY, JSON.stringify(cache));
    } catch (e) {
        // Storage full or blocked: the in-memory cache still works for this page view.
    }
}

function watchSellerRating(ad, adId, url) {
    if (!needsSellerRating() || !url) return;

    const cached = getCachedRating(adId);
    if (cached !== undefined) {
        applySellerRating(ad, cached);
        return;
    }

    if (!ratingObserver) {
        ratingObserver = new IntersectionObserver(entries => {
            entries.forEach(entry => {
                if (!entry.isIntersecting) return;
                ratingObserver.unobserve(entry.target);
                ratingQueue.push(entry.target);
            });
            pumpRatingQueue();
        }, { rootMargin: RATING_ROOT_MARGIN });
    }
    ratingTargets.set(ad, { adId, url });
    ratingObserver.observe(ad);
}

function pumpRatingQueue() {
    while (ratingActive < RATING_MAX_PARALLEL && ratingQueue.length > 0) {
        const ad = ratingQueue.shift();
        const target = ratingTargets.get(ad);
        if (!target || !ad.isConnected) continue;

        ratingActive++;
        getAdDetails(target.adId, target.url)
            .then(data => applySellerRating(ad, data.rating))
            .catch(e => {
                logFailureOnce("Seller rating could not be loaded", e);
                if (target.retried || pageIsUnloading) return;
                target.retried = true; // one retry, later
                setTimeout(() => {
                    ratingQueue.push(ad);
                    pumpRatingQueue();
                }, RATING_RETRY_DELAY_MS);
            })
            .finally(() => setTimeout(() => {
                ratingActive--;
                pumpRatingQueue();
            }, RATING_PAUSE_MS));
    }
}

function applySellerRating(ad, rating) {
    const group = RATING_CHIPS[rating]?.group || 'none';
    if (settings.enableRatingFilter && settings.hiddenRatings?.[group]) {
        hideListingElement(ad);
        // Fewer visible results may need the next page earlier.
        if (settings.enableInfiniteScroll && nextPageUrl) checkScrollTrigger(true);
        return;
    }
    if (settings.showSellerRating) renderRatingChip(ad, rating);
}

// The chip goes at the end of the card's top row (location), so the card keeps its height.
function renderRatingChip(ad, rating) {
    const chip = RATING_CHIPS[rating];
    if (!chip || ad.querySelector('.ka-rating-chip')) return;

    const row = ad.children[1]?.children[0]?.children[0] || ad.querySelector('.aditem-main--top--left');
    if (!row) return;

    const text = `Zufriedenheit: ${chip.label}`;
    const el = document.createElement('span');
    el.className = `ka-rating-chip ka-rating-${chip.group}`;
    el.title = text;
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', text);
    kaSetIconLabel(el, chip.icon, chip.label, 12);
    row.appendChild(el);
}

function renderImagePreviewDots(container, images, onSelect) {
    const dotsDiv = document.createElement('div');
    dotsDiv.className = 'ka-image-preview-dots';

    images.forEach((_, index) => {
        const dot = document.createElement('div');
        dot.className = 'ka-image-dot';
        // Pointing at a dot shows that image and pauses the slideshow.
        dot.addEventListener('mouseenter', (e) => {
            e.stopPropagation();
            onSelect(index);
        });
        dotsDiv.appendChild(dot);
    });

    // The dots must never open the listing.
    dotsDiv.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
    };

    container.appendChild(dotsDiv);
    return dotsDiv;
}

/**
 * ==========================================
 * AD DETAIL PAGE CONTROLS
 * ==========================================
 */
let detailPageSeenMarked = false;

// The detail page hydrates its seller box after load and may replace its content, which removes
// anything we inserted there. So this runs again on every DOM change (see the MutationObserver)
// and every inject function below checks first whether its element is still there.
function handleAdDetailPage() {
    if (!isInitialized) return;
    const adId = getAdIdFromUrl(window.location.pathname);
    if (!adId) return;

    // Mark as seen immediately (once per page load)
    if (!detailPageSeenMarked) {
        detailPageSeenMarked = true;
        markAsSeen(adId);
    }

    // 1. Map Link
    let mapLink = '';
    const locEl = document.querySelector('#viewad-locality');
    if (locEl) {
        const text = locEl.textContent.trim().replace(/\s+/g, ' ');
        mapLink = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text)}`;
    }

    // 2. Block/Template actions box
    injectDetailActions(adId, mapLink);

    // 3. Notes Area
    if (settings.enableNotes) {
        injectNotesArea(adId);
    }

    // 4. A message written on a result card is filled into the site's message window
    if (settings.enableCardMessages) {
        kaRunContactDraft(adId);
    }

    // 5. Sparpilot price comparison widget
    if (settings.enablePriceCompare) {
        injectSparpilotWidget();
    }
}

// The seller's name link on the detail page (the avatar link next to it has only initials).
function findSellerNameLink() {
    const links = Array.from(document.querySelectorAll('#viewad-contact a[href*="userId="], #viewad-contact a[href*="s-bestandsliste"]'));
    return links.sort((a, b) => b.textContent.trim().length - a.textContent.trim().length)[0] || null;
}

function getSellerFromDetailPage() {
    const nameLink = findSellerNameLink();
    if (!nameLink) return null;
    let userId = null;
    try {
        userId = new URL(nameLink.href, window.location.origin).searchParams.get('userId');
    } catch (e) {}
    const userName = nameLink.textContent.replace(/\s+/g, ' ').trim();
    if (!userId || !userName) return null;
    return { nameLink, userId, userName };
}

// The block button is an icon-only button directly left of "Folgen" (tooltip on hover). Without
// the "Folgen" button (e.g. own ad) it falls back to a labelled button next to the seller's name.
// Safe to call repeatedly: the page may re-render the profile box after we inserted the button.
function injectBlockNextToName() {
    if (!isInitialized || !window.location.pathname.includes('/s-anzeige/')) return;
    if (document.querySelector('.ka-name-block-btn')) return;

    const seller = getSellerFromDetailPage();
    if (!seller) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ka-name-block-btn';
    btn.title = 'Diesen Verkäufer blockieren';
    btn.setAttribute('aria-label', 'Diesen Verkäufer blockieren');
    btn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        blockUser(seller.userId, seller.userName, btn);
    };

    const followBtn = document.querySelector('#follow-user-button');
    if (followBtn) {
        btn.classList.add('ka-name-block-btn--icon');
        btn.insertAdjacentHTML('afterbegin', kaIcon('userX', 18));
        // Next to the wrapper of "Folgen", not inside it: the wrapper is re-rendered by the page.
        (followBtn.parentElement || followBtn).before(btn);
    } else {
        kaSetIconLabel(btn, 'userX', 'Blockieren', 12);
        seller.nameLink.after(btn);
    }
}

function injectDetailActions(adId, mapLink) {
    const userSection = document.querySelector('#viewad-contact') ||
                        document.querySelector('.userprofile-details') ||
                        document.querySelector('aside');

    // The map button needs the location, which can appear a moment after the rest of the page.
    const existing = document.querySelector('.ka-detail-actions');
    if (existing) {
        const grid = existing.querySelector('.ka-detail-grid');
        if (mapLink && grid && !grid.querySelector('.ka-detail-btn-map')) {
            grid.insertBefore(buildMapButton(mapLink), grid.querySelector('.ka-detail-btn-template'));
        }
        return;
    }

    if (userSection) {
        // Block button: next to the seller's name (see injectBlockNextToName)
        injectBlockNextToName();

        // Compact tiles side by side in one row
        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'ka-detail-actions';

        const grid = document.createElement('div');
        grid.className = 'ka-detail-grid';

        const downloadBtn = document.createElement('button');
        downloadBtn.type = 'button';
        downloadBtn.className = 'ka-detail-btn ka-detail-btn-download';
        kaSetIconLabel(downloadBtn, 'download', 'Bilder laden', 20);
        downloadBtn.dataset.kaIcon = 'download';
        downloadBtn.onclick = () => triggerImageDownloads(adId, downloadBtn);
        grid.appendChild(downloadBtn);

        if (mapLink) grid.appendChild(buildMapButton(mapLink));

        const templateBtn = document.createElement('button');
        templateBtn.type = 'button';
        templateBtn.className = 'ka-detail-btn ka-detail-btn-template';
        kaSetIconLabel(templateBtn, 'save', 'Vorlage', 20);
        templateBtn.dataset.kaIcon = 'save';
        templateBtn.onclick = async () => {
            await saveAdAsTemplate();
            flashButton(templateBtn, 'checkCircle', 'Gespeichert');
        };
        grid.appendChild(templateBtn);

        actionsDiv.appendChild(grid);
        if (settings.enableTags) {
            const tagBox = document.createElement('div');
            tagBox.className = 'ka-detail-tags';
            tagBox.appendChild(kaBuildTagPicker(
                () => kaTagsOfAd(adId),
                tags => kaSetAdTags(adId, kaReadDetailInfo, tags)));
            actionsDiv.appendChild(tagBox);
        }

        // Below Kleinanzeigen's own buttons ("Nachricht schreiben", "Anzeige teilen"), as a
        // sibling of their islands so the page's re-rendering does not remove it.
        const ownActions = document.querySelector('#viewad-user-actions');
        if (ownActions) {
            ownActions.append(actionsDiv);
        } else {
            const island = userSection.closest('astro-island');
            if (island) {
                island.before(actionsDiv);
            } else {
                userSection.prepend(actionsDiv);
            }
        }
    }
}

function buildMapButton(mapLink) {
    const mapBtn = document.createElement('a');
    mapBtn.className = 'ka-detail-btn ka-detail-btn-map';
    kaSetIconLabel(mapBtn, 'map', 'Karte', 20);
    mapBtn.href = mapLink;
    mapBtn.target = '_blank';
    mapBtn.rel = 'noopener noreferrer';
    return mapBtn;
}

function injectNotesArea(adId) {
    const parent = document.querySelector('#viewad-contact') || 
                   document.querySelector('.viewad-actions') || 
                   document.querySelector('aside');
    if (!parent || document.querySelector('.ka-note-section')) return;

    const noteSec = document.createElement('div');
    noteSec.className = 'ka-note-section';
    noteSec.dataset.kaAdId = adId;
    const heading = document.createElement('h3');
    kaSetIconLabel(heading, 'pencil', 'Eigene Notizen', 16);
    noteSec.kaEditor = kaCreateNoteEditor(adId);
    noteSec.append(heading, noteSec.kaEditor.element);

    // Outside the re-rendered seller box when possible, so the note field is not wiped.
    const island = parent.closest('astro-island');
    if (island) {
        island.after(noteSec);
    } else {
        parent.appendChild(noteSec);
    }
}

function injectSparpilotWidget() {
    const titleEl = document.querySelector('#viewad-title');
    const targetParent = document.querySelector('#viewad-main-info') || document.querySelector('.viewad-description') || document.querySelector('#viewad-title')?.parentNode;
    if (!titleEl || !targetParent || document.querySelector('.ka-sparpilot-widget')) return;

    const title = titleEl.textContent.trim();
    // Exclude noise, special chars
    const query = encodeURIComponent(title.replace(/[^\w\säöüÄÖÜß-]/g, ' ').replace(/\s+/g, ' ').trim());

    const widget = document.createElement('div');
    widget.className = 'ka-sparpilot-widget';

    // Categories checker
    const breadcrumbs = document.querySelector('.breadcrumbs, #viewad-details, .breadcrump');
    const isCarCategory = breadcrumbs && (breadcrumbs.textContent.toLowerCase().includes('auto') || breadcrumbs.textContent.toLowerCase().includes('fahrzeug'));

    let linksHtml = `
        <a href="https://www.google.com/search?tbm=shop&q=${query}" target="_blank" class="ka-compare-link">${kaIcon('shoppingBag', 13)}Google Shopping</a>
        <a href="https://geizhals.de/?fs=${query}" target="_blank" class="ka-compare-link">${kaIcon('tag', 13)}Geizhals</a>
        <a href="https://www.ebay.de/sch/i.html?_nkw=${query}" target="_blank" class="ka-compare-link">${kaIcon('gavel', 13)}eBay</a>
        <a href="https://www.amazon.de/s?k=${query}" target="_blank" class="ka-compare-link">${kaIcon('package', 13)}Amazon</a>
    `;

    if (isCarCategory) {
        linksHtml += `<a href="https://www.mobile.de/suchen.html?vc=Car&kw=${query}" target="_blank" class="ka-compare-link" style="border-color:#b91c1c; color:#b91c1c;">${kaIcon('car', 13)}mobile.de</a>`;
    }

    widget.innerHTML = `
        <div class="ka-sparpilot-header">
            <span class="ka-sparpilot-title"><span class="ka-sparpilot-logo">S</span> Sparpilot Preisvergleich</span>
        </div>
        <div class="ka-sparpilot-grid">
            ${linksHtml}
        </div>
    `;

    // Inject after the title parent or in primary column
    titleEl.parentNode.insertBefore(widget, titleEl.nextSibling);
}

// Largest image size Kleinanzeigen serves for gallery images.
const FULL_SIZE_IMAGE_RULE = '$_59';

function toFullSizeImageUrl(src) {
    return src.replace(/rule=\$_\d+/i, `rule=${FULL_SIZE_IMAGE_RULE}`);
}

// All images of the ad. The gallery on the page loads its slides one by one (only the first
// image is in the page at first), so the ad page is fetched again to get the complete list.
async function collectAdImages(adId) {
    const byPath = new Map(); // image path (without size rule) -> URL, keeps order and drops duplicates
    const add = (src) => {
        if (!src || !src.includes('img.kleinanzeigen.de')) return;
        const url = src;
        const key = url.split('?')[0];
        if (!byPath.has(key)) byPath.set(key, url);
    };

    try {
        const data = await fetchDetailData(window.location.href);
        data.fullImages.forEach(add);
    } catch (e) {
        console.warn("KA Plus: Could not fetch the full image list, using the images on the page.", e);
    }

    document.querySelectorAll('.imagegallery-image img, .imagegallery-slide img, #viewad-image, .imagegallery img')
        .forEach(img => add(toFullSizeImageUrl(img.currentSrc || img.src || img.dataset.src || img.getAttribute('data-img-src') || '')));

    return Array.from(byPath.values());
}

// Saves all images of the ad: one question for the target folder (image-saver.js), then a
// subfolder "Kleinanzeigen_<adId>" is created there and every image is written into it.
async function triggerImageDownloads(adId, btn) {
    // The folder picker needs the click's user gesture, so it comes first. Cancel = do nothing.
    let dirHandle = null;
    try {
        dirHandle = await kaPickTargetFolder();
    } catch (e) {
        return;
    }

    if (btn) flashButton(btn, 'loader', 'Lade Bilder...', 120000);

    try {
        const images = await collectAdImages(adId);
        if (images.length === 0) {
            if (btn) flashButton(btn, 'alertCircle', 'Keine Bilder');
            return;
        }

        const result = await kaSaveImages(`Kleinanzeigen_${adId}`, images, dirHandle, (done, total) => {
            if (btn) flashButton(btn, 'loader', `Bild ${done}/${total}...`, 120000);
        });

        if (!btn) return;
        if (result.saved === 0) {
            flashButton(btn, 'alertCircle', 'Fehler beim Laden', 3000);
        } else {
            const label = result.saved === 1 ? '1 Bild gespeichert' : `${result.saved} Bilder gespeichert`;
            flashButton(btn, 'checkCircle', result.failed ? `${result.saved} von ${result.saved + result.failed} gespeichert` : label, 3000);
        }
    } catch (e) {
        console.error("KA Plus: Saving the images failed", e);
        if (btn) flashButton(btn, 'alertCircle', 'Nicht gespeichert', 3000);
    }
}

// Short confirmation on a button instead of an alert: the button shows a check mark and a new
// label for a moment and then returns to normal.
const flashTimers = new WeakMap();
function flashButton(btn, iconName, text, durationMs = 1800) {
    if (!btn.dataset.kaIdleIcon) {
        btn.dataset.kaIdleIcon = btn.dataset.kaIcon || '';
        btn.dataset.kaIdleLabel = btn.textContent.trim();
    }
    clearTimeout(flashTimers.get(btn));
    kaSetIconLabel(btn, iconName, text, 20);
    btn.classList.remove('ka-btn-flash');
    if (iconName !== 'loader') { // progress updates stay calm, only results animate
        void btn.offsetWidth; // restart the animation when clicked again
        btn.classList.add('ka-btn-flash');
    }

    flashTimers.set(btn, setTimeout(() => {
        btn.classList.remove('ka-btn-flash');
        kaSetIconLabel(btn, btn.dataset.kaIdleIcon, btn.dataset.kaIdleLabel, 20);
    }, durationMs));
}

// Save current details as posting template
async function saveAdAsTemplate() {
    const title = document.querySelector('#viewad-title')?.textContent.trim() || '';
    const desc = document.querySelector('#viewad-description')?.textContent.trim() || '';
    const priceEl = document.querySelector('#viewad-price');
    const price = priceEl ? priceEl.textContent.trim().replace(/[^\d]/g, '') : '';
    
    // Breadcrumbs for Category
    const bread = document.querySelector('.breadcrumbs, #viewad-details, .breadcrump');
    const category = bread ? bread.textContent.trim().replace(/\s+/g, ' > ') : '';

    const newTpl = {
        title,
        description: desc,
        price: price,
        category: category,
        details: extractKeyDetails()
    };

    templates.push(newTpl);
    await chrome.storage.local.set({ [STORAGE_KEYS.TEMPLATES]: templates });
}

function extractKeyDetails() {
    const list = document.querySelector('#viewad-details, .addetails-list');
    const details = {};
    if (list) {
        const items = list.querySelectorAll('li, dt, dd');
        // Simple scraper for description key-value details
        for (let i = 0; i < items.length; i++) {
            const text = items[i].textContent.trim();
            if (text.includes(':')) {
                const parts = text.split(':');
                details[parts[0].trim()] = parts[1].trim();
            }
        }
    }
    return details;
}

/**
 * ==========================================
 * LISTING CREATION PAGE AUTO-FILL
 * ==========================================
 */
function handleCreateListingPage() {
    // Inject Template Loader at the top of the form
    const form = document.querySelector('form#postad-form, #postad-form, #pka-container');
    if (!form || document.querySelector('.ka-template-selector-container')) return;

    // Check templates list
    if (templates.length === 0) return;

    const selectDiv = document.createElement('div');
    selectDiv.className = 'ka-template-selector-container';

    let selectHtml = `<select id="ka-load-template-select" class="ka-template-select">
        <option value="">-- Vorlage zum Ausfüllen auswählen --</option>
    `;

    templates.forEach((tpl, index) => {
        // Template titles come from scraped ads: escape them before they go into HTML.
        selectHtml += `<option value="${index}">${escapeHtml(tpl.title)} (${tpl.price ? escapeHtml(tpl.price) + '€' : 'VB'})</option>`;
    });
    selectHtml += `</select>`;

    selectDiv.innerHTML = `
        <span class="ka-template-label">${kaIcon('clipboardList', 15)}Vorlagen-Manager:</span>
        ${selectHtml}
    `;

    // Insert at the beginning of the form
    form.prepend(selectDiv);

    // Event change
    document.getElementById('ka-load-template-select').onchange = (e) => {
        const val = e.target.value;
        if (val !== '') {
            fillListingForm(templates[parseInt(val, 10)]);
        }
    };

    // Auto-load temp template if page matches pusher redirect
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('load_temp') === 'true') {
        chrome.storage.local.get('ka_temp_pusher', (data) => {
            if (data.ka_temp_pusher) {
                fillListingForm(data.ka_temp_pusher);
                chrome.storage.local.remove('ka_temp_pusher'); // delete temp
            }
        });
    }
}

function fillListingForm(tpl) {
    const titleInput = document.querySelector('#postad-title, #pka-title, input[name*="title"]');
    const descInput = document.querySelector('#postad-description, #pka-description, textarea[name*="description"]');
    const priceInput = document.querySelector('#postad-price, #pka-price, input[name*="price"]');

    if (titleInput) {
        titleInput.value = tpl.title;
        titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (descInput) {
        descInput.value = tpl.description;
        descInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (priceInput) {
        priceInput.value = tpl.price;
        priceInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
}

/**
 * ==========================================
 * ACTIVE ADS PAGE (REPUBLISH / PUSHER)
 * ==========================================
 */
function handleMyAdsPage() {
    const items = document.querySelectorAll('li.managead-listitem, .myads-listitem, article');
    items.forEach(item => {
        if (item.querySelector('.ka-republish-btn')) return;

        const actionGroup = item.querySelector('.managead-listitem--actions, .myads-actions, div:last-child');
        if (!actionGroup) return;

        const republishBtn = document.createElement('button');
        republishBtn.className = 'btn-secondary ka-republish-btn';
        kaSetIconLabel(republishBtn, 'refresh', 'Neu einstellen', 13);
        republishBtn.style.padding = '4px 8px';
        republishBtn.style.fontSize = '12px';
        republishBtn.style.margin = '4px';

        republishBtn.onclick = async (e) => {
            e.preventDefault();
            e.stopPropagation();

            const adLink = item.querySelector('a[href*="/s-anzeige/"]');
            if (!adLink) {
                alert("Anzeigen-Link konnte nicht ermittelt werden!");
                return;
            }

            kaArmConfirm(republishBtn, { label: 'Anzeige neu einstellen', prompt: 'Neu einstellen?', onConfirm: async () => {
                try {
                    const data = await fetchDetailData(adLink.href);
                    
                    // Construct template from item details
                    const priceEl = item.querySelector('.managead-listitem--price, .myads-price');
                    const price = priceEl ? priceEl.textContent.trim().replace(/[^\d]/g, '') : '';
                    const title = item.querySelector('.managead-listitem--title, h3, a.ellipsis')?.textContent.trim() || '';

                    const tempTpl = {
                        title: title,
                        description: data.description || '', // details fetched description
                        price: price,
                        category: data.category || ''
                    };

                    // Save details to temp storage
                    await chrome.storage.local.set({ ka_temp_pusher: tempTpl });

                    // Find and click delete button of listing
                    const deleteBtn = item.querySelector('a[data-action="delete"], .delete-ad-btn, a[href*="delete"]');
                    if (deleteBtn) {
                        deleteBtn.click();
                        // Redirect to post listing after a small delay
                        setTimeout(() => {
                            window.open('/s-anzeige-aufgeben.html?load_temp=true', '_blank');
                        }, 1200);
                    } else {
                        // Redirect directly
                        window.open('/s-anzeige-aufgeben.html?load_temp=true', '_blank');
                    }
                } catch (err) {
                    console.error("KA Plus: Republish failed", err);
                    alert("Beim Kopieren der Anzeige ist ein Fehler aufgetreten.");
                }
            } });
        };

        actionGroup.appendChild(republishBtn);
    });
}

/**
 * ==========================================
 * CHAT MESSENGER SNIPPETS
 * ==========================================
 */
function handleChatPage() {
    const chatInput = document.querySelector('#viewad-contact-message, #chat-message-input, .chat-input textarea, textarea[name="message"]');
    if (!chatInput || document.querySelector('.ka-snippets-container')) return;

    if (!settings.chatSnippets || settings.chatSnippets.length === 0) return;

    const container = document.createElement('div');
    container.className = 'ka-snippets-container';

    settings.chatSnippets.forEach(snippet => {
        const pill = document.createElement('div');
        pill.className = 'ka-snippet-pill';
        pill.innerText = snippet;
        pill.onclick = () => {
            // Append snippet to textarea
            const spacer = chatInput.value ? ' ' : '';
            chatInput.value = chatInput.value + spacer + snippet;
            chatInput.dispatchEvent(new Event('input', { bubbles: true }));
            chatInput.focus();
        };
        container.appendChild(pill);
    });

    // Insert above textarea
    chatInput.parentNode.insertBefore(container, chatInput);
}

/**
 * ==========================================
 * SEARCH EXPORTER (SCRAPER)
 * ==========================================
 */
function injectExporterButton() {
    const container = getAdContainer();
    if (!container) return;

    const listHeader = document.querySelector('.pagination-nav') || container.previousSibling || container;
    if (!listHeader) return;

    const btnContainer = document.createElement('div');
    btnContainer.className = 'ka-export-btn-container';

    const btn = document.createElement('button');
    btn.className = 'ka-export-btn';
    btn.id = 'ka-export-results-btn';
    kaSetIconLabel(btn, 'sheet', 'Ergebnisse exportieren (CSV)', 14);
    btn.onclick = () => exportSearchResults();

    btnContainer.appendChild(btn);
    listHeader.parentNode.insertBefore(btnContainer, listHeader);
    kaInjectSearchButton(btnContainer);
}

function exportSearchResults() {
    // Results the user chose not to see (other locations) are not exported either.
    const ads = Array.from(document.querySelectorAll('article[data-adid], article.aditem'))
        .filter(ad => !ad.closest('.ka-nearby-hidden'));
    if (ads.length === 0) {
        alert("Keine Suchergebnisse zum Exportieren gefunden!");
        return;
    }

    const data = [];
    // Header
    data.push(['Anzeigen-ID', 'Titel', 'Preis', 'Ort', 'Datum', 'Link']);

    ads.forEach(ad => {
        const adId = getAdId(ad) || '';
        const titleEl = ad.querySelector('.aditem-main--middle--title-container a, h2 a, h3 a, a.ellipsis');
        const title = titleEl ? titleEl.textContent.trim().replace(/"/g, '""') : '';
        const href = titleEl ? window.location.origin + titleEl.getAttribute('href') : '';
        
        const priceEl = ad.querySelector('.aditem-main--middle--price-shipping--price, .aditem-main--middle--price-shipping, .aditem-main--middle--price-container, .aditem-main--middle--price');
        const price = priceEl ? priceEl.textContent.trim().replace(/"/g, '""') : '';
        
        const locEl = ad.querySelector('.aditem-main--top--left');
        const location = locEl ? locEl.textContent.trim().replace(/\s+/g, ' ').replace(/"/g, '""') : '';
        
        const dateEl = ad.querySelector('.aditem-main--top--right');
        const date = dateEl ? dateEl.textContent.trim().replace(/\s+/g, ' ').replace(/"/g, '""') : '';

        data.push([adId, title, price, location, date, href]);
    });

    // Create CSV String
    const csvContent = "data:text/csv;charset=utf-8,\uFEFF" 
        + data.map(e => e.map(val => `"${val}"`).join(";")).join("\n");

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    
    const queryTerm = new URLSearchParams(window.location.search).get('q') || 'Kleinanzeigen';
    link.setAttribute("download", `${queryTerm}_export_${new Date().toISOString().split('T')[0]}.csv`);
    
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

/**
 * ==========================================
 * UTILITY HELPERS
 * ==========================================
 */
async function markAsSeen(adId) {
    // Switched off: nothing is recorded either.
    if (!settings.markSeenAds) return;
    if (!seenAds.includes(adId)) {
        seenAds.push(adId);
        if (seenAds.length > 500) seenAds.shift(); // Max cache 500 items
        await chrome.storage.local.set({ [STORAGE_KEYS.SEEN_ADS]: seenAds });
    }
}

async function hideAd(adId, element) {
    if (!hiddenAds.includes(adId)) {
        hiddenAds.push(adId);

        // Remember title and link, so the popup can list what was hidden and offer an undo.
        const titleEl = element.querySelector('.aditem-main--middle--title-container a, h2 a, h3 a, a.ellipsis');
        const data = await chrome.storage.local.get(STORAGE_KEYS.HIDDEN_META);
        const meta = data[STORAGE_KEYS.HIDDEN_META] || {};
        meta[adId] = {
            title: titleEl ? titleEl.textContent.trim().slice(0, 200) : '',
            url: titleEl ? titleEl.getAttribute('href') : ''
        };

        await chrome.storage.local.set({
            [STORAGE_KEYS.HIDDEN_ADS]: hiddenAds,
            [STORAGE_KEYS.HIDDEN_META]: meta
        });
        hideListingElement(element);
    }
}

// Asks inline at the clicked control (check mark / X), then blocks and reloads the page.
function blockUser(userId, userName, trigger, prompt = '') {
    kaArmConfirm(trigger, {
        label: `${userName} blockieren`,
        prompt,
        onConfirm: async () => {
            if (blockedUsers.some(u => u.id === userId)) return;
            blockedUsers.push({ id: userId, name: userName });
            await chrome.storage.local.set({ [STORAGE_KEYS.BLOCKED_USERS]: blockedUsers });
            location.reload(); // Reload page to filter blocked user's ads
        }
    });
}

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function getAdIdFromUrl(path) {
    const match = path.match(/\/(\d+)-/);
    return match ? match[1] : null;
}

/**
 * ==========================================
 * INFINITE SCROLL LOADER
 * ==========================================
 */
let infiniteScrollLoading = false;
let nextPageUrl = null;
let infiniteScrollFinished = false; // set once the last page was loaded
let nextPageUrlGuessed = false; // nextPageUrl was constructed, not taken from a pagination link
let failedPageLoads = 0;
const RESULTS_PER_PAGE = 25;
let scrollListenerAttached = false;

function getAdContainer(rootDoc = document) {
    let container = rootDoc.querySelector('#srchrslt-adtable, ul.ad-list, .ad-list');
    if (!container) {
        const firstAd = rootDoc.querySelector('article.aditem, article[data-adid]');
        if (firstAd) {
            container = firstAd.closest('ul, ol, div');
        }
    }
    return container;
}

function getPaginationElement(rootDoc = document) {
    // Dec 2026 layout: <div id="srchrslt-pagination"><div id="pagination-container"> ... <a aria-label="Nächste">
    return rootDoc.querySelector('#srchrslt-pagination') ||
           rootDoc.querySelector('#pagination-container') ||
           rootDoc.querySelector('.pagination') || 
           rootDoc.querySelector('.pagination-pages') || 
           rootDoc.querySelector('.pagination-pagination') || 
           rootDoc.querySelector('[class*="pagination"]');
}

function getHrefFromElement(el) {
    if (!el) return null;
    if (el.tagName === 'A') {
        return el.getAttribute('href');
    }
    const a = el.querySelector('a');
    if (a) {
        return a.getAttribute('href');
    }
    return el.getAttribute('data-url') || el.getAttribute('data-href');
}

function getNextPageButton(rootDoc = document) {
    // Look inside the pagination element first
    const pagination = getPaginationElement(rootDoc);
    if (pagination) {
        const nextBtn = pagination.querySelector('.pagination-next') || 
                        pagination.querySelector('a[data-testid="pagination-next"]') ||
                        pagination.querySelector('.pagination-pages--next') ||
                        pagination.querySelector('a[rel="next"]') ||
                        Array.from(pagination.querySelectorAll('a')).find(a => {
                            const text = a.textContent.toLowerCase();
                            const label = (a.getAttribute('aria-label') || '').toLowerCase();
                            const testId = (a.getAttribute('data-testid') || '').toLowerCase();
                            return text.includes('weiter') || 
                                   text.includes('nächste') || 
                                   text.includes('›') || 
                                   text.includes('»') || 
                                   label.includes('weiter') || 
                                   label.includes('nächste') ||
                                   testId.includes('next');
                        });
        if (nextBtn) return nextBtn;

        // From page 5 on, the "next" arrow and the higher page numbers are spans with data-url
        // instead of links: take the element numbered one above the current page (a plain span).
        const current = Array.from(pagination.querySelectorAll('span'))
            .find(el => !el.dataset.url && /^\d+$/.test(el.textContent.trim()));
        if (current) {
            const nextNumber = String(Number(current.textContent.trim()) + 1);
            const byNumber = Array.from(pagination.querySelectorAll('a, [data-url]'))
                .find(el => el.textContent.trim() === nextNumber);
            if (byNumber) return byNumber;
        }
    }
    
    // Fallback: only look document-wide using specific selectors (not text search)
    return rootDoc.querySelector('.pagination-next') ||
           rootDoc.querySelector('a[data-testid="pagination-next"]') ||
           rootDoc.querySelector('.pagination-pages--next') ||
           rootDoc.querySelector('a[rel="next"]');
}

function initScrollListener() {
    if (scrollListenerAttached) return;
    scrollListenerAttached = true;
    
    console.log("KA Plus: Scroll listener registered successfully.");

    window.addEventListener('scroll', throttle(() => {
        consecutiveAutoLoads = 0; // Reset auto-loads count when user scrolls
        checkScrollTrigger(false);
    }, 200));
}

let consecutiveAutoLoads = 0;
const MAX_CONSECUTIVE_AUTO_LOADS = 5;

let infiniteScrollRetryAfter = 0; // timestamp: no new fetch before this time after a failure

function checkScrollTrigger(isAutoTrigger = false) {
    if (restoringPosition || infiniteScrollLoading || infiniteScrollFinished || !settings.enableInfiniteScroll || !nextPageUrl) {
        return;
    }
    if (Date.now() < infiniteScrollRetryAfter) return;

    if (isAutoTrigger && consecutiveAutoLoads >= MAX_CONSECUTIVE_AUTO_LOADS) {
        console.log("KA Plus: Max consecutive auto-loads reached, pausing auto-fetch.");
        let spinner = document.getElementById('ka-infinite-spinner');
        if (spinner) {
            setSpinnerStatus(spinner, 'alertTriangle', 'Viele Inserate ausgeblendet.', 'Mehr laden', () => {
                consecutiveAutoLoads = 0; // reset
                loadNextPage();
            });
        }
        return;
    }

    const adTable = getAdContainer();
    if (!adTable) return;

    const rect = adTable.getBoundingClientRect();
    const distanceToBottom = rect.bottom - window.innerHeight;
    
    console.log("KA Plus: Scroll trigger check (container-based)", { 
        rectBottom: rect.bottom, 
        windowHeight: window.innerHeight, 
        distanceToBottom, 
        nextPageUrl, 
        isAutoTrigger, 
        consecutiveAutoLoads 
    });

    // Threshold: trigger loading when the bottom of the ad list is within 1000px of the viewport bottom
    if (distanceToBottom < 1000) {
        if (isAutoTrigger) {
            consecutiveAutoLoads++;
        }
        loadNextPage();
    }
}

// Guesses the next page URL when the page has no pagination links. Kleinanzeigen puts the page
// segment right before the keyword segment, after location and filter segments:
//   /s-90763/preis::100/akku-staubsauger/k0l6808r20 -> /s-90763/preis::100/seite:2/akku-staubsauger/k0l6808r20
//   /s-fahrrad/k0                                    -> /s-seite:2/fahrrad/k0
//   /s-zu-verschenken-tauschen/90513/c272l5659r10    -> /s-zu-verschenken-tauschen/90513/seite:2/c272l5659r10
function constructNextPageUrlFallback(currentUrlString) {
    try {
        const urlObj = new URL(currentUrlString);
        const segments = urlObj.pathname.split('/').filter(Boolean);
        const pageRe = /^(s-)?seite:(\d+)$/;
        const pageIndex = segments.findIndex(seg => pageRe.test(seg));

        if (pageIndex >= 0) {
            const [, prefix = '', page] = segments[pageIndex].match(pageRe);
            segments[pageIndex] = `${prefix}seite:${Number(page) + 1}`;
        } else if (segments.length > 0) {
            const last = segments.length - 1;
            // With a keyword search (last segment "k0..."), the keyword is the segment before it.
            const insertAt = last >= 1 && /^k0/.test(segments[last]) ? last - 1 : last;
            if (insertAt === 0) {
                segments[0] = 's-seite:2/' + segments[0].replace(/^s-/, '');
            } else {
                segments.splice(insertAt, 0, 'seite:2');
            }
        } else {
            return null;
        }
        urlObj.pathname = '/' + segments.join('/');
        return urlObj.href;
    } catch (e) {
        console.debug("KA Plus: Could not construct the next page URL", e);
        return null;
    }
}

function setupInfiniteScroll() {
    const adTable = getAdContainer();
    if (!adTable) return;

    // Track the initial next page URL
    const nextBtn = getNextPageButton();
    if (nextBtn) {
        const hrefAttr = getHrefFromElement(nextBtn);
        nextPageUrl = hrefAttr ? new URL(hrefAttr, window.location.origin).href : null;
    }
    
    if (!nextPageUrl && getPaginationElement()) {
        // Pagination without a "next" link: this is the last page.
        console.log("KA Plus: Single or last page, nothing to load.");
        infiniteScrollFinished = true; // stays initialized, so it is not set up again
        return;
    } else if (!nextPageUrl && adTable.querySelectorAll('article[data-adid], article.aditem').length < RESULTS_PER_PAGE) {
        // No pagination at all and less than a full page of results: there is only this page.
        console.log("KA Plus: Only one page of results, nothing to load.");
        infiniteScrollFinished = true; // stays initialized, so it is not set up again
        return;
    } else if (!nextPageUrl) {
        // Fallback: construct page URL programmatically from current URL
        nextPageUrl = constructNextPageUrlFallback(window.location.href);
        nextPageUrlGuessed = true;
        console.log("KA Plus: Next button not found in DOM. Using constructed fallback next page URL:", nextPageUrl);
    } else {
        console.log("KA Plus: Resolved initial next page URL:", nextPageUrl);
    }

    if (!nextPageUrl) {
        infiniteScrollInitialized = false;
        return;
    }

    initScrollListener();
    // The page links are of no use while the list grows by itself.
    document.documentElement.classList.add('ka-endless');

    // Trigger initial check in case the page is already too short
    setTimeout(() => {
        checkScrollTrigger(true);
    }, 500);
}

async function loadNextPage() {
    if (!nextPageUrl || infiniteScrollFinished) return;

    const currentUrlToFetch = nextPageUrl;
    const urlWasGuessed = nextPageUrlGuessed;
    // Set to null immediately to prevent duplicate async trigger
    nextPageUrl = null;
    infiniteScrollLoading = true;

    console.log("KA Plus: Loading next page", currentUrlToFetch);

    const parentContainer = getAdContainer();
    if (!parentContainer) {
        infiniteScrollLoading = false;
        return;
    }

    let spinner = document.getElementById('ka-infinite-spinner');
    if (!spinner) {
        spinner = document.createElement('div');
        spinner.id = 'ka-infinite-spinner';
        spinner.style.textAlign = 'center';
        spinner.style.padding = '20px';
        spinner.style.fontSize = '14px';
        spinner.style.color = '#64748b';
        parentContainer.parentNode.insertBefore(spinner, parentContainer.nextSibling);
    }
    setSpinnerStatus(spinner, 'loader', 'Lade nächste Seite...');
    spinner.style.display = 'block';

    try {
        // Always fetch from the page's own origin (avoids cross-origin "Failed to fetch"
        // when a link points to kleinanzeigen.de without www or similar).
        const fetchUrl = new URL(currentUrlToFetch, window.location.origin);
        fetchUrl.protocol = window.location.protocol;
        fetchUrl.host = window.location.host;

        // Retry transient network errors a few times before giving up.
        let res = null;
        let lastErr = null;
        // A guessed URL that does not exist ends in a 404 or a redirect loop ("Failed to fetch"),
        // so it is not retried; each try of a redirect loop costs about 20 requests.
        const attempts = urlWasGuessed ? 1 : 2;
        for (let attempt = 0; attempt < attempts; attempt++) {
            try {
                res = await fetch(fetchUrl.href, { credentials: 'same-origin' });
                if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 429)) break;
                lastErr = new Error("HTTP error " + res.status);
            } catch (e) {
                lastErr = e;
            }
            res = null;
            if (attempt + 1 < attempts) await new Promise(r => setTimeout(r, 1500));
        }
        if (urlWasGuessed && (!res || res.status === 404)) {
            console.log("KA Plus: Guessed next page does not exist. End of results.");
            finishInfiniteScroll(spinner);
            return;
        }
        if (!res) throw lastErr || new Error("Network error");
        if (!res.ok) throw new Error("HTTP error " + res.status);
        
        const html = await res.text();
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');

        const nextTable = getAdContainer(doc);
        // Kleinanzeigen answers a page number beyond the last page with the last page again,
        // so only listings that are not on the page yet count as new.
        const nextItems = nextTable ? Array.from(nextTable.children) : [];
        const knownIds = new Set(Array.from(document.querySelectorAll('article[data-adid], article.aditem'))
            .map(getAdId).filter(Boolean));
        const newAdItems = new Set();
        nextItems.forEach(item => {
            const article = item.tagName === 'ARTICLE' ? item : item.querySelector('article[data-adid], article.aditem');
            if (!article) return;
            const adId = getAdId(article);
            if (!adId || knownIds.has(adId)) return;
            knownIds.add(adId); // also drops duplicates within the fetched page
            newAdItems.add(item);
        });

        if (newAdItems.size === 0) {
            console.log("KA Plus: Fetched page has no new ads. End of results.");
            finishInfiniteScroll(spinner);
            return;
        }

        // Banner and placeholder rows only come along with new ads; handleAdLists() hides them.
        const itemsToAppend = nextItems.filter(item => {
            const hasArticle = item.tagName === 'ARTICLE' || item.querySelector('article[data-adid], article.aditem');
            return hasArticle ? newAdItems.has(item) : true;
        });
        console.log(`KA Plus: Appending ${itemsToAppend.length} items (${newAdItems.size} new ads).`);
        itemsToAppend.forEach(item => parentContainer.appendChild(item));
        // The address stays on page 1: "back" from a listing has to show the whole list again.
        loadedExtraPages++;

        // Process the newly added listings
        handleAdLists();

        // Find the next URL from the background-fetched document only.
        // We intentionally do NOT sync the live pagination DOM — overwriting it
        // with innerHTML breaks the browser's ability to find the next-page link afterwards.
        let resolvedNextUrl = null;

        const newNextBtn = getNextPageButton(doc);
        if (newNextBtn) {
            const hrefAttr = getHrefFromElement(newNextBtn);
            if (hrefAttr) {
                const candidate = new URL(hrefAttr, window.location.origin).href;
                if (candidate !== currentUrlToFetch) {
                    resolvedNextUrl = candidate;
                    nextPageUrlGuessed = false;
                }
            }
        }

        // A pagination without a "next" link means this was the last page. The constructed
        // fallback URL is only for layouts where no pagination is found at all.
        if (!resolvedNextUrl && getPaginationElement(doc)) {
            console.log("KA Plus: Last page reached (pagination without a next link).");
            finishInfiniteScroll(spinner);
            return;
        }

        // Fallback: construct next URL programmatically from the URL we just fetched
        if (!resolvedNextUrl) {
            resolvedNextUrl = constructNextPageUrlFallback(currentUrlToFetch);
            nextPageUrlGuessed = true;
            console.log("KA Plus: next button not found in fetched doc, using fallback URL:", resolvedNextUrl);
        } else {
            console.log("KA Plus: Next page URL from fetched doc:", resolvedNextUrl);
        }

        failedPageLoads = 0;
        if (resolvedNextUrl) {
            nextPageUrl = resolvedNextUrl;
            spinner.style.display = 'none';
        } else {
            console.log("KA Plus: No more pages to load.");
            finishInfiniteScroll(spinner);
        }
    } catch (err) {
        if (pageIsUnloading) return;
        logFailureOnce("Next page could not be loaded", err);
        nextPageUrl = currentUrlToFetch; // Restore link to retry
        nextPageUrlGuessed = urlWasGuessed;
        failedPageLoads++;
        // One automatic retry after a pause; after that only the "Erneut versuchen" link loads again.
        infiniteScrollRetryAfter = failedPageLoads >= 2 ? Infinity : Date.now() + 15000;
        setSpinnerStatus(spinner, 'alertCircle', 'Fehler beim Laden der nächsten Seite.', 'Erneut versuchen', () => {
            infiniteScrollRetryAfter = 0;
            failedPageLoads = 0;
            loadNextPage();
        });
    } finally {
        infiniteScrollLoading = false;
    }
}

/**
 * ==========================================
 * BACK TO THE SAME PLACE IN AN ENDLESS LIST
 * ==========================================
 */
const LIST_POSITION_PREFIX = 'ka_position:';
let loadedExtraPages = 0;
let restoringPosition = false;

// With endless scrolling the list starts at page 1 and grows. A page number in the address (an
// older history entry, a bookmark) would show only the rest of the results.
function redirectToFirstPage() {
    if (!settings.enableInfiniteScroll || !isSearchResultsPage() || getCurrentPageNumber() === 1) return false;
    window.location.replace(getFirstPagePath() + window.location.search);
    return true;
}

function listPositionKey() {
    return LIST_POSITION_PREFIX + window.location.pathname + window.location.search;
}

function findListing(adId) {
    return document.querySelector(`article[data-adid="${adId}"]`);
}

// Remembers the listing at the top of the window and how far the list had grown.
function saveListPosition() {
    if (!isInitialized || restoringPosition || !settings.enableInfiniteScroll || !isSearchResultsPage()) return;
    const card = Array.from(document.querySelectorAll('article[data-adid]'))
        .find(ad => ad.offsetParent && ad.getBoundingClientRect().bottom > 0);
    if (!card) return;
    try {
        sessionStorage.setItem(listPositionKey(), JSON.stringify({
            pages: loadedExtraPages,
            adId: card.dataset.adid,
            top: Math.round(card.getBoundingClientRect().top)
        }));
        // The browser would scroll before the further pages are there again.
        window.history.scrollRestoration = 'manual';
    } catch (e) {
        logFailureOnce('List position could not be saved', e);
    }
}

// The position saved for this list, if the page was reached with "back" or reloaded.
function readListPosition() {
    const navigation = performance.getEntriesByType('navigation')[0]?.type;
    if (navigation !== 'back_forward' && navigation !== 'reload') return null;
    try {
        return JSON.parse(sessionStorage.getItem(listPositionKey()));
    } catch (e) {
        logFailureOnce('List position could not be read', e);
        return null;
    }
}

function restoreListPosition() {
    const saved = readListPosition();
    if (!saved) return;
    // Set at once: the scroll check must not start its own page load in between.
    restoringPosition = true;
    setTimeout(() => loadUpTo(saved), 0); // once the cards on this page are processed
}

// Loads pages until the remembered listing is there again and scrolls to it.
async function loadUpTo(saved) {
    // Someone who starts scrolling while the pages load is not pulled away.
    let userMoved = false;
    const events = ['wheel', 'touchstart', 'keydown', 'mousedown'];
    const noteMove = () => { userMoved = true; };
    events.forEach(type => window.addEventListener(type, noteMove, { passive: true }));

    try {
        while (!userMoved && !findListing(saved.adId) && loadedExtraPages < saved.pages && nextPageUrl) {
            const before = loadedExtraPages;
            await loadNextPage();
            if (loadedExtraPages === before) break;
        }
        const card = findListing(saved.adId);
        if (card && !userMoved) {
            window.scrollTo(0, window.scrollY + card.getBoundingClientRect().top - saved.top);
        }
    } finally {
        restoringPosition = false;
        events.forEach(type => window.removeEventListener(type, noteMove));
    }
    checkScrollTrigger(true);
}

window.addEventListener('pagehide', saveListPosition);

// End of the results: no further loads, neither by scrolling nor by the auto-load check.
function finishInfiniteScroll(spinner) {
    nextPageUrl = null;
    infiniteScrollFinished = true;
    spinner.style.display = 'block';
    setSpinnerStatus(spinner, 'checkCircle', 'Keine weiteren Anzeigen gefunden.');
}

// Status line below the result list: icon, message and an optional action link.
function setSpinnerStatus(spinner, iconName, message, actionText = null, onAction = null) {
    spinner.replaceChildren();
    const spin = iconName === 'loader' ? 'ka-icon-spin' : '';
    spinner.insertAdjacentHTML('afterbegin', kaIcon(iconName, 16, spin));
    spinner.append(document.createTextNode(' ' + message));
    if (actionText && onAction) {
        const link = document.createElement('a');
        link.href = '#';
        link.className = 'ka-spinner-action';
        link.textContent = actionText;
        link.onclick = (e) => {
            e.preventDefault();
            onAction();
        };
        spinner.append(' ', link);
    }
}

function throttle(func, limit) {
    let inThrottle;
    return function() {
        const args = arguments;
        const context = this;
        if (!inThrottle) {
            func.apply(context, args);
            inThrottle = true;
            setTimeout(() => inThrottle = false, limit);
        }
    };
}

// Observe modifications (dynamic content support)
const observer = new MutationObserver((mutations) => {
    if (isInitialized) {
        handleAdLists();
        handleWatchlistPage();
    }
});

observer.observe(document.body, { childList: true, subtree: true });

// The switch is read once per page load. When it changes while this tab is open, a small hint
// offers to reload the page (never reloads by itself: the user may be writing an ad or a message).
function showSwitchBanner(isOn) {
    document.getElementById('ka-switch-banner')?.remove();
    const bar = document.createElement('div');
    bar.id = 'ka-switch-banner';
    bar.setAttribute('role', 'status');
    bar.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;' +
        'display:flex;align-items:center;gap:12px;padding:10px 14px;border-radius:8px;background:#1f2937;color:#fff;' +
        'font:14px/1.4 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.3);';
    const text = document.createElement('span');
    text.textContent = isOn
        ? 'Kleinanzeigen Plus ist jetzt an. Seite neu laden, damit es wirkt.'
        : 'Kleinanzeigen Plus ist jetzt aus. Seite neu laden, damit es wirkt.';
    const reload = document.createElement('button');
    reload.type = 'button';
    reload.textContent = 'Neu laden';
    reload.style.cssText = 'padding:4px 10px;border:0;border-radius:6px;background:#a3d63f;color:#10150a;font:inherit;font-weight:600;cursor:pointer;';
    reload.addEventListener('click', () => location.reload());
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '\u00d7';
    close.setAttribute('aria-label', 'Schließen');
    close.style.cssText = 'padding:0 4px;border:0;background:transparent;color:inherit;font-size:18px;line-height:1;cursor:pointer;';
    close.addEventListener('click', () => bar.remove());
    bar.append(text, reload, close);
    (document.body || document.documentElement).appendChild(bar);
}

// A page restored by "back" without reloading may hold an old copy of the watch list.
window.addEventListener('pageshow', e => { if (e.persisted && isInitialized) refreshWatchlist(); });

chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && isInitialized && changes[STORAGE_KEYS.SETTINGS]) {
        applyLiveSettings({ ...DEFAULT_SETTINGS, ...changes[STORAGE_KEYS.SETTINGS].newValue });
    }
    if (area === 'local' && changes.extensionEnabled) {
        showSwitchBanner(changes.extensionEnabled.newValue !== false);
    }
});

// Initial execute
init();
