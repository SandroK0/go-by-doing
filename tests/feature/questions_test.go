package feature_test

import (
	"os/exec"
	"strings"
	"testing"

	"go.laravel.com/process"
	"go.laravel.com/processtest"

	"app/tests"
)

const answer = `{"type":"system","subtype":"init"}
{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Each call "}}}
{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"makes a new i."}}}
{"type":"result","subtype":"success","is_error":false,"result":"Each call makes a new i."}
`

func question(fields map[string]any) map[string]any {
	body := map[string]any{"lesson": "closures", "message": "Why does newInts print 1?"}
	for name, value := range fields {
		body[name] = value
	}

	return body
}

func TestClaudesAnswerStreamsBack(t *testing.T) {
	client := tests.New(t)
	processtest.New(client).Respond("*claude *", processtest.Result{Output: answer}).PreventStrayProcesses()

	client.PostJSON("http://localhost/questions", question(nil)).
		AssertOK().
		AssertSee(`"type":"session"`).
		AssertSeeInOrder("Each call ", "makes a new i.", `"type":"done"`)
}

func TestClaudeSeesWhatTheLearnerShares(t *testing.T) {
	client := tests.New(t)
	processes := processtest.New(client).Respond("*claude *", processtest.Result{Output: answer})

	client.PostJSON("http://localhost/questions", question(map[string]any{
		"shareLesson":   true,
		"code":          "package main\n\nfunc main() {}\n",
		"output":        "1\n",
		"selectionFrom": 3,
		"selectionTo":   3,
	})).AssertOK()

	processes.AssertRanWhere(func(cmd *process.Command) bool {
		for _, want := range []string{`title="Closures"`, "Go supports anonymous functions", `state="edited by the learner"`, "  3 | func main() {}", "<latest-output>\n1\n", "selected line 3.", "Why does newInts print 1?"} {
			if !strings.Contains(cmd.Input, want) {
				t.Logf("the prompt lacks %q", want)
				return false
			}
		}

		return !cmd.InheritEnv
	})
}

func TestAFollowUpResumesTheConversation(t *testing.T) {
	client := tests.New(t)
	processes := processtest.New(client).Respond("*claude *", processtest.Result{Output: answer})
	session := "6f1c2a7e-1b0a-4d1e-9a51-0c6b0d5e7f10"

	client.PostJSON("http://localhost/questions", question(map[string]any{"session": session, "shareLesson": true})).AssertOK()

	processes.AssertRanWhere(func(cmd *process.Command) bool {
		return strings.Contains(cmd.String(), "--resume "+session) && !strings.Contains(cmd.Input, "<lesson")
	})
}

func TestOnlyAUUIDResumesAConversation(t *testing.T) {
	client := tests.New(t)
	processes := processtest.New(client)

	client.PostJSON("http://localhost/questions", question(map[string]any{"session": "--help"})).AssertUnprocessable()

	processes.AssertNothingRan()
}

func TestClaudesErrorsReachTheLearner(t *testing.T) {
	client := tests.New(t)
	processtest.New(client).Respond("*claude *", processtest.Result{
		Output:   `{"type":"result","is_error":true,"result":"Not logged in"}` + "\n",
		ExitCode: 1,
	})

	client.PostJSON("http://localhost/questions", question(nil)).AssertOK().AssertSee("Not logged in")
}

func TestAMissingClaudeIsExplained(t *testing.T) {
	client := tests.New(t)
	processtest.New(client).Respond("*claude *", processtest.FailedToStart(exec.ErrNotFound))

	client.PostJSON("http://localhost/questions", question(nil)).AssertOK().AssertSee("Install it").AssertDontSee(`"type":"session"`)
}
