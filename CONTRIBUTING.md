# Contributing to Hermes Browser Extension

Thank you for contributing to Hermes Browser Extension! This guide outlines our architecture, development workflow, and the quality standards required to get pull requests reviewed and merged.

## Scope

This repo covers the browser extension only. We don't accept docs, examples, or configs for third-party tools, search providers, MCP servers, or other vendor integrations that don't involve changes to the extension's code. That belongs in the Hermes docs or the vendor's own docs. This applies equally to all vendors, including affiliated contributors. PRs of this kind will be closed without review.

---

## 1. Core Architecture Principles

Hermes Browser Extension is a Manifest V3 web extension designed to bring Hermes Agent capabilities into real browser environments.

* **Fail-Closed Security:** No silent permission escalations or ambient context leaks. Context consent is strictly scoped by gateway, profile, and controller.
* **Zero Remote Execution / Zero Eval:** The extension contains zero `eval()`, zero `new Function()`, zero remote script/font injections, and adheres strictly to Chrome Web Store and Mozilla Add-on security guidelines.
* **Deterministic Model Routing:** The "Model-Fidelity Triad" (Provider-Aware Routing, Live Inventory, and Session Model Lock) guarantees user-selected models are respected.
* **Cross-Browser Parity:** First-class support for Chromium engines (Comet, Chrome, Brave, Edge, Opera, Arc) with clean, documented subset compatibility for Firefox.

---

## 2. Development Setup

### Prerequisites
* Node.js `>=20`
* Chromium-based browser (Comet / Chrome / Brave) or Firefox

### Installation
```bash
git clone https://github.com/abundantbeing/hermes-browser-extension.git
cd hermes-browser-extension
npm install
```

### Building & Testing
```bash
# Run unit tests
npm test

# Build unpacked extension into dist/
npm run build

# Build Firefox extension into dist/firefox
npm run build:firefox

# Run complete canonical verification (tests, lint, escape-hatch baseline, JS syntax checks, manifest & locale validation)
npm run verify
```

### Escape hatches and inline silences

`npm run verify` runs ESLint and `npm run check:escape-hatches`. The escape-hatch gate scans first-party source under `extension/`, `scripts/`, `tests/`, and root config (`.js`, `.mjs`, `.cjs`, `.jsx`, `.ts`, `.tsx`, `.css`, `.html`, `.py`) for inline silences (`eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`) and comment work-item markers (`TODO`, `FIXME`, `HACK`, `XXX`). Vendored and generated trees are excluded. Plain `.ts`/`.tsx` must be parseable as ECMAScript; files that use TypeScript-only syntax block the check.

New occurrences fail the build. Each existing one is listed in `scripts/escape-hatch-baseline.json` with a stable key (not a line number). The baseline only shrinks: `node scripts/check-escape-hatches.mjs --update-baseline` drops stale rows after you remove a hatch, but never adds new ones — add those by hand in review. Prefer fixing the code or a targeted `eslint.config.js` rule with an explicit reason instead of an inline disable.

### Display headline typography

Rules that set `font-family: var(--hermes-font-display)` (Rules Gothic / HermesDisplay) must keep readable tracking and line height: use `--hermes-display-tracking` (0.04em) and `--hermes-display-line-height` (1.25), avoid clipping descenders with tight `overflow: hidden`, and run `npm run check:display-typography` (included in `npm run verify`) before pushing.

### Settings that change how things look use visual preview cards

Any Settings control that changes how the panel looks (theme, colour mode, panel style, response style, chat layout, backgrounds, dither, motion, text size, loading animations, roster density and anything new like them) is a row of visual preview cards, not a plain text list, dropdown or on/off word. Each card shows a small picture of the result, animated when the setting is about motion, so people see what they pick before they pick it. Reuse the existing card styles (`.backdrop-style-choice`, `.activity-pack-choice`, `.presentation-card`, `.density-card`) or `mountSelectCards` in `extension/lib/select-cards.mjs` when a `<select>` already holds the value. Cards work in both panel looks and in every theme, light and dark, keep a still frame for reduced motion, and pause while the panel is hidden.

---

## 3. Submitting Pull Requests

### Before Opening a PR
1. **Search Existing Work:** Search open and merged PRs/issues to ensure your change isn't a duplicate.
2. **Atomic Changes:** Keep your PR focused on a single bug fix, feature, or enhancement. Avoid bundling unrelated formatting or refactoring.
3. **Run Full Verification:** Make sure `npm run verify` passes with zero errors and zero unexpected warnings.

### Commit Messages
We follow [Conventional Commits](https://www.conventionalcommits.org/):
* `fix(assist): ...`
* `feat(browser-control): ...`
* `fix(sidepanel): ...`
* `docs(readme): ...`
* `test(policy): ...`

### PR Description
Fill out the provided [Pull Request Template](.github/PULL_REQUEST_TEMPLATE.md) completely:
* Explain what the PR does and why the chosen approach is correct.
* Reference related issue numbers (`Fixes #...`).
* Provide clear, reproducible verification steps.
* Include screenshots or screencasts for any UI or behavioral changes.

---

## 4. Automated & Human Review

* Automated review agents inspect incoming PRs for security boundaries, test coverage, and regressions.
* Maintainers review all code diffs prior to merging into `main`.
