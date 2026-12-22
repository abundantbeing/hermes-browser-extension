const DONE_STATUSES = new Set(['ready', 'legacy', 'fallback', 'observed', 'skipped']);
const FAILED_STATUSES = new Set(['error', 'unreachable', 'unconfigured', 'blocked']);

export function startupStepRows(view, translate = (text) => text) {
  const steps = Array.isArray(view?.steps) ? view.steps : [];
  const ready = Boolean(view?.ready);
  const settled = ready || view?.phase === 'setup-needed' || view?.phase === 'error' || Boolean(view?.errored);
  let activeSeen = false;
  return steps.map((step) => {
    let state = 'pending';
    if (ready || DONE_STATUSES.has(step.status)) state = 'done';
    else if (FAILED_STATUSES.has(step.status)) state = 'failed';
    else if (!settled && !activeSeen && (step.status === 'active' || step.status === 'pending')) {
      state = 'active';
      activeSeen = true;
    }
    return { key: step.key, label: translate(step.label || step.key || ''), state };
  });
}

export function renderStartupRail(list, view, translate) {
  if (!list) return [];
  const rows = startupStepRows(view, translate);
  const doc = list.ownerDocument;
  const items = [...list.children];
  rows.forEach((row, index) => {
    let item = items[index];
    if (!item || item.dataset.key !== row.key) {
      item = doc.createElement('li');
      item.className = 'startup-rail-step';
      item.dataset.key = row.key;
      const mark = doc.createElement('span');
      mark.className = 'startup-rail-mark';
      const name = doc.createElement('span');
      name.className = 'startup-rail-label';
      item.append(mark, name);
      if (items[index]) items[index].replaceWith(item);
      else list.append(item);
    }
    item.dataset.state = row.state;
    const name = item.querySelector('.startup-rail-label');
    if (name.textContent !== row.label) name.textContent = row.label;
  });
  for (const extra of [...list.children].slice(rows.length)) extra.remove();
  return rows;
}
