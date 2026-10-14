import React from 'react';
import { Icon } from '../../../components/Icon';
import type { ToolOutput } from '../../types';
import * as styles from './ToolCall.css';

export interface ToolOutputViewProps {
    output: readonly ToolOutput[];
}

/**
 * What a tool produced, as {@link ToolCall}'s default body.
 *
 * Text is shown as written, in monospace because tool output is usually a log,
 * a listing or code. An image is shown only when its declared type is an image;
 * the data is the agent's, and anything else in an `<img>` source is not
 * something to render. A resource shows its name, and its text when the source
 * embedded it.
 */
export const ToolOutputView: React.FC<ToolOutputViewProps> = ({ output }) => (
    <div className={styles.output}>
        {output.map((block, index) => {
            switch (block.type) {
                case 'text':
                    return (
                        <pre key={index} className={styles.outputText}>
                            {block.text}
                        </pre>
                    );
                case 'image':
                    return block.mimeType.startsWith('image/') ? (
                        <img
                            key={index}
                            className={styles.outputImage}
                            src={`data:${block.mimeType};base64,${block.data}`}
                            alt="Tool output"
                        />
                    ) : null;
                case 'resource':
                    return (
                        <div key={index}>
                            <div className={styles.outputResource}>
                                <Icon name="file" size="xs" />
                                <span title={block.uri}>{block.name ?? block.uri}</span>
                            </div>
                            {block.text !== undefined && (
                                <pre className={styles.outputText}>{block.text}</pre>
                            )}
                        </div>
                    );
                default:
                    return null;
            }
        })}
    </div>
);

ToolOutputView.displayName = 'ToolOutputView';
