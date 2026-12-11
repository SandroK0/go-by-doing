package runs

import (
	"encoding/json"
	"io"

	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/lessons"
	"app/rules"
	"app/runner"
	"app/services"
)

type NewRun struct {
	ID     string `json:"id"`
	Lesson string `json:"lesson"`
	Code   string `json:"code"`
	Args   string `json:"args"`
	Env    string `json:"env"`
	Stdin  string `json:"stdin"`
}

func (f *NewRun) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.ID, rule.Required, rule.Max(100)),
		rule.Field(&f.Lesson, rule.Required, rules.Lesson),
		rule.Field(&f.Code, rule.Required),
	)
}

func Store(r *web.Request) *web.Response {
	input, err := r.Validate[NewRun]()
	if err != nil {
		return web.Fail(err)
	}
	lesson := lessons.Find(input.Lesson)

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

func Destroy(r *web.Request) *web.Response {
	services.From(r).Runner.Stop(r.PathValue("run"))

	return web.NoContent()
}
