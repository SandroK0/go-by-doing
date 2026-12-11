package feature_test

import (
	"testing"

	"app/tests"
)

func TestTheHomePageOpensTheFirstLesson(t *testing.T) {
	tests.New(t).Get("/").AssertRedirect("/hello-world")
}

func TestALessonRenders(t *testing.T) {
	client := tests.New(t)

	client.Get("/closures").AssertOK().AssertInertia("Lessons/Show")
	client.Get("/nonsense").AssertNotFound()
}

func TestRunningALessonStreamsItsOutput(t *testing.T) {
	tests.New(t).PostJSON("http://localhost/runs", map[string]string{
		"id":     "1",
		"lesson": "hello-world",
		"code":   "package main\n\nfunc main() { println(\"streamed\") }\n",
	}).AssertOK().AssertSee("streamed")
}

func TestOnlyThisMachineMayRunPrograms(t *testing.T) {
	tests.New(t).PostJSON("http://evil.example/runs", map[string]string{
		"id": "1", "lesson": "hello-world", "code": "package main\n\nfunc main() {}\n",
	}).AssertStatus(421)
}

func TestAProgramGetsItsInputExactlyAsTyped(t *testing.T) {
	tests.New(t).PostJSON("http://localhost/runs", map[string]string{
		"id":     "1",
		"lesson": "hello-world",
		"code":   "package main\n\nimport (\n\t\"fmt\"\n\t\"io\"\n\t\"os\"\n)\n\nfunc main() {\n\tin, _ := io.ReadAll(os.Stdin)\n\tfmt.Printf(\"[%s]\", in)\n}\n",
		"stdin":  "  indented\n",
	}).AssertOK().AssertSee(`[  indented\n]`)
}

func TestARunNeedsALesson(t *testing.T) {
	tests.New(t).PostJSON("http://localhost/runs", map[string]string{
		"id": "1", "lesson": "nonsense", "code": "package main\n\nfunc main() {}\n",
	}).AssertUnprocessable()
}
