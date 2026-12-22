import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadPanelDom } from '../scripts/check-layout-guards.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const FACES = {
  'top bar': ['#agentMenuAvatar'],
  'active agent': ['#activeProfileIndicator'],
  'agent menu row': ['#agentMenuList', '<div class="agent-menu-row-wrap"><button class="agent-menu-row"><span class="agent-menu-face" data-face></span></button></div>'],
  'agent menu choice': ['#agentMenuChoiceFace'],
  'agent switch': ['body', '<div><button class="profile-switch-option"><span data-face></span></button></div>'],
  'reply header': ['#messages', '<div class="message-row assistant"><article class="message assistant"><div class="message-role reply-agent-header"><span class="reply-agent-avatar" data-face></span></div></article></div>'],
  'group reply': ['#messages', '<div class="message-row assistant"><article class="message assistant"><div class="message-role"><span class="room-avatar" data-face></span></div></article></div>'],
  'group reply button': ['#messages', '<div class="message-row assistant"><article class="message assistant"><div class="message-role"><button class="room-avatar room-avatar-button pixel-icon-button" data-face></button></div></article></div>'],
  'group faces': ['body', '<span class="face-stack face-stack-preview"><span data-face></span></span>'],
  'new chat': ['#botChatIntroAvatar'],
  'opening a chat': ['#botModeLoadingAvatar'],
  'Edit profile': ['#botModeSheetAvatarPreview'],
  'Edit profile title': ['#botModeSheetHeadFace'],
  'Settings': ['body', '<div class="agent-roster-preview-row"><span class="bot-mode-avatar bot-mode-avatar-mini" data-face></span></div>'],
};

for (const look of ['new', 'classic']) {
  test(`a pet fills its face with no ring, circle, background or shadow in the ${look} look`, () => {
    const { window } = loadPanelDom('extension/sidepanel.html', { look });
    const { document } = window;
    for (const [name, [selector, markup]] of Object.entries(FACES)) {
      const host = document.querySelector(selector);
      assert.ok(host, `${name}: ${selector} is in the panel`);
      let face = host;
      if (markup) {
        const box = document.createElement('div');
        box.innerHTML = markup;
        host.append(box.firstElementChild);
        face = document.querySelector('[data-face]');
        face.removeAttribute('data-face');
      }
      const canvas = document.createElement('canvas');
      canvas.className = 'pet-sprite';
      face.replaceChildren(canvas);
      const before = window.getComputedStyle(face);
      const size = [before.width, before.height];
      face.classList.add('has-pet');
      const style = window.getComputedStyle(face);
      assert.deepEqual([style.borderTopWidth, Number.parseFloat(style.borderTopLeftRadius || style.borderRadius), style.backgroundColor, style.backgroundImage, style.boxShadow, style.filter], ['0px', 0, 'rgba(0, 0, 0, 0)', 'none', 'none', 'none'], `${name}: nothing is drawn around the pet`);
      if (style.display !== 'none') {
        assert.match(style.width, /^\d+(\.\d+)?px$/, `${name}: the face has its own width`);
        assert.equal(style.width, style.height, `${name}: the face is as wide as it is high`);
      }
      if (/px$/.test(size[0])) assert.deepEqual([style.width, style.height], size, `${name}: a pet takes the same room as the normal face`);
      const sprite = window.getComputedStyle(canvas);
      assert.deepEqual([sprite.display, sprite.width, sprite.height, sprite.filter, sprite.imageRendering], ['block', '100%', '100%', 'none', 'pixelated'], `${name}: the pet fills the face`);
    }
  });
}

test('the pet styles never bring a shadow and stay the last word', () => {
  const css = read('extension/lib/pets.css');
  for (const [, value] of css.matchAll(/(?:box-shadow|filter|text-shadow)\s*:\s*([^;]+);/g)) assert.match(value, /^none( !important)?$/);
  assert.doesNotMatch(css, /border-radius:\s*(50%|999px|100%)/);
  const links = [...read('extension/sidepanel.html').matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(links.at(-1), 'lib/pets.css');
});

test('pets are always drawn by the one stage, never as a plain picture of the sheet', () => {
  const js = read('extension/sidepanel.js');
  assert.doesNotMatch(js, /spritesheet/i);
  assert.equal((js.match(/createPets\(/g) || []).length, 1);
  assert.doesNotMatch(read('extension/lib/pet-stage.mjs'), /setInterval|requestAnimationFrame/);
});
