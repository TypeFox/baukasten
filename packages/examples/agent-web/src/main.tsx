import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { GlobalStyles } from 'baukasten-ui/core';
import { VSCodeThemeWrapper } from 'baukasten-ui-web-wrapper';
import 'baukasten-ui/dist/baukasten-base.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <VSCodeThemeWrapper showThemeSelector={false}>
            <GlobalStyles />
            <App />
        </VSCodeThemeWrapper>
    </StrictMode>,
);
