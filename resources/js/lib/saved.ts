// What the learner changed, kept in this browser.

const key = {
    code: (lesson: string) => `go-by-doing:code:${lesson}`,
};

export function savedCode(lesson: string): string | null {
    return localStorage.getItem(key.code(lesson));
}

export function saveCode(lesson: string, code: string, original: string): void {
    if (code === original) {
        localStorage.removeItem(key.code(lesson));
    } else {
        localStorage.setItem(key.code(lesson), code);
    }
}

export function savedNumber(name: string, fallback: number): number {
    const value = Number(localStorage.getItem(`go-by-doing:${name}`));

    return value > 0 ? value : fallback;
}

export function saveNumber(name: string, value: number): void {
    localStorage.setItem(`go-by-doing:${name}`, String(value));
}

export function savedFlag(name: string): boolean {
    return localStorage.getItem(`go-by-doing:${name}`) === 'on';
}

export function saveFlag(name: string, on: boolean): void {
    localStorage.setItem(`go-by-doing:${name}`, on ? 'on' : 'off');
}
