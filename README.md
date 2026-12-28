# Microsoft To Do lists, as files

A web page that reads your Microsoft To Do lists and turns them into an Excel file, a calendar
file, a list to paste into Apple Reminders, or notes in Spuntly. The road to Google Tasks is built
and stays off until Google has reviewed it.

Microsoft has announced that the To Do apps retire on June 30, 2027:
[Move from To Do to Planner](https://support.microsoft.com/en-us/planner/to-do-to-planner).

## Where the lists go

- The page asks Microsoft for one permission, `Tasks.Read`: it can read tasks, not change them.
- The browser asks Microsoft for the lists directly and builds the files on your computer.
  They don't go through a server of ours.
- With Google Tasks, the browser sends them to Google. If you choose Spuntly, they enter
  your Spuntly account when you confirm.
- With a personal account, Microsoft refuses to list attachments to an app that can only read tasks.
  The page tells you which tasks have one, so you can save them from To Do.

## Files

| File | What it does |
|---|---|
| [`static/todo-liste.js`](static/todo-liste.js) | Sign-in with Microsoft (PKCE), reading the lists, the page itself. |
| [`static/trasloco.js`](static/trasloco.js) | Turns the lists into `.xlsx`, `.ics`, `.csv`, `.md`, `.zip`. No network, no dependencies. |
| [`static/trasloco-google.js`](static/trasloco-google.js) | Creates the lists in Google Tasks, without duplicates if the connection drops. |
| [`static/trasloco-vista.js`](static/trasloco-vista.js) | Shows the lists on the page the way Spuntly would, before any account. No network. |
| [`static/trasloco.css`](static/trasloco.css) | The look of the page. |
| [`pagine/`](pagine), [`lingue/`](lingue) | The text of the page, in Italian and in 29 other languages. |
| [`strumenti/`](strumenti) | Checks that run without a browser or an account, on made-up lists. |
| [`mac/`](mac) | Opens the files with Apple's programs on GitHub's Macs. The tasks in there are made up. |

`{{…}}` in the pages is filled in by the site. Comments in the code are in Italian.

## Run the checks

With Node.js, no packages to install:

```
node strumenti/prova-todo.mjs
node strumenti/prova-trasloco.mjs
```

[MIT](LICENSE)
