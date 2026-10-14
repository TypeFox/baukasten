import { useEffect, useState } from 'react';

/**
 * A number that changes whenever the VS Code theme does.
 *
 * VS Code marks the theme on `<body>` (`vscode-light`, `vscode-dark`, …) and
 * swaps the CSS variables with it. CSS follows on its own; anything drawn by
 * script — a canvas — has to be redrawn, and depends on this to know when.
 */
export function useThemeVersion(): number {
    const [version, setVersion] = useState(0);

    useEffect(() => {
        const observer = new MutationObserver(() => setVersion((current) => current + 1));
        observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        return () => observer.disconnect();
    }, []);

    return version;
}
