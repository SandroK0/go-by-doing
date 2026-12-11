// Package runner builds and runs Go programs on this machine, with the
// permissions of whoever runs the app. Never expose it to a network.
package runner

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"
)

const (
	buildTimeout = time.Minute
	runTimeout   = 5 * time.Minute
	stopGrace    = 2 * time.Second
	outputLimit  = 512 << 10
)

// Program is a Go program to run and what it receives when it starts.
type Program struct {
	Code   string
	IsTest bool
	Args   string
	Env    string
	Stdin  string
	// Files are written beside the program, or in its temporary directory
	// if their name starts with $TMPDIR/.
	Files map[string]string
}

// Event is something that happened while a program built or ran. Type is
// "start", "build" (compiler output), "stdout", "stderr", or "exit".
type Event struct {
	Type string `json:"type"`
	Text string `json:"text,omitempty"`
	// Code and Millis are set on "exit". Code is -1 if a signal ended the program.
	Code   int   `json:"code"`
	Millis int64 `json:"millis"`
}

// Runner runs programs, and can stop the ones in progress.
type Runner struct {
	mu   sync.Mutex
	runs map[string]context.CancelFunc
}

func New() *Runner {
	return &Runner{runs: map[string]context.CancelFunc{}}
}

// Stop interrupts a run as Ctrl+C would, and kills it if it doesn't exit soon after.
func (r *Runner) Stop(id string) {
	r.mu.Lock()
	defer r.mu.Unlock()

	if stop, ok := r.runs[id]; ok {
		stop()
	}
}

// Run builds and runs a program, and returns once it exits. It calls emit for
// each event, one at a time. Cancelling ctx kills the program.
func (r *Runner) Run(ctx context.Context, id string, program Program, emit func(Event) error) error {
	ctx, kill := context.WithCancel(ctx)
	defer kill()
	stopped, stop := context.WithCancel(ctx)
	defer stop()

	r.mu.Lock()
	r.runs[id] = stop
	r.mu.Unlock()
	defer func() {
		r.mu.Lock()
		delete(r.runs, id)
		r.mu.Unlock()
	}()

	dir, err := os.MkdirTemp("", "go-by-doing-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)

	work, temp := filepath.Join(dir, "work"), filepath.Join(dir, "tmp")
	if err := os.Mkdir(temp, 0o755); err != nil {
		return err
	}
	if err := write(work, temp, program); err != nil {
		return err
	}

	out := &output{emit: emit, kill: kill}
	binary := filepath.Join(dir, "program")

	build := exec.Command("go", "build", "-o", binary, ".")
	if program.IsTest {
		build = exec.Command("go", "test", "-c", "-o", binary, ".")
	}
	build.Dir = work
	build.Env = environment(temp)
	build.Stdout = out.stream("build")
	build.Stderr = build.Stdout

	began := time.Now()
	buildCtx, cancel := context.WithTimeout(stopped, buildTimeout)
	defer cancel()
	// There's nothing to interrupt gracefully in a build, so Stop kills it.
	if err := execute(buildCtx, buildCtx, build); err != nil {
		return out.exit(build, err, began)
	}

	out.send(Event{Type: "start"})

	args := strings.Fields(program.Args)
	if program.IsTest {
		args = testArgs(args)
	}
	run := exec.Command(binary, args...)
	run.Dir = work
	run.Env = append(environment(temp), strings.Fields(program.Env)...)
	run.Stdin = strings.NewReader(program.Stdin)
	run.Stdout = out.stream("stdout")
	run.Stderr = out.stream("stderr")

	began = time.Now()
	runCtx, cancelRun := context.WithTimeoutCause(ctx, runTimeout, errors.New("time limit"))
	defer cancelRun()
	err = execute(runCtx, stopped, run)
	if ctx.Err() == nil && runCtx.Err() != nil {
		out.send(Event{Type: "stderr", Text: fmt.Sprintf("\nStopped after %s.\n", runTimeout)})
	}

	return out.exit(run, err, began)
}

// execute runs a command in its own process group, so that stopping it also
// stops whatever it started. The end of ctx kills the group; the end of
// stopped interrupts it first.
func execute(ctx, stopped context.Context, cmd *exec.Cmd) error {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	// Don't wait for a leftover grandchild that still holds the output open.
	cmd.WaitDelay = stopGrace

	if err := ctx.Err(); err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	group := -cmd.Process.Pid

	done := make(chan struct{})
	watched := make(chan struct{})
	go func() {
		defer close(watched)
		select {
		case <-done:
			return
		case <-ctx.Done():
		case <-stopped.Done():
			if ctx.Err() == nil {
				syscall.Kill(group, syscall.SIGINT)
				select {
				case <-done:
					return
				case <-ctx.Done():
				case <-time.After(stopGrace):
				}
			}
		}
		syscall.Kill(group, syscall.SIGKILL)
	}()

	err := cmd.Wait()
	close(done)
	<-watched
	syscall.Kill(group, syscall.SIGKILL) // Anything it left running.

	return err
}

func write(dir, temp string, program Program) error {
	name := "main.go"
	if program.IsTest {
		name = "main_test.go"
	}

	version := strings.TrimPrefix(runtime.Version(), "go")
	files := map[string]string{
		"go.mod": "module example\n\ngo " + version + "\n",
		name:     program.Code,
	}
	for name, text := range program.Files {
		files[name] = text
	}

	for name, text := range files {
		file := filepath.Join(dir, name)
		if rest, ok := strings.CutPrefix(name, "$TMPDIR/"); ok {
			file = filepath.Join(temp, rest)
		}
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			return err
		}
		if err := os.WriteFile(file, []byte(text), 0o644); err != nil {
			return err
		}
	}

	return nil
}

