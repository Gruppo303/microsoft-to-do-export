# Microsoft To Do lists, as files

Code that turns Microsoft To Do lists into an Excel file and a calendar file, plus some checks
of how Apple's programs treat those files.

| File | What it does |
|---|---|
| [`static/trasloco.js`](static/trasloco.js) | Turns the lists into `.xlsx`, `.ics`, `.csv`, `.md`, `.zip`. No network, no dependencies. |
| [`static/trasloco-google.js`](static/trasloco-google.js) | Creates the lists in Google Tasks, without duplicates if the connection drops. |
| [`mac/`](mac) | Opens the files with Apple's programs on GitHub's Macs. The tasks in there are made up. |

Work in progress.

[MIT](LICENSE)
