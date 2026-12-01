// =====================================================================
// NPC REALM — tab-uri regiuni/orașe, colapsare, search, filtru badge
// Totul este limitat la .npcRealm (views/userAccess/dnd/dm/partials/npcRealm.ejs).
// =====================================================================
(function () {
    const root = document.querySelector('.npcRealm');
    if (!root) {
        return;
    }

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    const normalizeText = (value) =>
        String(value || '')
            .normalize('NFD')
            .replace(/[̀-ͯ]/g, '')
            .toLowerCase()
            .trim();


    // -----------------------------------------------------------------
    // 1. Tab-uri regiuni: actualizează hero-ul și derulează la panou
    // -----------------------------------------------------------------
    const hero = {
        name: root.querySelector('[data-npc-hero-name]'),
        desc: root.querySelector('[data-npc-hero-desc]'),
        icon: root.querySelector('[data-npc-hero-icon]'),
        map: root.querySelector('[data-npc-hero-map]'),
        mapLabel: root.querySelector('[data-npc-hero-map-label]'),
        cities: root.querySelector('[data-npc-hero-cities]'),
        npcs: root.querySelector('[data-npc-hero-npcs]'),
        quests: root.querySelector('[data-npc-hero-quests]')
    };
    const regionTabs = Array.from(root.querySelectorAll('[data-npc-region-tab]'));

    const setText = (element, value) => {
        if (element) {
            element.textContent = value;
        }
    };

    function hideHeroMap() {
        this.onerror = null;
        this.hidden = true;
        this.parentNode.classList.add('is-missing');
    }

    const showHeroMap = () => {
        if (!hero.map) return;
        hero.map.hidden = false;
        hero.map.parentNode.classList.remove('is-missing');
    };

    const activateRegion = (tab, { scroll = true } = {}) => {
        regionTabs.forEach((regionTab) => {
            const isActive = regionTab === tab;
            regionTab.classList.toggle('npcRealm__tab--active', isActive);
            regionTab.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        });

        const { name, description, icon, map, cities, npcs, quests } = tab.dataset;
        setText(hero.name, name);
        setText(hero.desc, description);
        setText(hero.cities, cities);
        setText(hero.npcs, npcs);
        setText(hero.quests, quests);

        if (hero.icon && icon) {
            hero.icon.className = icon;
        }

        if (hero.map && map) {
            // Missing image: the image is hidden and .npcRealm__mapLabel shows the region name
            // (smaller and faded, see npcRealm.css) instead of the placeholder text.
            setText(hero.mapLabel, name || '');
            showHeroMap();
            hero.map.onerror = hideHeroMap;
            hero.map.src = map;
            hero.map.alt = `Harta regiunii ${name || ''}`;
        }

        if (scroll) {
            const panel = document.getElementById(tab.getAttribute('aria-controls'));
            if (panel && !panel.hidden) {
                panel.scrollIntoView({
                    behavior: prefersReducedMotion.matches ? 'auto' : 'smooth',
                    block: 'start'
                });
            }
        }
    };

    regionTabs.forEach((tab) => {
        tab.addEventListener('click', () => activateRegion(tab));
    });


    // -----------------------------------------------------------------
    // 1b. Dropdown continent: afișează doar regiunile (tab + panou) ale
    //     continentului ales și activează prima regiune a acestuia
    // -----------------------------------------------------------------
    const continentSelect = root.querySelector('[data-npc-continent-select]');
    const continentEmptyMessages = Array.from(root.querySelectorAll('[data-npc-continent-empty]'));
    const getSelectedContinent = () => (continentSelect ? continentSelect.value : null);
    const isInSelectedContinent = (element) => {
        const selected = getSelectedContinent();
        return selected === null || element.dataset.npcContinent === selected;
    };

    const resetHeroForEmptyContinent = () => {
        const option = continentSelect && continentSelect.selectedOptions[0];
        setText(hero.name, '');
        setText(hero.desc, 'No regions or towns on this continent yet.');
        setText(hero.cities, '0');
        setText(hero.npcs, '0');
        setText(hero.quests, '0');
        if (hero.map) {
            hero.map.onerror = null;
            hero.map.hidden = true;
            hero.map.parentNode.classList.add('is-missing');
            setText(hero.mapLabel, option ? option.textContent : '');
        }
    };

    const addRegionButtons = Array.from(root.querySelectorAll('[data-npc-add-region]'));

    const activateContinent = () => {
        const selected = getSelectedContinent();

        continentEmptyMessages.forEach((message) => {
            message.hidden = message.dataset.npcContinentEmpty !== selected;
        });
        // DM: "New region" of the chosen continent only
        addRegionButtons.forEach((button) => {
            button.hidden = button.dataset.npcAddRegion !== selected;
        });

        // reaplică vizibilitatea tab-urilor/panourilor (ține cont și de search/filtru)
        applyFilters();

        const continentTabs = regionTabs.filter((tab) => tab.dataset.npcContinent === selected);
        const firstTab = continentTabs.find((tab) => !tab.hidden) || continentTabs[0];
        if (firstTab) {
            activateRegion(firstTab, { scroll: false });
        } else {
            regionTabs.forEach((tab) => {
                tab.classList.remove('npcRealm__tab--active');
                tab.setAttribute('aria-pressed', 'false');
            });
            resetHeroForEmptyContinent();
        }
    };


    // -----------------------------------------------------------------
    // 2. Tab-uri orașe (ARIA tabs, roving tabindex, săgeți/Home/End)
    // -----------------------------------------------------------------
    const getCityTabs = (tablist) => Array.from(tablist.querySelectorAll('[data-npc-city-tab]'));

    const activateCity = (tab, { focus = false } = {}) => {
        const tablist = tab.closest('[role="tablist"]');
        if (!tablist) {
            return;
        }

        getCityTabs(tablist).forEach((cityTab) => {
            const isActive = cityTab === tab;
            const panel = document.getElementById(cityTab.getAttribute('aria-controls'));

            cityTab.classList.toggle('npcRealm__tab--active', isActive);
            cityTab.setAttribute('aria-selected', isActive ? 'true' : 'false');
            cityTab.tabIndex = isActive ? 0 : -1;

            if (panel) {
                panel.hidden = !isActive;
            }
        });

        if (focus) {
            tab.focus();
        }
    };

    root.querySelectorAll('.npcRealm__cityTabs [role="tablist"]').forEach((tablist) => {
        tablist.addEventListener('click', (event) => {
            const tab = event.target.closest('[data-npc-city-tab]');
            if (tab && !tab.hidden) {
                activateCity(tab);
            }
        });

        tablist.addEventListener('keydown', (event) => {
            const tabs = getCityTabs(tablist).filter((tab) => !tab.hidden);
            const currentIndex = tabs.indexOf(document.activeElement);
            if (currentIndex < 0 || !tabs.length) {
                return;
            }

            let nextIndex = null;
            if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length;
            if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
            if (event.key === 'Home') nextIndex = 0;
            if (event.key === 'End') nextIndex = tabs.length - 1;

            if (nextIndex !== null) {
                event.preventDefault();
                activateCity(tabs[nextIndex], { focus: true });
            }
        });
    });


    // -----------------------------------------------------------------
    // 3. Colapsare panou regiune
    // -----------------------------------------------------------------
    root.querySelectorAll('[data-npc-collapse]').forEach((button) => {
        button.addEventListener('click', () => {
            const body = document.getElementById(button.getAttribute('aria-controls'));
            const isExpanded = button.getAttribute('aria-expanded') === 'true';

            button.setAttribute('aria-expanded', isExpanded ? 'false' : 'true');
            if (body) {
                body.hidden = isExpanded;
            }
        });
    });


    // -----------------------------------------------------------------
    // 4 + 5. Search + filtru badge (combinate)
    // -----------------------------------------------------------------
    const searchInput = root.querySelector('[data-npc-search]');
    const filterToggle = root.querySelector('[data-npc-filter-toggle]');
    const filterMenu = root.querySelector('[data-npc-filter-menu]');
    const badgeInputs = Array.from(root.querySelectorAll('[data-npc-filter-badge]'));
    const emptyMessage = root.querySelector('[data-npc-empty]');
    const regionPanels = Array.from(root.querySelectorAll('[data-npc-region]'));

    function applyFilters() {
        const query = normalizeText(searchInput ? searchInput.value : '');
        const allowedBadges = new Set(
            badgeInputs.filter((input) => input.checked).map((input) => input.value)
        );
        const isFiltering = Boolean(query) || allowedBadges.size !== badgeInputs.length;
        let totalMatches = 0;

        regionPanels.forEach((regionPanel) => {
            const tablist = regionPanel.querySelector('[role="tablist"]');
            const cityTabs = tablist ? getCityTabs(tablist) : [];
            let regionMatches = 0;
            let firstMatchingTab = null;

            cityTabs.forEach((cityTab) => {
                const panel = document.getElementById(cityTab.getAttribute('aria-controls'));
                const cards = panel ? Array.from(panel.querySelectorAll('[data-npc-card]')) : [];
                let cityMatches = 0;

                cards.forEach((card) => {
                    const haystack = normalizeText(`${card.dataset.name} ${card.dataset.profession}`);
                    const matches = (!query || haystack.includes(query)) &&
                        allowedBadges.has(card.dataset.badge);

                    card.hidden = !matches;
                    if (matches) {
                        cityMatches++;
                    }
                });

                // în modul filtrare ascundem orașele fără rezultate
                cityTab.hidden = isFiltering && cityMatches === 0;
                regionMatches += cityMatches;

                if (cityMatches > 0 && !firstMatchingTab) {
                    firstMatchingTab = cityTab;
                }
            });

            const inContinent = isInSelectedContinent(regionPanel);
            regionPanel.hidden = !inContinent || (isFiltering && regionMatches === 0);
            if (inContinent) {
                totalMatches += regionMatches;
            }

            // un oraș cu potriviri devine activ dacă cel curent nu mai are rezultate
            const activeTab = cityTabs.find((tab) => tab.getAttribute('aria-selected') === 'true');
            if (isFiltering && firstMatchingTab && (!activeTab || activeTab.hidden)) {
                activateCity(firstMatchingTab);
            }

            // la ieșirea din filtrare, totul redevine vizibil, iar orașul activ rămâne
            if (!isFiltering && activeTab) {
                activateCity(activeTab);
            }
        });

        regionTabs.forEach((regionTab) => {
            const panel = document.getElementById(regionTab.getAttribute('aria-controls'));
            regionTab.hidden = Boolean(panel && panel.hidden);
        });

        if (emptyMessage) {
            // continentele fără regiuni au propriul mesaj; aici doar rezultatele filtrării
            const continentHasRegions = regionPanels.some(isInSelectedContinent);
            emptyMessage.hidden = totalMatches > 0 || !continentHasRegions || !isFiltering;
        }
    }

    if (searchInput) {
        searchInput.addEventListener('input', applyFilters);
    }

    badgeInputs.forEach((input) => input.addEventListener('change', applyFilters));

    if (continentSelect) {
        continentSelect.addEventListener('change', activateContinent);
    }


    // popover filtru: Esc și click în afară îl închid
    const setFilterMenu = (open) => {
        if (!filterToggle || !filterMenu) {
            return;
        }
        filterMenu.hidden = !open;
        filterToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    };

    if (filterToggle && filterMenu) {
        filterToggle.addEventListener('click', () => setFilterMenu(filterMenu.hidden));

        document.addEventListener('click', (event) => {
            if (!filterMenu.hidden && !event.target.closest('.npcRealm__filter')) {
                setFilterMenu(false);
            }
        });

        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && !filterMenu.hidden) {
                setFilterMenu(false);
                filterToggle.focus();
            }
        });
    }


    // -----------------------------------------------------------------
    // 6. DM edit popup: continent / region / town / NPC
    //    Buttons: [data-realm-edit] (only rendered for the DM). Data: #npcRealmEditData.
    //    POST /dnd/dmOverview/:campaignId/realm/:kind -> JSON, the page reloads on success.
    // -----------------------------------------------------------------
    const editDialog = document.getElementById('npcRealmEditDialog');
    const editDataNode = document.getElementById('npcRealmEditData');
    if (editDialog && editDataNode) {
        let editData = null;
        try {
            editData = JSON.parse(editDataNode.textContent || 'null');
        } catch (error) {
            console.error('NPC realm edit data:', error);
        }

        const form = editDialog.querySelector('[data-realm-edit-form]');
        const title = editDialog.querySelector('[data-realm-edit-title]');
        const errorBox = editDialog.querySelector('[data-realm-edit-error]');
        const continentField = form.querySelector('[data-realm-continent]');
        const regionField = form.querySelector('[data-realm-region]');
        const newRegionLabel = form.querySelector('[data-realm-new-region]');
        const townField = form.querySelector('[data-realm-town]');
        const submitButton = form.querySelector('button[type="submit"]');
        const continents = editData?.continents || [];
        const hintEdit = form.querySelector('[data-realm-hint-edit]');
        const hintCreate = form.querySelector('[data-realm-hint-create]');
        let currentKind = '';
        let currentMode = 'edit'; // edit | create

        const TITLES = { continent: 'Edit continent', region: 'Edit region', town: 'Edit town', npc: 'Edit NPC' };
        const CREATE_TITLES = { continent: 'New continent', region: 'New region', town: 'New town', npc: 'New NPC' };

        const option = (value, label, selected) => {
            const element = document.createElement('option');
            element.value = value;
            element.textContent = label;
            element.selected = !!selected;
            return element;
        };

        const fillSelect = (select, values, selected, emptyLabel) => {
            select.replaceChildren(option('', emptyLabel, !selected));
            values.forEach((value) => select.append(option(value, value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, ' '), value === selected)));
        };

        // Create mode: "" = the Unknown continent (made by the server when missing)
        const isUnknownName = (value) => String(value || '').trim().toLowerCase() === 'unknown';
        const fillContinents = (selectedId, { allowUnknown = false } = {}) => {
            const hasUnknown = continents.some((continent) => isUnknownName(continent.name));
            continentField.replaceChildren(
                ...(allowUnknown && !hasUnknown ? [option('', 'Unknown continent', !selectedId)] : []),
                ...continents.map((continent) => option(continent.id, continent.name, continent.id === selectedId))
            );
        };

        // Regions of the chosen continent + "New region…" (create mode: + "Unknown region" = "")
        const fillRegions = (selectedRegion, { allowUnknown = false } = {}) => {
            const continent = continents.find((item) => item.id === continentField.value);
            const regions = continent ? continent.regions : [];
            const hasUnknown = regions.some(isUnknownName);
            const known = regions.includes(selectedRegion);
            regionField.replaceChildren(
                ...(allowUnknown && !hasUnknown ? [option('', 'Unknown region', !known && !selectedRegion)] : []),
                ...regions.map((region) => option(region, region, region === selectedRegion)),
                option('__new__', 'New region…', !known && (!allowUnknown || Boolean(selectedRegion) || hasUnknown))
            );
            toggleNewRegion();
        };

        const toggleNewRegion = () => {
            const isNew = regionField.value === '__new__';
            newRegionLabel.hidden = !isNew;
            newRegionLabel.querySelector('input').disabled = !isNew || currentKind !== 'town';
        };

        // Towns grouped by continent > region (create mode: + "No town" = Unknown)
        const fillTowns = (selectedId, { allowNone = false } = {}) => {
            townField.replaceChildren(...(allowNone ? [option('', 'No town (Unknown)', !selectedId)] : []), ...continents.flatMap((continent) => {
                const byRegion = new Map();
                continent.towns.forEach((town) => {
                    if (!byRegion.has(town.region)) byRegion.set(town.region, []);
                    byRegion.get(town.region).push(town);
                });
                return Array.from(byRegion.entries()).map(([region, towns]) => {
                    const group = document.createElement('optgroup');
                    group.label = `${continent.name} › ${region}`;
                    towns.forEach((town) => group.append(option(town.id, town.name, town.id === selectedId)));
                    return group;
                });
            }));
        };

        // Shows the groups of one kind (+ extra groups); hidden groups are disabled (not sent).
        const showKind = (kind, extraKinds = []) => {
            currentKind = kind;
            const kinds = [kind, ...extraKinds];
            form.querySelectorAll('[data-realm-kind]').forEach((group) => {
                group.hidden = !group.dataset.realmKind.split(' ').some((value) => kinds.includes(value));
            });
            form.querySelectorAll('input:not([type="hidden"]), select, textarea').forEach((control) => {
                control.disabled = !!control.closest('[data-realm-kind][hidden]');
            });
            toggleNewRegion();
        };

        const showError = (message) => {
            errorBox.textContent = message || '';
            errorBox.hidden = !message;
        };

        const findTownData = (townId) => {
            for (const continent of continents) {
                const town = continent.towns.find((item) => item.id === townId);
                if (town) return { continent, town };
            }
            return null;
        };

        const resetForm = (mode) => {
            currentMode = mode;
            form.reset();
            ['continentId', 'regionName', 'townId', 'npcId'].forEach((name) => { form.elements[name].value = ''; });
            showError('');
            hintEdit.hidden = mode !== 'edit';
            hintCreate.hidden = mode !== 'create';
            submitButton.textContent = mode === 'create' ? 'Create' : 'Save';
        };

        // Create mode: [data-realm-create] (new NPC card, "+ Town", "New region", "+" continent, header "NPC")
        const openCreator = (button) => {
            const kind = button.dataset.realmCreate;
            if (!CREATE_TITLES[kind]) return;
            resetForm('create');
            showKind(kind, kind === 'region' ? ['region-new'] : []);
            title.textContent = CREATE_TITLES[kind];

            if (kind === 'region') {
                fillContinents(button.dataset.continentId || '', { allowUnknown: true });
            }
            if (kind === 'town') {
                fillContinents(button.dataset.continentId || '', { allowUnknown: true });
                fillRegions(button.dataset.regionName || '', { allowUnknown: true });
                form.elements.war.value = 'none';
            }
            if (kind === 'npc') {
                form.elements.level.value = 1;
                fillSelect(form.querySelector('[data-realm-professions]'), editData.professions, '', 'No profession');
                fillSelect(form.querySelector('[data-realm-affiliations]'), editData.affiliations, '', 'No affiliation');
                fillTowns(button.dataset.townId || '', { allowNone: true });
            }

            editDialog.showModal();
            form.elements.name.focus();
        };

        const openEditor = (button) => {
            const kind = button.dataset.realmEdit;
            resetForm('edit');
            showKind(kind);
            title.textContent = TITLES[kind] || 'Edit';

            if (kind === 'continent') {
                const domId = continentSelect ? continentSelect.value : '';
                const continent = continents.find((item) => item.domId === domId) || continents[0];
                if (!continent) return;
                form.elements.continentId.value = continent.id;
                form.elements.name.value = continent.name;
            }

            if (kind === 'region') {
                const continentId = button.dataset.continentId;
                form.elements.continentId.value = continentId;
                form.elements.regionName.value = button.dataset.regionName;
                form.elements.name.value = button.dataset.regionName;
                fillContinents(continentId);
            }

            if (kind === 'town') {
                const found = findTownData(button.dataset.townId);
                if (!found) return;
                form.elements.townId.value = found.town.id;
                form.elements.name.value = found.town.name;
                form.elements.bandits.value = ['none', 'low', 'medium', 'high'].includes(found.town.bandits) ? found.town.bandits : '';
                form.elements.war.value = found.town.war || 'none';
                fillContinents(found.continent.id);
                fillRegions(found.town.region);
            }

            if (kind === 'npc') {
                const npc = editData.npcs[button.dataset.npcId];
                if (!npc) return;
                form.elements.npcId.value = npc.id;
                form.elements.name.value = npc.name || '';
                form.elements.race.value = npc.race || '';
                form.elements.class.value = npc.className || '';
                form.elements.level.value = npc.level || 1;
                form.elements.affiliationName.value = npc.affiliationName || '';
                form.elements.appearance.value = npc.appearance || '';
                form.elements.isVisible.checked = !!npc.isVisible;
                fillSelect(form.querySelector('[data-realm-professions]'), editData.professions, npc.profession, 'No profession');
                fillSelect(form.querySelector('[data-realm-affiliations]'), editData.affiliations, npc.affiliationCategory, 'No affiliation');
                fillTowns(npc.townId);
            }

            editDialog.showModal();
            form.elements.name.focus();
        };

        root.addEventListener('click', (event) => {
            const createTrigger = event.target.closest('[data-realm-create]');
            if (createTrigger) {
                event.preventDefault();
                event.stopPropagation();
                openCreator(createTrigger);
                return;
            }
            const button = event.target.closest('[data-realm-edit]');
            if (!button) return;
            event.preventDefault();
            event.stopPropagation();
            openEditor(button);
        });

        // NPC cards act as buttons: Enter / Space open the editor too.
        root.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            const card = event.target.closest('.npcRealm__card[data-realm-edit]');
            if (!card || event.target !== card) return;
            event.preventDefault();
            openEditor(card);
        });

        continentField.addEventListener('change', () => {
            if (currentKind === 'town') fillRegions('', { allowUnknown: currentMode === 'create' });
        });
        regionField.addEventListener('change', toggleNewRegion);
        editDialog.querySelectorAll('[data-realm-edit-close]').forEach((button) => {
            button.addEventListener('click', () => editDialog.close());
        });

        form.addEventListener('submit', async (event) => {
            event.preventDefault();
            if (!form.elements.name.value.trim()) {
                showError('The name cannot be empty.');
                form.elements.name.focus();
                return;
            }
            if (currentKind === 'town' && regionField.value === '__new__' && !form.elements.newRegion.value.trim()) {
                showError('Write the name of the new region.');
                form.elements.newRegion.focus();
                return;
            }

            submitButton.disabled = true;
            showError('');
            try {
                const baseUrl = currentMode === 'create' ? editData.createUrl : editData.updateUrl;
                const response = await fetch(`${baseUrl}${currentKind}`, {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
                    body: new URLSearchParams(new FormData(form))
                });
                const result = await response.json().catch(() => ({ success: false }));
                if (!result.success) {
                    showError(result.error || 'The changes could not be saved.');
                    submitButton.disabled = false;
                    return;
                }
                window.location.reload();
            } catch (error) {
                console.error('NPC realm edit:', error);
                showError('Check your connection and try again.');
                submitButton.disabled = false;
            }
        });
    }
})();
