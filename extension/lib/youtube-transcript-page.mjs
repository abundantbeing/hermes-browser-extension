export const YOUTUBE_TRANSCRIPT_PANEL_SELECTOR = 'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"]';
export const YOUTUBE_TRANSCRIPT_SEGMENT_SELECTOR = 'ytd-transcript-segment-renderer, transcript-segment-view-model';
export const YOUTUBE_TRANSCRIPT_TIMESTAMP_SELECTOR = '.segment-timestamp, [class*="Timestamp"]';
export const YOUTUBE_TRANSCRIPT_TEXT_SELECTOR = '.segment-text, [class*="SegmentText"]';
export const YOUTUBE_TRANSCRIPT_OPEN_SELECTOR = 'ytd-video-description-transcript-section-renderer button';
export const YOUTUBE_TRANSCRIPT_CLOSE_SELECTOR = '#visibility-button button';
export const YOUTUBE_TRANSCRIPT_PANEL_WAIT_MS = 5_000;
const PANEL_EXPANDED = 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED';
const PANEL_HIDDEN = 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN';

export function transcriptTimestampSeconds(value = '') {
  const parts = String(value || '').trim().split(':').map((part) => Number(part));
  if (!parts.length || parts.some((part) => !Number.isFinite(part))) return 0;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

export function transcriptPanelSegments(doc) {
  return Array.from(doc?.querySelectorAll?.(YOUTUBE_TRANSCRIPT_SEGMENT_SELECTOR) || [])
    .map((node) => {
      const stamp = String(node.querySelector?.(YOUTUBE_TRANSCRIPT_TIMESTAMP_SELECTOR)?.textContent || '').trim();
      const textNode = node.querySelector?.(YOUTUBE_TRANSCRIPT_TEXT_SELECTOR);
      const raw = textNode ? String(textNode.textContent || '') : String(node.textContent || '').replace(stamp, '');
      return { start: transcriptTimestampSeconds(stamp), duration: 0, text: raw.replace(/\s+/g, ' ').trim() };
    })
    .filter((segment) => segment.text);
}

function closeTranscriptPanel(doc) {
  const panel = doc.querySelector(YOUTUBE_TRANSCRIPT_PANEL_SELECTOR);
  const close = panel?.querySelector?.(YOUTUBE_TRANSCRIPT_CLOSE_SELECTOR);
  if (close) {
    close.click();
    return;
  }
  panel?.setAttribute?.('visibility', PANEL_HIDDEN);
}

export async function readYoutubeTranscriptPanel(doc, {
  waitMs = YOUTUBE_TRANSCRIPT_PANEL_WAIT_MS,
  pollMs = 150,
  now = () => Date.now(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const shown = transcriptPanelSegments(doc);
  if (shown.length) return { ok: true, source: 'page-transcript', language: '', segments: shown };
  const open = doc?.querySelector?.(YOUTUBE_TRANSCRIPT_OPEN_SELECTOR);
  if (!open) return { ok: false, reason: 'no_transcript_panel', source: 'page-transcript' };
  const wasOpen = doc.querySelector(YOUTUBE_TRANSCRIPT_PANEL_SELECTOR)?.getAttribute?.('visibility') === PANEL_EXPANDED;
  open.click();
  try {
    const deadline = now() + waitMs;
    for (;;) {
      const segments = transcriptPanelSegments(doc);
      if (segments.length) return { ok: true, source: 'page-transcript', language: '', segments };
      if (now() >= deadline) return { ok: false, reason: 'empty_transcript_panel', source: 'page-transcript' };
      await sleep(pollMs);
    }
  } finally {
    if (!wasOpen) closeTranscriptPanel(doc);
  }
}

export const YOUTUBE_TRANSCRIPT_PAGE_API = Object.freeze({
  readPanel: readYoutubeTranscriptPanel,
  panelSegments: transcriptPanelSegments,
});
