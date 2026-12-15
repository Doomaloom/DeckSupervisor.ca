import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ContextualHelp } from './ContextualHelp';

describe('contextual help', () => {
    it('uses the current route and closes on route change', async () => {
        const user = userEvent.setup();
        const view = render(<ContextualHelp path="/rosters" />);
        await user.click(screen.getByRole('button', { name: 'Help with this page' }));
        expect(screen.getByRole('dialog', { name: 'Rosters' })).toBeInTheDocument();
        view.rerender(<ContextualHelp path="/instructor/lesson-plans" />);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Help with this page' }));
        expect(screen.getByRole('dialog', { name: 'Lesson plans' })).toBeInTheDocument();
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Help with this page' })).toHaveFocus();
    });
    it('does not offer unrelated guidance for an unknown route', () => {
        render(<ContextualHelp path="/unknown" />);
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });
});
