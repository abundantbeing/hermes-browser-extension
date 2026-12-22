(() => {
  let style = 'new';
  let backdropOff = false;
  try {
    if (globalThis.localStorage?.getItem('hermesBrowserPanelStyle') === 'classic') style = 'classic';
    backdropOff = globalThis.localStorage?.getItem('hermesBrowserBackdropOff') === 'true';
  } catch {
    style = 'new';
  }
  document.documentElement.dataset.panelStyle = style;
  if (backdropOff) {
    document.documentElement.dataset.backdrop = 'off';
    document.documentElement.dataset.backdropImage = 'off';
  }
})();
