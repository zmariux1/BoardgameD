// =====================================================================
// CLASS FEATURE USES (charSheet.ejs -> #actions .resource-boxes--uses)
// Empty box = spend one use, filled box = restore one.
// Saves with fetch (no page reload); without JS the form posts and the
// server redirects back to #actions (charSheetFeatureUsesUp).
// =====================================================================
(() => {
  const actions = document.getElementById('actions');
  if (!actions) return;

  const renderBoxes = (form, used) => {
    const boxes = Array.from(form.querySelectorAll('.resource-box'));
    const featureName = (form.getAttribute('aria-label') || '').split(':')[0];
    boxes.forEach((box, position) => {
      const isUsed = position < used;
      const featureIndex = String(box.value || '').split(':')[0];
      box.classList.toggle('is-filled', isUsed);
      box.value = `${featureIndex}:${isUsed ? -1 : 1}`;
      box.setAttribute('aria-label', `${isUsed ? 'Restore' : 'Use'} ${featureName}`);
    });
    form.dataset.used = String(used);
    form.setAttribute('aria-label', `${featureName}: ${used} of ${boxes.length} uses spent`);
  };

  actions.addEventListener('submit', async (event) => {
    const form = event.target.closest('.resource-boxes--uses');
    const box = event.submitter;
    if (!form || !box || !box.matches('.resource-box')) return;
    event.preventDefault();
    if (form.dataset.saving === 'true') return; // one tap at a time

    const body = new URLSearchParams({ featureUse: box.value });
    form.dataset.saving = 'true';
    form.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch(form.action, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body
      });
      let result = {};
      try { result = await response.json(); } catch (error) { /* not JSON */ }
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Could not save the feature use.');
      }
      renderBoxes(form, Number(result.used) || 0);
    } catch (error) {
      console.error('[FEATURE USES]', error);
      window.alert(error.message);
    } finally {
      delete form.dataset.saving;
      form.removeAttribute('aria-busy');
    }
  });
})();
