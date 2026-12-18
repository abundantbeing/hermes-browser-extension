import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { appendGeneratedImageSourcesToMessages, firstResolvedImageSource, resolvedGeneratedImageSourcesFromMessages, resolvedGeneratedImageSourcesFromResult } from '../extension/lib/image-render.mjs';
import { acceptedTurnRecoveryPolicy } from '../extension/lib/turn-recovery.mjs';


const sidepanelSource = readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const cssSource = readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');

test('generated images open in an accessible lightbox with a download action', () => {
  assert.match(sidepanelSource, /function openGeneratedImageLightbox/);
  assert.match(sidepanelSource, /generated-image-lightbox/);
  assert.match(sidepanelSource, /download/);
  assert.match(sidepanelSource, /download\.target = '_blank'/);
  assert.match(sidepanelSource, /download\.rel = 'noopener noreferrer'/);
  assert.match(sidepanelSource, /els\.messages\.addEventListener\('click'/);
});

test('side-panel user image attachments render inside the sent user message', () => {
  assert.match(sidepanelSource, /appendUserImageAttachments/);
  assert.match(sidepanelSource, /attachments:\s*preparedAttachments/);
  assert.match(cssSource, /\.user-message-images\s*\{/);
  assert.match(cssSource, /\.user-message-image-open\s*\{/);
});

test('generated image result is handed to the existing animation before final inline rendering', () => {
  assert.match(sidepanelSource, /settleTurnImages/);
  assert.match(sidepanelSource, /imageGenerationPlaceholders/);
  assert.match(sidepanelSource, /extractRenderableImageSource/);
  assert.match(sidepanelSource, /placeholder\._reveal/);
  assert.match(sidepanelSource, /generated-image-revealing/);
  assert.match(sidepanelSource, /naturalWidth\s*\/\s*image\.naturalHeight/);
  assert.match(cssSource, /\.generated-image-reveal-source/);
  assert.match(cssSource, /\.image-gen-placeholder\.generated-image-revealing/);
});

test('ordinary tool events never touch the image placeholders, and the turn settles them once', () => {
  assert.match(
    sidepanelSource,
    /if \(\/image_generate\/i\.test\(tool\?\.rawName \|\| ''\) \|\| isVideoGenerationTool\(tool\?\.rawName\)\) \{\s*rememberImageActivity\(tool\);\s*setToolActivity\(node, tool\);\s*\}/,
  );
  assert.match(sidepanelSource, /await settleTurnImages\(node, \{ content: pending, imageSources \}\);/);
  assert.match(sidepanelSource, /setToolActivity\(node, null\);\s*node\.classList\.remove\('image-cards-pending'\);\s*node\.hermesStreaming = false;/);
  assert.match(sidepanelSource, /function dropUnrevealedImagePlaceholders/);
});

test('placeholder and final image support landscape square portrait and natural dimensions', () => {
  assert.match(cssSource, /\.image-gen-placeholder-square(?:,\s*[^{]+)?\s*\{[^}]*aspect-ratio:\s*1/s);
  assert.match(cssSource, /\.image-gen-placeholder-portrait(?:,\s*[^{]+)?\s*\{[^}]*aspect-ratio:\s*9\s*\/\s*16/s);
  assert.match(sidepanelSource, /style\.aspectRatio\s*=\s*String\(naturalRatio\)/);
  assert.match(sidepanelSource, /--image-gen-natural-ratio/);
});

test('generated-image and seeded VHS diffusion styles are responsive and motion-safe', () => {
  assert.match(cssSource, /\.generated-image\s*\{/);
  assert.match(cssSource, /\.generated-image img\s*\{/);
  assert.match(cssSource, /\.image-gen-placeholder(?:,\s*[^{]+)?\s*\{/);
  assert.match(cssSource, /\.image-gen-diffusion-canvas\s*\{/);
  assert.match(cssSource, /\.image-gen-vhs\s*\{/);
  assert.match(cssSource, /\.image-gen-vhs::before/);
  assert.match(cssSource, /\.image-gen-vhs::after/);
  assert.match(cssSource, /repeating-linear-gradient/);
  assert.match(cssSource, /steps\(/);
  assert.match(cssSource, /imageGenVhsTracking/);
  assert.match(cssSource, /imageGenVhsDropout/);
  assert.doesNotMatch(cssSource, /image-gen-reticle|image-gen-scanline/);
  assert.match(cssSource, /\.generated-image-lightbox\s*\{/);
  assert.match(cssSource, /prefers-reduced-motion: reduce/);
});

test('history hydration keeps recovered safe image sources in the assistant bubble', () => {
  const source = 'https://cdn.example/recovered.png';
  const once = appendGeneratedImageSourcesToMessages([
    { role: 'user', content: 'make an image' },
    { role: 'assistant', content: 'Done.' },
  ], [source, source, 'C:\\\\Users\\\\Jaybo\\\\recovered.png']);
  assert.match(once[1].content, /Done\.\s+!\[Generated image\]\(https:\/\/cdn\.example\/recovered\.png\)/);
  assert.deepEqual(appendGeneratedImageSourcesToMessages(once, [source]), once);
});

test('recovery stays open long enough for slow accepted image turns without replaying the prompt', () => {
  const policy = acceptedTurnRecoveryPolicy({ attempt: 8 });
  assert.ok(policy.maxDurationMs >= 120_000);
  assert.ok(policy.delayMs <= 4_000);
  assert.equal(policy.shouldContinue, true);
  assert.match(sidepanelSource, /acceptedTurnRecoveryPolicy/);
  assert.match(sidepanelSource, /imageSources/);
});

test('recovered image_generate results keep safe image sources and reject host file paths', () => {
  const result = JSON.stringify({ success: true, image: 'https://cdn.example/generated.png' });
  assert.equal(firstResolvedImageSource(result), '');
  assert.deepEqual(resolvedGeneratedImageSourcesFromResult(result), ['https://cdn.example/generated.png']);
  assert.deepEqual(resolvedGeneratedImageSourcesFromResult({ success: true, image: 'C:\\\\Users\\\\Jaybo\\\\image.png' }), []);
  assert.deepEqual(resolvedGeneratedImageSourcesFromMessages([
    { role: 'assistant', tool_calls: [{ function: { name: 'image_generate', result } }] },
  ]), ['https://cdn.example/generated.png']);
});

test('a picture is never shown twice: the reply keeps its copy hidden while its cards reveal', () => {
  // Every inline form a generated picture takes, including the chip before it loads.
  const rule = /\.image-cards-pending \.message-content :is\(([^)]*\([^)]*\))*[^)]*\)\s*\{\s*display: none;/.exec(cssSource);
  assert.ok(rule, 'sidepanel.css hides inline pictures while cards are pending');
  for (const selector of ['.generated-image', '.generated-image-inspectable', 'img[data-slot="aui_generated-image"]', '.session-media[data-session-media="image"]', '.artifact-card']) {
    assert.ok(rule[0].includes(selector), `${selector} waits for the cards`);
  }
  // While the cards reveal, the finished reply text shows, not what the pacer had typed.
  assert.match(sidepanelSource, /if \(node\.classList\.contains\('image-cards-pending'\)\) setMessageContent\(node, pending\);\s*await settleTurnImages\(/);
  // The mark comes off at every end of a turn, so a settled reply always shows its pictures.
  assert.match(sidepanelSource, /node\.classList\.remove\('image-cards-pending'\);\s*node\.hermesStreaming = false;\s*setMessageContent\(node, pending\);/);
  assert.match(sidepanelSource, /setToolActivity\(node, null, \{ settle: true \}\);\s*node\.classList\.remove\('image-cards-pending'\);/);
});
