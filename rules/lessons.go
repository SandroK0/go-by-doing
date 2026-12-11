package rules

import (
	"context"

	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"

	"app/lessons"
)

var Lesson = rule.Func(func(_ context.Context, field validation.Field) error {
	if lessons.Find(field.String()) == nil {
		return field.Fail("The :attribute must be one of the lessons.")
	}

	return nil
})
