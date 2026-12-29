<p align="center"><img src="icons/icon128.png" width="96" alt="Kleinanzeigen Plus logo"></p>

<h1 align="center">Kleinanzeigen Plus</h1>

<p align="center"><b>A browser extension that makes kleinanzeigen.de cleaner and faster: endless scrolling, filters, notes and more.<br>Everything runs locally: no account, no tracking.</b></p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/mnfgejplbhbkedcolciflhihgokpjnnd"><img alt="Chrome Web Store" src="https://img.shields.io/badge/Chrome%20Web%20Store-Install-4285F4?logo=googlechrome&logoColor=white"></a>
  <a href="https://microsoftedge.microsoft.com/addons/detail/kleinanzeigen-plus/ncgkiamlocngkencbhjpjjppbjofffih"><img alt="Microsoft Edge Add-ons" src="https://img.shields.io/badge/Edge%20Add--ons-Install-0078D4?logo=microsoftedge&logoColor=white"></a>
  <a href="https://exus541.github.io/portfolio/details/kleinanzeigen.html"><img alt="Website" src="https://img.shields.io/badge/Website-exus541.github.io-111827"></a>
  <img alt="Manifest V3" src="https://img.shields.io/badge/Manifest-V3-34A853">
  <a href="https://github.com/exUs541/Kleinanzeigen/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/exUs541/Kleinanzeigen/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: CC BY-NC 4.0" src="https://img.shields.io/badge/License-CC%20BY--NC%204.0-lightgrey"></a>
</p>

<p align="center"><img src="store-assets/screenshots/screenshot-1-endlos-scrollen.png" alt="Kleinanzeigen Plus: endless scrolling on kleinanzeigen.de" width="760"></p>

