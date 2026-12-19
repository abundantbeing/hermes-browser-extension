import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createSettingsSaveHarness } from './helpers/settings-save-harness.mjs';

const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');

const [sidepanelHtml, sidepanelCss, sidepanelSource, commonSource] = await Promise.all([
  read('extension/sidepanel.html'),
  read('extension/sidepanel.css'),
  read('extension/sidepanel.js'),
  read('extension/lib/common.mjs'),
]);

test('Bot Mode is always on, with no setting to turn it off, and has no visible Agent Deck product wording', () => {
  assert.doesNotMatch(commonSource, /botModeEnabled/);
  assert.doesNotMatch(sidepanelSource, /botModeEnabled/);
  assert.doesNotMatch(sidepanelHtml, /botModeEnabledInput|botModeSettingsStatus/);
  for (const source of [sidepanelHtml, sidepanelSource]) {
    assert.doesNotMatch(source, /Agent Deck/i);
  }
});

test('Profiles, cron jobs and PetDex load without a Bot Mode switch', () => {
  assert.match(sidepanelSource, /async function loadProfiles\(\{ quiet = false, allowDashboardTrust = !quiet \} = \{\}\) \{\s*\/\/ Profiles load regardless of Bot Mode/);
  assert.match(sidepanelSource, /async function loadCronJobs\(\{ quiet = false \} = \{\}\) \{\s*if \(botModeCronJobsLoading\) return/);
  assert.match(sidepanelSource, /async function ensurePetGallery\(\) \{\s*if \(petGalleryLoading\) return/);

});

test('Remote API-only connections do not probe or retry for a Dashboard roster', () => {
  const retryStart = sidepanelSource.indexOf('function scheduleRosterRetry(');
  const loaderStart = sidepanelSource.indexOf('async function loadProfiles(', retryStart);
  const loaderEnd = sidepanelSource.indexOf('function profileSwitchDisplayName', loaderStart);
  const retrySource = sidepanelSource.slice(retryStart, loaderStart);
  const loaderSource = sidepanelSource.slice(loaderStart, loaderEnd);
  const remoteApiGuard = 'if (isRemoteMode() && !isRemoteWsMode())';

  assert.ok(retrySource.indexOf(remoteApiGuard) >= 0);
  assert.ok(retrySource.indexOf(remoteApiGuard) < retrySource.indexOf('setTimeout('));
  // The loader's guard also stands aside for a held Hermes account sign-in on the remote gateway's own origin
  // (viaAccountRemote); with none held it is the guard it always was, and it still runs before any dashboard code.
  const loaderGuard = 'if (isRemoteMode() && !isRemoteWsMode() && !viaAccountRemote)';
  assert.ok(loaderSource.indexOf(loaderGuard) >= 0);
  assert.ok(loaderSource.indexOf('connectProfileViaAccount(') < loaderSource.indexOf(loaderGuard));
  assert.ok(loaderSource.indexOf(loaderGuard) < loaderSource.indexOf('ensureProfileWsConnection('));
  assert.match(loaderSource, /return \{ status: 'degraded', detail: botModeRosterNote \};/);
  assert.match(loaderSource, /return \{ status: 'ready', detail: count === 1/);
  assert.match(sidepanelSource, /loadProfiles: async \(\) => loadProfiles\(\{ quiet: true \}\)/);
  assert.ok(sidepanelSource.includes('els.profileStatus.textContent = botModeRosterNote;'));
});

test('profile avatars hydrate from overrides and pet cache before Bot Mode is opened', () => {
  assert.match(sidepanelSource, /void loadBotProfileOverrides\(\)/);
  assert.match(sidepanelSource, /async function refreshPetAvatarCache\(\) \{\s*try \{/);
  assert.match(sidepanelSource, /const override = botProfileOverrideFor\(profileName\)/);
  assert.match(sidepanelSource, /scheduleRosterRetry/);
});

test('side panel exposes the Bot Mode roster overlay', () => {
  for (const id of ['botModeButton', 'botModePanel', 'botModeSearch', 'botModeRoster', 'botModeStatus']) {
    assert.match(sidepanelHtml, new RegExp(`id=["']${id}["']`));
  }
  assert.match(sidepanelCss, /\.bot-mode-panel/);
  assert.match(sidepanelCss, /\.bot-mode-row/);
  assert.match(sidepanelSource, /normalizeBotProfileList/);
  assert.match(sidepanelSource, /WS_METHODS\.profilesList/);
  assert.doesNotMatch(sidepanelSource, /apiFetch\(['"]\/v1\/profiles/);
  assert.doesNotMatch(sidepanelSource, /apiFetch\(['"]\/v1\/profiles\/active/);
});

test('the side panel passes explicit profiles on list, history, create, and resume', () => {
  assert.match(sidepanelSource, /WS_METHODS\.sessionList,\s*(?:sessionListParamsFor\([^,]+,\s*)?\{[^}]*profile:/s);
  assert.match(sidepanelSource, /WS_METHODS\.sessionHistory,\s*\{[^}]*profile:/s);
  assert.match(sidepanelSource, /establishGatewaySession\(\{[^}]*profile:/s);
});

test('Bot Mode deck footer carries Edit Profile and New Agent beside the primary open action', () => {
  assert.match(sidepanelHtml, /id="botModeEditButton"[^>]*data-i18n-tip="bot_mode\.edit_profile"[^>]*><svg [^>]*data-icon="pencil"/s);
  assert.match(sidepanelHtml, /id="botModeNewAgentButton"[^>]*data-i18n-tip="bot_mode\.new_agent"[^>]*><svg [^>]*data-icon="plus"/s);
  assert.match(sidepanelHtml, /id="botModeOpenButton"[^>]*class="[^"]*bot-mode-action primary/s);
  assert.match(sidepanelSource, /openBotProfileSheet\(\{ mode: 'edit'/);
  assert.match(sidepanelSource, /openBotProfileSheet\(\{ mode: 'create' \}\)/);
});

test('Bot Mode profile sheet owns the editor surface with avatar/general tabs and save', () => {
  for (const id of [
    'botModeSheet',
    'botModeSheetTitle',
    'botModeSheetMeta',
    'botModeSheetCloseButton',
    'botModeSheetTabs',
    'botModeSheetAvatarPreview',
    'botModeSheetFaceGrid',
    'botModeSheetImageInput',
    'botModeSheetAvatarClear',
    'botModeSheetNameInput',
    'botModeSheetTitleInput',
    'botModeSheetDescriptionInput',
    'botModeSheetWarning',
    'botModeSheetSaveButton',
  ]) {
    assert.match(sidepanelHtml, new RegExp(`id=["']${id}["']`));
  }
  assert.match(sidepanelHtml, /id="botModeSheet"[^>]*role="dialog"/s);
  assert.match(sidepanelCss, /\.bot-mode-sheet/);
  assert.match(sidepanelSource, /hermesBotProfileOverrides/);
  assert.match(sidepanelSource, /ui_meta_expected_revisions/);
  assert.doesNotMatch(sidepanelSource, /\/api\/profiles\/\$\{encodeURIComponent\(profileName\)\}\/ui-meta/);
  assert.doesNotMatch(sidepanelSource, /\/api\/profiles\/\$\{encodeURIComponent\(profileName\)\}\/avatar/);
  assert.match(sidepanelSource, /WS_METHODS\.profilesCreate/);
  assert.match(sidepanelSource, /normalizeAvatarImageFile/);
  assert.match(sidepanelSource, /WS_METHODS\.profilesCreate/);
  assert.match(sidepanelSource, /WS_METHODS\.profilesDescribe/);
  assert.match(sidepanelSource, /WS_METHODS\.profilesConfigure/);
  assert.match(sidepanelSource, /WS_METHODS\.profilesSetAsset/);
  assert.match(sidepanelSource, /disabled_skills/);
  assert.match(sidepanelSource, /enabled_toolsets/);
  assert.match(sidepanelSource, /enabled_mcp_servers/);
  assert.doesNotMatch(sidepanelSource, /const tools = \[/);
  assert.doesNotMatch(sidepanelSource, /const mcps = \[/);
  assert.match(sidepanelSource, /ui_meta_expected_revisions/);
  assert.match(sidepanelSource, /await loadProfiles\(\)/);
  assert.doesNotMatch(sidepanelSource, /Local first — offline-first/);
  assert.doesNotMatch(sidepanelSource, /saved on this device\.`/);
});

test('Bot Mode exposes a session-menu Threads control and clears stale bot session identity before default pinning', () => {
  assert.match(sidepanelHtml, /id="botModeThreadsButton"[^>]*hidden/);
  assert.match(sidepanelHtml, /id="botModeThreadsButton"[^>]*data-i18n-aria-label="bot_mode\.threads_title"/);
  assert.match(sidepanelSource, /groupThreadMenuEntries\(activeGroupProjection\)/);
  assert.match(sidepanelSource, /bot_mode\.group_threads/);
  assert.match(sidepanelSource, /data-group-thread-id/);
  assert.match(sidepanelSource, /sessionId:\s*''/);
  assert.match(sidepanelSource, /!pinnedModel\.provider \|\| model\.provider === pinnedModel\.provider/);
  assert.match(sidepanelCss, /\.bot-mode-threads-button/);
});

test('leaving Bot Mode during a group reply detaches the turn instead of waiting or aborting it', () => {
  const leave = sidepanelSource.slice(
    sidepanelSource.indexOf('async function leaveBotModeForRegularSession('),
    sidepanelSource.indexOf('function renderActiveProfileIndicator('),
  );
  assert.match(leave, /botModeLeaveDecision\(/);
  assert.match(leave, /detachActiveGroupTurnForBackground\(/);
  assert.ok(leave.indexOf('detachActiveGroupTurnForBackground') < leave.indexOf('abortAttachedGroupTurn'));
  assert.doesNotMatch(leave, /activeGroupAbortController\?\.abort/);
  const send = sidepanelSource.slice(
    sidepanelSource.indexOf('async function sendActiveGroupMessage('),
    sidepanelSource.indexOf('async function retryFailedGroupMember('),
  );
  assert.match(send, /claimGroupComposer\(/);
  assert.match(send, /backgroundGroupTurn\?\.abortController === abortController/);
  assert.doesNotMatch(send, /sending = false;/);
  assert.match(sidepanelSource, /function reattachBackgroundGroupTurn\(/);
  assert.match(sidepanelSource, /abortAttachedGroupTurn\(\)/);
  assert.match(sidepanelSource, /abortBackgroundGroupTurn\(\)/);
});

test('regular profile changes show a context choice and panel boot does not resurrect Bot Chats', () => {
  assert.match(sidepanelHtml, /id="profileSwitchDialog"/);
  assert.match(sidepanelHtml, /id="profileSwitchCarryButton"/);
  assert.match(sidepanelHtml, /id="profileSwitchCleanButton"/);
  assert.match(sidepanelHtml, /id="profileSwitchCancelButton"/);
  assert.match(sidepanelSource, /shouldPromptForProfileSwitch\(/);
  assert.match(sidepanelSource, /buildProfileContextHandoff\(/);
  assert.match(sidepanelSource, /pendingProfileContextHandoff/);
  assert.match(sidepanelSource, /function leaveBotModeForRegularSession\(/);
  assert.match(sidepanelSource, /openGroupThreadMenu\(/);
  assert.match(sidepanelHtml, /id="botModeNewThreadButton"/);
  assert.match(sidepanelHtml, /id="groupSettingsModal"/);
  assert.match(sidepanelHtml, /id="botModeLeaveDialog"/);
  assert.match(sidepanelSource, /if \(!sameProfile && !viaBotMode\)/);
  assert.match(sidepanelSource, /function renderBotChatIntro\(row = null\)/);
  assert.match(sidepanelSource, /const isBotChatSession = document\.body\.classList\.contains\('bot-mode-engaged'\)/);
  assert.match(sidepanelSource, /if \(!activeRow \|\| !isBotChatSession\)/);
  const newSessionHandler = sidepanelSource.slice(
    sidepanelSource.indexOf('els.newSessionButton.addEventListener'),
    sidepanelSource.indexOf('els.createSessionButton.addEventListener'),
  );
  assert.match(newSessionHandler, /beginHermesBrowserDraft\(/);
});

test('named-profile drafts and reopened sessions stay on the profile-aware dashboard transport', () => {
  const draftBody = sidepanelSource.match(/async function beginHermesBrowserDraft\([\s\S]*?(?=\nasync function )/)?.[0] || '';
  const openBody = sidepanelSource.match(/async function openHermesSession\([\s\S]*?(?=\nasync function )/)?.[0] || '';
  assert.match(draftBody, /isNamedHermesProfile\(/);
  assert.match(draftBody, /transport:\s*'dashboard-ws'/);
  assert.match(openBody, /session\.transport/);
  assert.match(openBody, /isNamedHermesProfile\(session\.profile/);
});

test('authenticated local dashboards reuse the explicit Dashboard ticket transport', () => {
  assert.match(sidepanelSource, /activateLocalDashboardTransport\(\{ timeoutMs: 5_000 \}\)/);
  assert.match(sidepanelSource, /loadModels\(\{ quiet: true, startup: true \}\)/);
  const connectionBody = sidepanelSource.match(/async function ensureProfileWsConnection\([\s\S]*?(?=\nfunction usesDashboardWsChatTransport)/)?.[0] || '';
  assert.match(connectionBody, /requestDashboardOriginTrust\(baseUrl, \{ local: true \}\)/);
  assert.match(connectionBody, /mintWsTicket\(/);
  assert.doesNotMatch(connectionBody, /transportUsesDashboardTicket/);
  assert.match(connectionBody, /findDashboardTab\(browserApi\.tabs, originOf\(baseUrl\), trustedDashboardTabId\)/);
  assert.match(sidepanelSource, /reopen Bot Mode or refresh profiles/);
});

test('profile switching and bot opening use cached row metadata before slow model options', () => {
  assert.match(sidepanelSource, /syncProfileModelSelection/);
  assert.match(sidepanelSource, /const rosterPin = resolveProfileSessionModel/);
  assert.match(sidepanelSource, /timeoutMs: 3_000/);
});

test('settings profile switches reload that profile catalog and pin its live default model', () => {
  const applyBody = sidepanelSource.match(/async function applySelectedProfile\([\s\S]*?(?=\n\/\/ ── Active Cron Jobs)/)?.[0] || '';
  assert.match(applyBody, /syncProfileModelSelection/);
  assert.match(sidepanelSource, /async function syncProfileModelSelection/);
  assert.match(sidepanelSource, /loadModels\(\{ quiet: true, refresh: true \}\)/);
  assert.match(sidepanelSource, /resolveProfileSessionModel/);
  assert.match(sidepanelSource, /\/api\/model\/options\?profile=/);
});

test('Bot Mode preserves the first regular profile and isolates generic session controls', () => {
  const openBotBody = sidepanelSource.match(/async function openBotProfile\([\s\S]*?(?=\nasync function )/)?.[0] || '';
  const menuBody = sidepanelSource.match(/function sessionMenuGroups\([\s\S]*?(?=\nfunction )/)?.[0] || '';
  assert.match(openBotBody, /botModeReturnProfile/);
  assert.match(openBotBody, /settings\.botModeReturnProfile\s*\|\|/);
  assert.match(menuBody, /isBotModeEngaged\(\)/);
  assert.match(sidepanelSource, /if \(isBotModeEngaged\(\)/);
});

test('the petdex picker moved out of Settings into the profile sheet', () => {
  const settingsSection = sidepanelHtml.match(/<section class="settings-section bot-mode-settings"[\s\S]*?<\/section>/)?.[0] || '';
  assert.ok(settingsSection.includes('botModeSettingsTitle'), 'bot mode settings section is present');
  assert.doesNotMatch(settingsSection, /botModePetGrid/);
  assert.doesNotMatch(settingsSection, /botModePetSearch/);
  assert.doesNotMatch(settingsSection, /botModePetApply/);
  const sheetSection = sidepanelHtml.match(/<section id="botModeSheet"[\s\S]*?<\/section>/)?.[0] || '';
  assert.ok(sheetSection.includes('botModeSheetTitle'), 'profile sheet is present');
  for (const id of ['botModePetGrid', 'botModePetSearch', 'botModePetApply', 'botModePetClear', 'botModePetHint']) {
    assert.ok(sheetSection.includes(`id="${id}"`), `${id} lives in the profile sheet`);
  }
  // lib/pet-avatar.mjs stays the backing store for the petdex gallery.
  assert.match(sidepanelSource, /from '\.\/lib\/pet-avatar\.mjs'/);
});

test('the roster carries no active-now chip strip', () => {
  // Jon removed the mockup chip strip: the roster row already carries the
  // presence dot, so a second activity surface above the rows is noise.
  assert.doesNotMatch(sidepanelHtml, /botModeActiveStrip/);
  assert.doesNotMatch(sidepanelSource, /renderBotModeActiveStrip/);
  assert.doesNotMatch(sidepanelCss, /\.bot-mode-chip/);
  assert.doesNotMatch(sidepanelCss, /bot-mode-active-strip/);
  // The row-level presence dot stays.
  assert.match(sidepanelSource, /activity\.activeNow/);
});

test('Bot Mode settings expose an Active Cron Jobs viewer card', () => {
  for (const id of ['botModeCronCard', 'botModeCronList', 'botModeCronStatus', 'botModeCronRefreshButton']) {
    assert.ok(sidepanelHtml.includes(`id="${id}"`), id);
  }
  assert.match(sidepanelHtml, /data-i18n="bot_mode.cron_title"/);
  assert.match(sidepanelCss, /.bot-mode-cron-card/);
  assert.match(sidepanelCss, /.bot-mode-cron-badge/);
  assert.match(sidepanelCss, /.bot-mode-cron-tag/);
  assert.match(sidepanelSource, /async function loadCronJobs/);
  assert.match(sidepanelSource, /function renderCronJobs/);
  assert.match(sidepanelSource, /normalizeCronJobRows/);
  assert.ok(sidepanelSource.includes("'/api/jobs'"), 'cron viewer reads the profile-scoped Jobs API');
  assert.match(sidepanelSource, /botModeCronRefreshButton/);
  assert.match(sidepanelSource, /async function runCronJobNow/);
  assert.match(sidepanelSource, /\/api\/jobs\/\$\{encodeURIComponent\(job\.id\)\}\/run/);
  assert.match(sidepanelSource, /action:\s*'run'/);
  assert.match(sidepanelSource, /bot-mode-cron-run/);
  assert.match(sidepanelCss, /\.bot-mode-cron-run/);
  assert.match(sidepanelCss, /\.bot-mode-cron-refresh[\s\S]*line-height:\s*1/);
  assert.match(sidepanelSource, /Next fire \$\{cronRelativeTime\(job\.nextRunAt, now\)\}/);
});

test('verified agent count belongs to Active profile instead of the cron card', () => {
  const cronCard = sidepanelHtml.match(/<details class="bot-mode-cron-card"[\s\S]*?<\/details>/)?.[0] || '';
  const profileCard = sidepanelHtml.match(/<section class="settings-section agent-profile-card">[\s\S]*?<\/section>/)?.[0] || '';
  assert.doesNotMatch(cronCard, /verified agent/i);
  assert.match(profileCard, /id="profileVerifiedCount"/);
  assert.match(sidepanelSource, /profileVerifiedCount\.textContent/);
});

test('cross-profile messaging drops profile-stale session identity and re-binds immediately', () => {
  // The cached live session id must never outlive its profile.
  assert.match(sidepanelSource, /connection\.profile = desiredProfile/);
  assert.match(sidepanelSource, /connection\.profile = safeActiveProfile\(\)/);
  assert.match(sidepanelSource, /if \(connection\.wsSessionId && connection\.profile !== desiredProfile\)/);
  // Every bot open starts a fresh profile-bound Bot Chat session (desktop
  // parity: the canonical-resume path was removed because a durable id from
  // another profile failed the profile-boundary check and stranded sends).
  assert.match(sidepanelSource, /viaBotMode: true/);
  assert.match(sidepanelSource, /createHermesBrowserSession\(\{ title: BOT_CHAT_TITLE, hidden: true/);
  assert.doesNotMatch(sidepanelSource, /createHermesBrowserSession\(\{ title: `\$\{botProfileDisplayName\(row\)\} · Bot Chat`/);
  // The gateway session handshake always carries the active profile.
  assert.match(sidepanelSource, /establishGatewaySession\(\{[\s\S]*?profile: safeActiveProfile\(\)/);
});

test('canonical Bot and group chats bind history, sends, and model switching to their roster dashboard socket', () => {
  assert.match(sidepanelSource, /let activeConversationTransport = 'rest'/);
  assert.match(sidepanelSource, /let activeDashboardWsConnection = null/);
  assert.match(sidepanelSource, /function usesDashboardWsChatTransport/);
  assert.match(sidepanelSource, /async function ensureActiveDashboardWsConnection/);
  assert.match(sidepanelSource, /shouldUseBotDashboardTransport\(\{/);
  assert.match(sidepanelSource, /transport: 'dashboard-ws'/);
  assert.match(sidepanelSource, /fetchSessionMessagesQuietly\(sessionId,[\s\S]*activeDashboardWsConnection/);
  assert.match(sidepanelSource, /if \(usesDashboardWsChatTransport\(\)\) return streamDashboardWsChat/);
  assert.match(sidepanelSource, /if \(usesDashboardWsChatTransport\(\)\) \{[\s\S]*buildSessionModelSwitchRequest/);
  // The same active dashboard transport must be selected before askHermes
  // performs any session preflight. A local Desktop Bot Chat has no ordinary
  // Browser-session REST route, so the generic preflight would strand sends
  // before prompt.submit is reached.
  const askHermesBody = sidepanelSource.match(/async function askHermes\([\s\S]*?(?=\nasync function )/)?.[0] || '';
  assert.ok(askHermesBody, 'askHermes body is present');
  assert.match(askHermesBody, /const dashboardTransport = usesDashboardWsChatTransport\(\);/);
  assert.match(askHermesBody, /activeRunControl = beginRunControl\(\{ transport: dashboardTransport \? 'dashboard-ws' : 'rest' \}\)/);
  assert.match(askHermesBody, /if \(dashboardTransport\) \{[\s\S]*?const dashboardConnection = await ensureActiveDashboardWsConnection\(\);[\s\S]*?await ensureRemoteWsSession\(dashboardConnection\);[\s\S]*?\} else \{\s*ensuredSessionRoutes = \{ sessionId: String\(settings\.sessionId \|\| ''\)\.trim\(\), value: await ensureHermesSession\(\) \};/);
  assert.match(sidepanelSource, /async function sendSteerText[\s\S]*?if \(usesDashboardWsChatTransport\(\)\) \{/);
  assert.match(sidepanelSource, /async function reconcileActiveRunTerminal[\s\S]*?const dashboardTransport = usesDashboardWsChatTransport\(\)/);
  assert.match(sidepanelSource, /async function stopCurrentTurn[\s\S]*?const dashboardTransport = usesDashboardWsChatTransport\(\)[\s\S]*?if \(dashboardTransport\) \{/);
});

test('the model catalog survives agent switches via the profile-union cache', () => {
  assert.match(sidepanelSource, /async function readCachedModelCatalogUnion/);
  assert.match(sidepanelSource, /unionCachedModelCatalogs/);
  assert.match(sidepanelSource, /globalModelCatalogCacheKey/);
  assert.match(sidepanelSource, /mergeModelsByRawId\(\[registryModels, cachedUnionModels\]\)/);
  assert.match(sidepanelSource, /MODEL_CATALOG_SHARED_CACHE_PROFILE/);
});

test('streaming renders with prefix-stable patches, sticky autoscroll, and agent headers', () => {
  assert.match(sidepanelSource, /function patchRenderedMessageContent/);
  // Replies render in the chosen response style (Rich text is renderMarkdownSafe).
  assert.match(sidepanelSource, /patchRenderedMessageContent\(element, renderResponseSafe\(content \|\| '', \{ style, labels: adaptiveUiLabels\(\), streaming \}\)\)/);
  assert.match(sidepanelSource, /function isMessageStreamNearBottom/);
  assert.match(sidepanelSource, /function scrollMessageStreamToBottom/);
  assert.match(sidepanelSource, /assistantMessageRoleLabel/);
  // The same bubble renderer and identity header are universal, not gated to Bot Mode.
  assert.match(sidepanelCss, /\.message\.assistant \.message-role/);
  assert.doesNotMatch(sidepanelCss, /\.bot-mode-engaged \.message\.(?:assistant|user)/);
});

test('group chats are separated from agent profiles in the side panel', () => {
  // Rosters split into agents + group chats; synced launch-room never counts as a profile.
  for (const source of [sidepanelSource]) {
    assert.match(source, /splitBotRosterRows/);
    assert.match(source, /botModeGroupChats|webBotModeGroupChats/);
    assert.match(source, /CANONICAL_FALLBACK_PROFILES/);
    assert.match(source, /CANONICAL_FALLBACK_GROUP_CHATS/);
  }
  // The synced group list stays separate from the agent roster. The selected
  // room uses the profile-scoped runtime bridge rather than a read-only guard.
  for (const source of [sidepanelSource]) {
    assert.doesNotMatch(source, /BOT_GROUP_CHATS_STORAGE_KEY/);
    assert.doesNotMatch(source, /createGroupChatDraft/);
    assert.doesNotMatch(source, /sourceId === 'device'/);
    assert.doesNotMatch(source, /persist(?:Web)?GroupChats/);
  }
  for (const id of ['botModeViewAgents', 'botModeViewGroups', 'botModeGroupList']) {
    assert.match(sidepanelHtml, new RegExp(`id=["']${id}["']`));
  }
  assert.match(sidepanelSource, /function setBotModeView/);
  assert.match(sidepanelSource, /function renderBotModeGroupChats/);
  assert.match(sidepanelSource, /activeGroupProjection/);
  assert.match(sidepanelSource, /function sendActiveGroupMessage/);
  assert.match(sidepanelSource, /createBotGroupRuntime/);
  assert.match(sidepanelSource, /persistGroupProjectionAppend/);
  assert.match(sidepanelSource, /Group chat opened/);
  assert.doesNotMatch(sidepanelSource, /Group chat is read only/);
  assert.doesNotMatch(sidepanelSource, /function openBotGroupChat[\s\S]{0,900}openHermesSession/);
});

test('the shared message renderer is the universal iMessage-style bubble layer', () => {
  // User bubbles: right-aligned accent bubble with tail corner (bottom-right).
  assert.match(sidepanelCss, /\.message\.user \{[^}]*align-self: flex-end/);
  assert.match(sidepanelCss, /\.message\.user \{[^}]*border-radius: 18px 18px 4px 18px/);
  assert.match(sidepanelCss, /\.message\.user \{[^}]*background: color-mix\(in srgb, var\(--hermes-user-bg[^}]*var\(--hermes-bubble-user-alpha\)/);
  // Assistant bubbles: left-aligned with tail corner (bottom-left).
  assert.match(sidepanelCss, /\.message\.assistant \{[^}]*align-self: flex-start/);
  assert.match(sidepanelCss, /\.message\.assistant \{[^}]*border-radius: 18px 18px 18px 4px/);
  // User role labels are hidden; assistant headers keep real agent identity.
  assert.match(sidepanelCss, /\.message\.user \.message-role \{ display: none/);
assert.match(sidepanelCss, /\.message\.assistant \.message-role \{ font: 700 calc\(9px \* var\(--hermes-text-zoom, 1\)\)\/1 var\(--hermes-font-mono\)/);
  assert.match(sidepanelSource, /function assistantMessageRoleLabel/);
  // Markdown/streaming pipeline stays intact underneath the bubble layer.
  assert.match(sidepanelSource, /patchRenderedMessageContent/);
  assert.match(sidepanelSource, /renderMarkdownSafe/);
});

test('refresh profiles spins its glyph with an honest tooltip and busy state', () => {
  assert.match(sidepanelHtml, /id="refreshProfilesButton"[^>]*data-i18n-tip="profile\.refresh_title"/s);
  assert.match(sidepanelHtml, /id="refreshProfilesButton"[\s\S]*?session-refresh-icon/);
  assert.match(sidepanelSource, /refreshProfilesButton[\s\S]*?classList\.add\('is-refreshing'\)/);
  assert.match(sidepanelSource, /refreshProfilesButton[\s\S]*?setAttribute\('aria-busy', 'true'\)/);
  assert.match(sidepanelCss, /#refreshProfilesButton\.is-refreshing \.session-refresh-icon \{ animation: sessionRefreshSpin/);
  assert.match(sidepanelCss, /@media \(prefers-reduced-motion: reduce\) \{[^}]*?#refreshProfilesButton\.is-refreshing \.session-refresh-icon \{ animation: none; \}/);
});

test('Bot Mode preserves existing agents when live gateway discovery fails', () => {
  const loadBody = sidepanelSource.match(/async function loadProfiles\([\s\S]*?(?=\nfunction profileSwitchDisplayName)/)?.[0] || '';
  assert.match(loadBody, /request\(WS_METHODS\.profilesList, \{ include_sessions: true \}\)/);
  assert.match(loadBody, /writeLastKnownRoster\(\{ agents: split\.agents, groupChats: split\.groupChats/);
  assert.match(loadBody, /Desktop profile sync unavailable/);
  assert.doesNotMatch(loadBody, /fetchRosterFromGateway/);
  assert.doesNotMatch(loadBody, /discoverRosterViaGatewayTab/);
  assert.doesNotMatch(loadBody, /Hermes profiles checked/);
});

test('Bot Mode renders agent welcome intro with Collapse font and avatar', () => {
  assert.match(sidepanelHtml, /id=["']botChatIntro["']/);
  assert.match(sidepanelHtml, /id=["']botChatIntroAvatar["']/);
  assert.match(sidepanelHtml, /id=["']botChatIntroTitle["']/);
  assert.match(sidepanelCss, /\.bot-chat-intro/);
  assert.match(sidepanelCss, /"Collapse"/);
  assert.match(sidepanelSource, /function renderBotChatIntro/);
  assert.match(sidepanelHtml, /id=["']botModeNewGroupButton["']/);
});

test('opening a bot resumes the confirmed canonical Bot Chat and never forks on lookup failure', () => {
  const openBody = sidepanelSource.match(/async function openBotProfile\([\s\S]*?(?=\nasync function )/)?.[0] || '';
  assert.match(openBody, /resolveBotChatAcrossRoutes\(row, \{/);
  assert.match(openBody, /restList: \(params\) => listBotChatRowsViaGateway\(params\.profile\)/);
  assert.match(openBody, /opened !== true && transport === 'dashboard-ws'[\s\S]*?openBotChat\('rest'\)/, 'a Bot Chat the socket cannot resume opens on the gateway routes');
  assert.match(openBody, /session\.list/);
  assert.match(openBody, /limit: 200/);
  assert.match(openBody, /id: canonical\.durableId/);
  assert.match(openBody, /No replacement was created/);
  assert.match(openBody, /preserving canonical identity/);
  assert.doesNotMatch(openBody, /listCanonicalBotChatViaGateway/);
  assert.doesNotMatch(openBody, /Bot REST resume fell through/);
  assert.doesNotMatch(openBody, /creating local fallback/);
});

test('the petdex never hangs a tile or requires a profile name before staging', () => {
  const iconBody = sidepanelSource.match(/async function petIconFor\([\s\S]*?\r?\n\}/)?.[0] || '';
  assert.match(iconBody, /PET_THUMB_TIMEOUT_MS/);
  assert.match(iconBody, /setTimeout/);
  assert.match(iconBody, /petIconJobs\.delete\(key\)/);
  const applyBody = sidepanelSource.match(/async function applyPetSelection\([\s\S]*?\r?\n\}/)?.[0] || '';
  assert.doesNotMatch(applyBody, /if \(!profile/);
  assert.match(applyBody, /petSelection\.slug/);
  assert.match(applyBody, /syncPetPickerState\(\)/);
});

test('leaving a Bot Mode group chat clears the composer cluster sizing', () => {
  const indicatorBody = sidepanelSource.match(/function renderActiveProfileIndicator\([\s\S]*?\r?\n\}/)?.[0] || '';
  assert.match(indicatorBody, /classList\.remove\('group-roster'\)/);
  assert.match(indicatorBody, /style\.maxWidth = ''/);
  assert.match(indicatorBody, /style\.flexBasis = ''/);
});

test('the signature display face lifts section headlines back to optical size', async () => {
  const appearanceSource = await read('extension/lib/appearance-preferences.mjs');
  assert.match(appearanceSource, /--hermes-display-scale/);
  assert.match(appearanceSource, /1\.3/);
  assert.match(sidepanelCss, /var\(--hermes-display-scale, 1\)/);
});

test('pet thumbs paint the first screenful eagerly and top up on open', () => {
  assert.match(sidepanelSource, /eager: index < 12/);
  assert.match(sidepanelSource, /function primePetThumbs/);
  assert.match(sidepanelSource, /primePetThumbs\(\)/);
  assert.match(sidepanelSource, /root: null, rootMargin/);
});

test('the profile switch menu pins its mode header above the scrolling list', () => {
  assert.match(sidepanelSource, /profile-switch-options/);
  assert.match(sidepanelCss, /\.profile-switch-modes \{[\s\S]*?flex: 0 0 auto/);
  assert.match(sidepanelCss, /\.profile-switch-options \{[\s\S]*?overflow-y: auto/);
  assert.match(sidepanelCss, /\.profile-switch-menu \{[\s\S]*?overflow: hidden/);
});

test('a Bot Chat created over REST sends only its title and source', () => {
  // A session authority mints the bot's own Bot Chat only for the body `hermes peer dm` sends. An id
  // or any other field leaves a plain API row that the first delivery moves aside, empty.
  const start = sidepanelSource.indexOf('async function createHermesBrowserSession(');
  const restCreate = sidepanelSource.slice(sidepanelSource.indexOf("apiFetch('/api/sessions', {", start), start + 12000);
  assert.match(sidepanelSource.slice(start, start + 12000), /const botChat = source === 'hermes_bot_mode';\s*const sessionId = botChat \? '' : makeBrowserSessionId\(\);/);
  assert.match(restCreate, /JSON\.stringify\(botChat \? \{ title, source: restSessionCreateSource\(settings\.sessionSource\) \} : \{\s*id: sessionId,/);
  // Without an id of its own the panel binds the id Hermes returns, or stops.
  assert.match(restCreate, /\(sessionId \? \{ id: sessionId,[^}]*\} : null\);\s*if \(!session\) throw new Error\('Hermes did not return the new Bot Chat\.'\);/);
});

test("a bot's own-key 401 names the profile and the .env line instead of a bare status", async () => {
  const { readFileSync } = await import('node:fs');
  const panel = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
  const lookup = panel.slice(panel.indexOf('async function listBotChatRowsViaGateway('), panel.indexOf('\n}\n', panel.indexOf('async function listBotChatRowsViaGateway(')));
  const hint = lookup.indexOf("response.status === 401 && name !== 'default'");
  assert.ok(hint > 0 && hint < lookup.indexOf('Bot Chat lookup failed'), 'checked before the generic failure');
  assert.match(lookup, /only with \$\{name\}'s own API_SERVER_KEY/);
});

test('the Bot Mode button shows from the first paint, and nothing can hide it, whatever an older build saved', () => {
  const button = sidepanelHtml.match(/<button id="botModeButton"[^>]*>/)?.[0] || '';
  assert.ok(button);
  assert.doesNotMatch(button, /\shidden(?=[\s>])/);
  assert.doesNotMatch(sidepanelSource, /botModeButton\.hidden\s*=/);
  assert.doesNotMatch(sidepanelSource, /botModeButton[^\n]*toggleAttribute\(['"]hidden/);
});

async function bootPanelWithStoredSettings(storedSettings) {
  const h = await createSettingsSaveHarness({ storage: { hermesBrowserSettings: storedSettings } });
  Object.assign(h.scope, {
    HERMES_BROWSER_INTRO_SEEN_STORAGE_KEY: 'hermesBrowserIntroSeen',
    TASK_STACKS_STORAGE_KEY: 'hermesBrowserTaskStacks',
    ROOM_EVENTS_STORAGE_KEY: 'hermesBrowserRoomEvents',
    window: h.document.defaultView,
    sidePanelParams: {},
    previousConversationScope: '',
    activeGroupProjection: null,
    activeGroupThreadId: '',
    fileHistoryRestoreGeneration: 0,
    renderedTranscriptKey: null,
    ensureContextMenuEditor: async () => null,
    renderBotChatIntro: () => undefined,
    appendBotModeAvatar: () => undefined,
    hydrateContextDeliveryState: async () => undefined,
    renderMessagesFromStorage: () => undefined,
    renderTaskStack: () => undefined,
    restoreComposerDraft: () => undefined,
    botModeRosterNote: '',
    botModeView: 'agents',
    syncPetPickerState: () => undefined,
  });
  h.scope.openPin = h.fn('createOpenPin')();
  h.scope.newBelowTracker = h.fn('createNewBelowTracker')();
  delete h.scope.renderBotModeRoster;
  await h.fn('loadSettings')();
  return h;
}

test('a panel booted with Bot Mode switched off by an older build still shows the Bot Mode button and lists the agents', async () => {
  const h = await bootPanelWithStoredSettings({ botModeEnabled: false, activeProfile: 'atlas' });
  try {
    assert.equal(h.scope.settings.botModeEnabled, false, 'the stale switch is what the panel booted with');
    assert.equal(h.scope.settings.activeProfile, 'atlas');
    const agent = (profileName) => ({
      profileName, title: '', description: '', preview: '',
      activity: { activeNow: false, lastActiveText: '' }, canonical: { preview: '' },
    });
    h.scope.botModeRoster = [agent('atlas'), agent('quill')];
    h.fn('renderBotModeRoster')();
    assert.equal(h.els.botModeButton.hidden, false);
    assert.equal(h.els.botModeButton.hasAttribute('hidden'), false);
    const rows = [...h.els.botModeRoster.querySelectorAll('.bot-mode-row')];
    assert.deepEqual(rows.map((row) => row.dataset.profile), ['atlas', 'quill']);
    assert.equal(rows[0].getAttribute('aria-selected'), 'true');
  } finally {
    h.close();
  }
});
