function initFeatureDescriptions() {
  document
    .querySelectorAll(
      '#actions .compact-action .feature-description'
    )
    .forEach((description) => {
      const action = description.closest('.compact-action');
      const toggle = action?.querySelector(
        '.feature-description__toggle'
      );

      if (!toggle) return;

      // Butonul apare doar dacă textul nu încape complet în varianta restrânsă.
      // Se recalculează la fiecare redimensionare: pe telefon secțiunea Actions poate fi
      // ascunsă la încărcare (taburile de secțiuni), iar atunci înălțimile sunt 0.
      const refreshToggle = () => {
        const isExpanded = toggle.getAttribute('aria-expanded') === 'true';
        if (isExpanded) {
          toggle.hidden = false;
          return;
        }
        // Element invizibil (display: none): nu putem măsura, păstrăm starea curentă.
        if (!description.getClientRects().length) return;
        toggle.hidden =
          description.scrollHeight <= description.clientHeight + 1;
      };

      refreshToggle();
      if ('ResizeObserver' in window) {
        new ResizeObserver(refreshToggle).observe(description);
      } else {
        window.addEventListener('resize', refreshToggle);
      }

      toggle.addEventListener('click', () => {
        const isExpanded =
          toggle.getAttribute('aria-expanded') === 'true';

        // Dacă era extins, îl restrângem.
        // Dacă era restrâns, îl extindem.
        description.classList.toggle(
          'is-collapsed',
          isExpanded
        );

        toggle.setAttribute(
          'aria-expanded',
          String(!isExpanded)
        );

        toggle.textContent = isExpanded
          ? 'Vezi mai mult'
          : 'Arată mai puțin';
      });
    });
}

if (document.readyState === 'loading') {
  document.addEventListener(
    'DOMContentLoaded',
    initFeatureDescriptions
  );
} else {
  initFeatureDescriptions();
}