// environment passes on only what programs need, because the app's own
// environment holds secrets from its .env file.
func environment(temp string) []string {
	env := []string{"TMPDIR=" + temp, "GOTOOLCHAIN=local", "GOWORK=off"}
	for _, name := range []string{"PATH", "HOME", "USER", "SHELL", "LANG", "GOPATH", "GOCACHE"} {
		if value, ok := os.LookupEnv(name); ok {
			env = append(env, name+"="+value)
		}
	}

	return env
}

// testArgs turns go test's flags into those of the test binary: -bench
// becomes -test.bench.
func testArgs(args []string) []string {
	converted := make([]string, len(args))
	for i, arg := range args {
		if name := strings.TrimLeft(arg, "-"); name != arg && !strings.HasPrefix(name, "test.") {
			arg = "-test." + name
		}
		converted[i] = arg
	}

	return converted
}

// output sends a program's output as events, one at a time. It kills the
// program if nobody is listening, or if it prints far too much.
type output struct {
	mu   sync.Mutex
	emit func(Event) error
	kill func()
	sent int
	err  error
}

func (o *output) send(event Event) {
	o.mu.Lock()
	defer o.mu.Unlock()

	if o.err != nil {
		return
	}
	if o.err = o.emit(event); o.err != nil {
		o.kill()
	}
}

func (o *output) exit(cmd *exec.Cmd, err error, began time.Time) error {
	code := 0
	if err != nil {
		code = -1
		if exit, ok := errors.AsType[*exec.ExitError](err); ok {
			code = exit.ExitCode()
		} else if cmd.ProcessState == nil && !errors.Is(err, context.Canceled) {
			o.send(Event{Type: "stderr", Text: err.Error() + "\n"})
		} else if cmd.ProcessState != nil {
			code = cmd.ProcessState.ExitCode()
		}
	}
	o.send(Event{Type: "exit", Code: code, Millis: time.Since(began).Milliseconds()})

	return o.err
}

func (o *output) stream(kind string) *stream {
	return &stream{output: o, kind: kind}
}

type stream struct {
	output *output
	kind   string
}

func (s *stream) Write(data []byte) (int, error) {
	o := s.output
	o.mu.Lock()
	o.sent += len(data)
	over := o.sent > outputLimit
	o.mu.Unlock()

	if over {
		if o.sent-len(data) <= outputLimit {
			o.send(Event{Type: "stderr", Text: "\nToo much output, so the program was stopped.\n"})
		}
		o.kill()

		return len(data), nil
	}
	o.send(Event{Type: s.kind, Text: string(data)})

	return len(data), nil
}
