const nowS = Math.floor(Date.now() / 1000);
const ms = (seconds) => seconds * 1000;
const HOUR = 3600;
const DAY = 86400;

export const LONG_SESSION_TITLE = 'Compare the hosting quotes for the analytics platform migration and list every hidden fee in each contract';
export const LONG_AGENT_NAME = 'Quill Longform Research And Drafting Assistant';
export const LONG_GROUP_NAME = 'Launch crew for the winter release, store listing and the press kit';
export const LONG_MODEL_LABEL = 'GPT-5.5 Extended Reasoning Preview With A Long Name';
export const LONG_TAB_TITLE = 'Release checklist for the 0.5.0 build: strings frozen, store listing drafted, video recorded and approved';

export const LONG_TEXTS = Object.freeze([LONG_SESSION_TITLE, LONG_AGENT_NAME, LONG_GROUP_NAME, LONG_MODEL_LABEL, LONG_TAB_TITLE]);

export const CHAT_TITLE = 'Release notes';
export const RUNNING_TITLE = 'Launch plan';

export const sessions = [
  { id: 'rel-notes', source: 'api_server', title: CHAT_TITLE, message_count: 7, preview: 'Draft the release notes', last_active: nowS - 300 },
  { id: 'hbe-launch', source: 'api_server', title: RUNNING_TITLE, message_count: 2, preview: 'Write the launch plan', last_active: nowS - 600 },
  { id: 'desk-quotes', source: 'desktop', title: LONG_SESSION_TITLE, message_count: 48, preview: 'Quote B is cheapest over a year, but its contract adds a setup fee', last_active: nowS - 2 * HOUR },
  { id: 'tg-reading', source: 'telegram', title: 'Morning reading list', message_count: 3, preview: 'Five articles for today', last_active: nowS - DAY },
  { id: 'cli-tests', source: 'cli', title: 'Fix the flaky upload test', message_count: 31, preview: 'The timer in notes.txt', last_active: nowS - 3 * DAY },
];

const released = nowS - 440;
export const messages = {
  'rel-notes': [
    { role: 'user', content: 'Draft the release notes from the changelog and check the version numbers match.', timestamp: released },
    {
      role: 'assistant',
      content: '',
      reasoning: '**Reading the changelog**\nThe notes should come from the changelog. I will read it first, then compare the version in the manifest with the package file.',
      tool_calls: [{ id: 'call-a', function: { name: 'read_file', arguments: JSON.stringify({ path: '/home/example/project/CHANGELOG.md' }) } }],
      timestamp: released + 2,
    },
    { role: 'tool', tool_call_id: 'call-a', content: '## 0.5.0\n- New look\n- Thought rows', timestamp: released + 4 },
    {
      role: 'assistant',
      content: '',
      tool_calls: [
        { id: 'call-b', function: { name: 'terminal', arguments: JSON.stringify({ command: 'grep -n "version" manifest.json package.json' }) } },
        { id: 'call-c', function: { name: 'web_search', arguments: JSON.stringify({ query: 'store release notes length limit for extension listings' }) } },
      ],
      timestamp: released + 6,
    },
    { role: 'tool', tool_call_id: 'call-b', content: 'manifest.json:4:  "version": "0.5.0"', timestamp: released + 7 },
    { role: 'tool', tool_call_id: 'call-c', content: '5 results', timestamp: released + 9 },
    {
      role: 'assistant',
      content: 'Both files say **0.5.0**, so the notes can go out as is.\n\n### 0.5.0\n- A new look for the side panel.\n- Replies show the agent that wrote them.\n- Thoughts and tool calls fold into quiet rows.\n\nThe notes are in `/home/example/project/notes/release-0.5.0.md`.',
      timestamp: released + 19,
    },
  ],
  'hbe-launch': [
    { role: 'user', content: 'Can you turn my notes into a launch plan for Friday?', timestamp: nowS - 900 },
    { role: 'assistant', content: 'Here is a plan you can ship from.\n\n1. **Thursday:** freeze strings and record the video.\n2. **Friday morning:** publish the builds.\n3. **Friday noon:** post the changelog.', timestamp: nowS - 880 },
  ],
};

const profile = (name, display, last, preview) => ({
  name,
  display_name: display,
  provider: 'openai-codex',
  model: 'gpt-5.5',
  canonical_session: { id: `bot-${name}`, title: 'Bot Chat', last_active: last, started_at: last - 20 * DAY, preview },
});

