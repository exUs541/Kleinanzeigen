/**
 * Kleinanzeigen Plus - Paid extras
 * A yearly subscription unlocks tags, saved searches, note formatting and writing notes or
 * messages from the result list. Favorites and notes on the listing page stay free.
 * Payments run through ExtensionPay (background.js).
 *
 * KA_EXTPAY_ID is the extension's ID on extensionpay.com. While it is empty nothing is
 * locked and nothing is sent anywhere.
 */

const KA_EXTPAY_ID = 'kleinanzeigen';
const KA_PLUS_PRICE = '2,99 € pro Jahr';
const KA_PLUS_KEY = 'ka_plus';
// A subscription can end, so a paid state is looked up again after a day.
const KA_PLUS_RECHECK_MS = 24 * 60 * 60 * 1000;

let kaPlusPaid = false;

function kaHasPlus() {
    return !KA_EXTPAY_ID || kaPlusPaid;
}

/**
 * For pages and the popup: reads the stored subscription, follows it, and asks the background
 * for news. The root class ka-free lets styles hide the locked controls.
 * onChange runs when the purchase state changes.
 */
async function kaInitPlus(onChange = () => {}) {
    const apply = state => {
        const changed = Boolean(state?.paid) !== kaPlusPaid;
        kaPlusPaid = Boolean(state?.paid);
        document.documentElement.classList.toggle('ka-free', !kaHasPlus());
        if (changed) onChange();
    };
    if (!KA_EXTPAY_ID) return;
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes[KA_PLUS_KEY]) apply(changes[KA_PLUS_KEY].newValue);
    });
    const data = await chrome.storage.local.get(KA_PLUS_KEY);
    apply(data[KA_PLUS_KEY]);
    // Only reaches the network after someone clicked buy or restore on this browser.
    const stale = Date.now() - (data[KA_PLUS_KEY]?.checkedAt || 0) > KA_PLUS_RECHECK_MS;
    if (!kaPlusPaid || stale) chrome.runtime.sendMessage({ type: 'ka-plus-refresh' }).catch(() => {});
}

/** A button for one of the background's payment actions; says so next to it if that fails. */
function kaPlusButton(label, type, className, status) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;
    btn.addEventListener('click', async e => {
        e.preventDefault();
        e.stopPropagation();
        const answer = await chrome.runtime.sendMessage({ type }).catch(() => null);
        if (!answer?.ok) status.textContent = 'Die Zahlungsseite ist gerade nicht erreichbar.';
    });
    return btn;
}

/** A short line that names a locked feature, with the buttons to subscribe or restore. */
function kaPlusHint(feature) {
    const hint = document.createElement('div');
    hint.className = 'ka-plus-hint';

    const text = document.createElement('span');
    text.textContent = `${feature} im Plus-Abo, ${KA_PLUS_PRICE}.`;

    hint.append(text,
        kaPlusButton('Abonnieren', 'ka-plus-buy', 'ka-plus-buy', text),
        kaPlusButton('Schon abonniert?', 'ka-plus-login', 'ka-plus-login', text));
    return hint;
}
