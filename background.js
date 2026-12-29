/**
 * Kleinanzeigen Plus - Background Service Worker
 * Keeps the toolbar badge in sync with the master switch and handles the paid extras.
 */

importScripts('vendor/ExtPay.js', 'plus.js');

// Master switch (popup toggle, chrome.storage.local, on by default): while it is off the
// toolbar badge shows OFF.
function applyBadge(enabled) {
    chrome.action.setBadgeText({ text: enabled ? '' : 'OFF' });
    if (!enabled) chrome.action.setBadgeBackgroundColor({ color: '#6b7280' });
}

async function syncBadge() {
    const { extensionEnabled } = await chrome.storage.local.get('extensionEnabled');
    applyBadge(extensionEnabled !== false);
}

chrome.runtime.onInstalled.addListener(syncBadge);
chrome.runtime.onStartup.addListener(syncBadge);
chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.extensionEnabled) applyBadge(changes.extensionEnabled.newValue !== false);
});

// Paid extras (plus.js). ExtensionPay keeps the purchase; the result is copied to
// ka_plus, which pages and the popup read.
const extpay = KA_EXTPAY_ID ? ExtPay(KA_EXTPAY_ID) : null;
extpay?.startBackground();

async function refreshPlus() {
    if (!extpay) return;
    // Throws when offline: the last known state then stays in place.
    const user = await extpay.getUser();
    await chrome.storage.local.set({ [KA_PLUS_KEY]: { paid: Boolean(user.paid), checkedAt: Date.now() } });
}

const PLUS_ACTIONS = {
    'ka-plus-refresh': refreshPlus,
    'ka-plus-buy': () => extpay.openPaymentPage(),
    'ka-plus-login': () => extpay.openLoginPage()
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const action = extpay && sender.id === chrome.runtime.id && PLUS_ACTIONS[message?.type];
    if (!action) return false;
    action().then(
        () => sendResponse({ ok: true }),
        error => {
            console.debug('KA Plus: payment service', error);
            sendResponse({ ok: false });
        });
    return true;
});

chrome.runtime.onStartup.addListener(() => refreshPlus().catch(() => {}));
