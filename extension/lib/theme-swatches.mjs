import { escapeHtml } from './common.mjs';
import { themePreviewForMode } from './appearance-themes.mjs';

export function themePreviewStyle(preview) {
  return `--preview-bg:${preview.bg};--preview-panel:${preview.panel};--preview-text:${preview.text};--preview-muted:${preview.muted};--preview-accent:${preview.accent};`;
}

export function themeSwatchHtml(theme, { selected = false, focusable = selected, mode = 'dark', attribute = 'data-theme' } = {}) {
  const style = themePreviewStyle(themePreviewForMode(theme, mode));
  return `
    <button class="theme-card${selected ? ' selected' : ''}" type="button" ${attribute}="${escapeHtml(theme.value)}" data-radio-key="${escapeHtml(`theme:${theme.value}`)}" role="radio" aria-checked="${selected}" tabindex="${focusable ? 0 : -1}" aria-label="${escapeHtml(theme.name)}" title="${escapeHtml(`${theme.name}: ${theme.description || ''}`)}" style="${escapeHtml(style)}">
      <span class="theme-preview" aria-hidden="true"><span></span><span></span><span></span></span>
      <span class="theme-card-copy"><strong>${escapeHtml(theme.name)}</strong></span>
      <span class="theme-check" aria-hidden="true"></span>
    </button>`;
}

export function replaceRadioGroupHtml(container, html) {
  if (!container) return;
  const active = container.ownerDocument?.activeElement;
  const key = active && container.contains(active) ? active.dataset?.radioKey || '' : '';
  container.innerHTML = html;
  if (!key) return;
  [...container.querySelectorAll('[data-radio-key]')].find((node) => node.dataset.radioKey === key)?.focus();
}
