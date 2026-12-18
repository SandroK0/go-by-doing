import { Head, Link, router } from '@inertiajs/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import Chat from '../../components/Chat';
import Contents from '../../components/Contents';
import Editor, { type EditorHandle } from '../../components/Editor';
import Output, { type Chunk } from '../../components/Output';
import Split from '../../components/Split';
import { useChat } from '../../lib/chat';
import { saveCode, savedCode, saveFlag, savedFlag } from '../../lib/saved';
import { format, run, stop } from '../../lib/server';
import type { Lesson, Section, Summary, Topic } from '../../types';

interface Props {
    lesson: Lesson;
    contents: Topic[];
}

export default function Show({ lesson, contents }: Props) {
    const [contentsOpen, setContentsOpen] = useState(false);
    const total = contents.reduce((sum, topic) => sum + topic.lessons.length, 0);

    useEffect(() => {
        function navigate(event: KeyboardEvent) {
            if (!event.altKey || event.metaKey || event.ctrlKey) {
                return;
            }
            const target =
                event.key === 'ArrowLeft' ? lesson.previous : event.key === 'ArrowRight' ? lesson.next : null;
            if (target) {
                event.preventDefault();
                router.visit(`/${target.id}`);
            }
        }
        window.addEventListener('keydown', navigate);

        return () => window.removeEventListener('keydown', navigate);
    }, [lesson]);

    return (
        <>
            <Head title={`${lesson.title} · Go by Doing`} />
            <div className="flex h-dvh flex-col">
                <header className="flex h-[52px] shrink-0 items-center gap-4 border-b border-line pr-4 pl-3">
                    <button
                        onClick={() => setContentsOpen(true)}
                        className="flex h-9 items-center gap-2.5 rounded-lg px-2.5 hover:bg-soft"
                        aria-label="Open contents"
                    >
                        <svg
                            width="16"
                            height="16"
                            viewBox="0 0 16 16"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            aria-hidden
                        >
                            <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
                        </svg>
                        <span className="font-semibold tracking-[-0.01em]">Go by Doing</span>
                    </button>
                    <div className="h-5 w-px bg-line" />
                    <p className="flex min-w-0 items-baseline gap-2">
                        <span className="text-muted tabular-nums">{lesson.number}</span>
                        <span className="truncate font-medium">{lesson.title}</span>
                    </p>
                    <div className="ml-auto flex items-center gap-3.5">
                        <div className="hidden items-center gap-2 text-[13px] text-muted sm:flex">
                            <div className="h-1 w-24 overflow-hidden rounded-full bg-soft">
                                <div
                                    className="h-full bg-accent"
                                    style={{ width: `${(lesson.number / total) * 100}%` }}
                                />
                            </div>
                            <span className="tabular-nums">
                                {lesson.number} of {total}
                            </span>
                        </div>
                    </div>
                </header>

                <Workspace key={lesson.id} lesson={lesson} />
            </div>
            <Contents
                open={contentsOpen}
                contents={contents}
                current={lesson.id}
                onClose={() => setContentsOpen(false)}
            />
        </>
    );
}

type Lines = { from: number; to: number };

