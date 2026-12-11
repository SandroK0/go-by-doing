package routes

import (
	"net/http"

	"go.laravel.com/config"
	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/handlers/formats"
	"app/handlers/lessons"
	"app/handlers/questions"
	"app/handlers/runs"
	"app/runner"
)

func Web(route *routing.Router, cfg *config.Config) {
	route.Get("/", lessons.Index)
	route.Get("/{lesson}", lessons.Show)

	// These run code on this machine, so they only exist where you develop...
	if cfg.App.Env != config.Production {
		route.Middleware(runner.LocalOnly{}).Group(func(route *routing.Router) {
			route.Post("/runs", runs.Store)
			route.Delete("/runs/{run}", runs.Destroy)
			route.Post("/formats", formats.Store)
			route.Post("/questions", questions.Store)
		})
	}

	route.Fallback(func(*web.Request) *web.Response {
		return web.Abort(http.StatusNotFound)
	})
}
