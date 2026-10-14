import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { GlobalStyles } from 'baukasten-ui/core';
import 'baukasten-ui/dist/baukasten-base.css';
import './chat-view.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <GlobalStyles />
        <App />
    </StrictMode>,
);
