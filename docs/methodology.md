# Methodology & Technical Details

## Overview

The TypeGG PP Calculator reconstructs the observable Performance Points (PP) power curve for individual quotes directly from leaderboard observations.

On tested quotes across leaderboard datasets, observable PP follows a power-law relationship:

$$\text{PP} = 1000 \times \left(\frac{\text{WPM}}{\text{targetWpm}}\right)^p$$

Where:
- $p$ is the quote-specific exponent.
- $\text{targetWpm}$ is the WPM required to achieve exactly 1000 PP.

The inverse relationship is:

$$\text{WPM} = \text{targetWpm} \times \left(\frac{\text{PP}}{1000}\right)^{1 / p}$$

> **Note on Terminology**: This userscript reconstructs the observable mathematical relationship visible in TypeGG output data. It does not claim to recover proprietary server-side internal source code.

---

## Parameter Solving

Given two distinct, non-zero leaderboard observations $(W_1, P_1)$ and $(W_2, P_2)$:

### 1. Exponent ($p$)

$$p = \frac{\ln(P_2 / P_1)}{\ln(W_2 / W_1)}$$

### 2. Target WPM ($\text{targetWpm}$)

Using the relationship $P_1 = 1000 \times (W_1 / \text{targetWpm})^p$:

$$\text{targetWpm} = W_1 \times \left(\frac{1000}{P_1}\right)^{1 / p}$$

---

## Data Acquisition Hierarchy

The script resolves curve parameters using the following four-tier strategy:

1. **Local Cache (`localStorage`)**
   - Stored under key `tpp-curves-v2`.
   - Caches solved `{ p, target }` parameters per quote ID.
   - Enforces an LRU-like limit of 500 stored quotes.

2. **Observed API Network Entries**
   - Scans `performance.getEntriesByType('resource')` for active responses from `api.typegg.io`.
   - Recursively extracts `(wpm, pp)` pairs from JSON payloads already requested by TypeGG.

3. **Leaderboard User API Queries**
   - Extracts top player usernames from the visible leaderboard table.
   - Queries `https://api.typegg.io/v1/users/<username>/quotes/<quoteId>` in concurrent batches of 4.
   - Extracts exact `bestRace.wpm` and `bestRace.pp` values.

4. **DOM Table Fallback**
   - Parses displayed WPM and PP values directly from table cells when API responses are unavailable.

---

## Curve Validation & Safety

To prevent erroneous fits from noisy or mismatched data:
- Points are sanitized to ensure positive finite numbers and deduplicated.
- The lowest-WPM and highest-WPM points are chosen as anchors to maximize numerical stability.
- Fits are constrained within valid bounds ($0.5 \le p \le 1.5$ and $\text{targetWpm} > 0$).
- When three or more points are available, the candidate curve is verified against all remaining points; if the maximum relative error exceeds the tolerance threshold, the fit is rejected.

---

## Isolated Execution Context

TypeGG attaches global keyboard event listeners to the main document for race typing. To eliminate key event leakage without interfering with the page:
- The calculator interface is rendered inside an isolated `<iframe>` element.
- Input focus and keystrokes remain strictly within the frame browsing context.
- Pressing `Escape` or clicking the close button dismisses the frame and explicitly returns focus to `window`.
