package tutor

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"app/lessons"
)

func TestThePromptCarriesWhatWasShared(t *testing.T) {
	lesson := lessons.Find("closures")
	got := prompt(Question{
		Message: "Why 1?", Lesson: lesson, ShareLesson: true,
		Code: "package main\n\nfunc main() {}\n", Output: "1\n", SelectionFrom: 3, SelectionTo: 3,
	}, true)

	for _, want := range []string{`title="Closures"`, "Go supports anonymous functions", `state="edited by the learner"`, "  3 | func main() {}", "<latest-output>\n1\n", "selected line 3.", "Why 1?"} {
		if !strings.Contains(got, want) {
			t.Errorf("the prompt lacks %q:\n%s", want, got)
		}
	}
	if strings.Contains(prompt(Question{Message: "More?", Lesson: lesson, ShareLesson: true}, false), "<lesson") {
		t.Error("a follow-up repeats the lesson")
	}
}

// fakeClaude writes a script that prints Claude Code's stream for one answer.
func fakeClaude(t *testing.T, script string) *Tutor {
	t.Helper()
	path := filepath.Join(t.TempDir(), "claude")
	if err := os.WriteFile(path, []byte("#!/bin/sh\ncat > /dev/null\n"+script), 0o755); err != nil {
		t.Fatal(err)
	}

	return &Tutor{Binary: path, Dir: t.TempDir()}
}

func ask(t *testing.T, tutor *Tutor, q Question) []Event {
	t.Helper()
	var events []Event
	if err := tutor.Ask(context.Background(), q, func(e Event) error { events = append(events, e); return nil }); err != nil {
		t.Fatal(err)
	}

	return events
}

func TestAnAnswerStreamsAsText(t *testing.T) {
	tutor := fakeClaude(t, `echo '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Each call "}}}'
echo '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"makes a new i."}}}'
echo '{"type":"result","subtype":"success","is_error":false,"result":"Each call makes a new i."}'`)

	events := ask(t, tutor, Question{Message: "Why?"})

	if len(events) != 4 || events[0].Type != "session" || events[1].Text != "Each call " || events[3].Type != "done" {
		t.Errorf("events = %+v", events)
	}
}

func TestClaudesErrorsReachTheLearner(t *testing.T) {
	tutor := fakeClaude(t, `echo '{"type":"result","is_error":true,"result":"Not logged in"}'; exit 1`)

	events := ask(t, tutor, Question{Message: "Why?"})

	if last := events[len(events)-1]; last.Type != "error" || last.Text != "Not logged in" {
		t.Errorf("events = %+v", events)
	}
}

func TestAMissingClaudeIsExplained(t *testing.T) {
	events := ask(t, &Tutor{Binary: "/nonexistent/claude", Dir: t.TempDir()}, Question{Message: "Why?"})

	if len(events) != 1 || !strings.Contains(events[0].Text, "Install it") {
		t.Errorf("events = %+v", events)
	}
}

func TestOnlyAUUIDResumesASession(t *testing.T) {
	err := (&Tutor{Dir: t.TempDir()}).Ask(context.Background(), Question{Session: "--help"}, func(Event) error { return nil })

	if err != ErrBadSession {
		t.Errorf("err = %v", err)
	}
}