// One lesson's panes. Each lesson gets its own, so moving between lessons
// starts the editor, output and chat afresh.
function Workspace({ lesson }: { lesson: Lesson }) {
    // Lets the prose and the chat point at lines in the editor.
    const editor = useRef<EditorHandle>(null);
    const output = useRef('');
    const [pane, setPane] = useState<'lesson' | 'ask'>('lesson');
    const [attached, setAttached] = useState<Lines | null>(null);
    const context = useMemo(() => ({ code: () => editor.current?.value() ?? '', output: () => output.current }), []);
    const chat = useChat(lesson.id, context);
    const fileName = lesson.isTest ? 'main_test.go' : 'main.go';

    return (
        <Split direction="row" name="split-prose" initial={0.42} className="min-h-0 flex-1">
            <div className="@container flex h-full flex-col">
                <div
                    className="flex h-12 shrink-0 items-stretch gap-1 border-b border-line pr-3 pl-4 sm:pl-8"
                    role="tablist"
                >
                    <PaneTab selected={pane === 'lesson'} onClick={() => setPane('lesson')}>
                        Lesson
                    </PaneTab>
                    <PaneTab selected={pane === 'ask'} onClick={() => setPane('ask')}>
                        Ask Claude
                        {chat.answering && pane !== 'ask' && (
                            <span className="size-1.5 animate-pulse rounded-full bg-accent" aria-label="(answering)" />
                        )}
                    </PaneTab>
                    <div className="ml-auto flex items-center gap-2">
                        {pane === 'ask' && chat.messages.length > 0 && (
                            <button onClick={chat.restart} className="ghost-button">
                                New chat
                            </button>
                        )}
                        <LessonNav lesson={lesson} />
                    </div>
                </div>
                <div className="min-h-0 flex-1">
                    {pane === 'lesson' ? (
                        <Prose lesson={lesson} editor={editor} />
                    ) : (
                        <Chat
                            chat={chat}
                            fileName={fileName}
                            attached={attached}
                            onDetach={() => setAttached(null)}
                            onShowLines={(from, to) => editor.current?.highlight(from, to, true)}
                            onPutCode={(code) => editor.current?.put(code)}
                        />
                    )}
                </div>
            </div>
            <Code
                lesson={lesson}
                editorRef={editor}
                outputRef={output}
                onAsk={(from, to) => {
                    setAttached({ from, to });
                    setPane('ask');
                }}
                onExplainError={() => {
                    setPane('ask');
                    void chat.send('Explain this error and how to fix it.', undefined, { code: true, output: true });
                }}
            />
        </Split>
    );
}

function PaneTab({
    selected,
    onClick,
    children,
}: {
    selected: boolean;
    onClick: () => void;
    children: React.ReactNode;
}) {
    return (
        <button
            role="tab"
            aria-selected={selected}
            onClick={onClick}
            className={`flex items-center gap-1.5 px-3 text-[13px] ${
                selected ? 'text-ink shadow-[inset_0_-2px_0_var(--ink)]' : 'text-muted hover:text-ink'
            }`}
        >
            {children}
        </button>
    );
}

function lineTag(section: Section): string {
    if (!section.from) {
        return '';
    }

    return section.from === section.to ? `L${section.from}` : `L${section.from}–${section.to}`;
}

