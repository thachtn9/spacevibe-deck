# Deck Review for Chrome

1. Keep the updated Deck app open.
2. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked**, and select this folder.
3. Pin **Deck Review** in Chrome's Extensions menu.
4. On your web app tab, press **Alt+X** (or click the extension icon) to open the movable toolbar. The extension connects to Deck automatically.
5. Choose your **Project folder** on the toolbar (select a known Deck workspace or click **Browse local folder in Deck…**). Your selection is saved per web origin for future visits.
6. Choose **Element** or **Region**, select the area on the page, write your change request, and click **Send** (`Ctrl+Enter`).
7. Deck automatically opens a single background Codex session (`GPT-6.2-Sol`, `low` reasoning, `fast` service tier) for that project folder, or reuses the project's existing live session across all pages.
8. While Codex works, the numbered pin on the page displays a loading indicator. When the turn finishes, Codex's reply is returned directly to the extension so you can inspect the result, reload the page, or jump to the session in Deck.

Reload this unpacked extension in `chrome://extensions` after updating the files.
