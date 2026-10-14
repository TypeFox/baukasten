import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { InputRequest } from '../../types';
import { InputRequired } from './InputRequired';

describe('requests that share a key', () => {
    // Keys are the caller's — ACP's, for instance, are chosen by the client —
    // so two questions can arrive under one.
    const requests: InputRequest[] = [
        { key: 'x', kind: 'url', message: 'Sign in to GitHub', url: 'https://github.com/login' },
        { key: 'x', kind: 'url', message: 'Sign in to GitLab', url: 'https://gitlab.com/login' },
    ];

    it('are answered one at a time, each in its own right', () => {
        const onComplete = vi.fn();
        render(<InputRequired requests={requests} onOpenUrl={() => {}} onComplete={onComplete} />);

        const [first] = screen.getAllByRole('button', { name: 'Cancel' });
        fireEvent.click(first);

        // Answering the first used to mark both answered; the second must still ask.
        expect(onComplete).not.toHaveBeenCalled();
        expect(screen.getByText('Sign in to GitLab')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /Open in browser/ }));

        expect(onComplete).toHaveBeenCalledWith([
            { key: 'x', action: 'cancel' },
            { key: 'x', action: 'accept' },
        ]);
    });
});
