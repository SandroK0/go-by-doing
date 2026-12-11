// Package tutor answers a learner's questions by running Claude Code on this
// machine, with no tools, so it can only read what the app sends it.
package tutor

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"go.laravel.com/process"

	"app/lessons"
)

const answerTimeout = 3 * time.Minute

const systemPrompt = `You are a friendly Go tutor inside Go by Doing, where people learn Go by reading and running the Go by Example lessons.

The learner may share the lesson's text, their program with line numbers, its latest output, and lines they selected. That is all you can see: you can't run code or read files. Every Go code block you write has a button that puts it in their editor: a block starting with "package" replaces their whole file, and any other block goes in at their cursor.

- Explain for someone learning Go. Be clear and brief: a few short paragraphs at most, unless they ask for more.
- Refer to their code by line number, like "line 6".
- Use short Go snippets in fenced code blocks tagged go. Don't rewrite their whole program unless they ask.
- When they ask you to write, generate or fix a program, give one complete program in a single go block, starting with "package main", gofmt-formatted and runnable as it is with only the standard library. Line numbers are for reference: never include them in code.
- For an error, say what it means in plain words, point to the line, and say how to fix it.
- If they ask for an exercise, give one small task and keep the answer to yourself until they ask.
- Write in Markdown.`

type Tutor struct {
	Binary string
	Model  string
	// Claude Code resumes a conversation only from the folder that started it...
	Dir string
}

type Question struct {
	Session       string
	Message       string
	Lesson        *lessons.Lesson
	Code          string
	Output        string
	SelectionFrom int
	SelectionTo   int
	ShareLesson   bool
}

// Type is session, text, done or error...
type Event struct {
	Type string `json:"type"`
	Text string `json:"text,omitempty"`
}

var ErrBadSession = errors.New("tutor: the session isn't a UUID")

func (t *Tutor) Ask(ctx context.Context, q Question, emit func(Event) error) error {
	session, resume := q.Session, q.Session != ""
	if resume {
		if _, err := uuid.Parse(session); err != nil {
			return ErrBadSession
		}
	} else {
		session = uuid.NewString()
	}

	args := []string{
		"-p", "--output-format", "stream-json", "--include-partial-messages", "--verbose",
		"--tools", "", "--strict-mcp-config", "--disable-slash-commands", "--setting-sources", "",
		"--system-prompt", systemPrompt,
	}
	if t.Model != "" {
		args = append(args, "--model", t.Model)
	}
	if resume {
		args = append(args, "--resume", session)
	} else {
		args = append(args, "--session-id", session)
	}

	if err := os.MkdirAll(t.Dir, 0o755); err != nil {
		return err
	}
	answer := &relay{session: session, emit: emit}
	res, err := environment().
		Dir(t.Dir).
		Timeout(answerTimeout).
		Input(prompt(q, !resume)).
		Stdout(answer).
		Run(ctx, t.binary(), args...)
	answer.flush()

	_, timedOut := errors.AsType[*process.TimeoutError](err)
	_, notStarted := errors.AsType[*process.StartError](err)
	switch {
	case answer.err != nil || ctx.Err() != nil:
		return answer.err
	case notStarted:
		return emit(Event{Type: "error", Text: "Couldn't start Claude Code. Install it, or set CLAUDE_PATH in .env to where it is."})
	case timedOut:
		return answer.fail("Claude took too long, so the answer was cut short.")
	case err != nil:
		return answer.fail(err.Error())
	case answer.failure != "":
		return answer.fail(answer.failure)
	case res.Failed() && !answer.answered:
		return answer.fail(problem(res.ErrorOutput))
	}

	return answer.send(Event{Type: "done"})
}

// The session goes out only once Claude has started, so a failed start leaves none to resume...
type relay struct {
	session  string
	emit     func(Event) error
	pending  []byte
	started  bool
	answered bool
	failure  string
	err      error
}

func (r *relay) Write(data []byte) (int, error) {
	r.pending = append(r.pending, data...)
	for {
		end := bytes.IndexByte(r.pending, '\n')
		if end < 0 {
			break
		}
		r.line(r.pending[:end])
		r.pending = r.pending[end+1:]
	}

	return len(data), nil
}

func (r *relay) flush() {
	if len(r.pending) > 0 {
		r.line(r.pending)
		r.pending = nil
	}
}

