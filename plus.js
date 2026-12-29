/**
 * Kleinanzeigen Plus - Paid extras
 * A one-time purchase unlocks tags, saved searches and note formatting. Favorites, plain
 * notes and messages stay free. Payments run through ExtensionPay (background.js).
 *
 * KA_EXTPAY_ID is the extension's ID on extensionpay.com. While it is empty nothing is
 * locked and nothing is sent anywhere.
 */

const KA_EXTPAY_ID = '';
const KA_PLUS_PRICE = '2,99 €';
const KA_PLUS_KEY = 'ka_plus';

let kaPlusPaid = false;

function kaHasPlus() {
    return !KA_EXTPAY_ID || kaPlusPaid;
}

/**
 * For pages and the popup: reads the stored purchase, follows it, and asks the background
 * to look for a new one. The root class ka-free lets styles hide the locked controls.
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
    if (!kaPlusPaid) chrome.runtime.sendMessage({ type: 'ka-plus-refresh' }).catch(() => {});
}

/** A short line that names a locked feature, with the buttons to buy or restore. */
function kaPlusHint(feature) {
    const hint = document.createElement('div');
    hint.className = 'ka-plus-hint';

    const text = document.createElement('span');
    text.textContent = `${feature} mit Plus, einmalig ${KA_PLUS_PRICE}.`;

    const button = (label, type, className) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = className;
        btn.textContent = label;
        btn.addEventListener('click', async e => {
            e.preventDefault();
            e.stopPropagation();
            const answer = await chrome.runtime.sendMessage({ type }).catch(() => null);
            if (!answer?.ok) text.textContent = 'Die Zahlungsseite ist gerade nicht erreichbar.';
        });
        return btn;
    };

    hint.append(text,
        button('Freischalten', 'ka-plus-buy', 'ka-plus-buy'),
        button('Schon gekauft?', 'ka-plus-login', 'ka-plus-login'));
    return hint;
}
