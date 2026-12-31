# How the app talks to Codemef

The app uses three addresses on `https://codemef.com`. `scripts/mock-server.js` imitates them for development.

**Codemef's server decides who can use the AI, not this app.** It checks the account key on every request. A copy of the app with its sign-in screen removed still gets no AI.

| Address | Purpose |
|---|---|
| `GET /desktop/connect?port&state` | Opened in the browser to sign in |
| `GET /api/v1/models` | Lists models, and checks that the key still works |
| `POST /api/v1/messages` | One AI turn |

## Sign-in

1. The app listens on a random port on `127.0.0.1` and opens `/desktop/connect` with that port and a random `state`.
2. The user logs in to Codemef if needed and presses **Connect**.
3. The browser returns to `http://127.0.0.1:<port>/callback` with the same `state` and a key for this PC. The app rejects any other `state`, then moves the browser to an address without the key and stops listening.

The key is sent in the `x-api-key` header. Signing out deletes it from the PC. To revoke it, use **Account → API Keys** on codemef.com.

## AI turns

Requests use the Anthropic Messages format with `system`, `messages`, `tools` and `stream: true`. `src/core/codemef.js` converts to and from the format the agent uses. Tool calls run only after a complete reply, so a dropped connection never causes half an action.

| Status | The app does |
|---|---|
| 401 | Signs out and asks the user to sign in again |
| 402, 403 | Shows Codemef's message about the plan or credits |
| 429 | Says it is busy or the limit is reached |
| 5xx or a dropped connection | Retries once, then says so |
