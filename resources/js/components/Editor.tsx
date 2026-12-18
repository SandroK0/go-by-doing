import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { go } from '@codemirror/lang-go';
import { bracketMatching, HighlightStyle, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { type Diagnostic, setDiagnostics } from '@codemirror/lint';
import { Compartment, type EditorSelection, EditorState, Prec, StateEffect, StateField } from '@codemirror/state';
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
import { vim } from '@replit/codemirror-vim';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { searchKeymap } from '@codemirror/search';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

export interface EditorHandle {
    value(): string;
    replace(code: string): void;
    // Puts code from Claude in: a whole program replaces the file, anything
    // else replaces the selection. Undo takes it back out.
    put(code: string): void;
    focus(): void;
    highlight(from: number, to: number, reveal: boolean): void;
    showErrors(errors: { line: number; column: number; message: string }[]): void;
}

interface Props {
    initial: string;
    vim: boolean;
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
    '&:has(.cm-vim-panel) .ask-selection': { bottom: '44px' },
    '.cm-vim-panel': { padding: '4px 16px', fontFamily: 'var(--font-mono)', fontSize: '12px', color: 'var(--muted)' },
    '.cm-vim-panel input': { color: 'var(--ink)', fontFamily: 'var(--font-mono)' },
    '.cm-fat-cursor': { background: 'var(--ink) !important', color: 'var(--panel) !important' },
    '&:not(.cm-focused) .cm-fat-cursor': { background: 'none !important', outline: '1px solid var(--ink)' },
    '.ask-selection span': { opacity: '0.6', fontSize: '12px', fontWeight: '400' },
    '.cm-diagnostic-error': { borderLeftColor: 'var(--danger)' },
    '.cm-panels': { backgroundColor: 'var(--panel)', color: 'var(--ink)' },
    '.cm-panels-bottom': { borderTop: '1px solid var(--line)' },
});

// Vim must come before every other keymap, so it reads keys first...
const keys = new Compartment();
const vimMode = (on: boolean) => (on ? vim({ status: true }) : []);

// A Go editor. Mod-Enter runs the program.
const Editor = forwardRef<EditorHandle, Props>(function Editor(
    { initial, vim: vimOn, onChange, onRun, onAsk },
    handle,
) {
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

        // The button sits in a fixed corner, so keeping it in step with the selection costs nothing...
        const askButton = ViewPlugin.define((view) => {
            const button = document.createElement('button');
            button.className = 'ask-selection';
            button.hidden = true;
            button.onmousedown = (event) => event.preventDefault();
            button.onclick = () => ask(view.state);
            view.dom.appendChild(button);
            let shown = '';

            return {
                update(update) {
                    if (!update.selectionSet && !update.docChanged) {
                        return;
                    }
                    const lines = selectedLines(update.state);
                    const label = lines ? lineLabel(lines) : '';
                    if (label === shown) {
                        return;
                    }
                    shown = label;
                    button.hidden = !lines;
                    if (lines) {
                        button.innerHTML = `Ask about ${label}<span>⌘I</span>`;
                    }
                },
                destroy: () => button.remove(),
            };
        });

        const editor = new EditorView({
            parent: host.current!,
            state: EditorState.create({
                doc: initial,
                extensions: [
                    keys.of(vimMode(vimOn)),
                    Prec.highest(
                        keymap.of([
                            { key: 'Mod-Enter', run: () => (callbacks.current.onRun(), true) },
                            { key: 'Mod-i', run: (view) => ask(view.state) },
                        ]),
                    ),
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

    useEffect(() => {
        view.current?.dispatch({ effects: keys.reconfigure(vimMode(vimOn)) });
    }, [vimOn]);

    useImperativeHandle(handle, () => ({
        value: () => view.current!.state.doc.toString(),
        replace(code) {
            const editor = view.current!;
            editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: code } });
        },
        focus: () => view.current?.focus(),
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
