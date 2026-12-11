import { isValidElement, type ReactNode, useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';

import type { Chat as ChatState, Share } from '../lib/chat';

interface Lines {
    from: number;
    to: number;
}

interface Props {
    chat: ChatState;
    fileName: string;
    // Lines selected in the editor, which the next question is about.
    attached: Lines | null;
    onDetach: () => void;
    onShowLines: (from: number, to: number) => void;
    onPutCode: (code: string) => void;
}

const starters = [
    'Explain this example line by line',
    'Why does the output look like this?',
    'Give me a small exercise on this',
];

const chips: { key: keyof Share; label: (file: string) => string }[] = [
    { key: 'lesson', label: () => 'Lesson' },
    { key: 'code', label: (file) => file },
    { key: 'output', label: () => 'Output' },
];

function lineLabel({ from, to }: { from: number; to: number }) {
    return from === to ? `L${from}` : `L${from}–${to}`;
}

export default function Chat({ chat, fileName, attached, onDetach, onShowLines, onPutCode }: Props) {
    const [draft, setDraft] = useState('');
    const log = useRef<HTMLDivElement>(null);
    const following = useRef(true);
    const box = useRef<HTMLTextAreaElement>(null);

    useEffect(() => {
        if (following.current && log.current) {
            log.current.scrollTop = log.current.scrollHeight;
        }
    }, [chat.messages]);

    useEffect(() => box.current?.focus(), [attached]);

    function submit(text = draft) {
        if (!text.trim() || chat.answering) {
            return;
        }
        following.current = true;
        void chat.send(text, attached ?? undefined);
        setDraft('');
        onDetach();
    }

    const empty = chat.messages.length === 0;

    return (
        <div className="flex h-full flex-col">
            <div
                ref={log}
                onScroll={(event) => {
                    const el = event.currentTarget;
                    following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
                }}
                className={`min-h-0 flex-1 overflow-y-auto ${empty ? 'flex flex-col justify-end' : ''}`}
            >
                <div
                    className="mx-auto flex w-full max-w-[35rem] flex-col gap-[22px] px-6 pt-6 pb-5 sm:px-11"
                    aria-live="polite"
                >
                    {empty ? (
                        <div className="flex flex-col gap-3.5">
                            <h2 className="text-xl font-semibold tracking-[-0.015em]">Stuck on something?</h2>
                            <p className="text-[15px] leading-[1.65] text-body">
                                Ask about the lesson, your edits or an error. Select code in the editor to ask about
                                just those lines.
                            </p>
                            <div className="mt-1.5 flex flex-col gap-1.5">
                                {starters.map((question) => (
                                    <button
                                        key={question}
                                        onClick={() => submit(question)}
                                        className="flex min-h-11 items-center justify-between gap-3 rounded-[10px] border border-line bg-panel px-3.5 text-left hover:border-faint"
                                    >
                                        {question}
                                        <svg
                                            width="14"
                                            height="14"
                                            viewBox="0 0 14 14"
                                            fill="none"
                                            stroke="currentColor"
                                            strokeWidth="1.5"
                                            className="shrink-0 text-faint"
                                            aria-hidden
                                        >
                                            <path d="M3 7h8M7.5 3.5 11 7l-3.5 3.5" />
                                        </svg>
                                    </button>
                                ))}
                            </div>
                        </div>
                    ) : (
                        chat.messages.map((message, i) =>
                            message.role === 'you' ? (
                                <div key={i} className="flex max-w-[82%] flex-col items-end gap-1.5 self-end">
                                    {message.lines && (
                                        <button
                                            onClick={() => onShowLines(message.lines!.from, message.lines!.to)}
                                            className="inline-flex items-center gap-1.5 font-mono text-xs text-muted hover:text-ink"
                                        >
                                            <svg
                                                width="12"
                                                height="12"
                                                viewBox="0 0 12 12"
                                                fill="none"
                                                stroke="currentColor"
                                                strokeWidth="1.4"
                                                aria-hidden
                                            >
                                                <path d="M4 3.5 1.5 6 4 8.5M8 3.5 10.5 6 8 8.5" />
                                            </svg>
                                            {fileName} · {lineLabel(message.lines)}
                                        </button>
                                    )}
                                    <div className="rounded-[14px] bg-soft px-3.5 py-2.5 text-[15px] leading-[1.6] whitespace-pre-wrap text-ink">
                                        {message.text}
                                    </div>
                                </div>
                            ) : (
                                <div key={i} className={`answer ${message.failed ? 'text-danger' : ''}`}>
                                    <Markdown
                                        components={{
                                            pre: ({ children }) => (
                                                <CodeBlock
                                                    fileName={fileName}
                                                    // A block still being written isn't ready to use.
                                                    ready={!(chat.answering && i === chat.messages.length - 1)}
                                                    onPut={onPutCode}
                                                >
                                                    {children}
                                                </CodeBlock>
                                            ),
                                        }}
                                    >
                                        {message.text}
                                    </Markdown>
                                    {chat.answering && i === chat.messages.length - 1 && (
                                        <span className="caret" aria-hidden />
                                    )}
                                </div>
                            ),
                        )
                    )}
                </div>
            </div>

            <div className="shrink-0 px-6 pb-5">
                <div className="mx-auto max-w-[35rem] rounded-xl border border-line bg-panel shadow-[0_1px_2px_rgba(0,0,0,0.04)] focus-within:border-faint">
                    {attached && (
                        <div className="flex items-center gap-1 px-3.5 pt-2.5">
                            <button
                                onClick={() => onShowLines(attached.from, attached.to)}
                                className="inline-flex h-6 items-center gap-1.5 rounded-md bg-soft pr-1 pl-2 font-mono text-xs text-ink"
                            >
                                {fileName} · {lineLabel(attached)}
                            </button>
                            <button
                                onClick={onDetach}
                                aria-label="Don't ask about these lines"
                                className="grid size-6 place-items-center rounded-md text-muted hover:bg-soft hover:text-ink"
                            >
                                <svg
                                    width="10"
                                    height="10"
                                    viewBox="0 0 10 10"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.5"
                                    aria-hidden
                                >
                                    <path d="m2 2 6 6M8 2 2 8" />
                                </svg>
                            </button>
                        </div>
                    )}
                    <label htmlFor="ask" className="sr-only">
                        Ask Claude
                    </label>
                    <textarea
                        id="ask"
                        ref={box}
                        rows={2}
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
                                event.preventDefault();
                                submit();
                            }
                        }}
                        placeholder={
                            attached ? `Ask about ${lineLabel(attached)}` : 'Ask about this lesson or your code'
                        }
                        className="block w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-[15px] leading-normal text-ink outline-none placeholder:text-faint"
                    />
                    <div className="flex items-center gap-1.5 py-1.5 pr-2 pl-2.5">
                        <span className="text-xs text-muted">Sees</span>
                        {chips.map(({ key, label }) => {
                            const on = chat.share[key];

                            return (
                                <button
                                    key={key}
                                    aria-pressed={on}
                                    onClick={() => chat.setShare({ ...chat.share, [key]: !on })}
                                    className={`h-[26px] rounded-full border px-2.5 text-xs ${
                                        on
                                            ? 'border-accent/30 bg-mark text-accent'
                                            : 'border-line text-muted hover:text-ink'
                                    }`}
                                >
                                    {label(fileName)}
                                </button>
                            );
                        })}
                        {chat.answering ? (
                            <button
                                onClick={chat.stop}
                                aria-label="Stop answering"
                                className="ml-auto grid size-8 place-items-center rounded-lg bg-ink text-paper"
                            >
                                <span className="size-[9px] rounded-[1.5px] bg-current" />
                            </button>
                        ) : (
                            <button
                                onClick={() => submit()}
                                disabled={!draft.trim()}
                                aria-label="Send"
                                className="ml-auto grid size-8 place-items-center rounded-lg bg-ink text-paper disabled:bg-soft disabled:text-faint"
                            >
                                <svg
                                    width="14"
                                    height="14"
                                    viewBox="0 0 14 14"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.6"
                                    aria-hidden
                                >
                                    <path d="M7 12V2.5M3 6.5 7 2.5l4 4" />
                                </svg>
                            </button>
                        )}
                    </div>
                </div>
                <p className="mx-auto mt-2 max-w-[35rem] text-center text-xs text-muted">
                    Answered by Claude Code on this Mac. It reads what you share; code goes in the editor only when you
                    put it there.
                </p>
            </div>
        </div>
    );
}

