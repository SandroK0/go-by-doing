import { useEffect, useRef } from 'react';

export interface Chunk {
    kind: 'stdout' | 'stderr' | 'build' | 'note';
    text: string;
}

const colors: Record<Chunk['kind'], string> = {
    stdout: 'text-ink',
    stderr: 'text-danger',
    build: 'text-danger',
    note: 'text-muted',
};

// The program's output, which follows new text while you're at the bottom.
export default function Output({ chunks }: { chunks: Chunk[] }) {
    const box = useRef<HTMLPreElement>(null);
    const following = useRef(true);

    useEffect(() => {
        if (following.current && box.current) {
            box.current.scrollTop = box.current.scrollHeight;
        }
    }, [chunks]);

    return (
        <pre
            ref={box}
            onScroll={(event) => {
                const el = event.currentTarget;
                following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
            }}
            className="h-full overflow-auto px-4 pt-1 pb-4 font-mono text-[13px] leading-[1.7] whitespace-pre-wrap"
            aria-live="polite"
        >
            {chunks.length === 0 ? (
                <span className="text-faint">Press Run to see what the program prints.</span>
            ) : (
                chunks.map((chunk, i) => (
                    <span key={i} className={colors[chunk.kind]}>
                        {chunk.text}
                    </span>
                ))
            )}
        </pre>
    );
}
