// =====================================================================
// PLAYER NOTES (charSheet.ejs -> Other Details -> Notes, #charNoteDialog)
// The player's own notes, grouped by category (newest first). Categories
// without notes are not shown. New / Edit open the popup; Delete asks first.
// Server: POST <base>            { noteId?, title, text, category }
//         POST <base>/:id/delete
// Both answer { success, notes } and the list is rebuilt from it.
// Data: <script id="char-notes-data"> { notes, categories }
// =====================================================================
(() => {
  const root = document.querySelector('#other-details .other-notes');
  const dataElement = document.getElementById('char-notes-data');
  const dialog = document.getElementById('charNoteDialog');
  if (!root || !dataElement || !dialog || typeof dialog.showModal !== 'function') return;

  let notes = [];
  let categories = [];
  try {
    const data = JSON.parse(dataElement.textContent || '{}');
    notes = Array.isArray(data.notes) ? data.notes : [];
    categories = Array.isArray(data.categories) ? data.categories : [];
  } catch (error) {
    console.error('[NOTES] Could not read the notes:', error);
    return;
  }

  const base = root.dataset.notesBase;
  const list = root.querySelector('[data-notes-list]');
  const empty = root.querySelector('[data-notes-empty]');
  const form = dialog.querySelector('form');
  const heading = dialog.querySelector('#charNoteTitle');
  const status = dialog.querySelector('.dm-message-modal__status');
  const submitButton = form.querySelector('[type="submit"]');
  let lastTrigger = null;
  let busy = false;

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
      : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  };
  const setStatus = (text, isError = false) => {
    status.textContent = text || '';
    status.classList.toggle('is-error', Boolean(isError));
  };

  // Same markup as the EJS list
  const renderNote = (note) => {
    const details = el('details', 'other-note');
    details.dataset.noteId = note.id;

    const summary = el('summary');
    const time = el('time', 'other-note__date', formatDate(note.updatedAt));
    if (note.updatedAt) time.dateTime = new Date(note.updatedAt).toISOString();
    summary.append(el('strong', 'other-note__title', note.title), time);
    details.append(summary);

    if (note.text) details.append(el('p', 'other-note__text', note.text));

    const actions = el('div', 'other-note__actions');
    const edit = el('button', '', '✎ ');
    edit.type = 'button';
    edit.dataset.noteEdit = '';
    edit.append(el('span', '', 'Edit'));
    const remove = el('button', '', '▣ ');
    remove.type = 'button';
    remove.dataset.noteDelete = '';
    remove.append(el('span', '', 'Delete'));
    actions.append(edit, remove);
    details.append(actions);
    return details;
  };

  const render = (openId) => {
    list.replaceChildren();
    categories.forEach((category) => {
      const groupNotes = notes.filter((note) => note.category === category.key);
      if (!groupNotes.length) return;

      const group = el('section', 'other-notes__group');
      group.dataset.noteGroup = category.key || 'general';
      const title = el('h4', 'other-notes__groupTitle');
      title.append(
        el('span', 'other-notes__groupIcon', `${category.icon}︎`),
        el('span', '', category.label),
        el('small', '', String(groupNotes.length))
      );
      title.firstChild.setAttribute('aria-hidden', 'true');
      group.append(title);
      groupNotes.forEach((note) => group.append(renderNote(note)));
      list.append(group);
    });
    empty.hidden = notes.length > 0;

    if (openId) {
      const saved = list.querySelector(`[data-note-id="${CSS.escape(openId)}"]`);
      if (saved) {
        saved.open = true;
        saved.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }
  };

  const open = (note, trigger) => {
    lastTrigger = trigger;
    form.reset();
    form.elements.noteId.value = note ? note.id : '';
    form.elements.title.value = note ? note.title : '';
    form.elements.text.value = note ? note.text : '';
    const category = note ? note.category : '';
    form.querySelectorAll('input[name="category"]').forEach((input) => {
      input.checked = input.value === category;
    });
    heading.textContent = note ? 'Edit note' : 'New note';
    setStatus('');
    dialog.showModal();
    form.elements.title.focus();
  };

  const post = async (url, body) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body)
    });
    let result = {};
    try { result = await response.json(); } catch (error) { /* not JSON */ }
    if (!response.ok || !result.success) throw new Error(result.error || 'Something went wrong. Try again.');
    return Array.isArray(result.notes) ? result.notes : [];
  };

  root.addEventListener('click', async (event) => {
    if (event.target.closest('[data-note-new]')) {
      open(null, event.target.closest('[data-note-new]'));
      return;
    }

    const noteElement = event.target.closest('[data-note-id]');
    const note = noteElement && notes.find((item) => item.id === noteElement.dataset.noteId);
    if (!note) return;

    const editButton = event.target.closest('[data-note-edit]');
    if (editButton) {
      open(note, editButton);
      return;
    }

    const deleteButton = event.target.closest('[data-note-delete]');
    if (!deleteButton || busy) return;
    if (!window.confirm(`Delete "${note.title}"? This cannot be undone.`)) return;

    busy = true;
    deleteButton.disabled = true;
    try {
      notes = await post(`${base}/${encodeURIComponent(note.id)}/delete`, {});
      render();
    } catch (error) {
      deleteButton.disabled = false;
      window.alert(error.message);
    } finally {
      busy = false;
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const title = form.elements.title.value.trim();
    if (!title) {
      setStatus('Give the note a title.', true);
      form.elements.title.focus();
      return;
    }

    const noteId = form.elements.noteId.value;
    const knownIds = new Set(notes.map((note) => note.id));
    busy = true;
    submitButton.disabled = true;
    setStatus('Saving...');
    try {
      notes = await post(base, {
        noteId,
        title,
        text: form.elements.text.value,
        category: form.querySelector('input[name="category"]:checked')?.value || ''
      });
      // the new note is the one we did not have before
      const savedId = noteId || notes.find((note) => !knownIds.has(note.id))?.id;
      dialog.close();
      render(savedId);
    } catch (error) {
      setStatus(error.message, true);
    } finally {
      busy = false;
      submitButton.disabled = false;
    }
  });

  dialog.addEventListener('click', (event) => {
    if (event.target.closest('[data-note-close]') || event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    if (lastTrigger?.isConnected) lastTrigger.focus();
    lastTrigger = null;
  });
})();
