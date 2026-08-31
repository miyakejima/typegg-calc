// ==UserScript==
// @name         TypeGG PP Calculator
// @namespace    typegg-pp-calc
// @version      2.1.0
// @description  Minimal exact WPM ↔ PP calculator for TypeGG.
// @match        https://typegg.io/solo/*
// @grant        GM_xmlhttpRequest
// @connect      api.typegg.io
// @run-at       document-idle
// ==/UserScript==

(() => {
    'use strict';

    const API = 'https://api.typegg.io/v1';
    const CACHE_KEY = 'tpp-curves-v2';
    const THEME_KEY = 'tpp-theme-v2';

    let quoteId = null;
    let curve = null;
    let mode = 'wpm';
    let panelOpen = false;
    let loadToken = 0;

    let theme = localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'amoled';

    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

    // =========================================================
    // QUOTE HELPERS
    // =========================================================

    function currentQuoteId() {
        const match = location.pathname.match(/^\/solo\/([^/?#]+)/);
        return match ? decodeURIComponent(match[1]) : null;
    }

    function number(value) {
        const n = Number(value);
        return Number.isFinite(n) ? n : NaN;
    }

    // =========================================================
    // HTTP
    // =========================================================

    function requestJSON(url) {
        return new Promise(resolve => {
            GM_xmlhttpRequest({
                method: 'GET',
                url,
                headers: {
                    Accept: 'application/json'
                },
                timeout: 8000,
                onload(response) {
                    let data = null;
                    try {
                        data = JSON.parse(response.responseText);
                    } catch {}

                    resolve({
                        ok: response.status >= 200 && response.status < 300,
                        status: response.status,
                        data
                    });
                },
                onerror() {
                    resolve({
                        ok: false,
                        status: 0,
                        data: null
                    });
                },
                ontimeout() {
                    resolve({
                        ok: false,
                        status: 0,
                        data: null
                    });
                }
            });
        });
    }

    // =========================================================
    // CACHE
    // =========================================================

    function readCache(id) {
        try {
            const all = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
            const item = all[id];

            if (
                item &&
                Number.isFinite(item.p) &&
                item.p > 0 &&
                Number.isFinite(item.target) &&
                item.target > 0
            ) {
                return {
                    p: item.p,
                    target: item.target
                };
            }
        } catch {}

        return null;
    }

    function writeCache(id, value) {
        try {
            const all = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
            all[id] = {
                p: value.p,
                target: value.target,
                t: Date.now()
            };

            const keys = Object.keys(all);
            if (keys.length > 500) {
                keys.sort((a, b) => (all[a]?.t || 0) - (all[b]?.t || 0))
                    .slice(0, keys.length - 500)
                    .forEach(key => delete all[key]);
            }

            localStorage.setItem(CACHE_KEY, JSON.stringify(all));
        } catch {}
    }

    // =========================================================
    // CURVE FITTING
    // =========================================================

    function dedupePairs(points) {
        const seen = new Set();
        const out = [];

        for (const point of points) {
            const wpm = number(point?.wpm);
            const pp = number(point?.pp);

            if (!(wpm > 0) || !(pp > 0)) {
                continue;
            }

            const key = `${wpm.toPrecision(15)}:${pp.toPrecision(15)}`;
            if (seen.has(key)) {
                continue;
            }

            seen.add(key);
            out.push({ wpm, pp });
        }

        return out;
    }

    function fitCurve(points, tolerance = 0.003) {
        const rows = dedupePairs(points).sort((a, b) => a.wpm - b.wpm);
        if (rows.length < 2) {
            return null;
        }

        const lo = rows[0];
        const hi = rows[rows.length - 1];

        const wpmDistance = Math.abs(Math.log(hi.wpm / lo.wpm));
        if (wpmDistance < 1e-10) {
            return null;
        }

        const p = Math.log(hi.pp / lo.pp) / Math.log(hi.wpm / lo.wpm);
        if (!Number.isFinite(p) || p < 0.5 || p > 1.5) {
            return null;
        }

        const lnA = Math.log(lo.pp) - p * Math.log(lo.wpm);
        const target = Math.exp((Math.log(1000) - lnA) / p);

        if (!Number.isFinite(target) || target <= 0) {
            return null;
        }

        if (rows.length > 2) {
            let maxRelativeError = 0;

            for (const row of rows) {
                const predicted = Math.exp(lnA + p * Math.log(row.wpm));
                const relativeError = Math.abs(predicted - row.pp) / row.pp;
                maxRelativeError = Math.max(maxRelativeError, relativeError);
            }

            if (maxRelativeError > tolerance) {
                return null;
            }
        }

        return { p, target };
    }

    // =========================================================
    // FIND WPM / PP PAIRS IN API RESPONSES
    // =========================================================

    function extractPairs(value, out = [], depth = 0) {
        if (!value || depth > 8) {
            return out;
        }

        if (Array.isArray(value)) {
            for (const item of value) {
                extractPairs(item, out, depth + 1);
            }
            return out;
        }

        if (typeof value !== 'object') {
            return out;
        }

        const wpm = number(value.wpm);
        const pp = number(value.pp);
        if (wpm > 0 && pp > 0) {
            out.push({ wpm, pp });
        }

        const rawWpm = number(value.rawWpm);
        const rawPp = number(value.rawPp);
        if (rawWpm > 0 && rawPp > 0) {
            out.push({ wpm: rawWpm, pp: rawPp });
        }

        for (const child of Object.values(value)) {
            if (child && typeof child === 'object') {
                extractPairs(child, out, depth + 1);
            }
        }

        return out;
    }

    // =========================================================
    // OBSERVED TYPEGG REQUESTS
    // =========================================================

    function observedApiUrls(id) {
        const urls = [];

        for (const entry of performance.getEntriesByType('resource')) {
            try {
                const url = new URL(entry.name);
                if (url.hostname !== 'api.typegg.io') {
                    continue;
                }
                if (!url.href.includes(id)) {
                    continue;
                }
                urls.push(url.href);
            } catch {}
        }

        return [...new Set(urls)].slice(0, 12);
    }

    async function curveFromObservedRequests(id) {
        const points = [];

        for (const url of observedApiUrls(id)) {
            const response = await requestJSON(url);
            if (!response.ok || !response.data) {
                continue;
            }

            extractPairs(response.data, points);
            const fitted = fitCurve(points, 1e-5);
            if (fitted) {
                return fitted;
            }
        }

        return null;
    }

    // =========================================================
    // LEADERBOARD DOM
    // =========================================================

    function leaderboardTable() {
        for (const table of document.querySelectorAll('table')) {
            const headers = [...table.querySelectorAll('thead th, thead td')].map(cell =>
                cell.textContent.trim().toLowerCase()
            );

            const hasWpm = headers.some(text => text === 'wpm' || text.includes('wpm'));
            const hasPp = headers.some(text => text === 'pp' || text === 'performance points');

            if (hasWpm && hasPp) {
                return table;
            }
        }

        return null;
    }

    function leaderboardUsernames() {
        const table = leaderboardTable();
        if (!table) {
            return [];
        }

        const names = [];
        const seen = new Set();

        for (const anchor of table.querySelectorAll('tbody a[href], [data-username]')) {
            let name = anchor.dataset?.username || '';

            if (!name && anchor.getAttribute) {
                const href = anchor.getAttribute('href') || '';
                const match = href.match(/\/(?:user|users|profile|u)\/([^/?#]+)/i);
                if (match) {
                    name = decodeURIComponent(match[1]);
                }
            }

            name = String(name || '').trim().replace(/^@/, '');

            if (!name || seen.has(name.toLowerCase())) {
                continue;
            }

            seen.add(name.toLowerCase());
            names.push(name);
        }

        return names.slice(0, 16);
    }

    async function fetchUserQuotePoint(username, id) {
        const url = `${API}/users/${encodeURIComponent(username)}/quotes/${encodeURIComponent(id)}`;
        const response = await requestJSON(url);

        if (!response.ok || !response.data) {
            return null;
        }

        const best = response.data.bestRace;
        const wpm = number(best?.wpm);
        const pp = number(best?.pp);

        if (wpm > 0 && pp > 0) {
            return { wpm, pp };
        }

        return null;
    }

    async function curveFromLeaderboardUsers(id) {
        const names = leaderboardUsernames();
        if (!names.length) {
            return null;
        }

        const points = [];

        for (let i = 0; i < names.length; i += 4) {
            const batch = await Promise.all(
                names.slice(i, i + 4).map(name => fetchUserQuotePoint(name, id))
            );

            for (const point of batch) {
                if (point) {
                    points.push(point);
                }
            }

            if (points.length >= 3) {
                const fitted = fitCurve(points, 1e-7);
                if (fitted) {
                    return fitted;
                }
            }
        }

        return fitCurve(points, 1e-7);
    }

    function curveFromDom() {
        const table = leaderboardTable();
        if (!table) {
            return null;
        }

        const headers = [...table.querySelectorAll('thead th, thead td')].map(cell =>
            cell.textContent.trim().toLowerCase()
        );

        const wpmIndex = headers.findIndex(text => text === 'wpm' || text.includes('wpm'));
        const ppIndex = headers.findIndex(text => text === 'pp' || text === 'performance points');

        if (wpmIndex < 0 || ppIndex < 0) {
            return null;
        }

        const points = [];

        for (const row of table.querySelectorAll('tbody tr')) {
            const cells = [...row.querySelectorAll('td, th')];
            if (!cells[wpmIndex] || !cells[ppIndex]) {
                continue;
            }

            const wpm = number(cells[wpmIndex].textContent.replace(/[^0-9.+-]/g, ''));
            const pp = number(cells[ppIndex].textContent.replace(/[^0-9.+-]/g, ''));

            if (wpm > 0 && pp > 0) {
                points.push({ wpm, pp });
            }
        }

        return fitCurve(points, 0.015);
    }

    async function resolveCurve(id, token) {
        const cached = readCache(id);
        if (cached) {
            return cached;
        }

        for (let attempt = 0; attempt < 8; attempt++) {
            if (token !== loadToken || id !== currentQuoteId()) {
                return null;
            }

            let fitted = await curveFromObservedRequests(id);
            if (fitted) {
                writeCache(id, fitted);
                return fitted;
            }

            fitted = await curveFromLeaderboardUsers(id);
            if (fitted) {
                writeCache(id, fitted);
                return fitted;
            }

            fitted = curveFromDom();
            if (fitted) {
                return fitted;
            }

            await sleep(attempt < 3 ? 350 : 700);
        }

        return null;
    }

    // =========================================================
    // CALCULATION
    // =========================================================

    function ppFromWpm(wpm) {
        return 1000 * Math.pow(wpm / curve.target, curve.p);
    }

    function wpmFromPp(pp) {
        return curve.target * Math.pow(pp / 1000, 1 / curve.p);
    }

    function format(value) {
        if (!Number.isFinite(value)) {
            return '—';
        }

        return value.toLocaleString(undefined, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        });
    }

    // =========================================================
    // LAUNCHER BUTTON
    // =========================================================

    const launcher = document.createElement('button');
    launcher.textContent = 'PP';

    Object.assign(launcher.style, {
        position: 'fixed',
        right: '18px',
        bottom: '18px',
        width: '44px',
        height: '44px',
        padding: '0',
        border: '1px solid #242424',
        borderRadius: '13px',
        background: '#000',
        color: '#fff',
        font: '700 12px Inter, system-ui, sans-serif',
        cursor: 'pointer',
        zIndex: '2147483647',
        boxShadow: '0 10px 32px rgba(0,0,0,.35)'
    });

    launcher.setAttribute('aria-label', 'PP calculator');
    document.body.appendChild(launcher);

    // =========================================================
    // ISOLATED IFRAME (KEYBOARD ISOLATION)
    // =========================================================

    const frame = document.createElement('iframe');
    frame.src = 'about:blank';
    frame.setAttribute('aria-label', 'PP Calculator');

    Object.assign(frame.style, {
        position: 'fixed',
        right: '18px',
        bottom: '72px',
        width: '258px',
        height: '166px',
        maxWidth: 'calc(100vw - 24px)',
        border: '0',
        padding: '0',
        margin: '0',
        background: 'transparent',
        colorScheme: 'normal',
        zIndex: '2147483647',
        display: 'none'
    });

    document.body.appendChild(frame);

    const frameDocument = frame.contentDocument;
    frameDocument.open();
    frameDocument.write(`
        <!doctype html>
        <html>
        <head>
            <meta charset="utf-8">
            <style>
                * {
                    box-sizing: border-box;
                }

                html, body {
                    width: 100%;
                    height: 100%;
                    margin: 0;
                    padding: 0;
                    overflow: hidden;
                    background: transparent;
                }

                body {
                    --bg: #000;
                    --surface: #090909;
                    --surface2: #111;
                    --border: #222;
                    --text: #fff;
                    --muted: #707070;
                    font-family: Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
                }

                body.light {
                    --bg: #fff;
                    --surface: #f5f5f5;
                    --surface2: #ebebeb;
                    --border: #dedede;
                    --text: #111;
                    --muted: #777;
                }

                #panel {
                    width: 100%;
                    height: 100%;
                    padding: 10px;
                    border: 1px solid var(--border);
                    border-radius: 15px;
                    background: var(--bg);
                    color: var(--text);
                    box-shadow: 0 18px 55px rgba(0,0,0,.4);
                }

                .top {
                    display: grid;
                    grid-template-columns: 1fr 1fr 34px 34px;
                    gap: 5px;
                    margin-bottom: 8px;
                }

                button {
                    height: 34px;
                    padding: 0;
                    border: 0;
                    border-radius: 9px;
                    background: var(--surface);
                    color: var(--muted);
                    font: 700 10px/1 Inter, system-ui, sans-serif;
                    cursor: pointer;
                }

                button:hover {
                    color: var(--text);
                }

                button.active {
                    background: var(--surface2);
                    color: var(--text);
                }

                input {
                    width: 100%;
                    height: 48px;
                    padding: 0 13px;
                    border: 1px solid var(--border);
                    border-radius: 11px;
                    outline: none;
                    background: var(--surface);
                    color: var(--text);
                    font: 650 18px/1 Inter, system-ui, sans-serif;
                    appearance: textfield;
                }

                input:focus {
                    border-color: var(--muted);
                }

                input::-webkit-inner-spin-button,
                input::-webkit-outer-spin-button {
                    appearance: none;
                    margin: 0;
                }

                #output {
                    min-height: 56px;
                    padding: 13px 3px 3px;
                    color: var(--text);
                    font-size: 27px;
                    font-weight: 750;
                    letter-spacing: -.7px;
                    white-space: nowrap;
                    overflow: hidden;
                    text-overflow: ellipsis;
                }
            </style>
        </head>
        <body>
            <div id="panel">
                <div class="top">
                    <button class="mode active" data-mode="wpm">WPM</button>
                    <button class="mode" data-mode="pp">PP</button>
                    <button id="theme" aria-label="Toggle theme">◐</button>
                    <button id="close" aria-label="Close">×</button>
                </div>
                <input id="input" type="number" min="0" step="any" autocomplete="off" inputmode="decimal" placeholder="WPM">
                <div id="output">—</div>
            </div>
        </body>
        </html>
    `);
    frameDocument.close();

    const frameBody = frameDocument.body;
    const input = frameDocument.getElementById('input');
    const output = frameDocument.getElementById('output');
    const closeButton = frameDocument.getElementById('close');
    const themeButton = frameDocument.getElementById('theme');
    const modeButtons = [...frameDocument.querySelectorAll('.mode')];

    // =========================================================
    // THEME MANAGEMENT
    // =========================================================

    function applyTheme() {
        const light = theme === 'light';
        frameBody.classList.toggle('light', light);

        if (light) {
            Object.assign(launcher.style, {
                background: '#fff',
                color: '#111',
                borderColor: '#ddd',
                boxShadow: '0 10px 32px rgba(0,0,0,.14)'
            });
        } else {
            Object.assign(launcher.style, {
                background: '#000',
                color: '#fff',
                borderColor: '#242424',
                boxShadow: '0 10px 32px rgba(0,0,0,.35)'
            });
        }

        localStorage.setItem(THEME_KEY, theme);
    }

    // =========================================================
    // UI INTERACTION
    // =========================================================

    function setMode(nextMode) {
        mode = nextMode;

        for (const button of modeButtons) {
            button.classList.toggle('active', button.dataset.mode === mode);
        }

        input.placeholder = mode === 'wpm' ? 'WPM' : 'PP';
        input.value = '';
        output.textContent = curve ? '—' : '…';

        if (panelOpen) {
            input.focus();
        }
    }

    function calculate() {
        const value = number(input.value);

        if (!curve) {
            output.textContent = '…';
            return;
        }

        if (!(value > 0)) {
            output.textContent = '—';
            return;
        }

        if (mode === 'wpm') {
            output.textContent = `${format(ppFromWpm(value))} PP`;
        } else {
            output.textContent = `${format(wpmFromPp(value))} WPM`;
        }
    }

    function showPanel() {
        panelOpen = true;
        frame.style.display = 'block';
        loadQuote();

        requestAnimationFrame(() => {
            input.focus();
            input.select();
        });
    }

    function hidePanel() {
        panelOpen = false;
        frame.style.display = 'none';
        window.focus();
    }

    launcher.addEventListener('click', () => {
        if (panelOpen) {
            hidePanel();
        } else {
            showPanel();
        }
    });

    closeButton.addEventListener('click', hidePanel);

    themeButton.addEventListener('click', () => {
        theme = theme === 'amoled' ? 'light' : 'amoled';
        applyTheme();
        input.focus();
    });

    for (const button of modeButtons) {
        button.addEventListener('click', () => {
            setMode(button.dataset.mode);
        });
    }

    input.addEventListener('input', calculate);

    frameDocument.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            event.preventDefault();
            hidePanel();
        }
    });

    // =========================================================
    // LOAD QUOTE
    // =========================================================

    async function loadQuote() {
        const id = currentQuoteId();
        if (!id) {
            return;
        }

        if (id === quoteId && curve) {
            return;
        }

        quoteId = id;
        curve = readCache(id);
        const token = ++loadToken;

        calculate();

        if (curve) {
            return;
        }

        const resolved = await resolveCurve(id, token);
        if (token !== loadToken || id !== currentQuoteId()) {
            return;
        }

        curve = resolved;
        calculate();
    }

    // =========================================================
    // SPA NAVIGATION OBSERVER
    // =========================================================

    let lastPath = location.pathname;

    setInterval(() => {
        if (location.pathname === lastPath) {
            return;
        }

        lastPath = location.pathname;
        quoteId = null;
        curve = null;
        ++loadToken;

        input.value = '';
        calculate();
        loadQuote();
    }, 400);

    // =========================================================
    // INITIALIZATION
    // =========================================================

    applyTheme();
    setMode('wpm');
    loadQuote();
})();
