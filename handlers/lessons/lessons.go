package lessons

import (
	"net/http"

	"go.laravel.com/inertia"
	"go.laravel.com/web"

	"app/lessons"
)

func Index(*web.Request) *web.Response {
	return web.Redirect("/" + lessons.All[0].ID)
}

func Show(r *web.Request) *web.Response {
	lesson := lessons.Find(r.PathValue("lesson"))
	if lesson == nil {
		return web.Abort(http.StatusNotFound)
	}

	return inertia.Render("Lessons/Show", inertia.Props{
		"lesson":   lesson,
		"contents": lessons.Contents,
	})
}
