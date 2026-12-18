// Package lessons turns the annotated Go by Example programs in content/ into
// lessons: the comments become prose, and the code becomes a runnable program.
package lessons

import (
	"bytes"
	"embed"
	"path"
	"regexp"
	"strings"

	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/renderer/html"
)

//go:embed content
var content embed.FS

type Summary struct {
	ID     string `json:"id"`
	Title  string `json:"title"`
	Number int    `json:"number"`
}

// From and To are 1-based lines, and zero when a passage describes no code...
type Section struct {
	HTML string `json:"html"`
	From int    `json:"from"`
	To   int    `json:"to"`
}

type Console struct {
	HTML string `json:"html"`
	Code string `json:"code"`
}

type Lesson struct {
	Summary
	Sections []Section         `json:"sections"`
	Console  []Console         `json:"console"`
	Code     string            `json:"code"`
	IsTest   bool              `json:"isTest"`
	Input    Input             `json:"input"`
	Previous *Summary          `json:"previous"`
	Next     *Summary          `json:"next"`
	Files    map[string]string `json:"-"`
}

var All = load()

var Contents = group(All)

func Find(id string) *Lesson {
	for _, lesson := range All {
		if lesson.ID == id {
			return lesson
		}
	}

	return nil
}

func load() []*Lesson {
	var all []*Lesson

	for title := range strings.Lines(read("examples.txt")) {
		title = strings.TrimSpace(title)
		if title == "" {
			continue
		}

		id := slug(title)
		source := read(path.Join(id, "source.go.txt"))
		lesson := &Lesson{
			Summary: Summary{ID: id, Title: title, Number: len(all) + 1},
			IsTest:  strings.Contains(source, "func Test"),
			Input:   inputs[id],
			Files:   files[id],
		}
		lesson.Sections, lesson.Code = parseSource(source)
		lesson.Console = parseConsole(read(path.Join(id, "console.sh")))

		if len(all) > 0 {
			previous := all[len(all)-1]
			lesson.Previous = &previous.Summary
			previous.Next = &lesson.Summary
		}
		all = append(all, lesson)
	}

	return all
}

type Topic struct {
	Name    string    `json:"name"`
	Lessons []Summary `json:"lessons"`
}

var topics = []struct {
	name  string
	first int
}{
	{"Basics", 1},
	{"Types", 16},
	{"Errors", 26},
	{"Concurrency", 28},
	{"Sorting, panics and defer", 46},
	{"Text and encoding", 51},
	{"Files", 65},
	{"Programs and the OS", 72},
}

func group(all []*Lesson) []Topic {
	contents := make([]Topic, len(topics))
	for i, topic := range topics {
		contents[i].Name = topic.name
		last := len(all)
		if i+1 < len(topics) {
			last = topics[i+1].first - 1
		}
		for _, lesson := range all[topic.first-1 : last] {
			contents[i].Lessons = append(contents[i].Lessons, lesson.Summary)
		}
	}

	return contents
}

// A few examples have no terminal session...
func read(name string) string {
	data, _ := content.ReadFile(path.Join("content", name))

	return string(data)
}

var separators = regexp.MustCompile(`[ /-]+`)

func slug(title string) string {
	return separators.ReplaceAllString(strings.ReplaceAll(strings.ToLower(title), "'", ""), "-")
}

// A space after the slashes keeps directives like //go:embed in the program...
var goComment = regexp.MustCompile(`^\s*//(?:\s|$)`)

// Each passage of prose covers the code below it, up to the next passage...
func parseSource(source string) ([]Section, string) {
	type passage struct {
		prose    []string
		from, to int
	}

	var passages []*passage
	var code []string
	var current *passage
	inProse := false

	for line := range strings.Lines(source) {
		line = strings.TrimRight(line, "\r\n")

		if goComment.MatchString(line) {
			if !inProse {
				current = &passage{}
				passages = append(passages, current)
				inProse = true
			}
			current.prose = append(current.prose, goComment.ReplaceAllString(line, ""))

			continue
		}

		inProse = false
		if line == "" {
			// Removed comments leave doubled blank lines, and blank lines atop blocks...
			if len(code) > 0 && code[len(code)-1] != "" && !strings.HasSuffix(code[len(code)-1], "{") {
				code = append(code, "")
			}

			continue
		}

		code = append(code, line)
		if current != nil {
			if current.from == 0 {
				current.from = len(code)
			}
			current.to = len(code)
		}
	}

	sections := make([]Section, len(passages))
	for i, p := range passages {
		sections[i] = Section{HTML: markdown(p.prose), From: p.from, To: p.to}
	}
	// The introduction sits above the package clause, but isn't about it...
	if len(sections) > 0 && strings.HasPrefix(code[max(sections[0].From-1, 0)], "package ") {
		sections[0].From, sections[0].To = 0, 0
	}

	return sections, strings.TrimRight(strings.Join(code, "\n"), "\n") + "\n"
}

var shellComment = regexp.MustCompile(`^\s*#\s`)

func parseConsole(source string) []Console {
	passages := []Console{}
	var prose, code []string

	flush := func() {
		transcript := strings.Trim(strings.Join(code, "\n"), "\n")
		if len(prose) > 0 || transcript != "" {
			passages = append(passages, Console{HTML: markdown(prose), Code: transcript})
		}
		prose, code = nil, nil
	}

	for line := range strings.Lines(source) {
		line = strings.TrimRight(line, "\r\n")

		if !shellComment.MatchString(line) {
			code = append(code, line)

			continue
		}
		if strings.TrimSpace(strings.Join(code, "")) != "" {
			flush()
		}
		prose = append(prose, shellComment.ReplaceAllString(line, ""))
	}
	flush()

	return passages
}

// The content is bundled with the app, so its inline HTML is trusted...
var renderer = goldmark.New(goldmark.WithRendererOptions(html.WithUnsafe()))

// Links that leave the site open in a new tab, so the lesson and its code stay where they are.
// Some lessons write their links as HTML, so this runs on the finished page...
var outsideLink = regexp.MustCompile(`<a href="(https?://[^"]*)">`)

func markdown(lines []string) string {
	var out bytes.Buffer
	if err := renderer.Convert([]byte(strings.Join(lines, "\n")), &out); err != nil {
		panic(err) // Writing to a buffer can't fail.
	}

	return outsideLink.ReplaceAllString(out.String(), `<a href="$1" target="_blank" rel="noreferrer">`)
}
