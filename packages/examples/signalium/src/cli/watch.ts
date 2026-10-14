import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
// import { generateAction } from './main.js';
import { fileURLToPath } from 'url';
import { generateAction } from './main.js';


const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = 3000;
const WATCH_FILE = path.resolve(__dirname, '..', '..', 'example', 'test.sig');
// const GENERATOR_TS = path.resolve(__dirname, '..', '..', 'src', 'cli', 'generator.ts');
// const GENERATOR_JS = path.resolve(__dirname, '..', '..', 'out', 'cli', 'generator.js');
const GENERATED_DIR = path.resolve(__dirname, '..', '..', 'generated');

// Store connected clients
const clients = new Set<http.ServerResponse>();

// Create a simple HTTP server
const server = http.createServer((req, res) => {
    if (req.url === '/') {
        // Serve the HTML page
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(`
            <!DOCTYPE html>
            <html>
                <head>
                    <title>Signalium Harmonic Visualizer</title>
                    <style>
                        body { 
                            margin: 0; 
                            padding: 20px;
                            background: #f0f0f0;
                            font-family: Arial, sans-serif;
                        }
                        .container {
                            max-width: 1200px;
                            margin: 0 auto;
                        }
                        h1 {
                            color: #333;
                            margin-bottom: 20px;
                        }
                        .svg-container {
                            display: grid;
                            grid-template-columns: repeat(auto-fill, minmax(400px, 1fr));
                            gap: 20px;
                            margin-bottom: 20px;
                        }
                        .svg-wrapper {
                            background: white;
                            padding: 10px;
                            border-radius: 8px;
                            box-shadow: 0 2px 4px rgba(0,0,0,0.1);
                        }
                        .svg-wrapper h3 {
                            margin-top: 0;
                            color: #333;
                            font-size: 14px;
                            margin-bottom: 8px;
                        }
                        .svg-wrapper svg {
                            width: 100%;
                            height: auto;
                            max-width: 380px;
                            max-height: 380px;
                        }
                        .status {
                            margin-top: 20px;
                            padding: 10px;
                            border-radius: 4px;
                            background: #e8e8e8;
                        }
                    </style>
                </head>
                <body>
                    <div class="container">
                        <h1>Signalium Harmonic Visualizer</h1>
                        <div class="svg-container" id="svg-container">
                            <!-- SVGs will be loaded here -->
                        </div>
                        <div class="status" id="status">
                            Status: Connected
                        </div>
                    </div>
                    <script>
                        function loadSVGs() {
                            document.getElementById('status').textContent = 'Status: Loading...';
                            fetch('/svgs')
                                .then(response => response.json())
                                .then(svgs => {
                                    const container = document.getElementById('svg-container');
                                    container.innerHTML = '';
                                    
                                    svgs.forEach(svg => {
                                        const wrapper = document.createElement('div');
                                        wrapper.className = 'svg-wrapper';
                                        wrapper.innerHTML = '<h3>' + svg.name + '</h3>' + svg.content;
                                        container.appendChild(wrapper);
                                    });
                                    
                                    document.getElementById('status').textContent = 'Status: Updated';
                                    setTimeout(() => {
                                        document.getElementById('status').textContent = 'Status: Connected';
                                    }, 2000);
                                })
                                .catch(error => {
                                    console.error('Error loading SVGs:', error);
                                    document.getElementById('status').textContent = 'Status: Error loading SVGs';
                                });
                        }

                        // Load SVGs initially
                        loadSVGs();

                        // Set up Server-Sent Events for live updates
                        const eventSource = new EventSource('/events');
                        eventSource.onmessage = function(event) {
                            if (event.data === 'update') {
                                loadSVGs();
                            }
                        };
                        eventSource.onerror = function() {
                            document.getElementById('status').textContent = 'Status: Connection lost - reconnecting...';
                        };
                    </script>
                </body>
            </html>
        `);
    } else if (req.url === '/svgs') {
        // Serve all SVG files
        const svgFiles = fs.readdirSync(GENERATED_DIR)
            .filter(file => file.endsWith('-histogram.svg'))
            .sort();
        
        const svgs = svgFiles.map(file => {
            const svgPath = path.resolve(GENERATED_DIR, file);
            const svgContent = fs.readFileSync(svgPath, 'utf-8');
            return {
                name: file,
                content: svgContent
            };
        });
        
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(svgs));
    } else if (req.url === '/events') {
        // Set up Server-Sent Events
        res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            'Connection': 'keep-alive'
        });

        // Add this client to the set of connected clients
        clients.add(res);

        // Remove client when they disconnect
        req.on('close', () => {
            clients.delete(res);
        });

        // Send initial connection message
        res.write('data: connected\n\n');
    } else {
        res.writeHead(404);
        res.end('Not found');
    }
});

// Function to notify all clients about updates
function notifyClients() {
    clients.forEach(client => {
        try {
            client.write('data: update\n\n');
        } catch (error) {
            console.error('Error sending update to client:', error);
            clients.delete(client);
        }
    });
}

// Watch for changes in test.sig and generated SVG files
const watcher = fs.watch(WATCH_FILE, (eventType, filename) => {
    console.log(`File ${filename} changed with event type: ${eventType}`);
    console.log(__dirname);
    generateAction(WATCH_FILE, { destination: GENERATED_DIR });
    if (eventType === 'change') {
        notifyClients();
    }
});

// const generatorWatcher = fs.watch(GENERATOR_JS, async (eventType, filename) => {
//     if (filename && filename === 'generator.js') {
//         console.log(`Generator file ${filename} changed with event type: ${eventType}`);
//         // Clear the module cache by using dynamic import
//         const modulePath = path.resolve(GENERATOR_JS);
//         const moduleUrl = new URL(`file://${modulePath}`).href;
//         try {
//             // Force a reload by appending a query parameter
//             await import(`${moduleUrl}?t=${Date.now()}`);
//             generateAction(WATCH_FILE, { destination: GENERATED_DIR });
//             notifyClients();
//         } catch (error) {
//             console.error('Error reloading generator module:', error);
//         }
//     }
// });

const svgWatcher = fs.watch(GENERATED_DIR, (eventType, filename) => {
    if (filename && filename.endsWith('-histogram.svg')) {
        console.log(`SVG file ${filename} changed with event type: ${eventType}`);
        notifyClients();
    }
});

// Handle cleanup on process exit
process.on('SIGINT', () => {
    console.log('Closing watchers and shutting down server...');
    watcher.close();
    svgWatcher.close();
    // generatorWatcher.close();
    server.close(() => {
        console.log('Server closed');
        process.exit(0);
    });
    process.exit(0);
});

export function watch() {
    console.log('Starting watch server...');
    console.log('WATCH_FILE:', WATCH_FILE);
    console.log('GENERATED_DIR:', GENERATED_DIR);
    
    // Ensure the generated directory exists
    if (!fs.existsSync(GENERATED_DIR)) {
        console.log('Creating generated directory...');
        fs.mkdirSync(GENERATED_DIR, { recursive: true });
    }

    server.listen(PORT, (err?: Error) => {
        if (err) {
            console.error('Error starting server:', err);
            return;
        }
        console.log(`Server running at http://localhost:${PORT}`);
        console.log(`Watching files:`);
        console.log(`- ${WATCH_FILE}`);
        console.log(`- ${GENERATED_DIR}/*-histogram.svg`);
        console.log('Ready for changes...');
    });

    // Keep the process alive
    process.stdin.resume();
} 