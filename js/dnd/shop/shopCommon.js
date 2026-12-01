// =====================================================================
// SHOP COMMON: shared by playerShop.js and dmShop.js
// Screen switching (data-screen-content / data-go), back button, bottom nav,
// category filter tabs (data-filter) and percentage sliders.
// =====================================================================
window.ShopApp = (() => {
  // Range slider + value label ("+ 15%"), with the filled track.
  function bindModifier(sliderId, valueId) {
    const slider = document.getElementById(sliderId);
    const value = document.getElementById(valueId);
    if (!slider || !value) return;

    const render = () => {
      const number = Number(slider.value);
      value.textContent = `${number >= 0 ? '+ ' : '- '}${Math.abs(number)}%`;
      const min = Number(slider.min);
      const max = Number(slider.max);
      const ratio = ((number - min) / (max - min)) * 100;
      slider.style.background = `linear-gradient(90deg, #24231f 0%, #24231f ${ratio}%, #c9b997 ${ratio}%, #c9b997 100%)`;
    };

    slider.addEventListener('input', render);
    render();
  }

  // options: { navForScreen: { screen: navKey }, backTargets: { screen: screen }, initial: 'welcome' }
  function init({ navForScreen = {}, backTargets = {}, initial = 'welcome' } = {}) {
    const header = document.querySelector('.app-header');
    const leftButton = document.getElementById('header-left');
    const main = document.querySelector('.app-main');
    const screens = [...document.querySelectorAll('[data-screen-content]')];
    const navItems = [...document.querySelectorAll('.bottom-nav__item')];
    const listeners = [];
    let activeScreen = initial;

    function showScreen(name) {
      if (!screens.some((screen) => screen.dataset.screenContent === name)) return false;
      activeScreen = name;
      screens.forEach((screen) => {
        screen.classList.toggle('is-hidden', screen.dataset.screenContent !== name);
      });
      header.dataset.screen = name;
      main.scrollTop = 0;

      const activeNav = navForScreen[name];
      navItems.forEach((item) => item.classList.toggle('is-active', item.dataset.nav === activeNav));
      listeners.forEach((listener) => listener(name));
      return true;
    }

    leftButton.addEventListener('click', () => {
      const target = backTargets[activeScreen];
      if (target) showScreen(target);
    });

    // Any element with data-go (menu cards, bottom nav, buttons) opens that screen.
    document.addEventListener('click', (event) => {
      const button = event.target.closest('[data-go]');
      if (!button) return;
      if (!button.dataset.go) {
        event.preventDefault();
        return;
      }
      showScreen(button.dataset.go);
    });

    // Category tabs: only tabs with data-filter filter the .item-row elements of their list.
    document.querySelectorAll('.filter-tab[data-filter]').forEach((tab) => {
      tab.addEventListener('click', () => {
        const owner = tab.closest('.screen');
        const listId = tab.dataset.list;
        const list = listId ? document.getElementById(listId) : owner?.querySelector('.item-list');
        const tabs = owner ? owner.querySelectorAll('.filter-tab[data-filter]') : document.querySelectorAll('.filter-tab[data-filter]');
        tabs.forEach((item) => item.classList.remove('is-active'));
        tab.classList.add('is-active');
        const filter = tab.dataset.filter;
        list?.querySelectorAll('.item-row').forEach((row) => {
          row.hidden = filter !== 'all' && row.dataset.type !== filter;
        });
      });
    });

    return {
      showScreen,
      getActiveScreen: () => activeScreen,
      onShow: (listener) => listeners.push(listener)
    };
  }

  return { init, bindModifier };
})();
