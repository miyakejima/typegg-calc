# TypeGG PP Calculator

Minimal userscript for [TypeGG](https://typegg.io) that adds a floating bidirectional WPM ↔ PP calculator to quote pages (`https://typegg.io/solo/*`).

## Previews

| Dark (AMOLED) | Light |
|---|---|
| ![Dark Theme](darktheme.png) | ![Light Theme](lighttheme.png) |

## Features

- Bidirectional conversion: WPM → PP and PP → required WPM.
- 3 quick preset buttons for instant milestone calculations (default: 100/150/200 for WPM, 800/1000/1200 for PP).
- Right-click any preset button to type a custom milestone number in place, and press `Enter` to save (persists in `localStorage`).
- Automatic quote detection and per-quote PP curve reconstruction.
- Local curve caching (`localStorage`) for instant recall.
- AMOLED black and Light themes with remembered preference.
- Complete keyboard isolation using a sandboxed `iframe` so typing inside the calculator never triggers TypeGG game listeners.
- Single-page application (SPA) route change detection.
- Press `Escape` or the close button to dismiss and return focus to the page.

## Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/) in your browser.
2. **[Click here to install the script](https://github.com/miyakejima/typegg-calc/raw/refs/heads/main/typegg-pp-calculator.user.js)**

### Troubleshooting

If the PP button does not appear after installing:
- **Chrome / Vivaldi / Edge:** Open your browser's extensions page (`chrome://extensions` or `vivaldi://extensions`), click **Details** on Tampermonkey, and ensure **"Allow userscripts"** (or **Developer mode**) is enabled.

## Usage

1. Navigate to any TypeGG solo quote page (`https://typegg.io/solo/<quote-id>`).
2. Click the floating **PP** button at the bottom-right corner of the screen.
3. Select **WPM** or **PP** mode and enter a value, or click any of the 3 preset buttons.
4. **Custom Presets:** Right-click any preset button, type your desired number directly inside it, and press `Enter` to save.
5. Toggle between AMOLED and Light themes using the **◐** button.
6. Close the calculator with **×** or the `Escape` key.

## How It Works

For an individual quote, observable TypeGG Performance Points (PP) follow a power curve:

$$\text{PP} = 1000 \times \left(\frac{\text{WPM}}{\text{targetWpm}}\right)^p$$

The userscript reconstructs the quote's exponent $p$ and $\text{targetWpm}$ directly from leaderboard data:
1. Checks local cache for previously solved parameters.
2. Inspects native TypeGG API network responses observed during page load.
3. Queries leaderboard entries via the TypeGG API if needed.
4. Validates the candidate curve against multiple data points before applying.

For detailed mathematical derivation and fitting logic, see [docs/methodology.md](docs/methodology.md).

## Privacy and Network

- All calculations execute locally inside the browser.
- Network requests are made strictly to `api.typegg.io` to retrieve quote leaderboard data.
- No telemetry, analytics, or third-party servers are used.
- Cached parameters and theme preferences are stored locally in browser `localStorage`.

## License

[MIT](LICENSE)
