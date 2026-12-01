// =====================================================================
// SPELL DETAILS POPUP (charSheet.ejs -> #spells, #spellDetailsDialog)
// Click / Enter on a .spell-row opens the full spell text.
// Not opened from: the dice button (.diceRollerTotal_JS), the prepare
// checkbox, the slot buttons. In "Manage Spells" mode a row click toggles
// the checkbox (spellManager.js), so there only the spell name opens it.
// Data: <script id="spell-details-data"> (one entry per spell index).
// =====================================================================
(() => {
  const spellSection = document.querySelector('#spells');
  const spellTable = spellSection?.querySelector('.spell-table');
  const dialog = document.getElementById('spellDetailsDialog');
  const dataElement = document.getElementById('spell-details-data');
  if (!spellTable || !dialog || !dataElement || typeof dialog.showModal !== 'function') {
    return;
  }

  let spellsByIndex = {};
  try {
    spellsByIndex = JSON.parse(dataElement.textContent || '{}');
  } catch (error) {
    console.error('[SPELL DETAILS] Could not read spell data:', error);
    return;
  }

  const title = dialog.querySelector('.spell-modal__title');
  const subtitle = dialog.querySelector('.spell-modal__subtitle');
  const facts = dialog.querySelector('.spell-modal__facts');
  const text = dialog.querySelector('.spell-modal__text');
  let lastTrigger = null;

  const ordinal = (level) => {
    const suffix = level % 100 >= 11 && level % 100 <= 13
      ? 'th'
      : ({ 1: 'st', 2: 'nd', 3: 'rd' }[level % 10] || 'th');
    return `${level}${suffix}-level`;
  };

  // SRD texts mark bold with ** / *** -> <strong>, everything else as plain text
  const appendRichText = (parent, value) => {
    String(value || '').split(/\*{2,3}(.+?)\*{2,3}/g).forEach((part, index) => {
      if (!part) return;
      if (index % 2 === 1) {
        const strong = document.createElement('strong');
        strong.textContent = part;
        parent.append(strong);
      } else {
        parent.append(document.createTextNode(part));
      }
    });
  };

  const addFact = (label, value) => {
    if (!value) return;
    const term = document.createElement('dt');
    term.textContent = label;
    const detail = document.createElement('dd');
    detail.textContent = value;
    facts.append(term, detail);
  };

  const addParagraphs = (paragraphs, heading) => {
    if (!paragraphs.length) return;
    if (heading) {
      const h3 = document.createElement('h3');
      h3.className = 'spell-modal__heading';
      h3.textContent = heading;
      text.append(h3);
    }
    paragraphs.forEach((paragraph) => {
      const p = document.createElement('p');
      appendRichText(p, paragraph);
      text.append(p);
    });
  };

  const openSpell = (spellIndex, trigger) => {
    const spell = spellsByIndex[spellIndex];
    if (!spell) return;

    title.textContent = spell.name;
    const levelText = spell.level === 0
      ? `${spell.school || 'Unknown'} cantrip`
      : `${ordinal(spell.level)} ${String(spell.school || '').toLowerCase()}`.trim();
    subtitle.textContent = [levelText, spell.ritual ? 'ritual' : '', spell.concentration ? 'concentration' : '']
      .filter(Boolean)
      .join(' · ');

    facts.replaceChildren();
    addFact('Casting Time', spell.castingTime);
    addFact('Range', spell.area ? `${spell.range} (${spell.area})` : spell.range);
    addFact('Components', spell.material ? `${spell.components} (${spell.material})` : spell.components);
    addFact('Duration', spell.concentration && !/concentration/i.test(spell.duration)
      ? `Concentration, ${spell.duration}`
      : spell.duration);
    addFact('Attack', spell.attack ? `${spell.attack} spell attack` : '');
    addFact('Saving Throw', spell.save);
    addFact('Spell Lists', (spell.classes || []).join(', '));
    facts.hidden = !facts.children.length;

    text.replaceChildren();
    addParagraphs(spell.desc || []);
    addParagraphs(spell.higherLevel || [], 'At Higher Levels');

    lastTrigger = trigger || null;
    dialog.showModal();
    dialog.querySelector('[data-spell-close]')?.focus();
  };

  const isManaging = () => spellTable.classList.contains('is-managing');

  spellTable.addEventListener('click', (event) => {
    const spellRow = event.target.closest('.spell-row[data-spell-index]');
    if (!spellRow) return;
    // the dice, the checkbox and other controls keep their own action
    if (event.target.closest('input, button, a, label, select, textarea')) return;
    if (isManaging() && !event.target.closest('.spell-name__text')) return;
    openSpell(spellRow.dataset.spellIndex, spellRow);
  });

  spellTable.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const spellRow = event.target.closest('.spell-row[data-spell-index]');
    if (!spellRow || event.target !== spellRow) return;
    event.preventDefault();
    openSpell(spellRow.dataset.spellIndex, spellRow);
  });

  dialog.addEventListener('click', (event) => {
    // close button, or a click on the backdrop (outside the frame)
    if (event.target.closest('[data-spell-close]') || event.target === dialog) {
      dialog.close();
    }
  });

  dialog.addEventListener('close', () => {
    lastTrigger?.focus?.();
    lastTrigger = null;
  });
})();
