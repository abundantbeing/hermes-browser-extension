import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = (file) => readFileSync(new URL(`../extension/${file}`, import.meta.url), 'utf8');

test('the old "being worked on" copy is gone from the side panel, the Assist chooser and the background', () => {
  for (const file of ['sidepanel.html', 'sidepanel.js', 'content-inline-helper.js', 'background.js', 'lib/i18n-content.js']) {
    const source = read(file);
    assert.doesNotMatch(source, /being worked on/i, file);
    assert.doesNotMatch(source, /no longer opens Hermes Web/i, file);
    assert.doesNotMatch(source, /web\.deprecation_body/, file);
  }
  assert.doesNotMatch(read('background.js'), /Choose Hermes Web instead/);
});

test('the Assist chooser opens Hermes Web through the background and handles every answer', () => {
  const helper = read('content-inline-helper.js');
  const background = read('background.js');
  assert.match(helper, /openResultSession\(option\.surface\)/);
  assert.match(helper, /Open the Hermes Web app in a new browser tab\./);
  assert.match(helper, /if \(response\?\.webapp\) renderWebappUnavailable\(response\)/);
  assert.match(helper, /surface === 'web' && response\.hint/);
  assert.match(helper, /activeView\.name === 'webapp-unavailable'/, 'it re-renders when the language changes');
  assert.match(helper, /hermes config set webapp\.enabled true/);
  assert.match(background, /import \{ isLocalGatewayConnection, openHermesWebapp \} from '\.\/lib\/hermes-webapp\.mjs'/);
  assert.match(background, /tickets: webappGatewayTickets,/, 'the paired gateway signs the tab in here too');
  assert.match(background, /permissionMode: 'contains'/);
  const handler = background.slice(background.indexOf('async function queueOpenSessionRequest'), background.indexOf('async function configureInstalledSurfaces'));
  assert.doesNotMatch(handler, /app\.html/);
});

test('the Assist chooser opens the retained session itself in Hermes Web', async () => {
  const background = read('background.js');
  const start = background.indexOf('async function queueOpenSessionRequest');
  const source = background.slice(start, background.indexOf('\n}\n', start) + 2);
  const calls = [];
  const scope = {
    browserApi: {
      storage: { local: { get: async () => ({ hermesBrowserSettings: { connectionMode: 'local', activeProfile: 'work' } }) } },
      tabs: {}, windows: {}, permissions: {},
    },
    openHermesWebapp: async (options) => { calls.push(options); return { status: 'opened', hint: '' }; },
    webappCredentials: null,
    webappGatewayTickets: null,
    hermesWebOpener: null,
    cloudWebappLocator: () => null,
  };
  const queueOpenSessionRequest = vm.runInNewContext(`(${source})`, scope);
  const answer = await queueOpenSessionRequest({ sessionId: '20261218_101500_ab12cd', surface: 'web' }, {});
  assert.equal(answer.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].sessionId, '20261218_101500_ab12cd');
  assert.equal(calls[0].permissionMode, 'contains');
});

test('the Assist chooser on Hermes Cloud asks the remembered agent tab for its Hermes Web too', async () => {
  const background = read('background.js');
  const start = background.indexOf('async function queueOpenSessionRequest');
  const source = background.slice(start, background.indexOf('\n}\n', start) + 2);
  const settings = { connectionMode: 'cloud', gatewayUrl: 'https://agent.cloud.example', trustedDashboardTabId: 7 };
  const located = [];
  const locate = async () => 'https://web.agent.cloud.example';
  const calls = [];
  const scope = {
    browserApi: {
      storage: { local: { get: async () => ({ hermesBrowserSettings: settings }) } },
      tabs: { id: 'tabs' }, windows: {}, permissions: {}, scripting: { id: 'scripting' },
    },
    openHermesWebapp: async (options) => { calls.push(options); return { status: 'opened', hint: '' }; },
    webappCredentials: null,
    webappGatewayTickets: null,
    hermesWebOpener: null,
    cloudWebappLocator: (options) => { located.push(options); return locate; },
  };
  const queueOpenSessionRequest = vm.runInNewContext(`(${source})`, scope);
  await queueOpenSessionRequest({ sessionId: '20261218_101500_ab12cd', surface: 'web' }, {});
  assert.equal(located.length, 1);
  assert.equal(located[0].settings, settings);
  assert.equal(located[0].tabId, 7);
  assert.equal(located[0].tabsApi, scope.browserApi.tabs);
  assert.equal(located[0].scriptingApi, scope.browserApi.scripting);
  assert.equal(calls[0].locateWebapp, locate);
});

