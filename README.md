# Take your Microsoft To Do lists with you

Microsoft has announced that the To Do apps retire on June 30, 2027
([Microsoft's page](https://support.microsoft.com/en-us/planner/to-do-to-planner)).
This is the code of a free page that reads your lists and turns them into something you can
keep using: an Excel file, a calendar, Google Tasks.

It's published so that anyone can check what it does with your lists. The page itself is not
online yet; the link will be here when it is.

## What it does with your lists

- It runs in your browser. There is no server in the middle: the lists go from Microsoft to
  your browser, and the files are made there.
- It asks Microsoft for one permission, `Tasks.Read`: reading tasks. It can't change them.

## What's here

| File | What it does |
|---|---|
| [`static/trasloco.js`](static/trasloco.js) | Turns the lists into files: `.xlsx`, `.ics`, `.csv`, `.md`, `.zip`. No network, no dependencies. |
| [`static/trasloco-google.js`](static/trasloco-google.js) | Creates the lists in Google Tasks, without duplicates if the connection drops. |
| [`mac/`](mac) | Opens the calendar file with Apple's programs on a real Mac, on GitHub's machines. |

The code is written in Italian, by the makers of [Spuntly](https://spuntly.com); the names are
short and the comments explain why each file is made the way it is. Questions in any language
are welcome in the issues.

## License

[MIT](LICENSE)