function text(node: ReactNode): string {
    if (typeof node === 'string' || typeof node === 'number') {
        return String(node);
    }
    if (Array.isArray(node)) {
        return node.map(text).join('');
    }

    return isValidElement<{ children?: ReactNode }>(node) ? text(node.props.children) : '';
}

function codeOf(children: ReactNode): { code: string; language: string } {
    if (!isValidElement<{ children?: ReactNode; className?: string }>(children)) {
        return { code: '', language: '' };
    }

    return {
        code: text(children.props.children).replace(/\n$/, ''),
        language: /language-(\w+)/.exec(children.props.className ?? '')?.[1] ?? '',
    };
}

function CodeBlock({
    children,
    fileName,
    ready,
    onPut,
}: {
    children: ReactNode;
    fileName: string;
    ready: boolean;
    onPut: (code: string) => void;
}) {
    const [put, setPut] = useState(false);
    const { code, language } = codeOf(children);
    const go = language === 'go' || (language === '' && /\bfunc\b|:=/.test(code));
    const whole = /^\s*package\s/.test(code);

    if (!go) {
        return <pre>{children}</pre>;
    }

    return (
        <div className="overflow-hidden rounded-lg border border-line bg-sunk">
            <div className="flex h-8 items-center justify-between border-b border-line pr-1 pl-3 text-xs text-muted">
                <span className="font-mono">{whole ? fileName : 'go'}</span>
                {ready && (
                    <button
                        onClick={() => {
                            onPut(code);
                            setPut(true);
                            setTimeout(() => setPut(false), 1600);
                        }}
                        title={
                            whole
                                ? `Replace ${fileName} with this program (⌘Z undoes it)`
                                : 'Insert at the cursor (⌘Z undoes it)'
                        }
                        className="inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-ink hover:bg-soft"
                    >
                        {put ? (
                            <>
                                <svg
                                    width="12"
                                    height="12"
                                    viewBox="0 0 12 12"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.6"
                                    className="text-ok"
                                    aria-hidden
                                >
                                    <path d="m2.5 6.5 2.5 2.5 4.5-5" />
                                </svg>
                                In the editor
                            </>
                        ) : (
                            <>
                                <svg
                                    width="12"
                                    height="12"
                                    viewBox="0 0 12 12"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.4"
                                    aria-hidden
                                >
                                    <path d="M6 1.5v6.5M3.5 5.5 6 8l2.5-2.5M2 10.5h8" />
                                </svg>
                                {whole ? 'Put in editor' : 'Insert in editor'}
                            </>
                        )}
                    </button>
                )}
            </div>
            <pre className="!rounded-none !border-0">{children}</pre>
        </div>
    );
}
