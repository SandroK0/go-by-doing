package questions

import (
	"encoding/json"
	"io"
	"net/http"

	"go.laravel.com/web"

	"app/lessons"
	"app/services"
	"app/tutor"
)

type newQuestion struct {
	Session       string `json:"session"`
	Lesson        string `json:"lesson"`
	Message       string `json:"message"`
	Code          string `json:"code"`
	Output        string `json:"output"`
	SelectionFrom int    `json:"selectionFrom"`
	SelectionTo   int    `json:"selectionTo"`
	ShareLesson   bool   `json:"shareLesson"`
}

// Store asks Claude a question, streaming one JSON event per line.
func Store(r *web.Request) *web.Response {
	input, err := r.JSON[newQuestion]()
	if err != nil {
		return web.Fail(err)
	}
	lesson := lessons.Find(input.Lesson)
	if lesson == nil || input.Message == "" {
		return web.Abort(http.StatusUnprocessableEntity)
	}

	question := tutor.Question{
		Session:       input.Session,
		Message:       input.Message,
		Lesson:        lesson,
		Code:          input.Code,
		Output:        input.Output,
		SelectionFrom: input.SelectionFrom,
		SelectionTo:   input.SelectionTo,
		ShareLesson:   input.ShareLesson,
	}
	claude := services.From(r).Tutor

	return web.Stream(func(w io.Writer) error {
		events := json.NewEncoder(w)
		err := claude.Ask(r, question, func(event tutor.Event) error {
			return events.Encode(event)
		})
		if err == tutor.ErrBadSession {
			return events.Encode(tutor.Event{Type: "error", Text: "That conversation can't be continued. Start a new chat."})
		}

		return err
	}).WithHeader("Content-Type", "application/x-ndjson")
}
