# Changelog

## 0.1.9

- When an app asks about unsaved work before it closes, the question appears in the bar. Answer with a button or by voice: "save", "don't save" or "cancel".
- "Close Notepad without saving" answers it in advance.
- Closing understands more wording ("close this app", "close the browser", "close the tab") and slightly misheard names.

## 0.1.8

- Fixed: after opening an app, the microphone could stay off while the bar said "What next?". Codemef now keeps trying until it is really on.
- A spoken request that is clearly unfinished, such as "write a paragraph about", gets a longer pause before it runs.
- Asked to write something, the AI puts the text into the app that is open.

## 0.1.7

- Fixed: typed text could arrive garbled, with repeated letters, in Notepad and similar apps. Codemef now also checks the text after typing it.
- "Close Notepad" closes it at once, without the AI or a question. The same goes for minimize, maximize and restore.
- After typing, the bar shows what was typed, so a misheard word is easy to spot.

## 0.1.6

- Each request builds on the last one. A search goes to the window or site Codemef used before, such as the same Chrome window or YouTube.
- The microphone stays with Codemef when an app that was just opened grabs the focus.
- "Open Chrome" goes to the Chrome window already open, instead of the profile picker.

## 0.1.5

- Searches and sites open in the browser you used last instead of the Windows default. You can also name one, as in "search cats in Chrome".

## 0.1.4

- Fixed: typing straight after moving into a password field could slip past the password check.

## 0.1.3

- The bar stays open until you close it. After a minute of silence only the microphone stops.
- Codemef checks that the microphone is really on while it says it is listening, and turns it off before acting.
- "Search in Google ..." no longer searches for the words "in Google".

## 0.1.2

- Ctrl+Shift+Space starts listening at once, and Codemef listens again after each spoken command. Settings can turn this off.

## 0.1.1

- Speak now runs the command when you stop talking, and there is a Run button.
- Typing into a newly opened app waits until the app is ready, and reports it if the text did not arrive.
- Notepad opens a new page instead of adding to an existing note.

## 0.1.0

First preview: instant commands, AI control through Windows accessibility, approvals for risky actions, and Codemef sign-in.
