/**
 * What this example's widgets may import: one list for the hub, which tells
 * the agent, and for `build-widget-libraries.mjs`, which bundles each into
 * `.widget-libraries/` for the runtime server to serve.
 *
 * `imports` names the other libraries a library's own code imports, so a
 * renderer that imports this one gets those too, as the same modules: one
 * React for everything in a frame. `build` is for the bundler alone.
 */

/** A frame inherits no stylesheet, so a library that needs one brings it, as a `<style>` it adds on import. */
export const WIDGET_LIBRARIES = [
    { specifier: 'react', description: 'React 19.' },
    { specifier: 'react-dom', imports: ['react'] },
    { specifier: 'react-dom/client', imports: ['react', 'react-dom'] },
    { specifier: 'react/jsx-runtime', imports: ['react'] },
    {
        specifier: 'baukasten-ui/core',
        description:
            'This page\'s own React components, styled with its theme: Button, IconButton, Input, TextArea, Select, Checkbox, Radio and RadioGroup, Slider, Badge, Tag, Table, Alert, Tooltip, Spinner, ProgressBar, Heading, Text, Paragraph, Code, Link, Divider, Icon (codicons, by name, such as name="file"). Use them for controls and text, so a widget looks like the rest of the page.',
        imports: ['react', 'react-dom', 'react/jsx-runtime'],
        build: { css: 'baukasten-ui/dist/baukasten-base.css' },
    },
    {
        specifier: '@xyflow/react',
        description:
            "React Flow 12: diagrams of nodes and edges, with pan, zoom, custom nodes and onNodeClick. Its stylesheet comes with it. Put <ReactFlow> in a parent with an explicit height, and pass colorMode={ctx.theme.kind === 'light' ? 'light' : 'dark'}.",
        imports: ['react', 'react-dom', 'react/jsx-runtime'],
        build: { css: '@xyflow/react/dist/style.css' },
    },
    {
        specifier: 'elkjs',
        description:
            "ELK graph layout: `import ELK from 'elkjs'`, then `await new ELK().layout(graph)` gives every node an x and y. Its layered algorithm suits architecture and flow diagrams.",
        // The browser build: the package's main module starts a worker.
        build: { entry: 'elkjs/lib/elk.bundled.js' },
    },
];

/** Where a library's bundle is served, under `/libs/`: `react-dom/client` → `react-dom-client.mjs`. */
export function libraryFile(specifier) {
    return `${specifier.replace(/^@/, '').replace(/\//g, '-')}.mjs`;
}
