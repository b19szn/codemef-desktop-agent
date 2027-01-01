<p align="center"><img src="src/ui/icon.png" width="112" alt="Codemef logo"></p>
<h1 align="center">Codemef Desktop Agent</h1>
<p align="center"><b>The open-source Skydive alternative for Windows that runs simple commands instantly.</b></p>
<p align="center">
  <a href="LICENSE"><img alt="Apache 2.0 licence" src="https://img.shields.io/badge/license-Apache--2.0-b9502d"></a>
  <img alt="Windows 10 and 11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-b9502d">
  <a href="CONTRIBUTING.md"><img alt="Pull requests welcome" src="https://img.shields.io/badge/PRs-welcome-b9502d"></a>
</p>

Press **Ctrl+Shift+Space** and say what you want. Your PC does it, then listens for the next thing.

```
open notepad and type hello
search for flights to Dhaka
find the invoice in my downloads and open it
```

The first two run on your PC without waiting for an AI. The third is handed to the AI, which reads the window, clicks and types until it is done.

> **Early preview.** Expect rough edges, and please [report them](https://github.com/b19szn/codemef-desktop-agent/issues).

## What makes it different

- **An instant lane.** Opening apps, sites and folders, typing, scrolling, media keys and window control are matched on your PC. There is no AI request to wait for and no credits are used.
- **It remembers what it just did.** Say "open Chrome", then "search Dhaka", and it searches in that window. On YouTube, the same words search YouTube.
- **It clicks controls, not coordinates.** Buttons and fields are pressed through Windows' accessibility system, so screen scaling and second monitors do not move the target. Screenshots are a fallback.
- **It checks before it types.** If the active window changes, it stops instead of typing into the wrong app.
- **It asks before risky actions.** Sending, deleting, paying, installing and typing into a terminal wait for you to press Allow. The app decides this, so text on a web page cannot switch it off.
- **It never types into password fields.**
- **No API keys.** Your [Codemef](https://codemef.com) account supplies the AI.

## You need a Codemef account

The app's code is open source. The AI behind it is the Codemef service, which checks your account on every request.

1. [Create a Codemef account](https://codemef.com/register).
2. Start the app and press **Sign in**. Your browser opens codemef.com.
3. Press **Connect**. The app never sees your password.

AI requests count toward your Codemef plan. One task usually takes several requests, because the AI looks again after each step.

## Run it from source

You need Windows 10 or 11 and Node.js 22 or later. The native helper is compiled with the C# compiler built into Windows, so there is nothing else to install.

```powershell
git clone https://github.com/b19szn/codemef-desktop-agent
cd codemef-desktop-agent
npm install
npm start
```

To develop without using your plan, run `npm run mock` in another terminal and set `$env:CODEMEF_URL = "http://127.0.0.1:8787"` before `npm start`. AI requests then get a fixed reply.

## What leaves your PC

| | |
|---|---|
| Instant commands | Nothing, apart from a site or search you ask it to open |
| AI requests | Your request, the text of the active window and sometimes a screenshot go to Codemef |
| Voice | Speech uses Windows voice typing, which Microsoft handles. It starts when you open the bar and stops after a minute of silence or when the bar closes |
| Sign-in key | Sent only to Codemef. On your PC it is encrypted for your Windows account |

More in [SECURITY.md](SECURITY.md).

## Limits

- Windows only. [Help bring it to macOS and Linux](docs/architecture.md#adding-an-operating-system).
- It cannot control apps running as administrator.
- Some games and custom-drawn apps expose no controls, so it relies on screenshots there.
- An AI can misread a screen. The safety check matches known words and apps, so it cannot catch everything. Watch important tasks, and press Stop or Ctrl+Shift+Space to end one.

## Contribute

Start with [CONTRIBUTING.md](CONTRIBUTING.md) and [how it works](docs/architecture.md). New instant commands are the easiest first change.

Licensed under [Apache 2.0](LICENSE). The Codemef name and logo are [not included](NOTICE). Skydive is a product of OpenAI, which has no connection to this project.
