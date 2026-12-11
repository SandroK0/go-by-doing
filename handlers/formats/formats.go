package formats

import (
	"go/format"

	"go.laravel.com/web"
)

type source struct {
	Code string `json:"code"`
}

// The code comes back empty when it doesn't parse...
func Store(r *web.Request) *web.Response {
	input, err := r.Bind[source]()
	if err != nil {
		return web.Fail(err)
	}

	formatted, err := format.Source([]byte(input.Code))
	if err != nil {
		return web.JSON(source{})
	}

	return web.JSON(source{Code: string(formatted)})
}
