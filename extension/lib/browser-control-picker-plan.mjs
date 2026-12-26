function check(condition) {
  if (!condition) throw new Error('Invalid picker plan or observation');
}

const text = value => typeof value === 'string' && value.trim().length > 0;

function record(value, keys) {
  check(value && typeof value === 'object' && Reflect.ownKeys(value).length === keys.length
    && keys.every(key => Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value')));
}

function inspect(state) {
  record(state, ['scopeId', 'targetId', 'complete', 'options']);
  check(text(state?.scopeId) && text(state.targetId) && state.complete === true && Array.isArray(state.options));
  const choices = new Map();
  for (const option of state.options) {
    record(option, ['label', 'selected', 'hidden', 'disabled']);
    check(text(option.label) && !choices.has(option.label) && typeof option.selected === 'boolean'
      && typeof option.hidden === 'boolean' && typeof option.disabled === 'boolean');
    choices.set(option.label, option);
  }
  return choices;
}

/**
 * Pure additive street selection, not an approval source. Supply plain data with
 * full opaque scope (including document/frame) and target identities, and the
 * complete ordered catalog, not just filtered search results. Already selected
 * requests need no action. The trusted caller owns single-use approval, supplies
 * the exact binding reference and fresh permission at both checks, and discards
 * the operation on any exception. match accepts only the exact candidate list;
 * its returned verifier must receive a fresh post-action snapshot to advance.
 */
export function createPickerPlan(initial, values) {
  check(Array.isArray(values) && values.length >= 2 && values.length <= 20 && new Set(values).size === values.length);
  const choices = inspect(initial);
  for (const value of values) {
    const option = choices.get(value);
    check(text(value) && value.length <= 128 && option && !option.disabled && !option.hidden);
  }
  const options = Object.freeze(Array.from(choices.values(), ({ label, disabled, hidden, selected }) =>
    Object.freeze({ label, disabled, hidden, selected })));
  const { scopeId, targetId } = initial;
  const binding = Object.freeze({
    initial: Object.freeze({ scopeId, targetId, complete: true, options }),
    values: Object.freeze([...values]),
  });
  const pending = values.filter(value => !choices.get(value).selected);

  function validate(state, count, access) {
    record(access, ['approvedBinding', 'permitted']);
    check(access.approvedBinding === binding && access.permitted === true);
    const live = inspect(state);
    check(state.scopeId === scopeId && state.targetId === targetId && live.size === options.length);
    const added = new Set(pending.slice(0, count));
    options.forEach((original, i) => {
      const current = state.options[i];
      check(current.label === original.label && current.hidden === original.hidden
        && current.disabled === original.disabled && current.selected === (original.selected || added.has(original.label)));
    });
  }

  function step(index) {
    if (index === pending.length) return Object.freeze({ done: true });
    const next = pending[index];
    function match(before, results, access) {
      validate(before, index, access);
      check(Array.isArray(results) && results.length === 1);
      const hit = results[0];
      record(hit, ['label', 'visible', 'verified', 'disabled']);
      check(hit.label === next && hit.visible === true && hit.verified === true && hit.disabled === false);
      return function verify(after, currentAccess) {
        validate(after, index + 1, currentAccess);
        return step(index + 1);
      };
    }
    return Object.freeze({ binding, next, match });
  }
  return step(0);
}
