export function placeContextControls({ style, preview, scopeMenu, previewSlot, scopeView, anchor } = {}) {
  const inMenu = style === 'new';
  if (inMenu) {
    if (preview && previewSlot && preview.parentElement !== previewSlot) previewSlot.append(preview);
    if (scopeMenu && scopeView && scopeMenu.parentElement !== scopeView) scopeView.append(scopeMenu);
  } else if (anchor) {
    if (preview && preview.nextElementSibling !== anchor) anchor.before(preview);
    if (scopeMenu && anchor.nextElementSibling !== scopeMenu) anchor.after(scopeMenu);
  }
  if (preview) preview.hidden = true;
  if (scopeMenu) scopeMenu.hidden = true;
  return inMenu ? 'menu' : 'row';
}

export function pageContextUnreadable(pageContext = null) {
  const pc = pageContext;
  return Boolean(pc && (pc.restricted || pc.skipped === true || pc.ok === false || pc.meta?.siteAdapter?.suppressed));
}

export function attachPageRowState({ chatOnly = false, gateAllowed = true, pageTitle = '', chipLabel = '', restricted = false, chatOnlyText = '', blockedText = '' } = {}) {
  if (chatOnly) return { detail: chatOnlyText, restricted: false };
  if (!gateAllowed) return { detail: blockedText || chipLabel, restricted: true };
  if (restricted) return { detail: [pageTitle, chipLabel].filter(Boolean).join(' · '), restricted: true };
  return { detail: pageTitle || chipLabel, restricted: false };
}

export function contextChipRowState({ pageTitle = '', chipLabel = '', restricted = false } = {}) {
  const title = String(pageTitle || '').replace(/\s+/g, ' ').trim();
  return { title, stats: String(chipLabel || '').trim(), restricted: Boolean(restricted) };
}

export function attachTabsRowState({ chatOnly = false, label = '', detail = '', inPrompt = 0, total = 0 } = {}) {
  return {
    hidden: Boolean(chatOnly),
    label,
    detail,
    count: total > 0 ? `${inPrompt}/${total}` : '',
  };
}
