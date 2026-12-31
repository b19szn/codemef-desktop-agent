# Contributing

Bug reports, ideas and pull requests are all welcome.

1. Follow [Run it from source](README.md#run-it-from-source).
2. Make your change, and add a test if behaviour changed.
3. Run `npm test`. If you touched `native/` or `src/desktop/`, also run `npm run test:desktop`. It takes over the mouse and keyboard for a few seconds.
4. Open a pull request that says what changed and how you checked it.

## Good first changes

- **An instant command.** Add it to `src/core/instant.js` with a test. If a phrase could mean something else, return `null` so the AI handles it.
- **A safety rule.** Add a risky word or app to `src/core/safety.js`. Words in other languages are especially useful.

Changes that weaken a safety check need a clear reason in the pull request. Please keep the app free of runtime dependencies.

By contributing, you agree that your work is licensed under Apache 2.0.
