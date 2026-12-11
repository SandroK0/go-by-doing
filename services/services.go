package services

import (
	"context"

	laravel "go.laravel.com"
	"go.laravel.com/config"

	"app/runner"
	"app/tutor"
)

type Services struct {
	Runner *runner.Runner
	Tutor  *tutor.Tutor
}

func New(env *config.Env, app *laravel.App) Services {
	return Services{
		Runner: runner.New(),
		Tutor: &tutor.Tutor{
			Binary: env.String("CLAUDE_PATH", ""),
			Model:  env.String("CLAUDE_MODEL", "sonnet"),
			Dir:    app.Config().App.StoragePath("framework", "tutor"),
		},
	}
}

func From(ctx context.Context) *Services {
	return laravel.ServicesOf[*Services](ctx)
}
