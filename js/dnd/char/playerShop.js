(() => {
  // Screens, nav and back button come from /js/dnd/shop/shopCommon.js
  const app = window.ShopApp.init({
    navForScreen: {
      shops: 'shops',
      shop: 'shop',
      'buy-items': 'shop',
      'sell-items': 'shop',
      'request-items': 'request-items'
    },
    backTargets: {
      shop: 'shops',
      'buy-items': 'shop',
      'sell-items': 'shop',
      'request-items': 'shops'
    },
    initial: 'shops'
  });

  // ==========================================
  // CAMPAIGN SWITCH (character in several campaigns)
  // ==========================================
  const campaignSwitch = document.getElementById('shop-campaign');
  campaignSwitch?.addEventListener('change', () => {
    window.location.href = `${campaignSwitch.dataset.campaignSwitch}?campaign=${encodeURIComponent(campaignSwitch.value)}`;
  });

  // ==========================================
  // LIST FILTERS (buy list + item request list)
  // ==========================================
  const bindListFilters = (list, search, category, emptyState) => {
    if (!list || !search || !category || !emptyState) return;
    const rows = [...list.querySelectorAll('.buy-item-row')];
    const filterItems = () => {
      const searchTerm = search.value.trim().toLowerCase();
      const selectedCategory = category.value;
      let visibleCount = 0;

      rows.forEach((row) => {
        const itemText = row.querySelector('.item-meta')?.textContent.toLowerCase() || '';
        const matchesSearch = itemText.includes(searchTerm);
        const matchesCategory = selectedCategory === 'all' || row.dataset.type === selectedCategory;
        row.hidden = !(matchesSearch && matchesCategory);
        if (!row.hidden) visibleCount += 1;
      });

      emptyState.hidden = !rows.length || visibleCount > 0;
    };

    search.addEventListener('input', filterItems);
    category.addEventListener('change', filterItems);
    filterItems();
  };

  const buyList = document.getElementById('buy-list');
  bindListFilters(
    buyList,
    document.getElementById('buy-search'),
    document.getElementById('buy-category'),
    document.getElementById('buy-empty-state')
  );

  // ==========================================
  // ITEM REQUEST (free item from the DM)
  // ==========================================
  // The dialog form posts to .../playerShop/:campaignId/request; the DM answers from the notification bell.
  const requestList = document.getElementById('request-list');
  const requestDialog = document.getElementById('request-dialog');
  bindListFilters(
    requestList,
    document.getElementById('request-search'),
    document.getElementById('request-category'),
    document.getElementById('request-empty-state')
  );

  if (requestList && requestDialog) {
    const requestForm = requestDialog.querySelector('form');
    requestList.addEventListener('click', (event) => {
      const button = event.target.closest('[data-request]');
      if (!button || button.disabled) return;
      const row = button.closest('.request-row');
      requestForm.elements.reference.value = row.dataset.reference;
      requestForm.elements.index.value = row.dataset.index;
      requestForm.elements.quantity.value = '1';
      requestForm.elements.note.value = '';
      requestDialog.querySelector('[data-request-item]').textContent = row.querySelector('.item-meta strong')?.textContent || 'this item';
      requestDialog.showModal();
    });
    requestDialog.querySelector('[data-request-cancel]')?.addEventListener('click', () => requestDialog.close());
    requestForm.addEventListener('submit', () => {
      requestForm.querySelector('button[type="submit"]').disabled = true;
    });
  }

  // ==========================================
  // NEGOTIATION (1d20)
  // ==========================================
  // The player confirms first (the owner may get upset). The server rolls the d20 and returns the
  // result + the new prices; DNDice (dnd-dice-system-3.js) only animates that exact roll.
  const dialog = document.getElementById('negotiate-dialog');
  const resultBox = document.getElementById('negotiation-result');
  let pendingRow = null;

  const showResult = (text, isError) => {
    if (!resultBox) return;
    resultBox.querySelector('p').textContent = text;
    resultBox.classList.toggle('shop-flash--error', !!isError);
    resultBox.hidden = false;
  };

  // prices: { "reference|index": { finalCp, final, base, changed } }
  const applyPrices = (list, prices) => {
    list?.querySelectorAll('.trade-row').forEach((row) => {
      const price = prices[row.dataset.key];
      if (!price) return;
      const base = row.querySelector('.trade-price__base');
      const final = row.querySelector('.trade-price__final');
      if (final) final.textContent = price.final;
      if (base) {
        base.textContent = price.base;
        base.hidden = !price.changed;
      }
    });
  };

  const markNegotiated = (row, data) => {
    row.querySelector('[data-negotiate]')?.remove();
    const meta = row.querySelector('.item-meta small');
    if (meta) {
      const badge = document.createElement('span');
      badge.className = `negotiated negotiated--${data.outcome}`;
      badge.textContent = `d20 ${data.roll}`;
      meta.append(' · ', badge);
    }
  };

  buyList?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-negotiate]');
    if (!button || button.disabled || !dialog) return;
    event.preventDefault();
    pendingRow = button.closest('.trade-row');
    dialog.querySelector('[data-negotiate-item]').textContent = pendingRow.querySelector('.item-meta strong')?.textContent || 'this item';
    dialog.returnValue = '';
    dialog.showModal();
  });

  dialog?.addEventListener('close', async () => {
    const row = pendingRow;
    pendingRow = null;
    if (dialog.returnValue !== 'roll' || !row) return;

    const button = row.querySelector('[data-negotiate]');
    if (button) button.disabled = true;

    try {
      const response = await fetch(buyList.dataset.negotiateUrl, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({
          reference: row.querySelector('input[name="reference"]').value,
          index: row.querySelector('input[name="index"]').value
        })
      });
      const data = await response.json().catch(() => ({ success: false, message: 'The negotiation failed. Try again.' }));
      if (!data.success) {
        if (button) button.disabled = false;
        showResult(data.message || 'The negotiation failed. Try again.', true);
        return;
      }

      if (window.DNDice) {
        await window.DNDice.roll({ dice: [{ sides: 20, count: 1, result: data.roll }] }, { label: 'Negotiation' })
          .catch((error) => console.error('DNDice:', error));
      }

      markNegotiated(row, data);
      applyPrices(buyList, data.buy || {});
      applyPrices(document.getElementById('sell-list'), data.sell || {});
      showResult(`You rolled ${data.roll}. ${data.message}`, data.outcome === 'markup');
    } catch (error) {
      console.error('Negotiation error:', error);
      if (button) button.disabled = false;
      showResult('The negotiation failed. Check your connection and try again.', true);
    }
  });

  // ==========================================
  // START SCREEN
  // ==========================================
  // Opened shop: the hash after an action (#buy-items / #sell-items) or the shop screen.
  const header = document.querySelector('.app-header');
  const hash = window.location.hash.replace('#', '');
  if (!app.showScreen(hash)) app.showScreen(header.dataset.initialScreen || 'shops');
})();
