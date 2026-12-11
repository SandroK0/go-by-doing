// Package runner builds and runs Go programs on this machine, with the
// permissions of whoever runs the app. Never expose it to a network.
package runner

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"go.laravel.com/date"
	"go.laravel.com/process"
)

const (
	buildTimeout = time.Minute
	runTimeout   = 5 * time.Minute
	stopGrace    = 2 * time.Second
	outputLimit  = 512 << 10
)

type Program struct {
	Code   string
	IsTest bool
	Args   string
	Env    string
	Stdin  string
	// Files named $TMPDIR/... go in the program's temporary directory...
	Files map[string]string
}

// Type is start, build, stdout, stderr or exit...
type Event struct {
	Type   string `json:"type"`
	Text   string `json:"text,omitempty"`
	Code   int    `json:"code"`
	Millis int64  `json:"millis"`
}

type Runner struct {
	mu   sync.Mutex
	runs map[string]context.CancelFunc
}

func New() *Runner {
	return &Runner{runs: map[string]context.CancelFunc{}}
}

func (r *Runner) Stop(id string) {
	r.mu.Lock()
	defer r.mu.Unlock()

	if stop, ok := r.runs[id]; ok {
		stop()
	}
}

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
	tool := environment(temp).Dir(work).Quietly()

	build := []string{"build", "-o", binary, "."}
	if program.IsTest {
		build = []string{"test", "-c", "-o", binary, "."}
	}
	began := date.Now(ctx)
	compiler := out.stream("build")
	res, err := tool.Timeout(buildTimeout).Stdout(compiler).Stderr(compiler).Run(stopped, "go", build...)
	if err != nil || res.Failed() {
		return out.exit(ctx, res, err, began)
	}

	out.send(Event{Type: "start"})

	args := strings.Fields(program.Args)
	if program.IsTest {
		args = testArgs(args)
	}
	for _, pair := range strings.Fields(program.Env) {
		name, value, _ := strings.Cut(pair, "=")
		tool = tool.Env(name, value)
	}

	began = date.Now(ctx)
	running, err := tool.Timeout(runTimeout).
		Input(program.Stdin).
		Stdout(out.stream("stdout")).
		Stderr(out.stream("stderr")).
		Start(ctx, binary, args...)
	if err != nil {
		return out.exit(ctx, nil, err, began)
	}

	interrupt := context.AfterFunc(stopped, func() {
		if ctx.Err() != nil {
			return
		}
		_ = running.Signal(os.Interrupt)
		select {
		case <-running.Done():
		case <-time.After(stopGrace):
			kill()
		}
	})
	defer interrupt()

	res, err = running.Wait()

	return out.exit(ctx, res, err, began)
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

// The app's own environment holds the secrets from .env...
func environment(temp string) *process.Runner {
	tool := process.WithoutInheritingEnv().
		Env("TMPDIR", temp).
		Env("GOTOOLCHAIN", "local").
		Env("GOWORK", "off")
	for _, name := range []string{"PATH", "HOME", "USER", "SHELL", "LANG", "GOPATH", "GOCACHE"} {
		if value, ok := os.LookupEnv(name); ok {
			tool = tool.Env(name, value)
		}
	}

	return tool
}

// A test binary names go test's flags -test.bench, -test.v and so on...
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

// A program is killed once nobody listens, or once it prints far too much...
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

func (o *output) exit(ctx context.Context, res *process.Result, err error, began time.Time) error {
	code := -1
	if res != nil {
		code = res.ExitCode
	}

	_, startFailed := errors.AsType[*process.StartError](err)
	if timedOut, ok := errors.AsType[*process.TimeoutError](err); ok {
		o.send(Event{Type: "stderr", Text: fmt.Sprintf("\nStopped after %s.\n", timedOut.Timeout)})
	} else if startFailed {
		o.send(Event{Type: "stderr", Text: err.Error() + "\n"})
	}
	o.send(Event{Type: "exit", Code: code, Millis: date.Now(ctx).Sub(began).Milliseconds()})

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
