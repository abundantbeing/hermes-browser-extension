import { arrowStep } from './arrow-step.mjs';

export function mountSelectCards({ select, container, cardClass = 'select-card', preview = () => null, label = (option) => option.textContent } = {}) {
  if (!select || !container) return null;
  const doc = select.ownerDocument;
  select.hidden = true;
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');
  container.setAttribute('role', 'radiogroup');
  const ariaLabel = select.getAttribute('aria-label');
  if (ariaLabel && !container.hasAttribute('aria-label') && !container.hasAttribute('aria-labelledby')) container.setAttribute('aria-label', ariaLabel);

  function build() {
    const cards = [...select.options].map((option) => {
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = cardClass;
      button.setAttribute('role', 'radio');
      button.dataset.selectCard = option.value;
      const art = preview(option.value, option);
      if (art) button.append(art);
      const name = doc.createElement('span');
      name.className = `${cardClass}-name`;
      name.textContent = label(option);
      const check = doc.createElement('span');
      check.className = 'presentation-card-check';
      check.setAttribute('aria-hidden', 'true');
      button.append(name, check);
      return button;
    });
    container.replaceChildren(...cards);
    sync();
  }

  function sync() {
    for (const button of container.querySelectorAll('[data-select-card]')) {
      const on = button.dataset.selectCard === select.value;
      button.setAttribute('aria-checked', String(on));
      button.classList.toggle('selected', on);
      button.tabIndex = on ? 0 : -1;
    }
  }

  function choose(value) {
    if (select.value === value) {
      sync();
      return;
    }
    select.value = value;
    sync();
    select.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));
  }

  container.addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-select-card]');
    if (button && container.contains(button)) choose(button.dataset.selectCard);
  });
  container.addEventListener('keydown', (event) => {
    const step = arrowStep(event.key, doc);
    if (!step) return;
    const buttons = [...container.querySelectorAll('[data-select-card]')];
    const index = buttons.indexOf(doc.activeElement);
    if (index < 0) return;
    event.preventDefault();
    const next = buttons[(index + step + buttons.length) % buttons.length];
    next.focus();
    choose(next.dataset.selectCard);
  });
  select.addEventListener('change', sync);
  build();
  return { sync, rebuild: build };
}