function Prose({ lesson, editor }: { lesson: Lesson; editor: React.RefObject<EditorHandle | null> }) {
    const [active, setActive] = useState<number | null>(null);

    function point(index: number | null, section: Section | null, reveal = false) {
        setActive(index);
        editor.current?.highlight(section?.from ?? 0, section?.to ?? 0, reveal);
    }

    return (
        <article
            className="h-full overflow-y-auto"
            onClick={(event) => {
                // Clicking anywhere but a paragraph lets go of the highlight.
                if (
                    active !== null &&
                    !(event.target as Element).closest('[data-section]') &&
                    getSelection()?.isCollapsed
                ) {
                    point(null, null);
                }
            }}
        >
            <div className="mx-auto max-w-[35rem] px-6 pt-10 pb-12 sm:px-12">
                <h1 className="mb-7 text-[30px] leading-[1.15] font-semibold tracking-[-0.022em]">{lesson.title}</h1>

                <div className="flex flex-col gap-1">
                    {lesson.sections.map((section, i) => {
                        const linked = section.from > 0;
                        const on = active === i;

                        return (
                            <div
                                key={i}
                                data-section={linked ? '' : undefined}
                                onClick={(event) => {
                                    // Links and selecting text keep working as usual.
                                    if (
                                        !linked ||
                                        (event.target as Element).closest('a') ||
                                        !getSelection()?.isCollapsed
                                    ) {
                                        return;
                                    }
                                    if (on) {
                                        point(null, null);
                                    } else {
                                        point(i, section, true);
                                    }
                                }}
                                className={`group grid grid-cols-[3.25rem_1fr] sm:-ml-[3.25rem] ${linked ? 'cursor-pointer' : ''}`}
                            >
                                <span
                                    className={`pt-[9px] font-mono text-[11px] tabular-nums transition-colors ${
                                        on ? 'text-accent' : `text-faint ${linked ? 'group-hover:text-muted' : ''}`
                                    }`}
                                >
                                    {lineTag(section)}
                                </span>
                                <div
                                    className={`prose-lesson py-1.5 transition-colors ${on ? 'text-ink' : ''}`}
                                    dangerouslySetInnerHTML={{ __html: section.html }}
                                />
                            </div>
                        );
                    })}
                </div>

                {lesson.input.hint && (
                    <p className="mt-6 rounded-lg bg-soft px-4 py-3 text-[14.5px] leading-relaxed text-body">
                        <span className="font-medium text-ink">Try it. </span>
                        {lesson.input.hint}
                    </p>
                )}

                {lesson.console.length > 0 && (
                    <details className="group mt-9 border-t border-line pt-4">
                        <summary className="flex cursor-pointer list-none items-center gap-2 text-muted select-none hover:text-ink">
                            <svg
                                width="12"
                                height="12"
                                viewBox="0 0 12 12"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.5"
                                className="transition-transform group-open:rotate-90"
                                aria-hidden
                            >
                                <path d="m4.5 2.5 3.5 3.5-3.5 3.5" />
                            </svg>
                            What the original shows in a terminal
                        </summary>
                        <div className="flex flex-col gap-4 pt-4">
                            {lesson.console.map((passage, i) => (
                                <div key={i} className="prose-lesson text-[14.5px]">
                                    {passage.html && <div dangerouslySetInnerHTML={{ __html: passage.html }} />}
                                    {passage.code && <pre className="console">{passage.code}</pre>}
                                </div>
                            ))}
                        </div>
                    </details>
                )}

                <p className="mt-12 text-xs leading-relaxed text-muted">
                    From{' '}
                    <a
                        href={`https://gobyexample.com/${lesson.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="underline underline-offset-2"
                    >
                        Go by Example
                    </a>{' '}
                    by Mark McGranaghan and Eli Bendersky,{' '}
                    <a
                        href="https://creativecommons.org/licenses/by/3.0/"
                        target="_blank"
                        rel="noreferrer"
                        className="underline underline-offset-2"
                    >
                        CC BY 3.0
                    </a>
                    .
                </p>
            </div>
        </article>
    );
}

type Status =
    | { state: 'idle' }
    | { state: 'building' | 'running' | 'stopping' }
    | { state: 'done'; code: number; millis: number };

const compileError = /^(?:\.\/)?main(?:_test)?\.go:(\d+):(\d+): (.*)$/gm;

function Code({
    lesson,
    editorRef,
    outputRef,
    onAsk,
    onExplainError,
}: {
    lesson: Lesson;
    editorRef: React.RefObject<EditorHandle | null>;
    outputRef: React.RefObject<string>;
    onAsk: (from: number, to: number) => void;
    onExplainError: () => void;
}) {
    const [vimOn, setVimOn] = useState(() => savedFlag('vim'));
    const [initial] = useState(() => savedCode(lesson.id) ?? lesson.code);
    const [edited, setEdited] = useState(initial !== lesson.code);
    const [chunks, setChunks] = useState<Chunk[]>([]);
    const [status, setStatus] = useState<Status>({ state: 'idle' });
    const [input, setInput] = useState({ args: lesson.input.args, env: lesson.input.env, stdin: lesson.input.stdin });
    const [tab, setTab] = useState<'code' | 'input'>('code');
    const hasInput = Boolean(input.args || input.env || input.stdin);
    const current = useRef<{ id: string; controller: AbortController } | null>(null);
    const busy = status.state === 'building' || status.state === 'running' || status.state === 'stopping';

    useEffect(() => {
        outputRef.current = chunks.map((chunk) => chunk.text).join('');
    }, [chunks, outputRef]);

    // Leaving the lesson kills its program.
    useEffect(() => () => current.current?.controller.abort(), []);

    const append = useCallback((chunk: Chunk) => {
        setChunks((chunks) => {
            const last = chunks.at(-1);
            if (last && last.kind === chunk.kind) {
                return [...chunks.slice(0, -1), { kind: last.kind, text: last.text + chunk.text }];
            }

            return [...chunks, chunk];
        });
    }, []);

    const start = useCallback(async () => {
        const editor = editorRef.current;
        if (!editor || current.current) {
            return;
        }
        const id = crypto.randomUUID();
        const controller = new AbortController();
        current.current = { id, controller };
        let buildOutput = '';

        setChunks([]);
        setStatus({ state: 'building' });
        editor.showErrors([]);

        try {
            await run({ id, lesson: lesson.id, code: editor.value(), ...input }, controller.signal, (event) => {
                switch (event.type) {
                    case 'start':
                        setStatus({ state: 'running' });
                        break;
                    case 'build':
                        buildOutput += event.text ?? '';
                        append({ kind: 'build', text: (event.text ?? '').replace(/^# example\n/m, '') });
                        break;
                    case 'stdout':
                    case 'stderr':
                        append({ kind: event.type, text: event.text ?? '' });
                        break;
                    case 'exit':
                        setStatus({ state: 'done', code: event.code, millis: event.millis });
                        editor.showErrors(
                            [...buildOutput.matchAll(compileError)].map((m) => ({
                                line: Number(m[1]),
                                column: Number(m[2]),
                                message: m[3],
                            })),
                        );
                        break;
                }
            });
        } catch (error) {
            if (!controller.signal.aborted) {
                append({ kind: 'note', text: `\nCouldn't reach the server: ${(error as Error).message}\n` });
                setStatus({ state: 'idle' });
            }
        } finally {
            current.current = null;
        }
    }, [append, editorRef, input, lesson.id]);

    // ⌘↵ runs from anywhere on the page, not only inside the editor.
    useEffect(() => {
        function runShortcut(event: KeyboardEvent) {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.defaultPrevented) {
                event.preventDefault();
                void start();
            }
        }
        window.addEventListener('keydown', runShortcut);

        return () => window.removeEventListener('keydown', runShortcut);
    }, [start]);

    function halt() {
        if (current.current) {
            setStatus({ state: 'stopping' });
            void stop(current.current.id);
        }
    }

    async function tidy() {
        const editor = editorRef.current!;
        const formatted = await format(editor.value());
        if (formatted === null) {
            append({ kind: 'note', text: 'gofmt can only format code that parses. Run it to see the errors.\n' });
        } else if (formatted !== editor.value()) {
            editor.replace(formatted);
        }
    }

    function reset() {
        editorRef.current?.replace(lesson.code);
        editorRef.current?.showErrors([]);
    }

    return (
        <Split direction="column" name="split-output" initial={0.68} className="h-full bg-sunk">
            <div className="flex h-full flex-col">
                <div className="flex h-12 shrink-0 items-stretch gap-1 border-b border-line pr-3 pl-2" role="tablist">
                    <Tab selected={tab === 'code'} onClick={() => setTab('code')} mono>
                        {lesson.isTest ? 'main_test.go' : 'main.go'}
                    </Tab>
                    <Tab selected={tab === 'input'} onClick={() => setTab('input')}>
                        Input
                        {hasInput && <span className="size-1.5 rounded-full bg-accent" aria-label="(set)" />}
                    </Tab>
                    <div className="ml-auto flex items-center gap-1">
                        <button
                            aria-pressed={vimOn}
                            onClick={() => {
                                saveFlag('vim', !vimOn);
                                setVimOn(!vimOn);
                                editorRef.current?.focus();
                            }}
                            title={vimOn ? 'Vim keys are on' : 'Use Vim keys in the editor'}
                            className={`mr-1 inline-flex h-[26px] items-center gap-1.5 rounded-full border px-2.5 text-xs ${
                                vimOn ? 'border-accent/30 bg-mark text-accent' : 'border-line text-muted hover:text-ink'
                            }`}
                        >
                            <span className={`size-1.5 rounded-full ${vimOn ? 'bg-accent' : 'bg-faint'}`} aria-hidden />
                            Vim
                        </button>
                        <button onClick={() => void tidy()} className="ghost-button">
                            Format
                        </button>
                        <button onClick={reset} disabled={!edited} className="ghost-button">
                            Reset
                        </button>
                        {busy ? (
                            <button
                                onClick={halt}
                                disabled={status.state === 'stopping'}
                                className="ml-1.5 inline-flex h-8 min-w-[84px] items-center justify-center gap-2 rounded-md bg-ink px-3 text-[13px] font-medium text-paper disabled:opacity-60"
                            >
                                <span className="size-2 rounded-[1.5px] bg-current" aria-hidden /> Stop
                            </button>
                        ) : (
                            <button
                                onClick={() => void start()}
                                className="ml-1.5 inline-flex h-8 min-w-[84px] items-center justify-center gap-2 rounded-md bg-accent px-3 text-[13px] font-medium text-accent-ink hover:brightness-110"
                            >
                                <svg width="10" height="12" viewBox="0 0 10 12" fill="currentColor" aria-hidden>
                                    <path d="M0 0l10 6-10 6z" />
                                </svg>
                                Run
                                <kbd className="font-sans text-xs opacity-70">⌘↵</kbd>
                            </button>
                        )}
                    </div>
                </div>
                <div className={`min-h-0 flex-1 bg-panel ${tab === 'code' ? '' : 'hidden'}`}>
                    <Editor
                        ref={editorRef}
                        initial={initial}
                        vim={vimOn}
                        onRun={() => void start()}
                        onAsk={onAsk}
                        onChange={(code) => {
                            saveCode(lesson.id, code, lesson.code);
                            setEdited(code !== lesson.code);
                        }}
                    />
                </div>
                {tab === 'input' && (
                    <div className="min-h-0 flex-1 overflow-y-auto bg-panel px-6 py-6">
                        <div className="flex max-w-xl flex-col gap-5">
                            <p className="text-muted">What the program receives when you run it.</p>
                            <Field
                                id="args"
                                label={lesson.isTest ? 'go test flags' : 'Arguments'}
                                hint="Separated by spaces"
                            >
                                <input
                                    id="args"
                                    value={input.args}
                                    onChange={(e) => setInput({ ...input, args: e.target.value })}
                                    className="field"
                                />
                            </Field>
                            <Field id="env" label="Environment variables" hint="NAME=value, separated by spaces">
                                <input
                                    id="env"
                                    value={input.env}
                                    onChange={(e) => setInput({ ...input, env: e.target.value })}
                                    className="field"
                                />
                            </Field>
                            <Field id="stdin" label="Standard input">
                                <textarea
                                    id="stdin"
                                    value={input.stdin}
                                    onChange={(e) => setInput({ ...input, stdin: e.target.value })}
                                    rows={4}
                                    className="field resize-y"
                                />
                            </Field>
                        </div>
                    </div>
                )}
            </div>
            <div className="flex h-full flex-col">
                <div className="flex h-10 shrink-0 items-center gap-2.5 px-4 text-[13px]">
                    <span className="font-medium">Output</span>
                    <StatusLine status={status} />
                    {chunks.length > 0 && !busy && (
                        <div className="ml-auto flex items-center gap-1">
                            {status.state === 'done' && status.code > 0 && (
                                <button
                                    onClick={onExplainError}
                                    className="h-8 rounded-md border border-line bg-panel px-2.5 text-[13px] text-ink hover:border-faint"
                                >
                                    Explain this error
                                </button>
                            )}
                            <button onClick={() => setChunks([])} className="ghost-button">
                                Clear
                            </button>
                        </div>
                    )}
                </div>
                <div className="min-h-0 flex-1">
                    <Output chunks={chunks} />
                </div>
            </div>
        </Split>
    );
}

