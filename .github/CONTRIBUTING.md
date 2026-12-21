# Contributing to Kleinanzeigen Plus

Thanks for helping. Bug reports, ideas and pull requests are welcome.

## Before you start

- **Bugs and ideas:** open an [issue](https://github.com/exUs541/Kleinanzeigen/issues/new/choose) and fill in the form.
- **Larger changes:** open an issue first so we can agree on the approach before you invest time.
- **Security problems:** do not use a public issue, see [SECURITY.md](SECURITY.md).

## Working on the code

The extension runs straight from the repository folder, there is no build step.

1. Fork and clone the repository.
2. Open `chrome://extensions` (or `edge://extensions`), switch on **Developer mode** and choose **Load unpacked**.
3. Make your change on a branch and reload the extension to try it.
4. Run the checks locally:

   ```
   node .github/scripts/validate-extension.mjs
   node .github/scripts/package-extension.mjs
   ```

## Conventions

- Manifest V3, no remote code, as few permissions as possible.
- Code, comments, UI text and commit messages are in English.
- No emojis in the user interface, use icons.
- Never put user-controlled text into `innerHTML`; use `textContent` or DOM methods.
- Keep pull requests small and focused, and describe what you tested.

## Releases

Maintainers release by raising `version` in `manifest.json` on the default branch, see
[RELEASING.md](RELEASING.md). Please do not change the version in a pull request unless asked.

## License

By contributing you agree that your contribution is licensed under the same terms as the project,
[CC BY-NC 4.0](../LICENSE).
