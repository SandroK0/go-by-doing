export interface RunEvent {
    type: 'start' | 'build' | 'stdout' | 'stderr' | 'exit';
    text?: string;
    code: number;
    millis: number;
}

export interface RunRequest {
    id: string;
    lesson: string;
    code: string;
    args: string;
    env: string;
    stdin: string;
}

function headers(): HeadersInit {
    const token = document.cookie.match(/(?:^|; )XSRF-TOKEN=([^;]*)/)?.[1] ?? '';

    return { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': decodeURIComponent(token) };
}

// Posts JSON and calls onEvent for each line of JSON the server streams back.
// Aborting the signal ends the request, which stops the work on the server.
async function stream<T>(url: string, body: unknown, signal: AbortSignal, onEvent: (event: T) => void) {
    const response = await fetch(url, { method: 'POST', headers: headers(), body: JSON.stringify(body), signal });
    if (!response.ok || !response.body) {
        throw new Error(`The server answered ${response.status} ${response.statusText}.`);
    }

    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = '';
    for (;;) {
        const { value, done } = await reader.read();
        if (done) {
            break;
        }
        pending += value;
        const lines = pending.split('\n');
        pending = lines.pop() ?? '';
        for (const line of lines) {
            if (line) {
                onEvent(JSON.parse(line) as T);
            }
        }
    }
}

// Runs a program. Aborting the signal kills it.
export function run(request: RunRequest, signal: AbortSignal, onEvent: (event: RunEvent) => void) {
    return stream('/runs', request, signal, onEvent);
}

export interface Question {
    session: string;
    lesson: string;
    message: string;
    code: string;
    output: string;
    selectionFrom: number;
    selectionTo: number;
    shareLesson: boolean;
}

export interface AnswerEvent {
    type: 'session' | 'text' | 'done' | 'error';
    text?: string;
}

// Asks Claude a question. Aborting the signal stops Claude.
export function ask(question: Question, signal: AbortSignal, onEvent: (event: AnswerEvent) => void) {
    return stream('/questions', question, signal, onEvent);
}

export async function stop(id: string): Promise<void> {
    await fetch(`/runs/${id}`, { method: 'DELETE', headers: headers() });
}

// Returns the code formatted by gofmt, or null if it doesn't parse.
export async function format(code: string): Promise<string | null> {
    const response = await fetch('/formats', { method: 'POST', headers: headers(), body: JSON.stringify({ code }) });
    const { code: formatted } = (await response.json()) as { code: string };

    return formatted || null;
}
