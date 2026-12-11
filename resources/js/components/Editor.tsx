import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { go } from '@codemirror/lang-go';
import { bracketMatching, HighlightStyle, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { type Diagnostic, setDiagnostics } from '@codemirror/lint';
import { type EditorSelection, EditorState, Prec, StateEffect, StateField } from '@codemirror/state';
import {
    Decoration,
    type DecorationSet,
    drawSelection,
    EditorView,
    highlightActiveLine,
    highlightActiveLineGutter,
    keymap,
    lineNumbers,
    ViewPlugin,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { searchKeymap } from '@codemirror/search';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

export interface EditorHandle {
    value(): string;
    replace(code: string): void;
    // Puts code from Claude in: a whole program replaces the file, anything
    // else replaces the selection. Undo takes it back out.
    put(code: string): void;
    highlight(from: number, to: number, reveal: boolean): void;
    showErrors(errors: { line: number; column: number; message: string }[]): void;
}

interface Props {
    initial: string;
    onAsk: (from: number, to: number) => void;
    onChange: (code: string) => void;
    onRun: () => void;
}

// The lines a selection covers, ignoring a final line it only touches.
function selectedLines(state: EditorState, selection: EditorSelection = state.selection) {
    const range = selection.main;
    if (range.empty) {
        return null;
    }
    const from = state.doc.lineAt(range.from).number;
    let to = state.doc.lineAt(range.to).number;
    if (to > from && state.doc.line(to).from === range.to) {
        to--;
    }

    return { from, to };
}

function lineLabel({ from, to }: { from: number; to: number }) {
    return from === to ? `L${from}` : `L${from}–${to}`;
}

const setHighlight = StateEffect.define<{ from: number; to: number; reveal: boolean }>();

const highlightedLines = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(lines, transaction) {
        if (transaction.docChanged) {
            return Decoration.none;
        }
        for (const effect of transaction.effects) {
            if (effect.is(setHighlight)) {
                const { from, to } = effect.value;
                const doc = transaction.state.doc;
                if (from < 1 || to > doc.lines) {
                    return Decoration.none;
                }
                const line = Decoration.line({ class: 'cm-lesson-line' });
                const marks = [];
                for (let n = from; n <= to; n++) {
                    marks.push(line.range(doc.line(n).from));
                }

                return Decoration.set(marks);
            }
        }

        return lines;
    },
    provide: (field) => EditorView.decorations.from(field),
});

const colors = HighlightStyle.define([
    {
        tag: [tags.keyword, tags.controlKeyword, tags.definitionKeyword, tags.moduleKeyword],
        color: 'var(--code-keyword)',
    },
    { tag: [tags.string, tags.special(tags.string), tags.character], color: 'var(--code-string)' },
    { tag: [tags.number, tags.bool, tags.null, tags.atom], color: 'var(--code-number)' },
    { tag: [tags.comment, tags.lineComment, tags.blockComment], color: 'var(--muted)' },
    { tag: [tags.typeName, tags.standard(tags.typeName)], color: 'var(--code-type)' },
    { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--code-function)' },
    { tag: [tags.definition(tags.variableName)], color: 'var(--ink)' },
]);