function backgroundHandler(openResult) {
  const background = read('background.js');
  const start = background.indexOf('async function queueOpenSessionRequest');
  const source = background.slice(start, background.indexOf('\n}\n', start) + 2);
  const scope = {
    browserApi: {
      storage: { local: { get: async () => ({ hermesBrowserSettings: { connectionMode: 'local' } }) } },
      tabs: {}, windows: {}, permissions: {},
    },
    openHermesWebapp: async () => openResult,
    webappCredentials: null,
    webappGatewayTickets: null,
    hermesWebOpener: null,
    cloudWebappLocator: () => null,
  };
  return vm.runInNewContext(`(${source})`, scope);
}

function helperChooser(response) {
  const helper = read('content-inline-helper.js');
  const slice = (name) => {
    const start = helper.indexOf(`  ${name}`);
    assert.ok(start >= 0, `${name} exists`);
    return helper.slice(start, helper.indexOf('\n  }\n', start) + 4);
  };
  const shown = [];
  const scope = {
    OPEN_SESSION: 'HERMES_INLINE_OPEN_SESSION',
    resultSessionId: '20261218_101500_ab12cd',
    activeView: null,
    pending: {},
    hidden: 0,
    contextState: { textContent: '' },
    browserApi: { runtime: { sendMessage: async () => response } },
    translateUiText: (value) => value,
    make: (tag, className, text) => ({ tag, className, text }),
    button: (className, text) => ({ tag: 'button', className, text, addEventListener() {} }),
    trustedOnly: (fn) => fn,
    setBody: (...nodes) => { shown.push(nodes); },
    hidePanel() { scope.hidden += 1; },
    resetResult() {},
    renderFailure: (reason) => { shown.push([{ text: `failure:${reason}` }]); },
    renderWebappUnavailable: () => { shown.push([{ text: 'unavailable' }]); },
    renderWebappOpened: (hint) => { shown.push([{ text: `opened:${hint}` }]); },
  };
  vm.createContext(scope);
  vm.runInContext(`${slice('async function openResultSession(')}\n${slice('function renderWebappChatNotMoved(')}\nthis.openResultSession = openResultSession;`, scope);
  return { scope, shown };
}

test('the Assist chooser hears when Hermes Web stayed on another chat, and only then', async () => {
  const stayed = await backgroundHandler({ status: 'focused', hint: '', chat: 'not-moved' })({ sessionId: '20261218_101500_ab12cd', surface: 'web' }, {});
  assert.equal(stayed.ok, true);
  assert.equal(stayed.chat, 'not-moved');
  const moved = await backgroundHandler({ status: 'focused', hint: '', chat: 'moved' })({ sessionId: '20261218_101500_ab12cd', surface: 'web' }, {});
  assert.equal(moved.chat, 'moved');
  const opened = await backgroundHandler({ status: 'opened', hint: 'signed-in' })({ sessionId: '20261218_101500_ab12cd', surface: 'web' }, {});
  assert.equal(Object.hasOwn(opened, 'chat'), false);
});

test('the Assist chooser says Hermes Web is already open on another chat instead of closing silently', async () => {
  const { scope, shown } = helperChooser({ ok: true, surface: 'web', webapp: 'focused', hint: '', chat: 'not-moved' });
  await scope.openResultSession('web');
  assert.equal(scope.hidden, 0);
  assert.equal(scope.activeView.name, 'webapp-chat-not-moved');
  assert.deepEqual(shown.at(-1).map((node) => node.text), [
    'Hermes Web is already open',
    'It stayed on another chat. Open this one from the chat list in Hermes Web.',
    'Close',
  ]);
  assert.match(read('content-inline-helper.js'), /activeView\.name === 'webapp-chat-not-moved'\) renderWebappChatNotMoved\(\)/, 'it re-renders when the language changes');

  const quiet = helperChooser({ ok: true, surface: 'web', webapp: 'focused', hint: '', chat: 'moved' });
  await quiet.scope.openResultSession('web');
  assert.equal(quiet.scope.hidden, 1);
  assert.deepEqual(quiet.shown, []);
});