> **Note:** Kleinanzeigen Plus is made for the German classifieds site [kleinanzeigen.de](https://www.kleinanzeigen.de) (formerly eBay Kleinanzeigen), so the extension's interface is in German. It is an independent project and is not affiliated with Kleinanzeigen or eBay.

## Features

- **Endless scrolling**: the next result pages load automatically when you reach the end of the list. Can be switched off in the popup.
- **Hide ads**: banners and ad slots in the result list and on the page are hidden; the layout stays unchanged. The cookie dialog is not touched.
- **Hide single listings**: a "Ausblenden" button on every photo hides a listing for good. The list of hidden listings can be cleared in the popup.
- **Keyword filter for titles**: listings whose title contains words such as "defekt" or "Bastler" are hidden automatically. You edit the word list in the popup.
- **"Gesehen" marker**: listings you already opened are marked in the list (up to 500 are remembered). Can be switched off, and you choose how seen and favorite listings look (label, greying out, frame, colour).
- **Notes**: write your own note directly in the result list or on the listing page. A toolbar formats text (bold, lists, checklists, tables, links); paste or drop a picture to keep it with the listing. Notes are stored as Markdown. They also show on your Kleinanzeigen watch list.
- **Watch list in the results**: the heart on a result card puts the listing on Kleinanzeigen's own watch list ("Merkliste") or takes it off. Listings on that list are highlighted in the results and shown in the popup.
- **Tags and saved searches**: tag listings and searches (e.g. for your flat or for friends). The popup's "Sammlung" tab lists them and filters by tag.
- **Message sellers from the list**: write a message (with your reply snippets) on a result card; the listing opens with Kleinanzeigen's message window already filled in, and you send it there.
- **Price comparison**: search the item on Google Shopping, Geizhals, eBay and Amazon with one click.
- **Download images**: save all photos of a listing into its own folder (`Kleinanzeigen_<listing ID>`) in your Downloads folder.
- **Block sellers**: block a seller on the listing page; their listings are hidden afterwards. Manage the list in the popup.
- **Map and templates**: open a listing's location in Google Maps (click the location in the result list), and save a listing as a template for new ads.
- **Seller rating**: shows the seller's satisfaction (TOP, OK, Naja) as a small label on every search result and can hide listings with chosen ratings. Switch it on in the popup under "Filter".
- **Fill pages**: hidden listings are replaced by listings from the next page, so every page shows the same number of results (only without endless scrolling; switch it on in the popup under "Filter").
- **Reply snippets and CSV export**: insert standard questions into the message field with one click; export the shown search results as CSV (ID, title, link).

| | |
|---|---|
| ![Hide listings](store-assets/screenshots/screenshot-2-ausblenden.png) | ![Notes and seen marker](store-assets/screenshots/screenshot-3-notizen-gesehen.png) |
| ![On every listing](store-assets/screenshots/screenshot-4-auf-jeder-anzeige.png) | ![Settings and privacy](store-assets/screenshots/screenshot-5-einstellungen-datenschutz.png) |

## Install

- **Chrome, Brave and other Chromium browsers:** [Chrome Web Store](https://chromewebstore.google.com/detail/mnfgejplbhbkedcolciflhihgokpjnnd)
- **Microsoft Edge:** [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/kleinanzeigen-plus/ncgkiamlocngkencbhjpjjppbjofffih)
- **From source:** see [Development](#development).

## Getting started

1. Install the extension, open [kleinanzeigen.de](https://www.kleinanzeigen.de) and search for something. The features are active right away.
2. Click the extension icon to switch single features on or off, edit the keyword list or manage blocked sellers. The popup follows your system's light or dark theme.

## Permissions and privacy

All data (settings, favorites, notes, blocked sellers, hidden listings, templates) stays in your browser. The extension sends nothing to a server of the developer; it only requests kleinanzeigen.de itself, to load further result pages and to read or change your watch list. Price comparison and the map open the respective site in a new tab when you click. Read the [privacy policy](PRIVACY.md).

| Permission | Why it is needed |
|---|---|
| Access to `www.kleinanzeigen.de` only | the extension works only on that site |
| `storage` | save your settings, notes and lists locally |
| `downloads` | save a listing's images when you click "Bilder laden" |

## Support

- Kleinanzeigen Plus is free. If it helps you, please consider [supporting it on Patreon](https://www.patreon.com/c/exus541). Your support lets me focus on improving the extension, take individual requests into account and ship updates quickly.
- Questions, bugs or ideas: [open an issue](https://github.com/exUs541/Kleinanzeigen/issues).
- More about Kleinanzeigen Plus and the other extensions: [exus541.github.io/portfolio](https://exus541.github.io/portfolio/index.html), with a [feedback form](https://exus541.github.io/portfolio/feedback.html).

## Development

The extension runs straight from this folder, there is no build step.

1. Clone the repository.
2. Open `chrome://extensions` (or `edge://extensions`) and switch on **Developer mode**.
3. Choose **Load unpacked** and select the repository folder.

| Path | Purpose |
|---|---|
| `manifest.json` | extension manifest (Manifest V3) |
| `background.js` | service worker (image downloads) |
| `content.js`, `content.css` | everything on kleinanzeigen.de pages |
| `note-markdown.js` | Markdown and pictures in notes |
| `note-editor.js` | the note editor |
| `tags.js` | tags and saved searches |
| `card-actions.js` | buttons on result cards, notes and message draft |
| `watchlist.js` | Kleinanzeigen's watch list |
| `popup-tags.js` | tag manager and entry editor in the popup |
| `popup.html`, `popup.js`, `popup.css` | settings popup |
| `icons/` | extension icons |
| `tests/` | `node tests/test_js.js` runs `content.js` against a mocked browser |
| `store-assets/` | store texts, screenshots and logo, see its [README](store-assets/README.md) |
| `.github/` | release pipeline, see [RELEASING.md](.github/RELEASING.md) |

Kleinanzeigen is a trademark of Kleinanzeigen GmbH, eBay is a trademark of eBay Inc. Both names are used only to describe compatibility.

Contributions are welcome, see [CONTRIBUTING](.github/CONTRIBUTING.md). Please report security problems privately, see [SECURITY](.github/SECURITY.md).

## License

This project is licensed under [CC BY-NC 4.0](LICENSE) (Creative Commons Attribution-NonCommercial 4.0 International).

- Free to use, share and adapt for non-commercial purposes.
- Attribution is required: credit the author (exUs541), link to this repository and the license, and indicate changes.
- Commercial use only by prior agreement with the author. Commercial licenses are available on request: contact [exUs541](https://github.com/exUs541).
