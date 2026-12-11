import { type ReactNode, useRef, useState } from 'react';

import { saveNumber, savedNumber } from '../lib/saved';

interface Props {
    direction: 'row' | 'column';
    name: string;
    initial: number;
    className?: string;
    children: [ReactNode, ReactNode];
}

// Two panes with a handle between them that resizes them. The first pane's
// share of the space is remembered under name.
export default function Split({ direction, name, initial, className = '', children }: Props) {
    const container = useRef<HTMLDivElement>(null);
    const [share, setShare] = useState(() => savedNumber(name, initial));
    const row = direction === 'row';

    function resize(event: React.PointerEvent<HTMLDivElement>) {
        if (!event.currentTarget.hasPointerCapture(event.pointerId) || !container.current) {
            return;
        }
        const box = container.current.getBoundingClientRect();
        const offset = row ? (event.clientX - box.left) / box.width : (event.clientY - box.top) / box.height;
        const next = Math.min(0.8, Math.max(0.2, offset));
        setShare(next);
        saveNumber(name, next);
    }

    return (
        <div ref={container} className={`flex min-h-0 min-w-0 ${row ? 'flex-row' : 'flex-col'} ${className}`}>
            <div className="min-h-0 min-w-0 overflow-hidden" style={{ flexBasis: `${share * 100}%` }}>
                {children[0]}
            </div>
            <div
                role="separator"
                aria-orientation={row ? 'vertical' : 'horizontal'}
                className={`group relative shrink-0 bg-line ${row ? 'w-px cursor-col-resize' : 'h-px cursor-row-resize'}`}
                onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
                onPointerMove={resize}
            >
                {/* A wide, invisible grip around a hairline that thickens a little on hover. */}
                <div
                    className={`absolute z-10 flex justify-center ${row ? '-inset-x-1 inset-y-0' : '-inset-y-1 inset-x-0 flex-col'}`}
                >
                    <div
                        className={`bg-transparent transition-colors delay-0 group-hover:bg-faint group-hover:delay-150 group-active:bg-muted ${
                            row ? 'h-full w-[3px]' : 'h-[3px] w-full'
                        }`}
                    />
                </div>
            </div>
            <div className="min-h-0 min-w-0 flex-1 overflow-hidden">{children[1]}</div>
        </div>
    );
}
