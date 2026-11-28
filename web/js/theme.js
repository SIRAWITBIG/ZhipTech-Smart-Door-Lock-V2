(() => {
  const system = matchMedia('(prefers-color-scheme: dark)');
  const allowed = ['light', 'dark', 'system'];
  let mode = 'system';
  try {
    const saved = localStorage.getItem('zdl-theme');
    if (allowed.includes(saved)) mode = saved;
  } catch { /* Storage can be disabled by the browser. */ }
  const apply = () => {
    document.documentElement.dataset.theme = mode === 'system' ? (system.matches ? 'dark' : 'light') : mode;
    document.documentElement.dataset.mode = mode;
    document.dispatchEvent(new Event('zdl-theme'));
  };
  window.zdlTheme = {
    get: () => mode,
    set: (next) => {
      if (!allowed.includes(next)) return;
      mode = next;
      try { localStorage.setItem('zdl-theme', mode); } catch { /* Keep the current tab's choice. */ }
      apply();
    },
  };
  system.addEventListener('change', apply);
  apply();
})();