const theme = EditorView.theme({
    '&': { height: '100%', backgroundColor: 'var(--panel)', color: 'var(--ink)', fontSize: '13.5px' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.7' },
    '.cm-content': { padding: '16px 0', caretColor: 'var(--ink)' },
    '.cm-gutters': { backgroundColor: 'var(--panel)', color: 'var(--faint)', border: 'none', paddingLeft: '12px' },
    '.cm-lineNumbers .cm-gutterElement': { paddingRight: '16px' },
    '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'transparent' },
    '&.cm-focused .cm-activeLine': { backgroundColor: 'var(--active-line)' },
    '.cm-cursor': { borderLeftColor: 'var(--ink)' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
        backgroundColor: 'var(--selection) !important',
    },
    // Line backgrounds sit above the selection layer, so they must be see-through.
    '.cm-lesson-line': { backgroundColor: 'var(--mark-line)' },
    '.cm-matchingBracket': { backgroundColor: 'var(--selection)', outline: 'none' },
    '.cm-tooltip': { backgroundColor: 'var(--panel)', border: '1px solid var(--line)', color: 'var(--ink)' },
    '.ask-selection': {
        position: 'absolute',
        left: '16px',
        bottom: '16px',
        zIndex: '10',
        display: 'inline-flex',
        alignItems: 'center',
        gap: '8px',
        height: '32px',
        padding: '0 10px',
        border: '0',
        borderRadius: '8px',
        background: 'var(--ink)',
        color: 'var(--paper)',
        font: '500 13px var(--font-sans)',
        boxShadow: '0 6px 20px rgba(0,0,0,.18)',
        cursor: 'pointer',
    },
    '.ask-selection[hidden]': { display: 'none' },
    '.ask-selection span': { opacity: '0.6', fontSize: '12px', fontWeight: '400' },
    '.cm-diagnostic-error': { borderLeftColor: 'var(--danger)' },
    '.cm-panels': { backgroundColor: 'var(--paper)', color: 'var(--ink)' },
});

// A Go editor. Mod-Enter runs the program.
const Editor = forwardRef<EditorHandle, Props>(function Editor({ initial, onChange, onRun, onAsk }, handle) {
    const host = useRef<HTMLDivElement>(null);
    const view = useRef<EditorView | null>(null);
    const callbacks = useRef({ onChange, onRun, onAsk });
    callbacks.current = { onChange, onRun, onAsk };

    useEffect(() => {
        function ask(state: EditorState) {
            const lines = selectedLines(state);
            if (lines) {
                callbacks.current.onAsk(lines.from, lines.to);
            }

            return Boolean(lines);
        }

        // A button in the editor's corner that asks Claude about the selected
        // lines. It waits until the learner lets go, so selecting stays smooth.
        const offerAsk = StateEffect.define<null>();
        const askLines = StateField.define<{ from: number; to: number } | null>({
            create: () => null,
            update(current, transaction) {
                if (transaction.effects.some((effect) => effect.is(offerAsk))) {
                    return selectedLines(transaction.state);
                }

                return transaction.selection || transaction.docChanged ? null : current;
            },
        });
        const askButton = ViewPlugin.define((view) => {
            const button = document.createElement('button');
            button.className = 'ask-selection';
            button.hidden = true;
            button.onmousedown = (event) => event.preventDefault();
            button.onclick = () => ask(view.state);
            view.dom.appendChild(button);

            const offer = () => {
                if (!view.state.selection.main.empty && !view.state.field(askLines)) {
                    view.dispatch({ effects: offerAsk.of(null) });
                }
            };
            // A drag can end outside the editor.
            const release = () => requestAnimationFrame(offer);
            document.addEventListener('pointerup', release);
            view.dom.addEventListener('keyup', release);

            return {
                update(update) {
                    const lines = update.state.field(askLines);
                    if (lines === update.startState.field(askLines)) {
                        return;
                    }
                    button.hidden = !lines;
                    if (lines) {
                        button.innerHTML = `Ask about ${lineLabel(lines)}<span>⌘I</span>`;
                    }
                },
                destroy() {
                    button.remove();
                    document.removeEventListener('pointerup', release);
                    view.dom.removeEventListener('keyup', release);
                },
            };
        });

        const editor = new EditorView({
            parent: host.current!,
            state: EditorState.create({
                doc: initial,
                extensions: [
                    Prec.highest(
                        keymap.of([
                            { key: 'Mod-Enter', run: () => (callbacks.current.onRun(), true) },
                            { key: 'Mod-i', run: (view) => ask(view.state) },
                        ]),
                    ),
                    askLines,
                    askButton,
                    lineNumbers(),
                    highlightActiveLine(),
                    highlightActiveLineGutter(),
                    history(),
                    drawSelection(),
                    indentOnInput(),
                    bracketMatching(),
                    closeBrackets(),
                    autocompletion(),
                    keymap.of([
                        ...closeBracketsKeymap,
                        ...defaultKeymap,
                        ...searchKeymap,
                        ...historyKeymap,
                        ...completionKeymap,
                        indentWithTab,
                    ]),
                    indentUnit.of('\t'),
                    EditorState.tabSize.of(4),
                    go(),
                    syntaxHighlighting(colors),
                    highlightedLines,
                    theme,
                    EditorView.updateListener.of((update) => {
                        if (update.docChanged) {
                            callbacks.current.onChange(update.state.doc.toString());
                        }
                    }),
                ],
            }),
        });
        view.current = editor;

        return () => editor.destroy();
        // The editor is made once; the page gives each lesson its own.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useImperativeHandle(handle, () => ({
        value: () => view.current!.state.doc.toString(),
        replace(code) {
            const editor = view.current!;
            editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: code } });
        },
        put(code) {
            const editor = view.current!;
            const whole = /^\s*package\s/.test(code);
            const { from, to } = whole ? { from: 0, to: editor.state.doc.length } : editor.state.selection.main;
            editor.dispatch({
                changes: { from, to, insert: code },
                selection: { anchor: from + code.length },
                userEvent: 'input.paste',
            });
            const doc = editor.state.doc;
            const first = doc.lineAt(from).number;
            const last = doc.lineAt(from + code.length).number;
            editor.dispatch({
                // A new program needs no marking; a snippet is easy to lose.
                effects: [
                    ...(whole ? [] : [setHighlight.of({ from: first, to: last, reveal: true })]),
                    EditorView.scrollIntoView(doc.line(first).from, { y: 'start', yMargin: 24 }),
                ],
            });
            editor.focus();
        },
        highlight(from, to, reveal) {
            const editor = view.current!;
            const effects: StateEffect<unknown>[] = [setHighlight.of({ from, to, reveal })];
            if (reveal && from >= 1 && to <= editor.state.doc.lines) {
                effects.push(EditorView.scrollIntoView(editor.state.doc.line(from).from, { y: 'center' }));
            }
            editor.dispatch({ effects });
        },
        showErrors(errors) {
            const editor = view.current!;
            const doc = editor.state.doc;
            const diagnostics: Diagnostic[] = errors
                .filter((error) => error.line >= 1 && error.line <= doc.lines)
                .map((error) => {
                    const line = doc.line(error.line);
                    const from = Math.min(line.from + Math.max(error.column - 1, 0), line.to);

                    return { from, to: line.to, severity: 'error', message: error.message };
                });
            editor.dispatch(setDiagnostics(editor.state, diagnostics));
        },
    }));

    return <div ref={host} className="h-full" />;
});

export default Editor;
