// =====================================================================
// D&D NOTIFICATION BELL
// Used by views/userAccess/dnd/piese/notifications.ejs
// - opens / closes the dark drawer under the bell
// - approve / reject / dismiss with fetch (the forms still work without JS)
// =====================================================================
(() => {
  document.querySelectorAll('[data-dnd-notify]').forEach((root) => {
    if (root.dataset.notifyReady) return;
    root.dataset.notifyReady = '1';

    const toggle = root.querySelector('[data-notify-toggle]');
    const panel = root.querySelector('[data-notify-panel]');
    const list = root.querySelector('[data-notify-list]');
    const empty = root.querySelector('[data-notify-empty]');
    const errorBox = root.querySelector('[data-notify-error]');
    const badge = root.querySelector('[data-notify-count]');
    const headCount = root.querySelector('[data-notify-head-count]');
    if (!toggle || !panel) return;

    // The drawer is fixed to the viewport (page frames may hide overflow), right under the bell.
    const place = () => {
      const rect = toggle.getBoundingClientRect();
      panel.style.top = `${Math.round(rect.bottom + 8)}px`;
      if (window.innerWidth <= 480) {
        panel.style.right = '';
        return;
      }
      panel.style.right = `${Math.max(16, Math.round(window.innerWidth - rect.right))}px`;
    };

    const setOpen = (isOpen) => {
      if (isOpen) place();
      panel.hidden = !isOpen;
      toggle.setAttribute('aria-expanded', String(isOpen));
    };

    toggle.addEventListener('click', (event) => {
      event.stopPropagation();
      setOpen(panel.hidden);
    });
    document.addEventListener('click', (event) => {
      if (!panel.hidden && !root.contains(event.target)) setOpen(false);
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !panel.hidden) {
        setOpen(false);
        toggle.focus();
      }
    });
    window.addEventListener('resize', () => { if (!panel.hidden) place(); });

    const setCount = (count) => {
      const value = Math.max(0, Number(count) || 0);
      badge.textContent = value > 99 ? '99+' : String(value);
      badge.hidden = value === 0;
      headCount.textContent = `${value} unresolved`;
      toggle.setAttribute('aria-label', value ? `Notifications (${value} unresolved)` : 'Notifications');
    };

    const showError = (text) => {
      errorBox.textContent = text;
      errorBox.hidden = !text;
    };

    list?.addEventListener('submit', async (event) => {
      const form = event.target.closest('[data-notify-action]');
      if (!form) return;
      event.preventDefault();
      const item = form.closest('[data-notify-item]');
      const buttons = item.querySelectorAll('button');
      buttons.forEach((button) => { button.disabled = true; });
      showError('');

      try {
        const response = await fetch(form.action, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { Accept: 'application/json' }
        });
        const data = await response.json().catch(() => ({ success: false }));

        // "missing" = already resolved elsewhere: the row goes away too.
        if (data.success || data.code === 'missing') {
          item.remove();
          if (data.count != null) setCount(data.count);
          if (empty) empty.hidden = !!list.querySelector('[data-notify-item]');
          if (data.code === 'no-character') showError(data.message);
          return;
        }
        buttons.forEach((button) => { button.disabled = false; });
        showError(data.message || 'Something went wrong. Try again.');
      } catch (error) {
        console.error('Notification error:', error);
        buttons.forEach((button) => { button.disabled = false; });
        showError('Check your connection and try again.');
      }
    });
  });
})();
