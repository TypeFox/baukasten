'use client';

import { Markdown } from 'baukasten-ui/agent';

const text = `Two ways to fix it:

1. Parse \`PORT\` with **Number**.
2. Validate the whole config.

| Option | Effort |
| --- | --- |
| Parse | Small |
| Validate | Medium |`;

export default function Example() {
    return (
        <div style={{ width: '100%' }}>
            <Markdown text={text} />
        </div>
    );
}
