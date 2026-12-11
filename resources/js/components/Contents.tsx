import { Link } from '@inertiajs/react';
import { useEffect, useRef, useState } from 'react';

import type { Topic } from '../types';

interface Props {
    open: boolean;
    contents: Topic[];
    current: string;
    onClose: () => void;
}

export default function Contents({ open, contents, current, onClose }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [filter, setFilter] = useState('');

    useEffect(() => {
        if (open) {
            dialog.current?.showModal();
            dialog.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: 'center' });
        } else {
            dialog.current?.close();
            setFilter('');
        }
    }, [open]);

    const query = filter.trim().toLowerCase();
    const topics = contents
        .map((topic) => ({ ...topic, lessons: topic.lessons.filter((l) => l.title.toLowerCase().includes(query)) }))
        .filter((topic) => topic.lessons.length > 0);

    return (
        <dialog
            ref={dialog}
            onClose={onClose}
            onClick={(event) => event.target === dialog.current && onClose()}
            className="m-0 h-dvh max-h-none w-[min(25rem,100vw)] max-w-none bg-paper p-0 text-ink shadow-[0_0_0_1px_var(--line),0_24px_64px_rgba(0,0,0,0.16)] backdrop:bg-black/25"
        >
            <div className="flex h-full flex-col">
                <div className="flex flex-col gap-3.5 border-b border-line px-5 pt-[18px] pb-3.5">
                    <div className="flex items-center justify-between">
                        <h2 className="text-[15px] font-semibold">Contents</h2>
                        <button onClick={onClose} className="icon-button size-8" aria-label="Close contents">
                            <svg
                                width="14"
                                height="14"
                                viewBox="0 0 14 14"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.5"
                                aria-hidden
                            >
                                <path d="m3 3 8 8M11 3l-8 8" />
                            </svg>
                        </button>
                    </div>
                    <label className="flex h-[38px] items-center gap-2 rounded-lg border border-line px-3 text-faint focus-within:border-accent">
                        <svg
                            width="14"
                            height="14"
                            viewBox="0 0 14 14"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            aria-hidden
                        >
                            <circle cx="6" cy="6" r="4.25" />
                            <path d="m9.5 9.5 3 3" />
                        </svg>
                        <input
                            type="search"
                            value={filter}
                            onChange={(event) => setFilter(event.target.value)}
                            placeholder="Find a lesson"
                            aria-label="Find a lesson"
                            className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-faint"
                        />
                    </label>
                </div>
                <nav className="flex-1 overflow-y-auto px-3 pb-6">
                    {topics.length === 0 && <p className="px-2 py-6 text-muted">No lesson matches “{filter}”.</p>}
                    {topics.map((topic) => (
                        <section key={topic.name}>
                            <h3 className="flex justify-between px-2 pt-4 pb-1.5 text-xs">
                                <span className="font-medium text-ink">{topic.name}</span>
                                <span className="text-muted tabular-nums">{topic.lessons.length}</span>
                            </h3>
                            <ol>
                                {topic.lessons.map((lesson) => (
                                    <li key={lesson.id}>
                                        <Link
                                            href={`/${lesson.id}`}
                                            onClick={onClose}
                                            aria-current={lesson.id === current ? 'page' : undefined}
                                            className="grid h-9 grid-cols-[28px_1fr] items-center rounded-md px-2 hover:bg-soft aria-[current=page]:bg-mark aria-[current=page]:font-medium"
                                        >
                                            <span className="font-mono text-[11px] text-faint tabular-nums">
                                                {lesson.number}
                                            </span>
                                            <span className="truncate">{lesson.title}</span>
                                        </Link>
                                    </li>
                                ))}
                            </ol>
                        </section>
                    ))}
                </nav>
            </div>
        </dialog>
    );
}
