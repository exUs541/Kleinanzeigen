/**
 * Kleinanzeigen Plus - Inline confirmation
 * Shared by the content script and the popup. Replaces confirm() dialogs: the control turns
 * into a check mark (confirm) and an X (cancel) in its own place. X, Escape, a click elsewhere
 * or 4 seconds without action bring the original control back. Needs icons.js (kaIcon).
 */

const KA_CONFIRM_TIMEOUT_MS = 4000;

/**
 * @param {HTMLElement} trigger   the control that asks for confirmation
 * @param {object} options
 * @param {string} options.label  the action, e.g. "Vorlage löschen" (tooltip of the check mark)
 * @param {string} [options.prompt] short text shown before the buttons, only where it fits
 * @param {Function} options.onConfirm runs after the check mark was clicked
 */
function kaArmConfirm(trigger, { label, prompt = '', onConfirm }) {
    if (trigger.dataset.kaConfirmArmed) return;
    trigger.dataset.kaConfirmArmed = 'true';

    const rect = trigger.getBoundingClientRect();
    const pair = document.createElement('span');
    pair.className = 'ka-confirm';
    pair.setAttribute('role', 'group');
    pair.setAttribute('aria-label', label);
    // Takes at least the place of the original control, so nothing around it moves.
    pair.style.minWidth = `${Math.round(rect.width)}px`;
    pair.style.minHeight = `${Math.round(rect.height)}px`;

    if (prompt) {
        const text = document.createElement('span');
        text.className = 'ka-confirm-text';
        text.textContent = prompt;
        pair.appendChild(text);
    }

    const makeButton = (cls, icon, title, aria) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `ka-confirm-btn ${cls}`;
        btn.title = title;
        btn.setAttribute('aria-label', aria);
        btn.insertAdjacentHTML('afterbegin', kaIcon(icon, 14));
        return btn;
    };
    const okBtn = makeButton('ka-confirm-ok', 'check', label, `${label}: Bestätigen`);
    const cancelBtn = makeButton('ka-confirm-cancel', 'x', 'Abbrechen', `${label}: Abbrechen`);
    pair.append(okBtn, cancelBtn);

    const previousDisplay = trigger.style.display;
    trigger.style.display = 'none';
    trigger.after(pair);

    let timer = null;
    const onOutsideClick = (e) => {
        if (!pair.contains(e.target)) restore(false);
    };
    function restore(refocus = true) {
        clearTimeout(timer);
        document.removeEventListener('click', onOutsideClick, true);
        const hadFocus = pair.contains(document.activeElement);
        pair.remove();
        trigger.style.display = previousDisplay;
        delete trigger.dataset.kaConfirmArmed;
        if (refocus && hadFocus && typeof trigger.focus === 'function') trigger.focus();
    }

    // Clicks on the pair must not reach the listing or link around it.
    pair.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
    });
    okBtn.addEventListener('click', () => {
        restore(false);
        onConfirm();
    });
    cancelBtn.addEventListener('click', () => restore());
    pair.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            restore();
        }
    });
    // Registered after the current click, which would otherwise close the pair right away.
    setTimeout(() => document.addEventListener('click', onOutsideClick, true), 0);
    timer = setTimeout(() => restore(), KA_CONFIRM_TIMEOUT_MS);

    cancelBtn.focus(); // the safe choice has the focus
}
