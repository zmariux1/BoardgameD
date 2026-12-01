// =====================================================================
// DM PM (charSheet.ejs -> Other Details -> DM PM, #dmMessageDialog)
// A click on a message opens the popup: the parts the DM released (text +
// image) and three answers: Approve, Reject, Reply (Reply needs a message).
// The answer is saved in the DM's note and the DM gets a bell notification.
// Server: POST <respond-base>/:campaignId/:noteId/respond (dmNotesController.js)
// Data: <script id="dm-messages-data">
// =====================================================================
(() => {
  const dialog = document.getElementById('dmMessageDialog');
  const dataElement = document.getElementById('dm-messages-data');
  const panel = document.querySelector('#other-details .other-details-panel--dm');
  if (!dialog || !dataElement || !panel || typeof dialog.showModal !== 'function') return;

  let messages = [];
  try {
    messages = JSON.parse(dataElement.textContent || '[]');
  } catch (error) {
    console.error('[DM PM] Could not read the messages:', error);
    return;
  }

  const title = dialog.querySelector('.dm-message-modal__title');
  const subtitle = dialog.querySelector('.dm-message-modal__subtitle');
  const partsBox = dialog.querySelector('.dm-message-modal__parts');
  const more = dialog.querySelector('.dm-message-modal__more');
  const history = dialog.querySelector('.dm-message-modal__history');
  const answers = dialog.querySelector('.dm-message-modal__answers');
  const replyLabel = dialog.querySelector('.dm-message-modal__reply');
  const replyInput = replyLabel.querySelector('textarea');
  const status = dialog.querySelector('.dm-message-modal__status');
  const buttons = Array.from(dialog.querySelectorAll('[data-dm-decision]'));
  const DECISIONS = { approved: 'You approved', rejected: 'You rejected', reply: 'You replied' };
  let current = null;
  let lastTrigger = null;
  let sending = false;

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const formatDate = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? ''
      : date.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  };
  const setStatus = (text, isError = false) => {
    status.textContent = text || '';
    status.classList.toggle('is-error', Boolean(isError));
  };

  const renderHistory = () => {
    answers.replaceChildren();
    const rows = current.responses || [];
    history.hidden = !rows.length;
    [...rows].reverse().forEach((response) => {
      const item = el('li', `dm-message-modal__answer dm-message-modal__answer--${response.decision}`);
      const head = el('div', 'dm-message-modal__answerHead');
      head.append(el('strong', '', DECISIONS[response.decision] || response.decision), el('small', '', formatDate(response.createdAt)));
      item.append(head);
      if (response.message) item.append(el('p', '', response.message));
      answers.append(item);
    });
  };

  const open = (index, trigger) => {
    current = messages[index];
    if (!current) return;
    lastTrigger = trigger;

    title.textContent = current.title;
    subtitle.textContent = [current.campaignName, current.townName].filter(Boolean).join(' · ');

    partsBox.replaceChildren();
    const multiple = current.parts.length > 1 || current.moreToCome;
    current.parts.forEach((part, partIndex) => {
      const block = el('article', 'dm-message-modal__part');
      if (multiple) block.append(el('h3', 'dm-message-modal__heading', `Part ${partIndex + 1}`));
      if (part.image) {
        const img = el('img', 'dm-message-modal__image');
        img.src = part.image;
        img.alt = `Image from your DM${multiple ? `, part ${partIndex + 1}` : ''}`;
        img.loading = 'lazy';
        block.append(img);
      }
      if (part.text) {
        part.text.split(/\n{2,}/).forEach((paragraph) => block.append(el('p', '', paragraph)));
      }
      partsBox.append(block);
    });
    more.hidden = !current.moreToCome;

    replyLabel.hidden = true;
    replyInput.value = '';
    setStatus('');
    renderHistory();
    buttons.forEach((button) => { button.disabled = false; });
    dialog.showModal();
    dialog.querySelector('[data-dm-message-close]')?.focus();
  };

  panel.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-dm-message]');
    if (trigger) open(Number(trigger.dataset.dmMessage), trigger);
  });

  const updateListItem = () => {
    const index = messages.indexOf(current);
    const meta = panel.querySelector(`[data-dm-message="${index}"] .other-dm-message__meta`);
    if (!meta) return;
    const last = current.responses[current.responses.length - 1];
    const parts = [current.campaignName, current.townName].filter(Boolean);
    if (current.parts.length > 1 || current.moreToCome) parts.push(`Part ${current.parts.length}`);
    if (last) parts.push(DECISIONS[last.decision]);
    meta.textContent = parts.join(' · ');
  };

  const send = async (decision) => {
    if (!current || sending) return;
    // Reply: the first click opens the text box, the second one sends it
    if (decision === 'reply' && (replyLabel.hidden || !replyInput.value.trim())) {
      replyLabel.hidden = false;
      replyInput.focus();
      setStatus(replyInput.value.trim() ? '' : 'Write your reply, then press Reply again.');
      return;
    }

    sending = true;
    buttons.forEach((button) => { button.disabled = true; });
    setStatus('Sending...');
    try {
      const response = await fetch(`${dialog.dataset.respondBase}/${current.campaignId}/${current.id}/respond`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          decision,
          // approve / reject can carry the text too, when the box is open
          message: replyLabel.hidden ? '' : replyInput.value
        })
      });
      let result = {};
      try { result = await response.json(); } catch (error) { /* not JSON */ }
      if (!response.ok || !result.success) throw new Error(result.error || 'Your answer could not be sent.');

      current.responses = [...(current.responses || []), result.response];
      renderHistory();
      updateListItem();
      replyInput.value = '';
      replyLabel.hidden = true;
      setStatus('Sent. Your DM was notified.');
    } catch (error) {
      setStatus(error.message, true);
    } finally {
      sending = false;
      buttons.forEach((button) => { button.disabled = false; });
    }
  };

  buttons.forEach((button) => {
    button.addEventListener('click', () => send(button.dataset.dmDecision));
  });

  dialog.addEventListener('click', (event) => {
    if (event.target.closest('[data-dm-message-close]') || event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    lastTrigger?.focus?.();
    current = null;
  });
})();
