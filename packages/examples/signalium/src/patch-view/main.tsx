import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { GlobalStyles } from 'baukasten-ui/core';
import 'baukasten-ui/dist/baukasten-base.css';
import '@xyflow/react/dist/style.css';
import './patch-view.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <GlobalStyles />
        <App />
    </StrictMode>,
);
