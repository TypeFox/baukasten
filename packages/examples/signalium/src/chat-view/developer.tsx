/**
 * The developer panel: the ACP traffic between the extension and the agent,
 * and the Signalium MCP server the agent was given — its versions and
 * health, which tools it offers, and what its resources hold. The server is
 * the session's `servers` service, served by the extension.
 */
import { useEffect, useState } from 'react';
import { Paragraph, Select, Text } from 'baukasten-ui/core';
import { Tab, TabList, TabPanel, TabPanels, Tabs } from 'baukasten-ui/extra';
import {
    ProtocolLog,
    ResourcePreview,
    ServerStatus,
    ToolPicker,
    type ProtocolMessage,
    type ResourceContent,
    type ServerService,
    type ServerSnapshot,
} from 'baukasten-ui/agent';

export interface DeveloperPanelProps {
    readonly traffic: readonly ProtocolMessage[];
    /** The servers as last reported; absent until the extension has said. */
    readonly servers: ServerSnapshot | undefined;
    /** What can be done to them: refresh, enable tools, read a resource. */
    readonly service: ServerService | undefined;
}

export function DeveloperPanel({ traffic, servers, service }: DeveloperPanelProps) {
    const [tab, setTab] = useState('traffic');
    const [filter, setFilter] = useState('');
    const [resource, setResource] = useState<string>();
    const [contents, setContents] = useState<readonly ResourceContent[]>();
    const [error, setError] = useState<string>();

    const chosen = servers?.resources?.find((candidate) => candidate.uri === resource);
    // Read again when another resource is chosen, not whenever the server is re-reported.
    const readUri = chosen?.uri;
    const readServer = chosen?.serverId;

    useEffect(() => {
        if (!readUri || !service?.readResource) return;
        let current = true;
        setContents(undefined);
        setError(undefined);
        Promise.resolve(service.readResource(readUri, readServer))
            .then((read) => current && setContents(read))
            .catch((reason: unknown) => current && setError(String(reason)));
        return () => {
            current = false;
        };
    }, [readUri, readServer, service]);

    const [server] = servers?.servers ?? [];

    return (
        <Tabs value={tab} onChange={setTab} size="sm" className="developer">
            <TabList>
                <Tab value="traffic">ACP traffic ({traffic.length})</Tab>
                <Tab value="server">MCP server</Tab>
            </TabList>
            <TabPanels>
                <TabPanel value="traffic">
                    <ProtocolLog
                        messages={traffic}
                        correlate
                        filter={filter}
                        onFilterChange={setFilter}
                        empty={
                            <Text className="chat-empty">
                                Start the agent to see the messages between it and this extension.
                            </Text>
                        }
                    />
                </TabPanel>
                <TabPanel value="server">
                    {servers && server ? (
                        <div className="developer-server">
                            <ServerStatus
                                server={server}
                                showCapabilities
                                onRefresh={
                                    service?.refresh
                                        ? () => void service.refresh?.(server.id)
                                        : undefined
                                }
                            />
                            <ToolPicker
                                tools={servers.tools ?? []}
                                servers={servers.servers}
                                enabled={servers.enabled ?? {}}
                                onChange={(enabled) => void service?.setEnabledTools?.(enabled)}
                                showCounts
                            />
                            <Paragraph size="sm" className="developer-hint">
                                Agents list tools when their session starts: restart the agent to
                                apply a change.
                            </Paragraph>
                            <Select
                                aria-label="Resource"
                                size="sm"
                                placeholder="Preview a resource…"
                                options={(servers.resources ?? []).map((candidate) => ({
                                    value: candidate.uri,
                                    label: candidate.name ?? candidate.uri,
                                    description: candidate.uri,
                                }))}
                                value={resource}
                                onChange={setResource}
                                fullWidth
                            />
                            {chosen && (
                                <ResourcePreview
                                    resource={chosen}
                                    contents={contents}
                                    loading={!contents && !error}
                                    error={error}
                                />
                            )}
                        </div>
                    ) : (
                        <Text className="chat-empty">Loading…</Text>
                    )}
                </TabPanel>
            </TabPanels>
        </Tabs>
    );
}