function Tab({
    selected,
    onClick,
    mono,
    children,
}: {
    selected: boolean;
    onClick: () => void;
    mono?: boolean;
    children: React.ReactNode;
}) {
    return (
        <button
            role="tab"
            aria-selected={selected}
            onClick={onClick}
            className={`flex items-center gap-1.5 px-3 text-[13px] ${mono ? 'font-mono' : ''} ${
                selected ? 'text-ink shadow-[inset_0_-2px_0_var(--ink)]' : 'text-muted hover:text-ink'
            }`}
        >
            {children}
        </button>
    );
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
    return (
        <div className="flex flex-col gap-1.5">
            <label htmlFor={id} className="font-medium">
                {label}
                {hint && <span className="ml-2 font-normal text-muted">{hint}</span>}
            </label>
            {children}
        </div>
    );
}

function StatusLine({ status }: { status: Status }) {
    const dot = (color: string, pulse = false) => (
        <span className={`size-1.5 rounded-full ${color} ${pulse ? 'animate-pulse' : ''}`} aria-hidden />
    );

    switch (status.state) {
        case 'idle':
            return null;
        case 'building':
            return (
                <span className="inline-flex items-center gap-1.5 text-muted">{dot('bg-faint', true)}Compiling</span>
            );
        case 'running':
            return <span className="inline-flex items-center gap-1.5 text-muted">{dot('bg-accent', true)}Running</span>;
        case 'stopping':
            return <span className="inline-flex items-center gap-1.5 text-muted">{dot('bg-faint', true)}Stopping</span>;
        case 'done': {
            const time = status.millis < 1000 ? `${status.millis} ms` : `${(status.millis / 1000).toFixed(2)} s`;
            const label = status.code === 0 ? 'Exited' : status.code === -1 ? 'Killed' : `Exit status ${status.code}`;

            return (
                <span
                    className={`inline-flex items-center gap-1.5 ${status.code === 0 ? 'text-muted' : 'text-danger'}`}
                >
                    {dot(status.code === 0 ? 'bg-ok' : 'bg-danger')}
                    {label} · {time}
                </span>
            );
        }
    }
}

