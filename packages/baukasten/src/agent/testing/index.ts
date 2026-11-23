/**
 * baukasten-ui/agent/testing
 *
 * A scripted agent, the same agent behind an `AgentConnection`, a fixture
 * script, and both ends of a relay channel in one process, so a UI can be
 * built and tested with no model, no server and no keys — and so the
 * unhappy paths are reachable on demand rather than only when a real server
 * happens to misbehave.
 *
 * Its own subpath, so it stays out of an application bundle that does not ask
 * for it.
 */

export { createMockAgent } from './createMockAgent';
export type {
    MockAgent,
    MockAgentOptions,
    MockApprovalStep,
    MockInputRequiredStep,
    MockMessageStep,
    MockPlanStep,
    MockStep,
    MockThoughtStep,
    MockToolStep,
    MockUserStep,
} from './createMockAgent';

export { DEMO_SCRIPT } from './demoScript';

export { createMockConnection } from './createMockConnection';
export type { MockConnection, MockConnectionOptions } from './createMockConnection';

export { createChannelPair } from './createChannelPair';
export type { ChannelPair } from './createChannelPair';
