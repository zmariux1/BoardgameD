(() => {
  const backTargets = {
    shops: 'welcome',
    'item-list': 'shops',
    'create-shop': 'welcome',
    'create-item': 'welcome'
  };
  // Screens, nav, back button and sliders come from /js/dnd/shop/shopCommon.js
  const app = window.ShopApp.init({
    navForScreen: {
      welcome: 'shops',
      shops: 'shops',
      'item-list': 'shops',
      'create-shop': 'create-shop',
      'create-item': 'create'
    },
    backTargets // 'create-shop' points to 'item-list' while a shop is edited
  });
  const bindModifier = window.ShopApp.bindModifier;
  const createForm = document.getElementById('create-item-form');
  const uploadInput = document.getElementById('item-image-input');
  const uploadBox = document.getElementById('upload-box');

  // ==================== SHOPS (continent -> region -> town -> shops) ====================
  const continentPick = document.getElementById('shops-continent');
  const continentBlocks = [...document.querySelectorAll('[data-shop-continent]')];

  const showRegion = (regionKey) => {
    const tab = document.querySelector(`[data-region-tab="${CSS.escape(regionKey)}"]`);
    const block = tab?.closest('[data-shop-continent]');
    if (!tab || !block) return;
    block.querySelectorAll('[data-region-tab]').forEach((item) => {
      const isActive = item === tab;
      item.classList.toggle('is-active', isActive);
      item.setAttribute('aria-selected', String(isActive));
    });
    block.querySelectorAll('[data-shop-region]').forEach((region) => {
      region.hidden = region.dataset.shopRegion !== regionKey;
    });
  };

  const showContinent = (continentId) => {
    continentBlocks.forEach((block) => { block.hidden = block.dataset.shopContinent !== continentId; });
    if (continentPick) continentPick.value = continentId;
  };

  continentPick?.addEventListener('change', () => showContinent(continentPick.value));
  document.querySelectorAll('[data-region-tab]').forEach((tab) => {
    tab.addEventListener('click', () => showRegion(tab.dataset.regionTab));
  });

  // ==================== ITEM LIST (selected shop) ====================
  // Stock per shop: { shopId: ["reference|index", ...] }. In stock = unlocked, the rest = locked.
  let shopStock = {};
  try {
    shopStock = JSON.parse(document.getElementById('shop-stock-data')?.textContent || '{}');
  } catch (error) {
    shopStock = {};
  }

  const itemRows = [...document.querySelectorAll('#item-list .item-row')];
  const itemsName = document.getElementById('shop-items-name');
  const itemsOwner = document.getElementById('shop-items-owner');
  const itemsCount = document.getElementById('shop-items-count');
  const itemsSearch = document.getElementById('shop-items-search');
  const itemsFilter = document.getElementById('shop-items-filter');
  const itemsEmpty = document.getElementById('shop-items-empty');
  const itemsSpec = document.getElementById('shop-items-spec');
  const itemList = document.getElementById('item-list');
  const otherShopsDivider = document.getElementById('other-shops-divider');
  const stockUrl = (shopId) => `${window.location.pathname.replace(/\/$/, '')}/shops/${encodeURIComponent(shopId)}/stock`;
  let activeShopId = '';
  let activeSpecs = [];

  const rowKey = (row) => `${row.dataset.reference}|${row.dataset.index}`;
  // Item belongs to one of the shop specializations ('general' = every item).
  const inSpecialization = (row) => activeSpecs.includes('general') ||
    (row.dataset.specs || '').split(' ').some((key) => key && activeSpecs.includes(key));
  const setRowStock = (row, inStock) => {
    row.classList.toggle('is-locked', !inStock);
    row.setAttribute('aria-pressed', String(inStock));
    row.querySelector('.visibility-icon').hidden = !inStock;
    row.querySelector('.lock-icon').hidden = inStock;
    // Items found only in other shops show no price until the DM adds them here.
    const isOtherShop = !inStock && !inSpecialization(row);
    row.classList.toggle('is-other-shop', isOtherShop);
    const price = row.querySelector('.item-price');
    if (price) price.hidden = isOtherShop;
  };

  const filterItems = () => {
    const term = itemsSearch.value.trim().toLowerCase();
    const filter = itemsFilter.value;
    let visible = 0;
    itemRows.forEach((row) => {
      const inStock = !row.classList.contains('is-locked');
      const matchesFilter =
        filter === 'all' ||
        (filter === 'stock' && inStock) ||
        (filter === 'locked' && !inStock) ||
        row.dataset.type === filter;
      const matchesSearch = row.querySelector('.item-meta').textContent.toLowerCase().includes(term);
      row.hidden = !(matchesFilter && matchesSearch);
      if (!row.hidden) visible += 1;
    });
    itemsEmpty.hidden = visible > 0;
    // Divider only when at least one "other shops" row after it is visible.
    let next = otherShopsDivider.nextElementSibling;
    let hasOther = false;
    while (next && !hasOther) {
      hasOther = !next.hidden;
      next = next.nextElementSibling;
    }
    otherShopsDivider.hidden = !hasOther;
  };

  // In stock / items of the shop specializations (items outside them are not counted).
  const renderCount = () => {
    const specRows = itemRows.filter(inSpecialization);
    const inStock = specRows.filter((row) => !row.classList.contains('is-locked')).length;
    itemsCount.textContent = `${inStock} / ${specRows.length}`;
  };

  const openShop = (button) => {
    activeShopId = button.dataset.openShop;
    activeSpecs = (button.dataset.shopSpecs || 'general').split(' ').filter(Boolean);
    const stock = new Set(shopStock[activeShopId] || []);
    itemsName.textContent = button.dataset.shopName || 'Item List';
    itemsOwner.textContent = button.dataset.shopOwner || '—';
    itemsSpec.textContent = button.dataset.shopTop || '';
    itemsSpec.hidden = !button.dataset.shopTop;
    itemRows.forEach((row) => setRowStock(row, stock.has(rowKey(row))));
    // Order: 1) in stock  2) locked, same specialization  3) divider + locked, only in other shops.
    // Catalog order kept inside each group. Sorted only when the shop opens, so a tapped row
    // does not jump away while the DM edits.
    const isLocked = (row) => row.classList.contains('is-locked');
    itemList.append(
      ...itemRows.filter((row) => !isLocked(row)),
      ...itemRows.filter((row) => isLocked(row) && inSpecialization(row)),
      otherShopsDivider,
      ...itemRows.filter((row) => isLocked(row) && !inSpecialization(row))
    );
    itemsSearch.value = '';
    itemsFilter.value = 'all';
    filterItems();
    renderCount();
    app.showScreen('item-list');
  };

  document.querySelectorAll('[data-open-shop]').forEach((button) => {
    button.addEventListener('click', () => openShop(button));
  });

  // Edit / delete the selected shop.
  // fillShopForm is set by the CREATE SHOP block below (prefills the form, null = create mode).
  let fillShopForm = () => false;
  const shopsUrl = `${window.location.pathname.replace(/\/$/, '')}/shops`;
  const deleteForm = document.getElementById('shop-delete-form');

  document.getElementById('shop-edit-button')?.addEventListener('click', () => {
    if (activeShopId && fillShopForm(activeShopId)) app.showScreen('create-shop');
  });
  deleteForm?.addEventListener('submit', (event) => {
    const name = itemsName.textContent || 'this shop';
    const ok = activeShopId && window.confirm(`Delete "${name}"?\n\nThe shop and its stock are removed for good.\nThe NPC owner and the town stay in the campaign.`);
    if (!ok) {
      event.preventDefault();
      return;
    }
    deleteForm.action = `${shopsUrl}/${encodeURIComponent(activeShopId)}/delete`;
    const button = deleteForm.querySelector('button');
    button.disabled = true;
    button.textContent = 'Deleting…';
  });

  // Tap a row: locked -> add to stock, stocked -> lock it again (saved right away).
  itemRows.forEach((row) => {
    row.addEventListener('click', async () => {
      if (!activeShopId || row.classList.contains('is-saving')) return;
      const inStock = !row.classList.contains('is-locked');
      const action = inStock ? 'remove' : 'add';
      row.classList.add('is-saving');
      setRowStock(row, !inStock); // optimistic

      try {
        const response = await fetch(stockUrl(activeShopId), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ reference: row.dataset.reference, index: row.dataset.index, action })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.success) throw new Error(result.error || 'Stock could not be updated.');

        const stock = new Set(shopStock[activeShopId] || []);
        if (action === 'add') stock.add(rowKey(row)); else stock.delete(rowKey(row));
        shopStock[activeShopId] = [...stock];
      } catch (error) {
        setRowStock(row, inStock); // revert
        window.alert(error.message);
      } finally {
        row.classList.remove('is-saving');
        renderCount();
        filterItems(); // keeps the In stock / Locked filters and the divider in sync
      }
    });
  });

  itemsSearch.addEventListener('input', filterItems);
  itemsFilter.addEventListener('change', filterItems);

  // ==================== CREATE ITEM ====================
  document.addEventListener('click', (event) => {
    const remove = event.target.closest('.remove-row');
    if (remove) remove.closest('.tag-row')?.remove();

    const add = event.target.closest('[data-add]');
    if (!add) return;
    const type = add.dataset.add;
    if (type === 'spell') {
      const row = document.createElement('div');
      row.className = 'tag-row';
      row.innerHTML = '<span class="tag-dot">◉</span><span>Magic Missile</span><button type="button" class="remove-row" aria-label="Remove Magic Missile">×</button>';
      document.getElementById('spell-list').appendChild(row);
    }
    if (type === 'bonus') {
      const row = document.createElement('div');
      row.className = 'tag-row';
      row.innerHTML = '<span class="tag-dot">◉</span><span>+1 Attack</span><button type="button" class="remove-row" aria-label="Remove +1 Attack">×</button>';
      document.getElementById('bonus-list').appendChild(row);
    }
    if (type === 'curse') {
      const row = document.createElement('div');
      row.className = 'tag-row';
      row.innerHTML = '<span class="tag-dot">◉</span><span>Whispering Curse</span><button type="button" class="remove-row" aria-label="Remove Whispering Curse">×</button>';
      document.getElementById('curse-list').appendChild(row);
    }
  });

  uploadInput.addEventListener('change', () => {
    const file = uploadInput.files?.[0];
    if (!file) return;
    uploadBox.innerHTML = `<span class="upload-box__icon">✓</span><span>${file.name.replace(/</g, '&lt;').replace(/>/g, '&gt;')}<br>selected</span>`;
  });

  ['dragenter', 'dragover'].forEach((eventName) => {
    uploadBox.addEventListener(eventName, (event) => {
      event.preventDefault();
      uploadBox.classList.add('is-dragging');
    });
  });
  ['dragleave', 'drop'].forEach((eventName) => {
    uploadBox.addEventListener(eventName, (event) => {
      event.preventDefault();
      uploadBox.classList.remove('is-dragging');
    });
  });
  uploadBox.addEventListener('drop', (event) => {
    const file = event.dataTransfer?.files?.[0];
    if (!file) return;
    const dt = new DataTransfer();
    dt.items.add(file);
    uploadInput.files = dt.files;
    uploadInput.dispatchEvent(new Event('change'));
  });

  createForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const button = createForm.querySelector('.primary-button');
    const original = button.textContent;
    button.textContent = 'Item Ready';
    setTimeout(() => { button.textContent = original; }, 900);
  });

  // ==================== CREATE SHOP (DM) ====================
  const shopForm = document.getElementById('create-shop-form');

  if (shopForm) {
    // Checkbox with data-reveal="<id>" shows/hides that block.
    // Fields inside a hidden block are disabled so they are not submitted.
    const revealToggles = [...shopForm.querySelectorAll('[data-reveal]')];
    const syncReveal = (toggle) => {
      const target = document.getElementById(toggle.dataset.reveal);
      if (!target) return;
      target.hidden = !toggle.checked;
      target.querySelectorAll('input, select, textarea').forEach((field) => { field.disabled = !toggle.checked; });
    };
    revealToggles.forEach((toggle) => {
      toggle.addEventListener('change', () => syncReveal(toggle));
      syncReveal(toggle);
    });

    // Trade mode: only one of only buy / only sell / absolute variants.
    // Shop (DM) perspective. Absolute modes remove the opposite option entirely.
    const buyToggle = document.getElementById('trade-buy');
    const sellToggle = document.getElementById('trade-sell');
    const tradeHelp = document.getElementById('trade-mode-help');
    const tradeModes = [...shopForm.querySelectorAll('[data-exclusive="trade-mode"]')];
    const tradeHelpText = {
      none: 'Shop buys and sells at normal prices.',
      'only-buy': 'Shop prefers buying. Selling allowed only via hassle (×2 cost).',
      'only-sell': 'Shop prefers selling. Buying allowed only via hassle (×2 cost).',
      'absolute-only-buy': 'Shop only buys. Selling is disabled.',
      'absolute-only-sell': 'Shop only sells. Buying is disabled.'
    };
    const applyTradeMode = () => {
      const mode = tradeModes.find((input) => input.checked)?.value || 'none';
      const lockSell = mode === 'absolute-only-buy';
      const lockBuy = mode === 'absolute-only-sell';
      if (lockBuy) buyToggle.checked = false;
      if (lockSell) sellToggle.checked = false;
      if (buyToggle.disabled && !lockBuy) buyToggle.checked = true;
      if (sellToggle.disabled && !lockSell) sellToggle.checked = true;
      buyToggle.disabled = lockBuy;
      sellToggle.disabled = lockSell;
      tradeHelp.textContent = tradeHelpText[mode];
    };
    tradeModes.forEach((input) => {
      input.addEventListener('change', () => {
        if (input.checked) tradeModes.forEach((other) => { if (other !== input) other.checked = false; });
        applyTradeMode();
      });
    });
    applyTradeMode();

    // Shows / hides a block; fields inside a hidden block are disabled so they are not submitted.
    const setBlock = (block, show) => {
      block.hidden = !show;
      block.querySelectorAll('input, select, textarea').forEach((field) => { field.disabled = !show; });
    };

    // Rebuilds a select from its original options, keeping only the ones that match.
    // (Hidden <option> elements are not reliable on iOS Safari, so options are removed instead.)
    const filterSelect = (select, matches) => {
      if (!select.allOptions) select.allOptions = [...select.options];
      const previous = select.value;
      select.replaceChildren(...select.allOptions.filter(matches));
      const keep = [...select.options].find((option) => option.value === previous);
      (keep || select.options[0]).selected = true;
    };

    // Location: town grouped by region; "+ New town" reveals name, continent and region.
    const townSelect = document.getElementById('shop-town');
    const continentField = document.getElementById('shop-continent');
    const newTownField = document.getElementById('new-town-field');
    const newTownName = document.getElementById('new-town-name');
    const newTownContinent = document.getElementById('new-town-continent');
    const newContinentField = document.getElementById('new-continent-field');
    const newContinentName = document.getElementById('new-continent-name');
    const newTownRegion = document.getElementById('new-town-region');
    const newRegionField = document.getElementById('new-region-field');
    const newRegionName = document.getElementById('new-region-name');

    const syncNewRegion = () => {
      const isNew = newTownRegion.value === 'new';
      setBlock(newRegionField, isNew);
      newRegionName.required = isNew;
    };
    const syncNewContinent = () => {
      const continent = newTownContinent.value;
      const isNew = continent === 'new';
      setBlock(newContinentField, isNew);
      newContinentName.required = isNew;
      // A new continent has no regions yet: only "+ New region" stays.
      filterSelect(newTownRegion, (option) => option.value === 'new' || option.dataset.continent === continent);
      syncNewRegion();
    };

    // Merchant: NPC list follows the selected town. A new town has no NPCs, so "+ New NPC" is forced.
    const npcSelect = document.getElementById('shop-npc');
    const newNpcField = document.getElementById('new-npc-field');
    const newNpcName = document.getElementById('new-npc-name');
    const toggleNewNpc = (focus) => {
      const isNew = npcSelect.value === 'new';
      newNpcField.hidden = !isNew;
      newNpcName.required = isNew;
      if (isNew && focus) newNpcName.focus();
    };
    const filterNpcs = () => {
      const townOption = townSelect.selectedOptions[0];
      const townKey = townSelect.value === 'new' ? null : `${townOption.dataset.continent}|${townSelect.value}`;
      filterSelect(npcSelect, (option) => option.value === 'new' || option.dataset.town === townKey);
      toggleNewNpc(false);
    };

    const syncTown = (focus) => {
      const isNew = townSelect.value === 'new';
      continentField.value = isNew ? '' : (townSelect.selectedOptions[0].dataset.continent || '');
      setBlock(newTownField, isNew);
      newTownName.required = isNew;
      if (isNew) syncNewContinent();
      if (isNew && focus) newTownName.focus();
      filterNpcs();
    };

    townSelect.addEventListener('change', () => syncTown(true));
    newTownContinent.addEventListener('change', syncNewContinent);
    newTownRegion.addEventListener('change', syncNewRegion);
    npcSelect.addEventListener('change', () => toggleNewNpc(true));
    syncTown(false);

    // Likes / dislikes: a character can be picked only once across both lists.
    const charSelects = () => [...shopForm.querySelectorAll('[data-char-pick]')];
    const syncCharPicks = () => {
      const selects = charSelects();
      const taken = selects.map((select) => select.value).filter(Boolean);
      selects.forEach((select) => {
        [...select.options].forEach((option) => {
          if (!option.value) return;
          const usedElsewhere = option.value !== select.value && taken.includes(option.value);
          option.disabled = usedElsewhere;
          option.hidden = usedElsewhere;
        });
      });
    };
    const hasFreeCharacter = () => {
      const first = charSelects()[0];
      if (!first) return false;
      const taken = charSelects().map((select) => select.value).filter(Boolean);
      return [...first.options].some((option) => option.value && !taken.includes(option.value));
    };
    shopForm.addEventListener('change', (event) => {
      if (event.target.matches('[data-char-pick]')) syncCharPicks();
    });

    // Repeatable rows (char affiliation, trades with):
    // "+" clones the row, the clicked button becomes "×" (remove).
    const setRowIndex = (row, index) => {
      row.querySelectorAll('[name]').forEach((field) => {
        field.name = field.name.replace(/\[\d+\]/, `[${index}]`);
      });
    };
    shopForm.addEventListener('click', (event) => {
      const button = event.target.closest('[data-repeat-action]');
      if (!button) return;
      const row = button.closest('.repeat-row');
      const list = row.parentElement;

      if (button.dataset.repeatAction === 'remove') {
        row.remove();
        [...list.children].forEach(setRowIndex);
        syncCharPicks();
        return;
      }

      const isCharPick = !!row.querySelector('[data-char-pick]');
      if (isCharPick && !hasFreeCharacter()) return; // every character already used

      const clone = row.cloneNode(true);
      setRowIndex(clone, list.children.length); // rename before insert so radios stay separate
      clone.querySelectorAll('select').forEach((select) => {
        [...select.options].forEach((option) => { option.selected = option.defaultSelected; });
      });
      clone.querySelectorAll('input[type="radio"]').forEach((radio) => { radio.checked = radio.defaultChecked; });
      list.appendChild(clone);

      button.dataset.repeatAction = 'remove';
      button.textContent = '×';
      button.setAttribute('aria-label', 'Remove row');
      clone.querySelector('select')?.focus();
      if (isCharPick) syncCharPicks();
    });

    // New NPC portrait: file is only picked here, uploaded with the form submit.
    const npcImage = document.getElementById('new-npc-image');
    const npcImageLabel = document.getElementById('new-npc-image-label');
    const npcImageCheck = document.getElementById('new-npc-image-check');
    const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png'];
    npcImage.addEventListener('change', () => {
      const file = npcImage.files?.[0];
      const isValid = !!file && ALLOWED_IMAGE_TYPES.includes(file.type) && /\.(jpe?g|png)$/i.test(file.name);
      if (file && !isValid) npcImage.value = '';
      npcImageCheck.hidden = !isValid;
      npcImageLabel.title = isValid ? file.name : '';
      npcImageLabel.textContent = isValid ? 'Change image' : file ? 'JPG / PNG only' : '+ Add image';
    });

    // Purchase power presets fill the gold input; typing highlights a matching preset.
    const purchasePower = document.getElementById('npc-purchase-power');
    const goldPresets = [...shopForm.querySelectorAll('[data-gold]')];
    const syncGoldPresets = () => {
      goldPresets.forEach((preset) => preset.classList.toggle('is-active', preset.dataset.gold === purchasePower.value));
    };
    goldPresets.forEach((preset) => {
      preset.addEventListener('click', () => {
        purchasePower.value = preset.dataset.gold;
        syncGoldPresets();
      });
    });
    purchasePower.addEventListener('input', syncGoldPresets);
    syncGoldPresets();

    bindModifier('god-slider', 'god-value');

    // Estimated total (DM-set factors only). Points (+ = pricier, − = cheaper) and % are kept apart:
    // points are converted to % later by the price logic. Point values come from data-points (SHOP_POINTS).
    const ECONOMY_VIBE_MODIFIER = Number(document.getElementById('economy-total')?.dataset.modifier) || 0; // WorldEconomy.globalVibe.modifier
    const totalValue = document.getElementById('price-total-value');
    const totalBreakdown = document.getElementById('price-total-breakdown');
    const godSlider = document.getElementById('god-slider');
    const ownerVibe = document.getElementById('owner-vibe');
    const tolerance = document.getElementById('negotiation-tolerance');
    const factorInput = (value) => shopForm.querySelector(`[name="priceFactors"][value="${value}"]`);
    const factorOn = (value) => !!factorInput(value)?.checked;
    const pointsOf = (element) => Number(element?.dataset.points) || 0;
    const formatPercent = (number) => `${number >= 0 ? '+ ' : '- '}${Math.abs(number)}%`;
    const formatPoints = (number) => `${number >= 0 ? '+ ' : '- '}${Math.abs(number)} pt`;

    const renderTotal = () => {
      const rows = []; // [label, value, unit] unit: '%' | 'pt' | '' (text only)
      if (factorOn('god-intervention')) rows.push(['God intervention', Number(godSlider.value), '%']);
      if (factorOn('owner-vibe')) rows.push([`Owner vibe · ${ownerVibe.selectedOptions[0].text.split(' · ')[0]}`, pointsOf(ownerVibe.selectedOptions[0]), 'pt']);
      if (factorOn('economy-vibe')) rows.push(['Global economy vibe', ECONOMY_VIBE_MODIFIER, '%']);
      if (factorOn('charisma')) rows.push(['Charisma', 'char CHA modifier', '']);
      if (factorOn('npc-quests')) rows.push(['Quests done for vendor', `${formatPoints(pointsOf(factorInput('npc-quests')))} / quest`, '']);
      if (factorOn('char-reputation')) rows.push(['Local char reputation', `${formatPoints(pointsOf(factorInput('char-reputation')))} / quest level`, '']);
      if (factorOn('nearby-reputation')) rows.push(['Nearby town reputation', `${formatPoints(pointsOf(factorInput('nearby-reputation')))} / quest level`, '']);
      if (factorOn('item-shortage')) rows.push(['Item shortage', `${formatPoints(pointsOf(factorInput('item-shortage')))} / 10% missing`, '']);
      if (factorOn('negotiation-tolerance')) rows.push(['Negotiation tolerance', `+ ${pointsOf(tolerance.selectedOptions[0])} pt / attempt`, '']);
      if (factorOn('hassle-only-trade')) rows.push(['Hassle vs only buy / sell', `×${factorInput('hassle-only-trade').dataset.multiplier || 2} opposite`, '']);

      const sum = (unit) => rows.reduce((total, [, value, rowUnit]) => total + (rowUnit === unit ? value : 0), 0);
      const totalPoints = sum('pt');
      totalValue.textContent = totalPoints ? `${formatPercent(sum('%'))} · ${formatPoints(totalPoints)}` : formatPercent(sum('%'));

      totalBreakdown.replaceChildren();
      if (!rows.length) rows.push(['No DM-set price factors selected', '', '']);
      rows.forEach(([label, value, unit]) => {
        const row = document.createElement('div');
        row.className = 'economy-row';
        const tone = !unit || value === 0 ? '#8f8670' : value > 0 ? '#b0552d' : '#5d8a45';
        row.style.setProperty('--tone', tone);
        const dot = document.createElement('span');
        dot.className = 'economy-dot';
        const name = document.createElement('span');
        name.textContent = label;
        const amount = document.createElement('em');
        amount.textContent = unit === '%' ? formatPercent(value) : unit === 'pt' ? formatPoints(value) : value;
        row.append(dot, name, amount);
        totalBreakdown.appendChild(row);
      });
    };
    shopForm.addEventListener('input', renderTotal);
    shopForm.addEventListener('change', renderTotal);
    renderTotal();

    // Negotiation dice: each tier's minimum is the previous tier's value.
    const DICE_FLOOR = 12;
    const dice = ['min', 'mid', 'max'].map((key) => ({
      input: document.getElementById(`dice-${key}`),
      hint: document.getElementById(`dice-${key}-hint`),
      floorInput: document.getElementById(`dice-${key}-floor`)
    }));

    const syncDice = (clamp) => {
      let floor = DICE_FLOOR;
      dice.forEach(({ input, hint, floorInput }) => {
        let value = Number(input.value);
        if (clamp && (!Number.isFinite(value) || value < floor)) {
          value = floor;
          input.value = floor;
        }
        input.min = floor;
        floorInput.value = floor;
        hint.textContent = `Min ${floor}`;
        input.closest('.dice-field').classList.toggle('is-invalid', !(value >= floor));
        floor = Math.max(floor, Number.isFinite(value) ? value : floor);
      });
    };

    dice.forEach(({ input }) => {
      input.addEventListener('input', () => syncDice(false));
      input.addEventListener('change', () => syncDice(true));
    });
    syncDice(false);

    // ---------- Edit mode: the same form, prefilled from #shop-config-data ----------
    let shopConfigs = {};
    try {
      shopConfigs = JSON.parse(document.getElementById('shop-config-data')?.textContent || '{}');
    } catch (error) {
      shopConfigs = {};
    }
    const formTitle = document.getElementById('shop-form-title');
    const formIntro = document.getElementById('shop-form-intro');
    const formSubmit = document.getElementById('shop-form-submit');
    const rerollField = document.getElementById('reroll-stock-field');
    const introText = { create: formIntro.innerHTML, edit: 'Change the settings of this shop.<br>Its stock is kept unless you re-roll it.' };
    let editingShopId = '';

    // Back to one row per repeat list, with the "+" button.
    const resetRepeatLists = () => {
      shopForm.querySelectorAll('.repeat-list').forEach((list) => {
        [...list.children].slice(1).forEach((row) => row.remove());
        const button = list.firstElementChild?.querySelector('[data-repeat-action]');
        if (button) {
          button.dataset.addLabel = button.dataset.addLabel || button.getAttribute('aria-label');
          button.dataset.repeatAction = 'add';
          button.textContent = '+';
          button.setAttribute('aria-label', button.dataset.addLabel);
        }
      });
    };
    // values[i] goes to row i; extra rows are added with the row "+" button.
    const fillRepeat = (listName, values, apply) => {
      const list = shopForm.querySelector(`[data-repeat="${listName}"]`);
      if (!list) return;
      values.forEach((value, index) => {
        if (index > 0) list.lastElementChild.querySelector('[data-repeat-action="add"]')?.click();
        apply(list.lastElementChild, value);
      });
    };
    const setSelect = (select, value) => {
      if (select && [...select.options].some((option) => option.value === String(value))) select.value = String(value);
    };
    const setChecks = (name, values) => {
      shopForm.querySelectorAll(`input[name="${name}"]`).forEach((input) => { input.checked = values.includes(input.value); });
    };
    const setField = (name, value) => {
      const field = shopForm.elements[name];
      if (!field) return;
      if (field.type === 'checkbox') field.checked = !!value; else field.value = value;
    };

    // shopId -> edit mode with that shop's values; null -> empty create form. Returns false if not found.
    fillShopForm = (shopId) => {
      const config = shopId ? shopConfigs[shopId] : null;
      if (shopId && !config) return false;

      shopForm.reset();
      resetRepeatLists();
      editingShopId = config ? shopId : '';
      shopForm.action = config ? `${shopsUrl}/${encodeURIComponent(shopId)}` : shopForm.dataset.createAction;
      formTitle.textContent = config ? `Edit ${config.name}` : 'Create Shop';
      formIntro.innerHTML = config ? introText.edit : introText.create;
      formSubmit.textContent = config ? 'Save Changes' : 'Create Shop';
      setBlock(rerollField, !!config);
      backTargets['create-shop'] = config ? 'item-list' : 'welcome';

      if (config) {
        setField('shopName', config.name);
        setField('isVisible', config.isVisible);
        setField('buyingEnabled', config.buyingEnabled);
        setField('sellingEnabled', config.sellingEnabled);
        setField('purchasePower', config.purchasePower);
        setField('godIntervention', config.godIntervention);
        setField('negotiationDiceMin', config.negotiationDice.min);
        setField('negotiationDiceMid', config.negotiationDice.mid);
        setField('negotiationDiceMax', config.negotiationDice.max);
        setSelect(tolerance, config.negotiationTolerance);
        setSelect(ownerVibe, config.ownerVibe);
        ['specialization', 'services', 'priceFactors', 'availabilityFactors', 'crimeRate', 'warDistance', 'townSize', 'shopSize']
          .forEach((name) => setChecks(name, config[name] || []));

        // Location first, then the NPC list of that town.
        setSelect(townSelect, config.town);
        syncTown(false);
        setSelect(npcSelect, config.npcId);
        toggleNewNpc(false);

        fillRepeat('tradesWith', config.tradesWith, (row, value) => {
          setSelect(row.querySelector('[name$="[affiliation]"]'), value.affiliation);
          setSelect(row.querySelector('[name$="[rule]"]'), value.rule);
        });
        fillRepeat('charAffiliations', config.charAffiliations, (row, value) => {
          setSelect(row.querySelector('[name$="[affiliation]"]'), value.affiliation);
          setSelect(row.querySelector('[name$="[intensity]"]'), value.intensity);
          const effect = row.querySelector(`[name$="[effect]"][value="${value.effect}"]`);
          if (effect) effect.checked = true;
        });
        fillRepeat('npcLikes', config.npcLikes, (row, value) => { setSelect(row.querySelector('select'), value); syncCharPicks(); });
        fillRepeat('npcDislikes', config.npcDislikes, (row, value) => { setSelect(row.querySelector('select'), value); syncCharPicks(); });
      } else {
        syncTown(false);
      }

      revealToggles.forEach(syncReveal);
      applyTradeMode();
      syncCharPicks();
      syncGoldPresets();
      syncDice(false);
      godSlider.dispatchEvent(new Event('input')); // slider label + track
      renderTotal();
      return true;
    };

    // "Create Shop" (menu card / nav) after an edit: back to an empty create form.
    document.addEventListener('click', (event) => {
      if (editingShopId && event.target.closest('[data-go="create-shop"]')) fillShopForm(null);
    });

    // Real submit (multipart, with the NPC portrait). Dice are normalised first.
    shopForm.addEventListener('submit', () => {
      syncDice(true);
      const button = shopForm.querySelector('.primary-button');
      button.disabled = true;
      button.textContent = 'Saving…';
    });
  }

  // ==================== START SCREEN ====================
  // After a redirect: #shops / #create-shop, and the region of a newly created shop.
  const createdShopId = document.querySelector('.app-header')?.dataset.createdShop;
  const createdShop = createdShopId ? document.querySelector(`[data-open-shop="${CSS.escape(createdShopId)}"]`) : null;
  if (createdShop) {
    const region = createdShop.closest('[data-shop-region]');
    const continent = createdShop.closest('[data-shop-continent]');
    if (continent) showContinent(continent.dataset.shopContinent);
    if (region) showRegion(region.dataset.shopRegion);
    createdShop.classList.add('is-new');
  }
  // After a failed edit (?edit=<shopId>#create-shop): reopen that shop's Edit form.
  const editShopId = document.querySelector('.app-header')?.dataset.editShop;
  const editShopButton = editShopId ? document.querySelector(`[data-open-shop="${CSS.escape(editShopId)}"]`) : null;
  if (editShopButton) {
    openShop(editShopButton); // sets the active shop (edit / delete targets, back = item list)
    fillShopForm(editShopId);
  }
  const startScreen = window.location.hash.replace('#', '');
  if (!app.showScreen(startScreen)) app.showScreen('welcome');
})();
