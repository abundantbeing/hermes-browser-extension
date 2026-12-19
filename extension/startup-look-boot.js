(() => {
  let style = 'logo';
  try {
    if (globalThis.localStorage?.getItem('hermesBrowserLoadingStyle') === 'wing') style = 'wing';
  } catch {
    style = 'logo';
  }
  document.documentElement.dataset.loadingStyle = style;
})();
