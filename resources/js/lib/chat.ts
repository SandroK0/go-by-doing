import { useCallback, useEffect, useRef, useState } from 'react';

import { ask } from './server';

export interface Message {
    role: 'you' | 'claude';
    text: string;
    // Lines of main.go the question was about.
    lines?: { from: number; to: number };
    failed?: boolean;
}

export interface Share {
    lesson: boolean;
    code: boolean;
    output: boolean;
}

interface Saved {
    session: string;
    messages: Message[];
}

// What a question can draw on besides its words, read when it's sent.
export interface Context {
    code: () => string;
    output: () => string;
}

const key = (lesson: string) => `go-by-doing:chat:${lesson}`;

function load(lesson: string): Saved {
    try {
        return (JSON.parse(localStorage.getItem(key(lesson)) ?? '') as Saved) ?? { session: '', messages: [] };
    } catch {
        return { session: '', messages: [] };
    }
}

// A conversation with Claude about one lesson, kept in this browser.
export function useChat(lesson: string, context: Context) {
    const [saved, setSaved] = useState<Saved>(() => load(lesson));
    const [share, setShare] = useState<Share>({ lesson: true, code: true, output: true });
    const [answering, setAnswering] = useState(false);
    const controller = useRef<AbortController | null>(null);

    useEffect(() => {
        if (!answering) {
            localStorage.setItem(key(lesson), JSON.stringify(saved));
        }
    }, [answering, lesson, saved]);

    // Leaving the lesson stops an answer in progress.
    useEffect(() => () => controller.current?.abort(), []);

    const send = useCallback(
        async (text: string, lines?: { from: number; to: number }, include: Partial<Share> = {}) => {
            const message = text.trim();
            if (!message || controller.current) {
                return;
            }
            const abort = new AbortController();
            controller.current = abort;
            setAnswering(true);

            const shared = { ...share, ...include };
            let session = saved.session;
            setSaved((s) => ({
                ...s,
                messages: [...s.messages, { role: 'you', text: message, lines }, { role: 'claude', text: '' }],
            }));
            // A new chat may have replaced the conversation meanwhile.
            const update = (change: (last: Message) => Message) =>
                setSaved((s) => {
                    const last = s.messages.at(-1);

                    return last?.role === 'claude' ? { ...s, messages: [...s.messages.slice(0, -1), change(last)] } : s;
                });

            try {
                await ask(
                    {
                        session,
                        lesson,
                        message,
                        code: shared.code ? context.code() : '',
                        output: shared.output ? context.output() : '',
                        selectionFrom: lines?.from ?? 0,
                        selectionTo: lines?.to ?? 0,
                        shareLesson: shared.lesson,
                    },
                    abort.signal,
                    (event) => {
                        if (event.type === 'session' && event.text) {
                            session = event.text;
                            setSaved((s) => ({ ...s, session }));
                        } else if (event.type === 'text') {
                            update((last) => ({ ...last, text: last.text + (event.text ?? '') }));
                        } else if (event.type === 'error') {
                            update((last) => ({ ...last, text: last.text || (event.text ?? ''), failed: !last.text }));
                        }
                    },
                );
            } catch (error) {
                if (!abort.signal.aborted) {
                    update((last) => ({
                        ...last,
                        text: `Couldn't reach the server: ${(error as Error).message}`,
                        failed: true,
                    }));
                }
            } finally {
                if (abort.signal.aborted) {
                    update((last) => (last.text ? last : { ...last, text: 'Stopped.', failed: true }));
                }
                controller.current = null;
                setAnswering(false);
            }
        },
        [context, lesson, saved.session, share],
    );

    return {
        messages: saved.messages,
        share,
        answering,
        send,
        setShare,
        stop: () => controller.current?.abort(),
        restart: () => {
            controller.current?.abort();
            setSaved({ session: '', messages: [] });
        },
    };
}

export type Chat = ReturnType<typeof useChat>;
