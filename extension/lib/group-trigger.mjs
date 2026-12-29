export const GROUP_TRIGGER_MAX_FACES = 3;

function clean(value) {
  return String(value ?? '').trim();
}

export function groupTriggerFor(room, nameOf = (name) => name) {
  if (!room || !clean(room.id)) return null;
  const members = (Array.isArray(room.members) ? room.members : [])
    .map((member) => clean(typeof member === 'string' ? member : member?.name || member?.profile))
    .filter(Boolean);
  const name = clean(room.displayName) || clean(room.title) || clean(room.id);
  return {
    id: clean(room.id),
    name,
    members,
    memberNames: members.map((member) => clean(nameOf(member)) || member),
  };
}

export function groupTriggerSignature(group) {
  return group ? JSON.stringify(['group', group.id, group.name, group.members, group.memberNames]) : '';
}

export function groupTriggerText(group, t = (key) => key) {
  if (!group) return { label: '', hint: '' };
  const label = t('agent_menu.group_trigger', { name: group.name });
  const hint = group.memberNames.length ? `${t('history.open')} · ${group.memberNames.join(', ')}` : t('history.open');
  return { label, hint };
}

export function applyGroupTrigger(button, group, { renderFace = () => {} } = {}) {
  if (!button) return false;
  const doc = button.ownerDocument;
  let slot = button.querySelector(':scope > .agent-menu-group');
  if (!group) {
    slot?.remove();
    delete button.dataset.trigger;
    return false;
  }
  if (!slot) {
    slot = doc.createElement('span');
    slot.className = 'agent-menu-group';
    slot.setAttribute('aria-hidden', 'true');
    button.append(slot);
  }
  const faces = doc.createElement('span');
  faces.className = 'agent-menu-group-faces';
  group.members.slice(0, GROUP_TRIGGER_MAX_FACES).forEach((member, index) => {
    const face = doc.createElement('span');
    face.className = 'agent-menu-group-face';
    face.dataset.profile = member;
    renderFace(face, member, group.memberNames[index] || member);
    faces.append(face);
  });
  const title = doc.createElement('span');
  title.className = 'agent-menu-group-name';
  title.textContent = group.name;
  slot.replaceChildren(faces, title);
  button.dataset.trigger = 'group';
  return true;
}
