'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { Code, Heading, Paragraph, Table } from 'baukasten-ui/core';
import CodeBlock from './CodeBlock';

/** A titled part of a page. */
export function Section({ title, children }: { title: string; children: ReactNode }) {
    return (
        <section style={{ marginBottom: 'var(--bk-spacing-10)' }}>
            <Heading level={2} style={{ marginBottom: 'var(--bk-spacing-3)' }}>
                {title}
            </Heading>
            {children}
        </section>
    );
}

export function P({ children }: { children: ReactNode }) {
    return (
        <Paragraph
            style={{
                margin: '0 0 var(--bk-spacing-4) 0',
                lineHeight: 'var(--bk-line-height-relaxed)',
            }}
        >
            {children}
        </Paragraph>
    );
}

export function C({ children }: { children: ReactNode }) {
    return <Code>{children}</Code>;
}

const linkStyle = { color: 'var(--vscode-textLink-foreground)' } as const;

export function A({ href, children }: { href: string; children: ReactNode }) {
    if (!href.startsWith('/')) {
        return (
            <a href={href} target="_blank" rel="noopener noreferrer" style={linkStyle}>
                {children}
            </a>
        );
    }
    return (
        <Link href={href} style={linkStyle}>
            {children}
        </Link>
    );
}

/** A component's page in Storybook, which is deployed beside this site. */
export function StorybookLink({ id, children }: { id: string; children: ReactNode }) {
    const base = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
    return (
        <a
            href={`${base}/storybook/?path=/docs/${id}--docs`}
            style={{ ...linkStyle, fontSize: 'var(--bk-font-size-sm)' }}
        >
            {children}
        </a>
    );
}

export function Rows({ head, rows }: { head: readonly string[]; rows: readonly ReactNode[][] }) {
    return (
        <div style={{ overflowX: 'auto', marginBottom: 'var(--bk-spacing-4)' }}>
            <Table variant="default" size="sm" bordered>
                <Table.Head>
                    <Table.Row>
                        {head.map((cell) => (
                            <Table.HeaderCell key={cell}>{cell}</Table.HeaderCell>
                        ))}
                    </Table.Row>
                </Table.Head>
                <Table.Body>
                    {rows.map((row, at) => (
                        <Table.Row key={at}>
                            {row.map((cell, column) => (
                                <Table.Cell key={column}>{cell}</Table.Cell>
                            ))}
                        </Table.Row>
                    ))}
                </Table.Body>
            </Table>
        </div>
    );
}

/** A file to create: its name above its contents. */
export function File({ name, code }: { name: string; code: string }) {
    const language = name.split('.').pop() ?? 'text';
    return (
        <>
            <Code>{name}</Code>
            <CodeBlock code={code} language={language} />
        </>
    );
}
