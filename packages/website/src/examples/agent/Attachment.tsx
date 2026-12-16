'use client';

import { useState } from 'react';
import { AttachmentList, type PromptAttachment } from 'baukasten-ui/agent';

export default function Example() {
    const [attachments, setAttachments] = useState<readonly PromptAttachment[]>([
        { id: '1', kind: 'file', name: 'error.log', size: 18_400 },
        { id: '2', kind: 'image', name: 'screenshot.png', size: 240_000 },
    ]);

    return (
        <AttachmentList
            attachments={attachments}
            onRemove={(id) => setAttachments((all) => all.filter((one) => one.id !== id))}
            showSize
        />
    );
}
