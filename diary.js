// The diary uses its own filters so a cropped map cannot hide destinations.
function initDiary() {
  const search = byId('diary-search');
  const year = byId('diary-year');
  const flags = byId('flags');
  const entries = byId('entries');
  const mobile = matchMedia('(max-width: 760px)');
  const page = 12;
  let selected = '';
  let cityMode = false;
  let expanded = false;
  let matches = [];
  let groups = [];
  let shown = 0;

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function flag(code) {
    // ISO country letters map to consecutive Unicode regional indicator symbols.
    const symbols = Array.from(code, letter => 0x1f1e6 + letter.charCodeAt(0) - 65);
    const icon = node('span', code ? String.fromCodePoint(...symbols) : '◎', 'flag');
    icon.setAttribute('aria-hidden', 'true');
    return icon;
  }

  function count(value, single, plural = single + 's') {
    return number.format(value) + ' ' + (value === 1 ? single : plural);
  }

  function groupBy(items, key) {
    const result = new Map();
    for (const item of items) {
      const id = item[key];
      if (!id) continue;
      if (!result.has(id)) result.set(id, []);
      result.get(id).push(item);
    }
    return result;
  }

  function dates(items) {
    const start = items[0].localTime;
    const end = items.at(-1).localTime;
    if (!start) return 'Date unknown';
    return captureDate.formatRange(start, end);
  }

  // Group consecutive captures in one country. A week without a capture starts a new entry.
  function travelLog(items) {
    const log = [];
    let previous;
    for (const photo of items) {
      if (!previous || photo.code !== previous.code || Boolean(photo.date) !== Boolean(previous.date)
          || photo.localTime - previous.localTime > 7 * 86400000) {
        log.push([]);
      }
      log.at(-1).push(photo);
      previous = photo;
    }
    // Keep undated entries below all known dates.
    return log.reverse().sort((a, b) => Boolean(b[0].date) - Boolean(a[0].date));
  }

  function entry(items) {
    const first = items[0];
    const title = cityMode ? first.city : first.country || 'Unmatched location';
    const dated = cityMode ? items.filter(item => item.date) : items;
    const period = dated.length ? dates(dated) : 'Date unknown';
    const button = node('button', '', 'entry');
    button.type = 'button';
    const content = node('span');
    const heading = node('strong', title);
    const route = cityMode ? first.country : [...new Set(items.map(item => item.city).filter(Boolean))].join(' · ');
    content.append(node('small', period), heading);
    if (route) content.append(node('span', route, 'route'));
    const action = node('span', count(items.length, 'item'), 'entry-action');
    action.append(node('span', ' ↗'));
    button.append(flag(first.code), content, action);
    button.title = 'Show these photos and videos on the map';
    button.addEventListener('click', () => switchView(false, items, title + ' · ' + period));
    const row = node('li');
    row.append(button);
    return row;
  }

  function showMore() {
    const batch = groups.slice(shown, shown + page);
    entries.append(...batch.map(entry));
    shown += batch.length;
    byId('more-entries').hidden = shown >= groups.length;
  }

  function renderLog() {
    const items = matches.filter(photo => !selected || photo.code === selected);
    // Split the log before filtering by country so returning home starts another entry.
    groups = cityMode
      ? [...groupBy(items, 'cityId').values()].sort((a, b) => b.length - a.length || a[0].city.localeCompare(b[0].city))
      : travelLog(matches).filter(group => !selected || group[0].code === selected);
    byId('city-mode').setAttribute('aria-pressed', String(cityMode));
    byId('log-mode').setAttribute('aria-pressed', String(!cityMode));
    byId('all-flags').hidden = !selected;
    byId('diary-map').hidden = !items.length;
    const label = selected ? regionNames.of(selected) : 'All locations';
    byId('log-summary').textContent = items.length
      ? label + ' · ' + (cityMode ? count(groups.length, 'city or town', 'cities & towns') + ' by item count'
        : count(groups.length, 'entry', 'entries')) + ' · ' + count(items.length, 'item')
      : 'No locations match these filters.';
    byId('diary-map').onclick = () => switchView(false, items, [label, year.value, search.value.trim()].filter(Boolean).join(' · '));
    entries.replaceChildren();
    shown = 0;
    showMore();
    if (items.length && !groups.length) {
      entries.append(node('li', 'No nearby cities found. Open the travel log to see these photos.', 'empty'));
    }
  }

  function chooseCountry(code) {
    selected = code;
    for (const button of flags.children) {
      button.setAttribute('aria-pressed', String(button.dataset.code === code));
    }
    renderLog();
    const journal = byId('log-summary').closest('section');
    if (mobile.matches || journal.getBoundingClientRect().top < 0) journal.scrollIntoView({ block: 'start' });
  }

  function renderFlags(countries) {
    const buttons = [];
    const sorted = [...countries.values()].sort((a, b) => a[0].country.localeCompare(b[0].country));
    for (const items of sorted) {
      const { code, country } = items[0];
      const button = node('button', '', 'country');
      button.type = 'button';
      button.dataset.code = code;
      button.setAttribute('aria-pressed', String(selected === code));
      const first = items.find(photo => photo.date);
      const detail = node('span');
      const cities = groupBy(items, 'cityId').size;
      const description = [first?.date.slice(0, 4), cities ? count(cities, 'city', 'cities') : count(items.length, 'item')];
      detail.append(node('strong', country), node('small', description.filter(Boolean).join(' · ')));
      button.append(flag(code), detail);
      button.addEventListener('click', () => chooseCountry(selected === code ? '' : code));
      buttons.push(button);
    }
    flags.replaceChildren(...buttons);
    const expand = byId('expand-flags');
    flags.classList.toggle('expanded', expanded);
    expand.hidden = buttons.length <= 4;
    expand.textContent = expanded ? 'Show fewer flags' : 'Show all ' + buttons.length + ' flags';
  }

  function render() {
    const query = searchable(search.value.trim());
    matches = photos.filter(photo => (!year.value || photo.date.startsWith(year.value)) &&
      (!query || photo.locationSearch.includes(query)));
    matches.sort((a, b) => (a.localTime ?? Infinity) - (b.localTime ?? Infinity));
    const countries = groupBy(matches, 'code');
    if (!countries.has(selected)) selected = '';
    const days = new Set(matches.map(item => item.date).filter(Boolean));
    const dated = [...days];
    const start = dated[0]?.slice(0, 4);
    const end = dated.at(-1)?.slice(0, 4);
    byId('diary-period').textContent = start === end ? start || 'Photo Atlas' : start + ' — ' + end;
    byId('flag-total').textContent = number.format(countries.size);
    byId('city-total').textContent = number.format(groupBy(matches, 'cityId').size);
    byId('day-total').textContent = number.format(days.size);
    byId('clear-diary').hidden = !query && !year.value;
    const unmatched = matches.filter(photo => !photo.code).length;
    byId('diary-note').textContent = unmatched ? count(unmatched, 'item') + ' without a country match.' : '';
    renderFlags(countries);
    renderLog();
  }

  for (const value of [...years].reverse()) year.add(new Option(value, value));
  let timer;
  let initialized = false;
  byId('diary-view').addEventListener('click', () => {
    switchView(true);
    if (!initialized) render();
    initialized = true;
  });
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(render, 150);
  });
  year.addEventListener('change', render);
  byId('clear-diary').addEventListener('click', () => {
    year.value = search.value = selected = '';
    render();
    search.focus();
  });
  byId('all-flags').addEventListener('click', () => chooseCountry(''));
  byId('expand-flags').addEventListener('click', () => {
    expanded = !expanded;
    renderFlags(groupBy(matches, 'code'));
  });
  byId('log-mode').addEventListener('click', () => { cityMode = false; renderLog(); });
  byId('city-mode').addEventListener('click', () => { cityMode = true; renderLog(); });
  byId('more-entries').addEventListener('click', () => {
    const previous = shown;
    showMore();
    entries.children[previous].firstElementChild.focus();
  });
}
