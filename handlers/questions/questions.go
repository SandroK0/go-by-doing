package questions

import (
	"encoding/json"
	"io"

	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/lessons"
	"app/rules"
	"app/services"
	"app/tutor"
)

type NewQuestion struct {
	Session       string `json:"session"`
	Lesson        string `json:"lesson"`
	Message       string `json:"message"`
	Code          string `json:"code"`
	Output        string `json:"output"`
	SelectionFrom int    `json:"selectionFrom"`
	SelectionTo   int    `json:"selectionTo"`
	ShareLesson   bool   `json:"shareLesson"`
}

func (f *NewQuestion) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Session, rule.UUIDVersion(4)),
		rule.Field(&f.Lesson, rule.Required, rules.Lesson),
		rule.Field(&f.Message, rule.Required, rule.Max(4000)),
	)
}

func Store(r *web.Request) *web.Response {
	input, err := r.Validate[NewQuestion]()
	if err != nil {
		return web.Fail(err)
	}

	question := tutor.Question{
		Session:       input.Session,
		Message:       input.Message,
		Lesson:        lessons.Find(input.Lesson),
		Code:          input.Code,
		Output:        input.Output,
		SelectionFrom: input.SelectionFrom,
		SelectionTo:   input.SelectionTo,
		ShareLesson:   input.ShareLesson,
	}
	claude := services.From(r).Tutor

	return web.Stream(func(w io.Writer) error {
		events := json.NewEncoder(w)
		return claude.Ask(r, question, func(event tutor.Event) error {
			return events.Encode(event)
		})
	}).WithHeader("Content-Type", "application/x-ndjson")
}
