package runs

import (
	"encoding/json"
	"io"
	"net/http"

	"go.laravel.com/web"

	"app/lessons"
	"app/runner"
	"app/services"
)

type newRun struct {
	ID     string `json:"id"`
	Lesson string `json:"lesson"`
	Code   string `json:"code"`
	Args   string `json:"args"`
	Env    string `json:"env"`
	Stdin  string `json:"stdin"`
}

// Store runs a lesson's program, streaming one JSON event per line.
func Store(r *web.Request) *web.Response {
	// r.Bind would trim the whitespace from the program's input.
	input, err := r.JSON[newRun]()
	if err != nil {
		return web.Fail(err)
	}
	lesson := lessons.Find(input.Lesson)
	if lesson == nil || input.ID == "" {
		return web.Abort(http.StatusUnprocessableEntity)
	}

	program := runner.Program{
		Code:   input.Code,
		IsTest: lesson.IsTest,
		Args:   input.Args,
		Env:    input.Env,
		Stdin:  input.Stdin,
		Files:  lesson.Files,
	}
	run := services.From(r).Runner

	return web.Stream(func(w io.Writer) error {
		events := json.NewEncoder(w)

		return run.Run(r, input.ID, program, func(event runner.Event) error {
			return events.Encode(event)
		})
	}).WithHeader("Content-Type", "application/x-ndjson")
}

// Destroy stops a run.
func Destroy(r *web.Request) *web.Response {
	services.From(r).Runner.Stop(r.PathValue("run"))

	return web.NoContent()
}
