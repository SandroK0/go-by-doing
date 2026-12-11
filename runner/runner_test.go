package runner_test

import (
	"strings"
	"testing"
	"time"

	"app/lessons"
	"app/runner"
	"app/tests"
)

func run(t *testing.T, program runner.Program, onEvent func(*runner.Runner, runner.Event)) (text string, exit runner.Event) {
	t.Helper()
	r := runner.New()
	err := r.Run(tests.New(t).Context(), "id", program, func(event runner.Event) error {
		if event.Type == "exit" {
			exit = event
		}
		text += event.Text
		if onEvent != nil {
			onEvent(r, event)
		}

		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

	return text, exit
}

func TestAProgramReceivesItsInput(t *testing.T) {
	t.Setenv("APP_KEY", "secret")
	text, exit := run(t, runner.Program{
		Code: `package main
import ("fmt"; "io"; "os")
func main() {
	in, _ := io.ReadAll(os.Stdin)
	fmt.Print(os.Args[1:], os.Getenv("BAR"), os.Getenv("APP_KEY"), string(in))
	os.Exit(3)
}`,
		Args: "a b", Env: "BAR=2", Stdin: "hi\n",
	}, nil)

	if text != "[a b]2hi\n" && text != "[a b] 2hi\n" {
		t.Errorf("output = %q", text)
	}
	if exit.Code != 3 {
		t.Errorf("exit code = %d, want 3", exit.Code)
	}
}

func TestACompileErrorNamesItsLine(t *testing.T) {
	text, exit := run(t, runner.Program{Code: "package main\nfunc main() {\n\tx := 1\n}\n"}, nil)

	if !strings.Contains(text, "main.go:3:2") || exit.Code == 0 {
		t.Errorf("output = %q, exit = %d", text, exit.Code)
	}
}

func TestStoppingInterruptsAProgram(t *testing.T) {
	text, exit := run(t, runner.Program{Code: `package main
import ("fmt"; "os"; "os/signal")
func main() {
	c := make(chan os.Signal, 1)
	signal.Notify(c, os.Interrupt)
	fmt.Println("waiting")
	<-c
	fmt.Println("interrupted")
}`}, func(r *runner.Runner, event runner.Event) {
		if strings.Contains(event.Text, "waiting") {
			r.Stop("id")
		}
	})

	if !strings.Contains(text, "interrupted") || exit.Code != 0 {
		t.Errorf("output = %q, exit = %d", text, exit.Code)
	}
}

func TestStoppingKillsAProgramThatIgnoresInterrupts(t *testing.T) {
	began := time.Now()
	_, exit := run(t, runner.Program{Code: `package main
import ("os"; "os/signal")
func main() { signal.Ignore(os.Interrupt); println("up"); select {} }`,
	}, func(r *runner.Runner, event runner.Event) {
		if strings.Contains(event.Text, "up") {
			r.Stop("id")
		}
	})

	if exit.Code == 0 || time.Since(began) > 30*time.Second {
		t.Errorf("exit = %d after %s", exit.Code, time.Since(began))
	}
}

func TestEndlessOutputIsCutOff(t *testing.T) {
	text, _ := run(t, runner.Program{Code: "package main\nimport \"fmt\"\nfunc main() { for { fmt.Println(\"x\") } }"}, nil)

	if !strings.Contains(text, "Too much output") {
		t.Error("the program wasn't cut off")
	}
}

// These wait for something outside the program, so the test interrupts them.
var servers = map[string]bool{"http-server": true, "tcp-server": true, "context": true, "signals": true}

// These are meant to fail.
var exitCodes = map[string]int{"panic": 2, "exit": 3}

// Depends on the network.
var networked = map[string]bool{"http-client": true}

func TestEveryLessonRuns(t *testing.T) {
	if testing.Short() {
		t.Skip("builds and runs every lesson")
	}

	for _, lesson := range lessons.All {
		t.Run(lesson.ID, func(t *testing.T) {
			text, exit := run(t, runner.Program{
				Code: lesson.Code, IsTest: lesson.IsTest, Files: lesson.Files,
				Args: lesson.Input.Args, Env: lesson.Input.Env, Stdin: lesson.Input.Stdin,
			}, func(r *runner.Runner, event runner.Event) {
				if event.Type == "build" {
					t.Errorf("doesn't build: %s", event.Text)
				}
				if event.Type == "start" && servers[lesson.ID] {
					time.AfterFunc(300*time.Millisecond, func() { r.Stop("id") })
				}
			})

			if servers[lesson.ID] || networked[lesson.ID] {
				return
			}
			if want := exitCodes[lesson.ID]; exit.Code != want {
				t.Errorf("exit code = %d, want %d\n%s", exit.Code, want, text)
			}
		})
	}
}