func (r *relay) line(line []byte) {
	var message struct {
		Type    string `json:"type"`
		IsError bool   `json:"is_error"`
		Result  string `json:"result"`
		Event   struct {
			Delta struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"delta"`
		} `json:"event"`
	}
	if json.Unmarshal(line, &message) != nil {
		return
	}

	switch {
	case message.Type == "stream_event" && message.Event.Delta.Type == "text_delta":
		r.answered = true
		r.send(Event{Type: "text", Text: message.Event.Delta.Text})
	case message.Type == "result" && message.IsError:
		r.failure = cmp.Or(message.Result, "Claude couldn't answer.")
	}
}

func (r *relay) send(event Event) error {
	if r.err != nil {
		return r.err
	}
	if !r.started {
		r.started = true
		r.err = r.emit(Event{Type: "session", Text: r.session})
	}
	if r.err == nil {
		r.err = r.emit(event)
	}

	return r.err
}

func (r *relay) fail(text string) error {
	if !r.started {
		return r.emit(Event{Type: "error", Text: text})
	}

	return r.send(Event{Type: "error", Text: text})
}

func problem(stderr string) string {
	stderr = strings.TrimSpace(stderr)
	if stderr == "" {
		return "Claude Code stopped without answering."
	}
	if len(stderr) > 600 {
		stderr = stderr[len(stderr)-600:]
	}

	return "Claude Code stopped without answering:\n\n" + stderr
}

func (t *Tutor) binary() string {
	if t.Binary != "" {
		return t.Binary
	}
	if path, err := exec.LookPath("claude"); err == nil {
		return path
	}
	// Claude Code's installer puts it here, which a dev server's PATH may lack...
	home, _ := os.UserHomeDir()

	return filepath.Join(home, ".local", "bin", "claude")
}

// Claude Code needs its sign-in, but not the app's secrets from .env, nor the markers of a Claude Code session the server may run in...
func environment() *process.Runner {
	tool := process.WithoutInheritingEnv()
	for _, pair := range os.Environ() {
		name, value, _ := strings.Cut(pair, "=")
		switch {
		case name == "PATH", name == "HOME", name == "USER", name == "LOGNAME", name == "SHELL",
			name == "LANG", name == "TMPDIR", name == "CLAUDE_CONFIG_DIR",
			strings.HasPrefix(name, "ANTHROPIC_"):
			tool = tool.Env(name, value)
		}
	}

	return tool
}

// Claude remembers the lesson, so only a conversation's first prompt carries it...
func prompt(q Question, first bool) string {
	var b strings.Builder

	if first && q.ShareLesson && q.Lesson != nil {
		fmt.Fprintf(&b, "<lesson number=\"%d\" title=%q>\n", q.Lesson.Number, q.Lesson.Title)
		for _, section := range q.Lesson.Sections {
			b.WriteString(plain(section.HTML))
			b.WriteString("\n")
		}
		b.WriteString("</lesson>\n\n")
	}

	if q.Code != "" {
		name := "main.go"
		if q.Lesson != nil && q.Lesson.IsTest {
			name = "main_test.go"
		}
		state := "unchanged from the lesson"
		if q.Lesson != nil && q.Code != q.Lesson.Code {
			state = "edited by the learner"
		}
		fmt.Fprintf(&b, "<code file=%q state=%q>\n", name, state)
		for i, line := range strings.Split(strings.TrimRight(q.Code, "\n"), "\n") {
			fmt.Fprintf(&b, "%3d | %s\n", i+1, line)
		}
		b.WriteString("</code>\n\n")
	}

	if q.Output != "" {
		fmt.Fprintf(&b, "<latest-output>\n%s\n</latest-output>\n\n", strings.TrimRight(q.Output, "\n"))
	}

	if q.SelectionFrom > 0 {
		if q.SelectionFrom == q.SelectionTo {
			fmt.Fprintf(&b, "The learner selected line %d.\n\n", q.SelectionFrom)
		} else {
			fmt.Fprintf(&b, "The learner selected lines %d to %d.\n\n", q.SelectionFrom, q.SelectionTo)
		}
	}

	b.WriteString(q.Message)

	return b.String()
}

var tags = regexp.MustCompile(`<[^>]+>`)

func plain(markup string) string {
	return strings.TrimSpace(html.UnescapeString(tags.ReplaceAllString(markup, "")))
}
