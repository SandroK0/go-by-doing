export interface Summary {
    id: string;
    title: string;
    number: number;
}

export interface Topic {
    name: string;
    lessons: Summary[];
}

export interface Section {
    html: string;
    from: number;
    to: number;
}

export interface ConsolePassage {
    html: string;
    code: string;
}

export interface Input {
    args: string;
    env: string;
    stdin: string;
    hint: string;
}

export interface Lesson extends Summary {
    sections: Section[];
    console: ConsolePassage[];
    code: string;
    isTest: boolean;
    input: Input;
    previous: Summary | null;
    next: Summary | null;
}
