/* PC catalog and playback presentation preferences. */
(function () {
  'use strict';
  var A = window.Aurora, el = A.el, button = A.button;
  var themes = [
    { id: 'aurora', label: 'Aurora Night', description: 'Blue and violet accents with a rounded transport panel.' },
    { id: 'classic', label: 'Classic', description: 'The familiar PC library grid and playback controls.' },
    { id: 'native', label: 'Native Stage', description: 'Compact navigation and a focused transport layout.' },
    { id: 'cinema', label: 'Home Theater', description: 'Amber accents, a library rail, and full-width artwork.' },
    { id: 'fusion', label: 'Cinema Mix', description: 'Library rails and compact player controls together.' },
    { id: 'showcase', label: 'Showcase', description: 'Large posters and a detached player panel.' }
  ];
  var active;
  function resolve(id) { return themes.find(function (theme) { return theme.id === id; }) || themes[1]; }
  function apply(id) {
    var theme = resolve(id);
    if (active === theme) return;
    active = theme;
    document.body.dataset.pcTheme = theme.id;
  }
  function pick(onChange) {
    var box = el('div', 'panel pcThemePicker'), wrap = el('div', 'gridWrap panelWrap'), list = el('div', 'pcThemeChoices'), layer;
    box.appendChild(el('h3', '', 'PC theme'));
    themes.forEach(function (theme) {
      var item = button('pcThemeChoice', undefined, function () { A.popLayer(layer); onChange(theme.id); });
      item.dataset.preview = theme.id;
      var art = el('span', 'pcThemeSwatch'), blocks = el('span');
      for (var i = 0; i < 3; i++) blocks.appendChild(el('span'));
      art.appendChild(blocks); item.appendChild(art);
      var text = el('span', 'pcThemeChoiceText');
      text.appendChild(el('strong', '', theme.label));
      text.appendChild(el('span', '', theme.description));
      item.appendChild(text);
      if (theme === active) item.classList.add('current');
      list.appendChild(item);
    });
    wrap.appendChild(list); box.appendChild(wrap);
    layer = A.pushLayer({ el: box, first: '.current' });
  }
  A.pcThemes = { label: function () { return active.label; }, pick: pick, apply: apply };
  apply(A.cfg.pcTheme);
})();
