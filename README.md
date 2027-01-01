# Examiner Tracker

Static browser application for recording Cambridge Speaking Examiner sessions and preparing invoice exports.

## Project structure

- `index.html` — application markup and styling.
- `js/main.js` — application state, UI rendering, event handlers, invoice/backup workflows, and Firebase integration.
- `js/constants.js` — shared category/rate defaults and small pure helpers.
- `js/calculations.js` — financial calculations and aggregation only. This module has no DOM, storage, or Firebase dependencies.
- `tests/calculations.test.mjs` — focused smoke/regression tests for the calculation module.

## Legacy files removed

The previous root-level `engine.js` was not used by the live application and described a different session data model. The previous `storage.js` and `ui.js` were identical copies of a small storage module, and `ui.js` was loaded but its exports were not used by the live application. They have been removed to avoid misleading duplicate implementations.

## Running

This is a static site. Publish the repository root with GitHub Pages as before. No build step or package installation is required. The application loads `js/main.js` as a browser ES module.

## Run calculation tests

With Node.js 18 or later:

```bash
node --experimental-default-type=module tests/calculations.test.mjs
```

## Refactoring scope

This cleanup separates shared constants and pure financial calculations from the main application module. It intentionally does not redesign the interface, change the financial formulas, change Firebase paths, or change the backup file format.
