# Codemef desktop API

The endpoints this app calls on `https://codemef.com`. `scripts/mock-server.js` is a small working example. Errors use a matching HTTP status and `{ "error": "code" }`.

**The server is what limits the app to Codemef users.** Every endpoint except the first two must check the token, the account's status and its credits. A check in the app would not be enough, because anyone can edit the app.

| Endpoint | Token | Purpose |
|---|---|---|
| `POST /api/desktop/device` | no | Start sign-in |
| `POST /api/desktop/token` | no | Finish sign-in |
| `GET /api/desktop/me` | yes | `{ name, email, plan }` |
| `POST /api/desktop/logout` | yes | Revoke this token, return `{}` |
| `GET /api/desktop/v1/models` | yes | `{ data: [{ id }] }` |
| `POST /api/desktop/v1/chat/completions` | yes | One AI turn |

## Sign-in

1. The app posts `{ "client": "codemef-desktop-agent" }` to `device` and receives:
   ```json
   { "device_code": "long secret", "user_code": "ABCD-1234", "verification_url": "https://codemef.com/desktop?code=ABCD-1234", "interval": 3, "expires_in": 600 }
   ```
2. It opens `verification_url`, which must be on codemef.com. That page requires the normal Codemef login, shows the code and asks the user to approve.
3. The app posts `{ "device_code" }` to `token` every `interval` seconds. Until approval, answer 400 with `authorization_pending`. The other codes are `slow_down`, `access_denied` and `expired_token`.
4. After approval, answer `{ "access_token", "user": { "name", "email", "plan" } }` once, then discard the device code.

Generate both codes with a secure random source, limit requests per IP address, and store only a hash of each access token.

## AI turns

The request is in OpenAI chat-completions form without streaming: `messages`, `tools`, and `model` only if the user picked one. Messages can contain `image_url` parts with a base64 JPEG. The reply needs `choices[0].message`, with `tool_calls` when the model uses tools. The app sends that message back unchanged on the next turn, so extra fields in it survive.

If `model` is missing, choose a model that supports tools and images. Reply speed matters more here than long reasoning.

| Status | The app says |
|---|---|
| 401 | Sign in again |
| 402 | Credits have run out |
| 403 | Not included in this plan |
| 429 | Busy, try again |
