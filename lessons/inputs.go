package lessons

// Input is what a lesson's program receives when it starts. Hint is for
// programs that need something more than Run, such as a visit to their server.
type Input struct {
	Args  string `json:"args"`
	Env   string `json:"env"`
	Stdin string `json:"stdin"`
	Hint  string `json:"hint"`
}

var inputs = map[string]Input{
	"line-filters":             {Stdin: "hello\nfilter\n"},
	"command-line-arguments":   {Args: "a b c d"},
	"command-line-flags":       {Args: "-word=opt -numb=7 -fork -svar=flag"},
	"command-line-subcommands": {Args: "foo -enable -name=joe a1 a2"},
	"environment-variables":    {Env: "BAR=2"},
	"testing-and-benchmarking": {Args: "-v -bench=."},
	"http-server":              {Hint: "This starts a real server. While it runs, open http://localhost:8090/hello or http://localhost:8090/headers, then press Stop."},
	"tcp-server":               {Hint: "This starts a real server. While it runs, send it a line from your terminal: echo \"Hello\" | nc localhost 8090"},
	"context":                  {Hint: "This starts a real server. While it runs, open http://localhost:8090/hello and close the tab within 10 seconds to cancel the request."},
	"signals":                  {Hint: "The program waits for a signal. Press Stop to send it the same one Ctrl+C does."},
}

// Files are relative to the program, or to its temporary directory with $TMPDIR/.
var files = map[string]map[string]string{
	"embed-directive": {
		"folder/single_file.txt": "hello go\n",
		"folder/file1.hash":      "123\n",
		"folder/file2.hash":      "456\n",
	},
	"reading-files": {
		"$TMPDIR/dat": "hello\ngo\n",
	},
}
