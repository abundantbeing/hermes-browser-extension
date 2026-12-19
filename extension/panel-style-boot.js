(() => {
  let style = 'new';
  try {
    if (globalThis.localStorage?.getItem('hermesBrowserPanelStyle') === 'classic') style = 'classic';
  } catch {
    style = 'new';
  }
  document.documentElement.dataset.panelStyle = style;
})();
