# Go by Doing

Every example from [Go by Example](https://gobyexample.com), runnable in the browser like the Tour of Go: the lesson on the left, an editor and the program's output on the right. Built with [Laravel for Go](https://laravel.com/go/docs) (beta).

## Run it locally

You need:

- [Go](https://go.dev/dl/) 1.27 or later. The lessons run with this Go too.
- [Node.js](https://nodejs.org/) 22.18 or later.
- [Claude Code](https://claude.com/claude-code), signed in, for the Ask Claude tab. Everything else works without it.

```shell
git clone https://github.com/SandroK0/go-by-doing.git
cd go-by-doing
cp .env.example .env
go run . key:generate
npm install
npm run dev
```

Then open http://localhost:8000.

`npm run dev` starts the Go server, which rebuilds itself when you change Go code, and Vite for the frontend. Stop both with Ctrl+C. If you have the [Laravel CLI](https://laravel.com/go/docs) installed, `laravel dev` does the same.

There's no database to set up: your code edits and chats are kept in the browser.

## Using it

- **Run** (⌘↵) builds and runs the program with the Go installed on this machine and streams its output. **Stop** sends Ctrl+C, then kills it.
- **Input** sets the program's arguments, environment variables and standard input. Lessons that need them start with the values from the original.
- Click a paragraph to highlight the code it describes. Your edits are kept in the browser.
- ⌥← / ⌥→ move between lessons.
- **Ask Claude** (the tab beside Lesson) explains the lesson, your code or an error. Select lines and press ⌘I to ask about them, or press **Explain this error** after a failed run. Ask it to write code and press **Put in editor** on its answer: a whole program replaces the file, a snippet goes in at the cursor, and ⌘Z undoes either. It runs `claude -p` from [Claude Code](https://claude.com/claude-code) with your sign-in and no tools, so it can only read what you share. Set `CLAUDE_PATH` or `CLAUDE_MODEL` (default `sonnet`) in `.env` to change which Claude runs.

## Safety

Programs run as you, with your files and network, so the app listens only on 127.0.0.1 and the run routes don't exist in production.

## Tests

`go test ./...` builds and runs all 85 lessons (about a minute; `-short` skips that). `npm run check` lints the frontend and `npm run types:check` type-checks it.

## Credits


Lesson content: Go by Example by Mark McGranaghan and Eli Bendersky, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). See `lessons/NOTICE.md`.