// Both halves keep their width on every lesson, so Previous and Next stay
// in one place however long the titles are.
function LessonNav({ lesson }: { lesson: Lesson }) {
    return (
        <nav aria-label="Lessons" className="flex h-8 shrink-0 rounded-lg border border-line bg-panel text-[13px]">
            <PagerLink to={lesson.previous} direction="previous" />
            <span className="w-px bg-line" aria-hidden />
            <PagerLink to={lesson.next} direction="next" />
        </nav>
    );
}

function PagerLink({ to, direction }: { to: Summary | null; direction: 'previous' | 'next' }) {
    const next = direction === 'next';
    const box = `group relative flex w-[6.5rem] items-center gap-1 px-2 ${next ? 'flex-row-reverse rounded-r-[7px] text-right' : 'rounded-l-[7px]'}`;
    const arrow = (
        <svg
            width="12"
            height="12"
            viewBox="0 0 12 12"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            className="shrink-0 text-faint"
            aria-hidden
        >
            <path d={next ? 'm4.5 2.5 3.5 3.5-3.5 3.5' : 'M7.5 2.5 4 6l3.5 3.5'} />
        </svg>
    );
    if (!to) {
        return (
            <span className={`${box} text-faint`}>
                {arrow}
                <span className="min-w-0 flex-1 truncate">{next ? 'The end' : 'The start'}</span>
            </span>
        );
    }

    return (
        <Link
            href={`/${to.id}`}
            aria-label={`${next ? 'Next' : 'Previous'}: ${to.title}`}
            className={`${box} text-body hover:bg-soft hover:text-ink focus-visible:bg-soft`}
        >
            {arrow}
            <span className="min-w-0 flex-1 truncate">{to.title}</span>
            <span
                role="tooltip"
                className={`pointer-events-none absolute top-[calc(100%+8px)] z-30 flex w-max max-w-64 translate-y-[-2px] flex-col gap-0.5 rounded-lg bg-ink px-3 py-2 text-left text-paper opacity-0 shadow-[0_8px_24px_rgba(0,0,0,0.18)] transition duration-150 group-hover:translate-y-0 group-hover:opacity-100 group-hover:delay-300 group-focus-visible:translate-y-0 group-focus-visible:opacity-100 ${
                    next ? 'right-0' : 'left-0'
                }`}
            >
                <span className="flex items-center justify-between gap-4 text-[11px] text-paper/55">
                    {next ? 'Next lesson' : 'Previous lesson'}
                    <kbd className="font-sans">{next ? '⌥→' : '⌥←'}</kbd>
                </span>
                <span className="font-medium">
                    <span className="text-paper/55 tabular-nums">{to.number}</span> {to.title}
                </span>
            </span>
        </Link>
    );
}
