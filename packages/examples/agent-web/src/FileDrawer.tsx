import { useEffect, useRef } from 'react';
import { Alert, Spinner, Text } from 'baukasten-ui/core';
import { Drawer, DrawerBody, DrawerHeader } from 'baukasten-ui/extra';

/** A file a widget opened, as far as it has loaded. */
export interface OpenedFile {
    readonly path: string;
    readonly line?: number;
    readonly text?: string;
    readonly truncated?: boolean;
    readonly error?: string;
}

/** What a widget's `ctx.actions.openFile` shows: there is no editor in a browser. */
export function FileDrawer({
    file,
    onClose,
}: {
    readonly file: OpenedFile | undefined;
    readonly onClose: () => void;
}) {
    const target = useRef<HTMLDivElement>(null);
    useEffect(() => target.current?.scrollIntoView({ block: 'center' }), [file?.text, file?.line]);

    return (
        <Drawer open={file !== undefined} onClose={onClose} size="lg">
            <DrawerHeader onClose={onClose}>{file?.path}</DrawerHeader>
            <DrawerBody>
                {file?.error ? (
                    <Alert variant="error" title="The file could not be read">
                        {file.error}
                    </Alert>
                ) : file?.text === undefined ? (
                    <Spinner size="sm" />
                ) : (
                    <pre
                        style={{
                            margin: 0,
                            fontFamily: 'var(--bk-font-family-mono)',
                            fontSize: 'var(--bk-font-size-sm)',
                        }}
                    >
                        {file.text.split('\n').map((text, index) => {
                            const here = index + 1 === file.line;
                            return (
                                <div
                                    key={index}
                                    ref={here ? target : undefined}
                                    style={{
                                        display: 'flex',
                                        gap: 'var(--bk-gap-md)',
                                        background: here
                                            ? 'var(--bk-color-list-active)'
                                            : undefined,
                                    }}
                                >
                                    <span
                                        aria-hidden
                                        style={{
                                            minWidth: '4ch',
                                            textAlign: 'right',
                                            color: 'var(--bk-color-foreground-muted)',
                                            userSelect: 'none',
                                        }}
                                    >
                                        {index + 1}
                                    </span>
                                    <span style={{ whiteSpace: 'pre-wrap' }}>{text}</span>
                                </div>
                            );
                        })}
                        {file.truncated && <Text color="muted">The rest of the file is cut.</Text>}
                    </pre>
                )}
            </DrawerBody>
        </Drawer>
    );
}
