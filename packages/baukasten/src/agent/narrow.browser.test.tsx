import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { GlobalStyles } from '../styles';
import { InputRequired } from './components/InputRequired';
import { CommandArgs } from './components/PromptEditor';
import { ProtocolLog } from './components/ProtocolLog';
import type { ProtocolMessage } from './servers';
import { serverId, type InputRequest } from './types';

const WIDTH = 260;

/** A docked panel as narrow as one gets, with no way to hide what does not fit. */
function panel(children: ReactNode) {
    const { container } = render(
        <div style={{ width: WIDTH, height: 400, display: 'flex' }}>
            <GlobalStyles />
            {children}
        </div>,
    );
    return container.firstElementChild as HTMLElement;
}

/** What sticks out of `box` and is not inside something that scrolls or clips. */
function overflowing(box: HTMLElement): string[] {
    const { right } = box.getBoundingClientRect();
    const clipped = (element: Element) => {
        for (let at = element.parentElement; at && at !== box; at = at.parentElement) {
            if (getComputedStyle(at).overflowX !== 'visible') return true;
        }
        return false;
    };
    return [...box.querySelectorAll('*')]
        .filter((element) => element.getBoundingClientRect().right > right + 1)
        .filter((element) => !clipped(element))
        .map((element) => `${element.tagName} ${element.className} ${element.textContent}`);
}

describe('in a 260px panel', () => {
    it('the protocol log fits, filter bar included', () => {
        const messages: readonly ProtocolMessage[] = [
            {
                id: '1',
                direction: 'outgoing',
                method: 'resources/templates/list',
                serverId: serverId('remote#documentation'),
                durationMs: 1280,
            },
        ];
        const box = panel(<ProtocolLog messages={messages} filter="" />);

        expect(overflowing(box)).toEqual([]);
        expect(
            screen.getByRole('textbox', { name: 'Filter traffic' }).getBoundingClientRect().width,
        ).toBeGreaterThan(80);
    });

    it('a command with long arguments fits the line it is on', () => {
        const target = 'packages/baukasten/src/agent/components/uploader.ts';
        const box = panel(
            <div style={{ minWidth: 0 }}>
                <CommandArgs
                    node={{
                        type: 'command',
                        name: 'review',
                        label: 'review',
                        arguments: { target, depth: '3' },
                    }}
                    args={[{ name: 'target' }, { name: 'depth' }]}
                    onChange={() => undefined}
                />
            </div>,
        );

        expect(overflowing(box)).toEqual([]);
        expect(screen.getByDisplayValue(target).getBoundingClientRect().width).toBeGreaterThan(120);
    });
});

describe('the ways out of an input request', () => {
    const FORM: InputRequest = {
        key: 'f',
        kind: 'form',
        message: 'How many?',
        schema: { type: 'object', properties: { n: { type: 'string' } } },
    };
    const URL: InputRequest = { key: 'u', kind: 'url', message: 'Sign in', url: 'https://a.dev/' };

    const show = (requests: readonly InputRequest[]) =>
        render(
            <div style={{ width: 600 }}>
                <GlobalStyles />
                <InputRequired
                    requests={requests}
                    onCancel={() => undefined}
                    onOpenUrl={() => undefined}
                />
            </div>,
        );
    const top = (name: string) => screen.getByRole('button', { name }).getBoundingClientRect().top;

    it('are on one row for a form', () => {
        show([FORM]);
        expect(top('Cancel')).toBe(top('Submit'));
        expect(top('Cancel')).toBe(top('Decline'));
    });

    it('offer one Cancel for an address', () => {
        show([URL]);
        expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(1);
        expect(top('Cancel')).toBe(top('Open in browser'));
    });

    it('keep Cancel below several requests, as it covers them all', () => {
        show([FORM, { ...FORM, key: 'g', message: 'How big?' }]);
        const [first] = screen.getAllByRole('button', { name: 'Submit' });
        expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(1);
        expect(top('Cancel')).toBeGreaterThan(first.getBoundingClientRect().bottom);
    });
});