export const roster = {
  profiles: [
    profile('default', 'Hermes', nowS - 600, 'Your reminders for tomorrow are set.'),
    profile('scout', 'Scout', nowS - DAY, 'Found three venues near the station.'),
    { ...profile('ledger', 'Ledger', nowS - 4 * DAY, 'December invoices are reconciled.'), ui_meta: { 'hermes-bots': { shape: 'hexagon', color: 'hsl(30 68% 58%)', imageKind: 'shape' } } },
    profile('muse', 'Muse', nowS - 10 * DAY, 'Here are five names for the newsletter.'),
    profile('quill', LONG_AGENT_NAME, nowS - 12 * DAY, 'The long-form draft is ready for review.'),
  ],
  group_chats: [
    {
      id: 'launch-crew',
      type: 'group',
      display_name: LONG_GROUP_NAME,
      members: ['default', 'scout', 'quill'],
      last_active: ms(nowS - 1500),
      messages: [
        { id: 'g1', from: { kind: 'user', name: 'you' }, text: 'Can we lock the launch date today? @scout check the store review time.', at: ms(nowS - 1700) },
        { id: 'g2', from: { kind: 'member', name: 'scout' }, text: 'Thursday works: the store review usually clears in a day.', at: ms(nowS - 1600) },
        { id: 'g3', from: { kind: 'member', name: 'default' }, text: 'Then Thursday 10:00 it is. I added it to the plan.', at: ms(nowS - 1500) },
      ],
    },
    {
      id: 'bookkeeping',
      type: 'group',
      display_name: 'Bookkeeping',
      members: ['ledger', 'default'],
      last_active: ms(nowS - 5 * DAY),
      messages: [{ id: 'b1', from: { kind: 'member', name: 'ledger' }, text: 'December invoices are reconciled.', at: ms(nowS - 5 * DAY) }],
    },
  ],
};

export const providers = [
  {
    slug: 'openai-codex',
    name: 'OpenAI Codex',
    authenticated: true,
    models: [
      { id: 'gpt-5.5', label: 'GPT-5.5', context_length: 272000 },
      { id: 'gpt-5.5-extended-preview', label: LONG_MODEL_LABEL, context_length: 272000 },
    ],
    capabilities: {},
  },
  {
    slug: 'anthropic',
    name: 'Anthropic',
    authenticated: true,
    models: [{ id: 'claude-opus-4', label: 'Claude Opus 4', context_length: 200000 }],
    capabilities: {},
  },
];

export const tabs = [
  { id: 11, windowId: 1, index: 0, active: true, url: 'https://docs.example.com/release/checklist', title: LONG_TAB_TITLE, status: 'complete' },
  { id: 12, windowId: 1, index: 1, active: false, url: 'https://store.example.com/listing/hermes', title: 'Store listing draft', status: 'complete' },
  { id: 13, windowId: 1, index: 2, active: false, url: 'https://notes.example.com/launch-plan', title: 'Launch plan notes', status: 'complete' },
];

export const pageText = 'Release checklist for the 0.5.0 build: strings frozen, store listing drafted, video recorded.';

export const runningPlan = [
  [400, 'tool.progress', { tool_name: '_thinking', delta: '**Planning the launch**\nI will read the notes, check the calendar, then draft the plan.' }],
  [900, 'tool.started', { tool_name: 'web_search', tool_call_id: 'run-1', preview: 'launch checklist for browser extensions' }],
];

export function gatewayData() {
  return {
    version: '1.0.8',
    sessions,
    messages,
    providers,
    runningPlan,
    runningSessionId: 'hbe-launch',
    routes: {
      'GET /v1/profiles': roster,
      'GET /api/plugins/hermes-browser-extension/profiles/quill/settings': {
        object: 'hermes.browser_companion.agent_settings',
        own: false,
        description: 'The long-form draft is ready for review.',
        model: { provider: 'openai-codex', default: 'gpt-5.5' },
        config: {},
        skills: [],
        toolsets: [],
        mcp_servers: [],
      },
    },
  };
}

export function panelStorage(baseUrl, { look, locale }) {
  return {
    hermesOnboardingCompleted: true,
    hermesBrowserIntroSeen: true,
    hermesBrowserPanelStyle: look,
    hermesBrowserNewLookIntroSeen: true,
    hermesBrowserLocale: locale,
    hermesBrowserSettings: {
      connectionSchemaVersion: 1,
      connectionMode: 'local',
      connectionTransport: 'local-api',
      gatewayMode: 'local-api',
      gatewayUrl: baseUrl,
      apiKey: 'layout-guard-key-not-a-secret',
      tokenSource: 'preview',
      sessionStartMode: 'fresh',
      model: 'gpt-5.5',
      appearanceTheme: 'nous',
      colorMode: 'dark',
      reasoningEffort: 'medium',
      activeProfile: 'default',
      botModeEnabled: true,
      panelResidencyMode: 'global',
      activeSavedConnectionId: 'home',
      savedConnections: [
        { id: 'home', name: 'Home', connection: { connectionMode: 'local', gatewayUrl: baseUrl, apiKey: 'layout-guard-key-not-a-secret' } },
      ],
    },
  };
}
