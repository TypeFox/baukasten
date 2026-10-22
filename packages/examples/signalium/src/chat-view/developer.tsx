/**
 * The developer panel: the ACP traffic between the extension and the agent,
 * and the Signalium MCP server the agent was given — its versions and
 * health, which tools it offers, and what its resources hold.
 */
import { useCallback, useEffect, useState } from 'react';
import { Paragraph, Select, Text } from 'baukasten-ui/core';
import { Tab, TabList, TabPanel, TabPanels, Tabs } from 'baukasten-ui/extra';
import {
    ProtocolLog,
    ResourcePreview,
    ServerStatus,
    ToolPicker,
    serverId,
    type ProtocolMessage,
    type ResourceContent,
    type ServerDescriptor,
} from 'baukasten-ui/agent';
import {
    ReadResource,
    ServerInfo,
    SetEnabledTools,
    type ReadResourceParams,
    type ReadResourceResult,
    type ServerInfoResult,
    type SetEnabledToolsParams,
} from '../protocol/agent.js';
import { EXTENSION, messenger } from './messenger';

const SIGNALIUM = serverId('signalium');

function describeServer(info: ServerInfoResult): ServerDescriptor {
    const overAcp = info.transport?.transport === 'acp';
    const [client] = info.clients;
    return {
        id: SIGNALIUM,
        name: info.title,
        version: info.version,
        description: 'Validate, describe, render and play patches; the language guide and presets.',
        protocolVersion: overAcp ? info.acpVersions[0] : client?.protocolVersion,
        supportedProtocolVersions: overAcp ? info.acpVersions : info.httpVersions,
        capabilities: ['tools', 'resources', 'prompts', 'elicitation'],
        health: !info.loaded ? 'unreachable' : info.transport ? 'ok' : 'unknown',
        // The card shows versions only when they disagree, so the message names them.
        expectedProtocolVersion: overAcp ? undefined : client?.protocolVersion,
        statusMessage: !info.loaded
            ? 'The tools did not load; agents start without them.'
            : !info.transport
              ? 'Offered to the agent when it starts.'
              : overAcp
                ? `On the agent’s own connection (MCP-over-ACP), MCP ${info.acpVersions.join(', ')}.`
                : `Over HTTP at ${info.transport.url}${client ? `, used by ${client.name} ${client.version} on MCP ${client.protocolVersion}` : ''}. Speaks MCP ${info.httpVersions.join(', ')}.`,
    };
}

export function DeveloperPanel({ traffic }: { readonly traffic: readonly ProtocolMessage[] }) {
    const [tab, setTab] = useState('traffic');
    const [filter, setFilter] = useState('');
    const [info, setInfo] = useState<ServerInfoResult>();
    const [resource, setResource] = useState<string>();
    const [contents, setContents] = useState<readonly ResourceContent[]>();
    const [error, setError] = useState<string>();

    const refresh = useCallback(() => {
        void messenger.sendRequest<void, ServerInfoResult>(ServerInfo, EXTENSION).then(setInfo);
    }, []);
    useEffect(refresh, [refresh]);

    useEffect(() => {
        if (!resource) return;
        setContents(undefined);
        setError(undefined);
        messenger
            .sendRequest<ReadResourceParams, ReadResourceResult>(ReadResource, EXTENSION, {
                uri: resource,
            })
            .then(({ contents: read }) => setContents(read))
            .catch((reason: unknown) => setError(String(reason)));
    }, [resource]);

    const chosen = info?.resources.find((candidate) => candidate.uri === resource);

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
                    {info ? (
                        <div className="developer-server">
                            <ServerStatus
                                server={describeServer(info)}
                                showCapabilities
                                onRefresh={refresh}
                            />
                            <ToolPicker
                                tools={info.tools.map((tool) => ({ ...tool, serverId: SIGNALIUM }))}
                                servers={[describeServer(info)]}
                                enabled={{ [SIGNALIUM]: info.enabled }}
                                onChange={(enabled) => {
                                    const names = enabled[SIGNALIUM] ?? [];
                                    setInfo({ ...info, enabled: names });
                                    messenger.sendNotification<SetEnabledToolsParams>(
                                        SetEnabledTools,
                                        EXTENSION,
                                        { enabled: names },
                                    );
                                }}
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
                                options={info.resources.map((candidate) => ({
                                    value: candidate.uri,
                                    label: candidate.title,
                                    description: candidate.uri,
                                }))}
                                value={resource}
                                onChange={setResource}
                                fullWidth
                            />
                            {chosen && (
                                <ResourcePreview
                                    resource={{ ...chosen, serverId: SIGNALIUM }}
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
