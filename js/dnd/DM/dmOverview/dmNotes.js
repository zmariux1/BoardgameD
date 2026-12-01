// =====================================================================
// DM NOTES POPUP (dmOverview.ejs -> #privateNotesPopup)
// =====================================================================
// - Opened from the participant menu (#privatNote_menuItem); that participant
//   is highlighted in "Share with".
// - Left: note boxes, newest first, private and shared together, filtered by
//   title, town and status. Right: the editor. On phones one pane at a time.
// - A note has parts (text + optional image). Sequential notes are released
//   to a character part by part; the player still sees one note.
// - Server: controllers/dnd/campains/dmNotesController.js (answers the whole list).
// Data: <script id="dmNotesData"> { notes, towns, participants, baseUrl }
// =====================================================================
(() => {
    const popup = document.getElementById('privateNotesPopup');
    const dataElement = document.getElementById('dmNotesData');
    if (!popup || !dataElement) return;

    let data;
    try {
        data = JSON.parse(dataElement.textContent || '{}');
    } catch (error) {
        console.error('[DM NOTES] Could not read the notes data:', error);
        return;
    }

    const MAX_PARTS = 12;
    const state = {
        notes: Array.isArray(data.notes) ? data.notes : [],
        towns: Array.isArray(data.towns) ? data.towns : [],
        participants: Array.isArray(data.participants) ? data.participants : [],
        search: '',
        town: '',
        status: 'all',
        selectedId: null, // note id, 'new' or null
        parts: [],        // editor parts: { id, text, image, file, preview, removeImage }
        dirty: false,
        saving: false,
        focusCharId: ''
    };

    const $ = (selector) => popup.querySelector(selector);
    const layout = $('[data-notes-layout]');
    const list = $('[data-notes-list]');
    const countText = $('[data-notes-count]');
    const emptyText = $('[data-notes-empty]');
    const searchInput = $('[data-notes-search]');
    const townFilter = $('[data-notes-town-filter]');
    const statusFilter = $('[data-notes-status-filter]');
    const placeholder = $('[data-notes-placeholder]');
    const form = $('[data-notes-form]');
    const badge = $('[data-notes-badge]');
    const deleteButton = $('[data-notes-delete]');
    const titleInput = $('[data-notes-title]');
    const townSelect = $('[data-notes-town]');
    const sequentialInput = $('[data-notes-sequential]');
    const partsBox = $('[data-notes-parts]');
    const addPartButton = $('[data-notes-add-part]');
    const shareHint = $('[data-notes-share-hint]');
    const shareList = $('[data-notes-share-list]');
    const responsesSection = $('[data-notes-responses-section]');
    const responsesList = $('[data-notes-responses]');
    const message = $('[data-notes-message]');
    const saveButton = $('[data-notes-save]');
    let lastFocus = null;

    // ---------------------------------------------------------------
    // helpers
    // ---------------------------------------------------------------
    const el = (tag, className, textValue) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (textValue !== undefined) node.textContent = textValue;
        return node;
    };
    const icon = (name) => {
        const node = el('i', `fa-solid ${name}`);
        node.setAttribute('aria-hidden', 'true');
        return node;
    };
    const formatDate = (value) => {
        if (!value) return '';
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return '';
        return date.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    };
    const participantName = (charId) =>
        state.participants.find((entry) => entry.charId === charId)?.name || 'A character';
    const currentNote = () => state.notes.find((note) => note.id === state.selectedId) || null;
    const isMobile = () => window.matchMedia('(max-width: 899.98px)').matches;
    const setMessage = (textValue, isError = false) => {
        message.textContent = textValue || '';
        message.classList.toggle('is-error', Boolean(isError));
    };
    const noteStatus = (note) => (note.shares && note.shares.length ? 'shared' : 'private');

    // ---------------------------------------------------------------
    // open / close
    // ---------------------------------------------------------------
    const open = (focusCharId) => {
        lastFocus = document.activeElement;
        state.focusCharId = focusCharId || '';
        popup.classList.add('is-visible');
        popup.setAttribute('aria-hidden', 'false');
        document.body.classList.add('dmNotes-open');
        renderList();
        if (state.selectedId) renderEditor();
        layout.dataset.view = state.selectedId && !isMobile() ? 'editor' : 'list';
        (searchInput || popup).focus({ preventScroll: true });
    };

    const close = () => {
        if (state.dirty && !window.confirm('Close without saving the changes?')) return;
        if (state.dirty) discardEdits();
        popup.classList.remove('is-visible');
        popup.setAttribute('aria-hidden', 'true');
        document.body.classList.remove('dmNotes-open');
        lastFocus?.focus?.({ preventScroll: true });
    };

    document.addEventListener('click', (event) => {
        const trigger = event.target.closest('#privatNote_menuItem');
        if (!trigger) return;
        const menu = document.getElementById('participantActionMenu');
        open(menu?.dataset.participantId || '');
    });

    popup.addEventListener('click', (event) => {
        if (event.target.closest('[data-notes-close]')) close();
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && popup.classList.contains('is-visible')) {
            event.preventDefault();
            close();
        }
    });

    // ---------------------------------------------------------------
    // list (note boxes)
    // ---------------------------------------------------------------
    const filteredNotes = () => {
        const search = state.search.trim().toLocaleLowerCase();
        return state.notes.filter((note) => {
            if (search && !String(note.title || '').toLocaleLowerCase().includes(search)) return false;
            if (state.town === '__none__' && note.townId) return false;
            if (state.town && state.town !== '__none__' && note.townId !== state.town) return false;
            if (state.status !== 'all' && noteStatus(note) !== state.status) return false;
            return true;
        });
    };

    const shareSummary = (note) => {
        if (!note.shares.length) return 'Private';
        const total = note.parts.length;
        if (note.sequential && total > 1) {
            const most = Math.max(...note.shares.map((share) => share.releasedParts));
            return `Shared · ${note.shares.length} · part ${most}/${total}`;
        }
        return `Shared · ${note.shares.length}`;
    };

    function renderList() {
        const notes = filteredNotes();
        list.replaceChildren();

        notes.forEach((note) => {
            const item = el('li');
            const button = el('button', 'dmNotes__card');
            button.type = 'button';
            button.dataset.noteId = note.id;
            button.classList.toggle('is-active', note.id === state.selectedId);
            button.classList.add(noteStatus(note) === 'shared' ? 'is-shared' : 'is-private');
            button.setAttribute('aria-current', note.id === state.selectedId ? 'true' : 'false');

            const thumbUrl = note.parts.find((part) => part.image)?.image;
            const thumb = el('span', 'dmNotes__thumb');
            if (thumbUrl) {
                const img = el('img');
                img.src = thumbUrl;
                img.alt = '';
                img.loading = 'lazy';
                thumb.append(img);
            } else {
                thumb.append(icon(note.sequential ? 'fa-list-ol' : 'fa-scroll'));
            }

            const body = el('span', 'dmNotes__cardBody');
            body.append(el('strong', 'dmNotes__cardTitle', note.title || 'Untitled note'));
            const meta = el('span', 'dmNotes__cardMeta');
            if (note.townName) {
                const town = el('span');
                town.append(icon('fa-location-dot'), document.createTextNode(` ${note.townName}`));
                meta.append(town);
            }
            meta.append(el('span', '', formatDate(note.createdAt)));
            body.append(meta);

            const status = el('span', `dmNotes__status dmNotes__status--${noteStatus(note)}`);
            status.append(icon(noteStatus(note) === 'shared' ? 'fa-eye' : 'fa-lock'), document.createTextNode(` ${shareSummary(note)}`));
            body.append(status);

            button.append(thumb, body);
            item.append(button);
            list.append(item);
        });

        emptyText.hidden = notes.length > 0;
        emptyText.textContent = state.notes.length ? 'No notes match these filters.' : 'No notes yet. Write the first one.';
        countText.textContent = state.notes.length
            ? `${notes.length} of ${state.notes.length} notes · ${state.notes.filter((note) => noteStatus(note) === 'private').length} private`
            : '';
    }

    list.addEventListener('click', (event) => {
        const card = event.target.closest('[data-note-id]');
        if (!card) return;
        selectNote(card.dataset.noteId);
    });

    searchInput.addEventListener('input', () => { state.search = searchInput.value; renderList(); });
    townFilter.addEventListener('change', () => { state.town = townFilter.value; renderList(); });
    statusFilter.addEventListener('click', (event) => {
        const button = event.target.closest('[data-status]');
        if (!button) return;
        state.status = button.dataset.status;
        statusFilter.querySelectorAll('[data-status]').forEach((entry) => {
            const active = entry === button;
            entry.classList.toggle('is-active', active);
            entry.setAttribute('aria-pressed', String(active));
        });
        renderList();
    });

    // ---------------------------------------------------------------
    // editor
    // ---------------------------------------------------------------
    const confirmLeave = () => !state.dirty || window.confirm('Leave this note without saving the changes?');

    function discardEdits() {
        state.parts.forEach((part) => part.preview && URL.revokeObjectURL(part.preview));
        state.dirty = false;
    }

    function selectNote(noteId) {
        if (noteId === state.selectedId && !isMobile()) return;
        if (!confirmLeave()) return;
        discardEdits();
        state.selectedId = noteId;
        renderEditor();
        renderList();
        layout.dataset.view = 'editor';
        if (noteId === 'new') titleInput.focus();
    }

    $('[data-notes-new]').addEventListener('click', () => selectNote('new'));
    $('[data-notes-back]').addEventListener('click', () => {
        if (!confirmLeave()) return;
        if (state.dirty) {
            discardEdits();
            renderEditor();
        }
        layout.dataset.view = 'list';
    });

    function renderEditor() {
        const note = currentNote();
        const isNew = state.selectedId === 'new';
        placeholder.hidden = Boolean(note || isNew);
        form.hidden = !(note || isNew);
        setMessage('');
        if (!note && !isNew) return;

        titleInput.value = note?.title || '';
        townSelect.value = note?.townId && state.towns.some((town) => town.id === note.townId) ? note.townId : '';
        sequentialInput.checked = Boolean(note?.sequential);
        state.parts = (note?.parts?.length ? note.parts : [{ id: '', text: '', image: '' }]).map((part) => ({
            id: part.id || '',
            text: part.text || '',
            image: part.image || '',
            file: null,
            preview: '',
            removeImage: false
        }));
        state.dirty = false;

        badge.textContent = isNew ? 'New note' : (noteStatus(note) === 'shared' ? 'Shared with players' : 'Private to you');
        badge.className = `dmNotes__badge dmNotes__badge--${isNew ? 'new' : noteStatus(note)}`;
        deleteButton.hidden = isNew;

        renderParts();
        renderShare();
        renderResponses();
    }

    function renderParts() {
        const sequential = sequentialInput.checked;
        partsBox.replaceChildren();
        partsBox.classList.toggle('is-sequential', sequential);
        const note = currentNote();
        const mostReleased = note && note.shares.length ? Math.max(...note.shares.map((share) => share.releasedParts)) : 0;

        state.parts.forEach((part, index) => {
            const box = el('div', 'dmNotes__part');
            const head = el('div', 'dmNotes__partHead');
            const label = el('span', 'dmNotes__label', sequential || state.parts.length > 1 ? `Part ${index + 1}` : 'Note');
            head.append(label);
            if (sequential && note && index < mostReleased) {
                head.append(el('span', 'dmNotes__released', 'Released'));
            }
            if (state.parts.length > 1) {
                const remove = el('button', 'dmNotes__iconButton dmNotes__iconButton--small');
                remove.type = 'button';
                remove.dataset.removePart = String(index);
                remove.setAttribute('aria-label', `Remove part ${index + 1}`);
                remove.append(icon('fa-xmark'));
                head.append(remove);
            }

            const textarea = el('textarea', 'dmNotes__textarea');
            textarea.rows = 5;
            textarea.maxLength = 4000;
            textarea.placeholder = sequential
                ? `What the players learn at step ${index + 1}...`
                : 'Write the note...';
            textarea.value = part.text;
            textarea.dataset.partText = String(index);
            textarea.setAttribute('aria-label', `${label.textContent} text`);

            const media = el('div', 'dmNotes__media');
            const shownImage = part.preview || (!part.removeImage && part.image);
            if (shownImage) {
                const figure = el('figure', 'dmNotes__preview');
                const img = el('img');
                img.src = shownImage;
                img.alt = `Image of ${label.textContent.toLowerCase()}`;
                figure.append(img);
                const removeImage = el('button', 'dmNotes__iconButton dmNotes__iconButton--overlay');
                removeImage.type = 'button';
                removeImage.dataset.removeImage = String(index);
                removeImage.setAttribute('aria-label', 'Remove the image');
                removeImage.append(icon('fa-trash'));
                figure.append(removeImage);
                media.append(figure);
            }
            const picker = el('label', 'dmNotes__imagePicker');
            const input = el('input');
            input.type = 'file';
            input.accept = 'image/png,image/jpeg,image/webp';
            input.dataset.partImage = String(index);
            picker.append(icon('fa-image'), document.createTextNode(shownImage ? ' Replace image' : ' Add image'), input);
            media.append(picker);

            box.append(head, textarea, media);
            partsBox.append(box);
        });

        addPartButton.hidden = !sequential || state.parts.length >= MAX_PARTS;
    }

    const markDirty = () => {
        if (state.dirty) return;
        state.dirty = true;
        renderShare();
    };

    form.addEventListener('input', (event) => {
        const textarea = event.target.closest('[data-part-text]');
        if (textarea) state.parts[Number(textarea.dataset.partText)].text = textarea.value;
        markDirty();
    });

    sequentialInput.addEventListener('change', () => {
        markDirty();
        renderParts();
    });
    townSelect.addEventListener('change', markDirty);

    partsBox.addEventListener('change', (event) => {
        const input = event.target.closest('[data-part-image]');
        if (!input || !input.files?.[0]) return;
        const file = input.files[0];
        if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
            setMessage('Images must be PNG, JPG or WEBP.', true);
            return;
        }
        if (file.size > 5 * 1024 * 1024) {
            setMessage('The image is larger than 5 MB.', true);
            return;
        }
        const part = state.parts[Number(input.dataset.partImage)];
        if (part.preview) URL.revokeObjectURL(part.preview);
        part.file = file;
        part.preview = URL.createObjectURL(file);
        part.removeImage = false;
        markDirty();
        renderParts();
    });

    partsBox.addEventListener('click', (event) => {
        const removePart = event.target.closest('[data-remove-part]');
        if (removePart) {
            const [removed] = state.parts.splice(Number(removePart.dataset.removePart), 1);
            if (removed?.preview) URL.revokeObjectURL(removed.preview);
            markDirty();
            renderParts();
            return;
        }
        const removeImage = event.target.closest('[data-remove-image]');
        if (removeImage) {
            const part = state.parts[Number(removeImage.dataset.removeImage)];
            if (part.preview) URL.revokeObjectURL(part.preview);
            part.file = null;
            part.preview = '';
            part.removeImage = true;
            markDirty();
            renderParts();
        }
    });

    addPartButton.addEventListener('click', () => {
        if (state.parts.length >= MAX_PARTS) return;
        state.parts.push({ id: '', text: '', image: '', file: null, preview: '', removeImage: false });
        markDirty();
        renderParts();
        partsBox.querySelector(`[data-part-text="${state.parts.length - 1}"]`)?.focus();
    });

    // ---------------------------------------------------------------
    // share
    // ---------------------------------------------------------------
    function renderShare() {
        const note = currentNote();
        shareList.replaceChildren();

        if (!note || state.dirty) {
            shareHint.textContent = state.selectedId === 'new'
                ? 'Save the note first. It stays private until you share it.'
                : 'Save your changes before sharing.';
        } else if (!state.participants.length) {
            shareHint.textContent = 'No characters in this campaign yet.';
        } else {
            shareHint.textContent = note.sequential && note.parts.length > 1
                ? 'Each release shows the next part to that character. The note stays grouped for them.'
                : 'Sharing shows the whole note to that character.';
        }

        state.participants.forEach((participant) => {
            const share = note?.shares.find((entry) => entry.charId === participant.charId);
            const total = note?.parts.length || 0;
            const released = share?.releasedParts || 0;
            const row = el('li', 'dmNotes__shareRow');
            row.classList.toggle('is-focus', participant.charId === state.focusCharId);

            const avatar = el('span', 'dmNotes__avatar');
            if (participant.avatar) {
                const img = el('img');
                img.src = participant.avatar;
                img.alt = '';
                img.onerror = () => { img.remove(); avatar.textContent = participant.name.charAt(0).toUpperCase(); };
                avatar.append(img);
            } else {
                avatar.textContent = participant.name.charAt(0).toUpperCase();
            }

            const info = el('span', 'dmNotes__shareInfo');
            info.append(el('strong', '', participant.name));
            let statusText = 'Does not know it';
            if (share && released >= total) statusText = 'Knows the whole note';
            else if (share) statusText = `Knows part ${released} of ${total}`;
            info.append(el('small', share ? 'is-known' : '', statusText));

            const actions = el('span', 'dmNotes__shareActions');
            if (note && !state.dirty && released < total) {
                const canStep = note.sequential && total > 1;
                const next = el('button', 'dmNotes__button dmNotes__button--share');
                next.type = 'button';
                next.dataset.shareChar = participant.charId;
                next.dataset.shareMode = canStep ? 'next' : 'all';
                next.textContent = canStep ? `Release part ${released + 1}` : 'Share';
                actions.append(next);
                if (canStep && total - released > 1) {
                    const all = el('button', 'dmNotes__button dmNotes__button--ghost');
                    all.type = 'button';
                    all.dataset.shareChar = participant.charId;
                    all.dataset.shareMode = 'all';
                    all.textContent = 'Release all';
                    actions.append(all);
                }
            } else if (share && released >= total) {
                actions.append(icon('fa-check'));
            }

            row.append(avatar, info, actions);
            shareList.append(row);
        });
    }

    shareList.addEventListener('click', async (event) => {
        const button = event.target.closest('[data-share-char]');
        const note = currentNote();
        if (!button || !note || state.saving) return;
        const name = participantName(button.dataset.shareChar);
        const what = button.dataset.shareMode === 'all' ? 'the whole note' : 'the next part';
        if (!window.confirm(`Share ${what} of "${note.title}" with ${name}? They will be notified.`)) return;

        state.saving = true;
        button.disabled = true;
        try {
            const result = await request(`${data.baseUrl}/${note.id}/share`, {
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ charId: button.dataset.shareChar, mode: button.dataset.shareMode })
            });
            state.notes = result.notes;
            renderList();
            renderEditor();
            setMessage(`Shared with ${name}.`);
        } catch (error) {
            setMessage(error.message, true);
            button.disabled = false;
        } finally {
            state.saving = false;
        }
    });

    function renderResponses() {
        const note = currentNote();
        const responses = note?.responses || [];
        responsesSection.hidden = !responses.length;
        responsesList.replaceChildren();
        [...responses].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).forEach((response) => {
            const row = el('li', `dmNotes__response dmNotes__response--${response.decision}`);
            const head = el('div', 'dmNotes__responseHead');
            const label = { approved: 'Approved', rejected: 'Rejected', reply: 'Replied' }[response.decision] || response.decision;
            head.append(el('strong', '', participantName(response.charId)), el('span', 'dmNotes__decision', label), el('small', '', formatDate(response.createdAt)));
            row.append(head);
            if (response.message) row.append(el('p', '', response.message));
            responsesList.append(row);
        });
    }

    // ---------------------------------------------------------------
    // save / delete
    // ---------------------------------------------------------------
    async function request(url, options) {
        const response = await fetch(url, { method: 'POST', ...options, headers: { Accept: 'application/json', ...(options.headers || {}) } });
        let result = {};
        try { result = await response.json(); } catch (error) { /* not JSON */ }
        if (!response.ok || !result.success) throw new Error(result.error || 'Something went wrong. Try again.');
        return result;
    }

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (state.saving) return;
        const title = titleInput.value.trim();
        if (!title) {
            setMessage('The note needs a title.', true);
            titleInput.focus();
            return;
        }
        if (!state.parts.some((part) => part.text.trim() || part.file || (part.image && !part.removeImage))) {
            setMessage('Write the note text or add an image.', true);
            return;
        }

        const body = new FormData();
        body.append('title', title);
        body.append('townId', townSelect.value);
        if (sequentialInput.checked) body.append('sequential', 'on');
        let fileIndex = 0;
        const parts = state.parts.map((part) => {
            const row = { id: part.id, text: part.text, removeImage: part.removeImage };
            if (part.file) {
                row.file = fileIndex;
                body.append(`image_${fileIndex}`, part.file);
                fileIndex += 1;
            }
            return row;
        });
        body.append('parts', JSON.stringify(parts));

        const isNew = state.selectedId === 'new';
        state.saving = true;
        saveButton.disabled = true;
        setMessage('Saving...');
        try {
            const result = await request(isNew ? data.baseUrl : `${data.baseUrl}/${state.selectedId}`, { body });
            discardEdits();
            state.notes = result.notes;
            state.selectedId = result.noteId;
            renderList();
            renderEditor();
            setMessage(isNew ? 'Note saved. It is private until you share it.' : 'Changes saved.');
        } catch (error) {
            setMessage(error.message, true);
        } finally {
            state.saving = false;
            saveButton.disabled = false;
        }
    });

    deleteButton.addEventListener('click', async () => {
        const note = currentNote();
        if (!note || state.saving) return;
        const known = note.shares.length ? ' Players who received it will lose it too.' : '';
        if (!window.confirm(`Delete "${note.title}"? This cannot be undone.${known}`)) return;
        state.saving = true;
        try {
            const result = await request(`${data.baseUrl}/${note.id}/delete`, {});
            discardEdits();
            state.notes = result.notes;
            state.selectedId = null;
            renderList();
            renderEditor();
            layout.dataset.view = 'list';
        } catch (error) {
            setMessage(error.message, true);
        } finally {
            state.saving = false;
        }
    });

    renderList();
})();
