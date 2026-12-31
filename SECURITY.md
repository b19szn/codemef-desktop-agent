# Security

## Report a problem

Please use **Security → Report a vulnerability** on this GitHub repository. Do not open a public issue.

## How the app protects you

- Risky actions wait for your approval. The rules are in `src/core/safety.js` and run in the app, not in the AI.
- Before each click or keystroke, the helper checks that the expected window is still in front.
- The helper refuses to type into password fields.
- The AI can open only `http` and `https` addresses and apps in your Start menu. It has no tool for running commands or reading files directly.
- The sign-in key is encrypted with Windows' data protection and is sent only to Codemef.
- Signing out deletes the key from this PC. To revoke it, for example on a lost PC, use **Account → API Keys** on codemef.com.

## Known limits

- Text on screen can try to mislead the AI. Approvals limit the damage but do not remove the risk.
- Approval rules match English words and a list of known apps. Turn on **Ask me before every action** for sensitive work.
- While an AI task runs, visible text in the active window, and sometimes a screenshot of that whole screen, is sent to Codemef. Close anything private first.
- Account checks happen on Codemef's server. A modified copy of this app still cannot use Codemef's AI without a valid account.
