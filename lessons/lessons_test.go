package lessons

import (
	"strings"
	"testing"
)

func TestProseAndCodeAreSplit(t *testing.T) {
	sections, code := parseSource("// Intro with `code`.\npackage main\n\n// Embeds.\n//\n//go:embed a.txt\nvar a string\n\nfunc main() {\n\n\t// Say hi.\n\tprintln(a)\n}\n")

	if want := "package main\n\n//go:embed a.txt\nvar a string\n\nfunc main() {\n\tprintln(a)\n}\n"; code != want {
		t.Errorf("code = %q, want %q", code, want)
	}
	if len(sections) != 3 {
		t.Fatalf("got %d sections, want 3", len(sections))
	}
	if sections[0].From != 0 {
		t.Errorf("the introduction points at lines %d-%d", sections[0].From, sections[0].To)
	}
	if !strings.Contains(sections[0].HTML, "<code>code</code>") {
		t.Errorf("the prose isn't rendered as Markdown: %q", sections[0].HTML)
	}
	if s := sections[2]; s.From != 7 || s.To != 8 {
		t.Errorf("last section covers lines %d-%d, want 7-8", s.From, s.To)
	}
}

func TestEveryLessonLoads(t *testing.T) {
	if len(All) != 85 {
		t.Errorf("loaded %d lessons, want 85", len(All))
	}
	for _, lesson := range All {
		if len(lesson.Sections) == 0 || !strings.HasPrefix(lesson.Code, "package main") {
			t.Errorf("%s didn't parse", lesson.ID)
		}
	}
	for id := range inputs {
		if Find(id) == nil {
			t.Errorf("no lesson %q for its input", id)
		}
	}
}

func TestEveryLessonHasATopic(t *testing.T) {
	count := 0
	for _, topic := range Contents {
		count += len(topic.Lessons)
	}
	if count != len(All) || Contents[1].Lessons[0].Title != "Range over Built-in Types" {
		t.Errorf("topics hold %d lessons, want %d", count, len(All))
	}
}

func TestOutsideLinksOpenInANewTab(t *testing.T) {
	html := markdown([]string{
		"See [closures](https://en.wikipedia.org/wiki/Closure) and [tickers](tickers).",
		`Or <a href="https://en.wikipedia.org/wiki/Recursion_(computer_science)">recursion</a>.`,
	})

	if !strings.Contains(html, `<a href="https://en.wikipedia.org/wiki/Closure" target="_blank" rel="noreferrer">`) {
		t.Errorf("outside link should open in a new tab: %s", html)
	}
	if !strings.Contains(html, `<a href="https://en.wikipedia.org/wiki/Recursion_(computer_science)" target="_blank" rel="noreferrer">`) {
		t.Errorf("outside link written as HTML should open in a new tab: %s", html)
	}
	if !strings.Contains(html, `<a href="tickers">`) {
		t.Errorf("lesson link should stay in the tab: %s", html)
	}
}
