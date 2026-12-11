// Package tutor answers a learner's questions by running Claude Code on this
// machine, with no tools, so it can only read what the app sends it.
package tutor

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"

	"github.com/google/uuid"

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

// Tutor runs Claude Code.
type Tutor struct {
	Binary string
	Model  string
	// Dir is where Claude Code keeps conversations. Resuming one only works
	// from the folder that started it.
	Dir string
}

// Question is what the learner asks, and what they chose to share with it.
type Question struct {
	// Session continues an earlier conversation. Empty starts a new one.
	Session string
	Message string
	Lesson  *lessons.Lesson
	// Code, Output and Selection are empty when not shared.
	Code          string
	Output        string
	SelectionFrom int
	SelectionTo   int
	ShareLesson   bool
}

// Event is part of an answer. Type is "session", "text", "done" or "error".
type Event struct {
	Type string `json:"type"`
	Text string `json:"text,omitempty"`
}

var ErrBadSession = errors.New("tutor: the session isn't a UUID")

// Ask streams Claude's answer to emit. Cancelling ctx stops Claude.
func (t *Tutor) Ask(ctx context.Context, q Question, emit func(Event) error) error {
	session, resume := q.Session, q.Session != ""
	if resume {
		if _, err := uuid.Parse(session); err != nil {
			return ErrBadSession
		}
	} else {
		session = uuid.NewString()
	}

	ctx, cancel := context.WithTimeout(ctx, answerTimeout)
	defer cancel()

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
	cmd := exec.CommandContext(ctx, t.binary(), args...)
	cmd.Dir = t.Dir
	cmd.Env = environment()
	cmd.Stdin = strings.NewReader(prompt(q, !resume))
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	cmd.WaitDelay = 2 * time.Second
	var stderr strings.Builder
	cmd.Stderr = &stderr
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}

	if err := cmd.Start(); err != nil {
		return emit(Event{Type: "error", Text: "Couldn't start Claude Code. Install it, or set CLAUDE_PATH in .env to where it is."})
	}
	if err := emit(Event{Type: "session", Text: session}); err != nil {
		return err
	}

	answered, failure, err := relay(stdout, emit)
	waitErr := cmd.Wait()
	switch {
	case err != nil:
		return err
	case failure != "":
		return emit(Event{Type: "error", Text: failure})
	case ctx.Err() != nil && answered:
		return emit(Event{Type: "error", Text: "Claude took too long, so the answer was cut short."})
	case waitErr != nil && !answered:
		return emit(Event{Type: "error", Text: problem(stderr.String())})
	}

	return emit(Event{Type: "done"})
}

// relay passes on the text of Claude's answer as it arrives. failure is
// Claude's own error, if it gave one.
func relay(stdout io.Reader, emit func(Event) error) (answered bool, failure string, err error) {
	lines := bufio.NewScanner(stdout)
	lines.Buffer(make([]byte, 64<<10), 16<<20)

	for lines.Scan() {
		var message struct {
			Type    string `json:"type"`
			IsError bool   `json:"is_error"`
			Result  string `json:"result"`
			Event   struct {
				Type  string `json:"type"`
				Delta struct {
					Type string `json:"type"`
					Text string `json:"text"`
				} `json:"delta"`
			} `json:"event"`
		}
		if json.Unmarshal(lines.Bytes(), &message) != nil {
			continue
		}

		switch {
		case message.Type == "stream_event" && message.Event.Delta.Type == "text_delta":
			answered = true
			if err := emit(Event{Type: "text", Text: message.Event.Delta.Text}); err != nil {
				return answered, "", err
			}
		case message.Type == "result" && message.IsError:
			failure = message.Result
			if failure == "" {
				failure = "Claude couldn't answer."
			}
		}
	}

	return answered, failure, nil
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
	// Where Claude Code's installer puts it, which a dev server's PATH may lack.
	home, _ := os.UserHomeDir()

	return filepath.Join(home, ".local", "bin", "claude")
}

// environment passes on what Claude Code needs to sign in, but not the app's
// secrets from .env, nor the markers of a Claude Code session the server
// itself may run in.
func environment() []string {
	var env []string
	for _, pair := range os.Environ() {
		name, _, _ := strings.Cut(pair, "=")
		switch {
		case name == "PATH", name == "HOME", name == "USER", name == "LOGNAME", name == "SHELL",
			name == "LANG", name == "TMPDIR", name == "CLAUDE_CONFIG_DIR",
			strings.HasPrefix(name, "ANTHROPIC_"):
			env = append(env, pair)
		}
	}

	return env
}

// prompt puts what the learner shared around their question. The lesson goes
// only into a conversation's first message, since Claude remembers it.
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
