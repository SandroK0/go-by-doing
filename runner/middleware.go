package runner

import (
	"net/http"

	"go.laravel.com/web"
)

// LocalOnly refuses requests unless they name this machine. Laravel skips its
// host check while developing, so without this a site that rebinds its own
// DNS name to 127.0.0.1 could run programs here.
type LocalOnly struct{}

func (LocalOnly) Handle(r *web.Request, next web.Next) *web.Response {
	switch r.Hostname() {
	case "localhost", "127.0.0.1", "::1":
		return next(r)
	}

	return web.Abort(http.StatusMisdirectedRequest)
}
