# How it works

```
the bar (src/ui) → src/main.js → src/core/agent.js
                                   ├─ instant.js    plain commands, no AI
                                   ├─ codemef.js    account and AI requests
                                   ├─ safety.js     what needs approval
                                   └─ src/desktop/windows.js → native/helper.cs
```

1. `instant.js` tries to understand the request locally. If it can, the steps run at once.
2. Otherwise `agent.js` sends the request and a text list of the active window's controls to Codemef.
3. The AI replies with tool calls. Every click, key and typed character passes through `Agent.act`, which applies `safety.js`.
4. After each round the new screen is sent back with the results, so the AI does not need a separate request to look.

The helper is one long-running process that reads a JSON request per line and writes a JSON reply per line. Keeping it running avoids a start-up delay on every action.

## Adding an operating system

Write a class with the same shape as `WindowsDesktop`: an `apps` list of `{ name, appId }`, `start()`, `stop()` and `call(cmd, args)`. The commands are in the `Handle` switch in `native/helper.cs`. Then choose it by platform in `src/main.js`.
