const byId = (id) => document.getElementById(id);
const number = new Intl.NumberFormat();
const captureDate = new Intl.DateTimeFormat(undefined, {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const pageSize = 45;
const isDemo = document.body.dataset.demo === 'true';
const protectedPhotoHost = /^https:\/\/photos\.fife\.usercontent\.google\.com\//i;
const themeKey = 'photo-atlas-theme';
const themes = {
  dark: {
    style: 'https://tiles.openfreemap.org/styles/dark',
    heat: ['rgba(38, 91, 212, 0)', '#439cf3', '#49e2df', '#96f0a8', '#ffd480', '#ff7054'],
    points: '#83edd7',
  },
  light: {
    style: 'https://tiles.openfreemap.org/styles/positron',
    heat: ['rgba(37, 107, 196, 0)', '#256bc4', '#07999c', '#3ca66b', '#e79e36', '#d14b38'],
    points: '#08796f',
  },
};
const elements = Object.fromEntries([
  'library-stat', 'match-count', 'theme-toggle', 'filters', 'reset-filters', 'search', 'date-from', 'date-to', 'time',
  'media', 'view-count', 'fit', 'result-scroll', 'items', 'empty', 'more', 'map', 'map-message',
  'heat-mode', 'points-mode', 'map-legend', 'photo-detail', 'preview', 'photo-image',
  'close-detail', 'detail-type', 'detail-title', 'detail-place', 'detail-date', 'photo-link',
  'nearby-nav', 'nearby-count', 'previous', 'next', 'timeline-period', 'play', 'year-chart',
].map((id) => [id, byId(id)]));

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
const photos = JSON.parse(byId('photo-data').textContent).map((row, index) => {
  const [key, takenAt, lat, lng, offset, filename, place, isVideo, thumbnail, code, city, cityId] = row;
  const country = code ? regionNames.of(code) : '';
  const locationSearch = searchable([place, city, country].join(' '));
  const timestamp = Date.parse(takenAt);
  const localTime = Number.isFinite(timestamp) ? new Date(timestamp + (offset ?? 0)) : null;
  const iso = localTime?.toISOString();
  return {
    index, key, timestamp, lat, lng, offset, filename, place, isVideo, thumbnail,
    code, country, city, cityId, localTime, date: iso?.slice(0, 10) ?? '', time: iso?.slice(11, 16) ?? '',
    hour: localTime?.getUTCHours(), locationSearch, search: locationSearch + ' ' + searchable(filename),
  };
}).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

const photosByIndex = new Map(photos.map((photo) => [photo.index, photo]));
const yearCounts = new Map();
for (const { date } of photos) {
  if (date) {
    const year = date.slice(0, 4);
    yearCounts.set(year, (yearCounts.get(year) ?? 0) + 1);
  }
}
const years = [...yearCounts.keys()].sort();
const maxYearCount = Math.max(1, ...yearCounts.values());
const yearButtons = new Map();

let map;
let mapReady = false;
let diaryScope;
let pendingFit = false;
let filteredPhotos = photos;
let visiblePhotos = photos;
let visibleLimit = pageSize;
let selectedPhoto;
let nearby = [];
let mode = 'heat';
let theme = 'dark';
let searchTimer;
let playbackTimer;

try {
  if (localStorage.getItem(themeKey) === 'light') theme = 'light';
} catch {
  // Some browsers restrict storage for local files.
}

function applyTheme() {
  document.documentElement.dataset.theme = theme;
  elements['theme-toggle'].setAttribute('aria-pressed', String(theme === 'light'));
}

function toggleTheme() {
  theme = theme === 'dark' ? 'light' : 'dark';
  applyTheme();
  try {
    localStorage.setItem(themeKey, theme);
  } catch {
    // The toggle is still available when storage is disabled.
  }
  if (!map) return;

  mapReady = false;
  elements.fit.disabled = true;
  elements['map-message'].textContent = 'Loading map…';
  elements['map-message'].hidden = false;
  map.setStyle(themes[theme].style, { diff: false });
}

function searchable(value) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase();
}

function timezoneLabel(offset) {
  if (!offset) return 'UTC';
  const minutes = Math.round(Math.abs(offset) / 60_000);
  const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
  const mm = String(minutes % 60).padStart(2, '0');
  return 'UTC' + (offset < 0 ? '−' : '+') + hh + ':' + mm;
}

function dateText(photo) {
  return photo.localTime ? captureDate.format(photo.localTime) : 'Unknown date';
}

function featureCollection(items) {
  return {
    type: 'FeatureCollection',
    features: items.map(({ index, lat, lng }) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [lng, lat] },
      properties: { index },
    })),
  };
}

function mapBounds(items) {
  const longitudes = items.map(({ lng }) => lng).sort((a, b) => a - b);
  let south = 90;
  let north = -90;
  for (const { lat } of items) {
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }

  // Leave the largest empty longitude interval outside the view, including at the date line.
  let gap = longitudes[0] + 360 - longitudes.at(-1);
  let west = longitudes[0];
  let east = longitudes.at(-1);
  for (let index = 1; index < longitudes.length; index++) {
    const gapHere = longitudes[index] - longitudes[index - 1];
    if (gapHere > gap) {
      gap = gapHere;
      west = longitudes[index];
      east = longitudes[index - 1] + 360;
    }
  }
  const clampLatitude = (lat) => Math.max(-85, Math.min(85, lat));
  return [[west, clampLatitude(south)], [east, clampLatitude(north)]];
}

function insideBounds(photo, bounds) {
  const width = bounds.getEast() - bounds.getWest();
  const relativeLng = ((photo.lng - bounds.getWest()) % 360 + 360) % 360;
  return photo.lat >= bounds.getSouth() && photo.lat <= bounds.getNorth()
    && (width >= 360 || relativeLng <= width);
}

function updateVisiblePhotos() {
  const bounds = mapReady ? map.getBounds() : null;
  visiblePhotos = bounds ? filteredPhotos.filter((photo) => insideBounds(photo, bounds)) : filteredPhotos;
  elements['view-count'].textContent = number.format(visiblePhotos.length)
    + (mapReady ? ' visible on the map' : ' in the results');
  renderRows();
}

function resultRow(photo) {
  const row = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'item-row';
  button.dataset.index = photo.index;
  if (photo === selectedPhoto) button.setAttribute('aria-current', 'true');

  const badge = document.createElement('span');
  badge.className = 'item-badge' + (photo.isVideo ? ' video' : '');
  badge.textContent = photo.isVideo ? '▶' : (photo.date.slice(-2) || '–');
  badge.setAttribute('aria-hidden', 'true');
  const title = document.createElement('span');
  const place = document.createElement('strong');
  place.textContent = photo.place || photo.city || photo.country || photo.filename || (photo.isVideo ? 'Video' : 'Photo');
  const file = document.createElement('small');
  file.textContent = photo.place || photo.country ? photo.filename : 'Location name unavailable';
  title.append(place, file);

  const date = document.createElement('time');
  date.dateTime = photo.date + (photo.time ? 'T' + photo.time : '');
  date.textContent = photo.time || 'Unknown time';
  const day = document.createElement('small');
  day.textContent = dateText(photo);
  date.append(day);
  button.append(badge, title, date);
  row.append(button);
  return row;
}

function renderRows() {
  const list = elements.items;
  const focusedItem = list.contains(document.activeElement) ? document.activeElement.dataset.index : null;
  list.replaceChildren(...visiblePhotos.slice(0, visibleLimit).map(resultRow));
  if (focusedItem) list.querySelector('[data-index="' + focusedItem + '"]')?.focus({ preventScroll: true });
  elements.more.hidden = visiblePhotos.length <= visibleLimit;
  elements.empty.hidden = visiblePhotos.length > 0;
  elements.empty.textContent = filteredPhotos.length
    ? 'No matching items in this view. Pan the map or choose Fit results.'
    : 'No items match these filters.';
}

function filterPhotos() {
  const query = searchable(elements.search.value.trim());
  const from = elements['date-from'].value;
  const to = elements['date-to'].value;
  const time = elements.time.value;
  const fromHour = Number(time);
  const media = elements.media.value;
  filteredPhotos = photos.filter((photo) =>
    (!diaryScope || diaryScope.has(photo)) &&
    (!query || photo.search.includes(query)) &&
    (!from || (photo.date && photo.date >= from)) &&
    (!to || (photo.date && photo.date <= to)) &&
    (time === 'all' || (photo.hour >= fromHour && photo.hour < fromHour + 6)) &&
    (media === 'all' || photo.isVideo === (media === 'video'))
  );
  visibleLimit = pageSize;
  elements['result-scroll'].scrollTop = 0;
  elements['match-count'].textContent = number.format(filteredPhotos.length);
  elements.fit.disabled = !mapReady || !filteredPhotos.length;
  if (mapReady) map.getSource('photo-points').setData(featureCollection(filteredPhotos));
  showDetails(undefined);
  updateVisiblePhotos();
  updateTimeline();
}

function yearRange(year) {
  return [year + '-01-01', year + '-12-31'];
}

function currentYear() {
  const year = elements['date-from'].value.slice(0, 4);
  const [from, to] = yearRange(year);
  return from === elements['date-from'].value && to === elements['date-to'].value ? year : '';
}

function selectYear(year) {
  [elements['date-from'].value, elements['date-to'].value] = year ? yearRange(year) : ['', ''];
  filterPhotos();
}

function renderTimeline() {
  const chart = elements['year-chart'];
  chart.style.setProperty('--year-count', years.length);
  chart.style.gridTemplateColumns = 'repeat(' + Math.max(1, years.length) + ', minmax(0, 1fr))';
  for (const year of years) {
    const button = document.createElement('button');
    const count = yearCounts.get(year);
    button.type = 'button';
    button.className = 'year';
    button.title = year + ' · ' + number.format(count) + ' items';
    button.setAttribute('aria-label', button.title);
    button.style.setProperty('--bar-height', Math.max(4, Math.round(37 * Math.sqrt(count / maxYearCount))) + 'px');
    const bar = document.createElement('span');
    bar.className = 'bar';
    bar.setAttribute('aria-hidden', 'true');
    button.append(bar, document.createTextNode(year));
    button.addEventListener('click', () => {
      stopPlayback();
      selectYear(currentYear() === year ? '' : year);
    });
    chart.append(button);
    yearButtons.set(year, button);
  }
  elements.play.disabled = years.length < 2;
}

function updateTimeline() {
  const from = elements['date-from'].value;
  const to = elements['date-to'].value;
  const selectedYear = currentYear();
  for (const [year, button] of yearButtons) {
    const [start, end] = yearRange(year);
    button.setAttribute('aria-pressed', String(selectedYear === year));
    button.classList.toggle('in-range', Boolean(from || to) && (!from || end >= from) && (!to || start <= to));
  }
  elements['timeline-period'].textContent = from || to
    ? (from || 'Earliest') + ' to ' + (to || 'Latest')
    : (years.length ? [years[0], years.at(-1)].join('–') : 'Capture dates unavailable');
}

function stopPlayback() {
  clearInterval(playbackTimer);
  playbackTimer = undefined;
  elements.play.textContent = 'Play years';
}

function startPlayback() {
  let step = years.indexOf(currentYear()) + 1;
  if (step >= years.length) step = 0;
  elements.play.textContent = 'Pause';
  selectYear(years[step++]);
  playbackTimer = setInterval(() => {
    if (step >= years.length) {
      stopPlayback();
    } else {
      selectYear(years[step++]);
    }
  }, 1050);
}

function thumbnailUrl(photo) {
  const url = photo.thumbnail;
  // Google blocks this host's image responses when the map is opened as a local file.
  if (location.protocol === 'file:' && protectedPhotoHost.test(url)) return '';
  return /^https:\/\/(?:photos\.fife\.usercontent\.google\.com|[a-z0-9-]+\.googleusercontent\.com)\//i.test(url) ? url : '';
}

function showDetails(photo, matches = []) {
  selectedPhoto = photo;
  nearby = matches;
  const selectedIndex = photo?.index ?? -1;
  if (mapReady) map.setFilter('photo-selected', ['==', ['get', 'index'], selectedIndex]);
  const current = elements.items.querySelector('[aria-current]');
  current?.removeAttribute('aria-current');
  elements.items.querySelector('[data-index="' + selectedIndex + '"]')?.setAttribute('aria-current', 'true');
  elements['photo-detail'].hidden = !photo;
  if (!photo) return;

  elements['detail-type'].textContent = photo.isVideo ? 'Video' : 'Photo';
  elements['detail-title'].textContent = photo.filename || (photo.isVideo ? 'Untitled video' : 'Untitled photo');
  elements['detail-place'].textContent = photo.place || [photo.city, photo.country].filter(Boolean).join(', ') || 'Location name unavailable';
  elements['detail-date'].textContent = dateText(photo) + (photo.time ? ' · ' + photo.time + ' ' + timezoneLabel(photo.offset) : '');
  if (!isDemo) elements['photo-link'].href = 'https://photos.google.com/photo/' + encodeURIComponent(photo.key);
  const position = nearby.indexOf(photo);
  elements['nearby-nav'].hidden = nearby.length < 2;
  elements['nearby-count'].textContent = (position + 1) + ' / ' + nearby.length;
  elements.previous.disabled = position <= 0;
  elements.next.disabled = position >= nearby.length - 1;

  const image = elements['photo-image'];
  image.removeAttribute('src');
  elements.preview.hidden = true;
  const url = thumbnailUrl(photo);
  if (url) image.src = url;
}

function setMode(nextMode) {
  mode = nextMode;
  const heat = mode === 'heat';
  elements['heat-mode'].setAttribute('aria-pressed', String(heat));
  elements['points-mode'].setAttribute('aria-pressed', String(!heat));
  elements['map-legend'].hidden = !heat;
  if (mapReady) {
    map.setLayoutProperty('photo-density', 'visibility', heat ? 'visible' : 'none');
    map.setPaintProperty('photo-dots', 'circle-opacity', heat ? 0 : 0.72);
  }
}

function photoHits(point, longitude) {
  const radius = mode === 'heat' ? 27 : 12;
  const box = [[point.x - radius, point.y - radius], [point.x + radius, point.y + radius]];
  const features = map.queryRenderedFeatures(box, { layers: ['photo-dots'] });
  const currentIds = new Set(filteredPhotos.map(({ index }) => index));
  const unique = new Set(features.map(({ properties }) => properties.index).filter((index) => currentIds.has(index)));
  const distance = (photo) => {
    const lng = photo.lng + 360 * Math.round((longitude - photo.lng) / 360);
    const projected = map.project([lng, photo.lat]);
    return (projected.x - point.x) ** 2 + (projected.y - point.y) ** 2;
  };
  return [...unique].map((index) => photosByIndex.get(index))
    .sort((a, b) => distance(a) - distance(b) || (b.timestamp || 0) - (a.timestamp || 0));
}

function addMapLayers() {
  const [transparent, low, medium, high, higher, hottest] = themes[theme].heat;
  map.addSource('photo-points', { type: 'geojson', data: featureCollection(filteredPhotos) });
  const label = map.getStyle().layers.find((layer) => layer.type === 'symbol' && layer.layout?.['text-field']);
  map.addLayer({
    id: 'photo-density', type: 'heatmap', source: 'photo-points',
    paint: {
      'heatmap-weight': 0.56,
      'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 1, 0.42, 13, 1.25],
      'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 1, 13, 15, 32],
      'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'],
        0, transparent, 0.10, low, 0.33, medium, 0.52, high, 0.74, higher, 1, hottest],
    },
  }, label?.id);
  map.addLayer({
    id: 'photo-dots', type: 'circle', source: 'photo-points',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 2, 15, 5],
      'circle-color': themes[theme].points,
      'circle-opacity': 0,
    },
  });
  map.addLayer({
    id: 'photo-selected', type: 'circle', source: 'photo-points',
    filter: ['==', ['get', 'index'], selectedPhoto?.index ?? -1],
    paint: {
      'circle-radius': 7, 'circle-color': '#ffcc78',
      'circle-stroke-width': 2, 'circle-stroke-color': '#1a292f',
    },
  });
}

elements['theme-toggle'].addEventListener('click', toggleTheme);
elements.filters.addEventListener('submit', (event) => event.preventDefault());
elements.search.addEventListener('input', () => {
  stopPlayback();
  clearTimeout(searchTimer);
  searchTimer = setTimeout(filterPhotos, 150);
});
for (const id of ['date-from', 'date-to', 'time', 'media']) {
  elements[id].addEventListener('change', () => {
    stopPlayback();
    const from = elements['date-from'];
    const to = elements['date-to'];
    if (from.value && to.value && from.value > to.value) {
      if (id === 'date-from') to.value = from.value;
      if (id === 'date-to') from.value = to.value;
    }
    filterPhotos();
  });
}
elements['reset-filters'].addEventListener('click', () => {
  stopPlayback();
  elements.filters.reset();
  clearScope();
});
function clearScope() {
  diaryScope = undefined;
  byId('diary-scope').hidden = true;
  filterPhotos();
}
byId('diary-scope').addEventListener('click', clearScope);
elements.items.addEventListener('click', (event) => {
  const button = event.target.closest('[data-index]');
  if (!button) return;
  const photo = photosByIndex.get(Number(button.dataset.index));
  showDetails(photo);
  if (mapReady) {
    map.easeTo({
      center: [photo.lng, photo.lat], zoom: Math.max(map.getZoom(), 9), duration: reducedMotion.matches ? 0 : 520,
    });
  }
  if (matchMedia('(max-width: 760px)').matches) {
    elements.map.scrollIntoView({ block: 'start', behavior: reducedMotion.matches ? 'instant' : 'smooth' });
  }
});
elements.more.addEventListener('click', () => {
  const priorLimit = visibleLimit;
  visibleLimit += pageSize;
  renderRows();
  elements.items.children[priorLimit]?.firstElementChild?.focus();
});
function fitResults() {
  if (mapReady && filteredPhotos.length) {
    map.fitBounds(mapBounds(filteredPhotos), { padding: 50, maxZoom: 14, duration: reducedMotion.matches ? 0 : 650 });
  }
}
elements.fit.addEventListener('click', fitResults);
elements['heat-mode'].addEventListener('click', () => setMode('heat'));
elements['points-mode'].addEventListener('click', () => setMode('points'));
elements['photo-image'].addEventListener('load', () => { elements.preview.hidden = false; });
elements['photo-image'].addEventListener('error', () => { elements.preview.hidden = true; });
elements['close-detail'].addEventListener('click', () => {
  const previousPhoto = selectedPhoto;
  showDetails(undefined);
  (elements.items.querySelector('[data-index="' + previousPhoto?.index + '"]') || elements['heat-mode']).focus();
});
elements.previous.addEventListener('click', () => showDetails(nearby[nearby.indexOf(selectedPhoto) - 1], nearby));
elements.next.addEventListener('click', () => showDetails(nearby[nearby.indexOf(selectedPhoto) + 1], nearby));
elements.play.addEventListener('click', () => playbackTimer ? stopPlayback() : startPlayback());

applyTheme();
if (isDemo) {
  document.title = 'Photo Atlas demo · Interactive travel map and diary';
  elements['photo-link'].hidden = true;
}
elements['library-stat'].textContent = number.format(photos.length)
  + (isDemo ? ' fictional items' : ' mapped photos and videos')
  + (years.length ? ' · ' + (years.length === 1 ? years[0] : years[0] + '–' + years.at(-1)) : '');
renderTimeline();
filterPhotos();

function switchView(diary, items, label) {
  stopPlayback();
  byId('map-view').setAttribute('aria-pressed', String(!diary));
  byId('diary-view').setAttribute('aria-pressed', String(diary));
  byId('workspace').hidden = diary;
  byId('map-summary').hidden = diary;
  byId('diary').hidden = !diary;
  window.scrollTo(0, 0);
  if (diary) return;
  map?.resize();
  if (items) {
    clearTimeout(searchTimer);
    elements.filters.reset();
    diaryScope = new Set(items);
    byId('scope-label').textContent = label;
    byId('diary-scope').setAttribute('aria-label', 'Remove diary filter for ' + label);
    byId('diary-scope').hidden = false;
    filterPhotos();
    pendingFit = !mapReady;
    fitResults();
    byId('map-view').focus({ preventScroll: true });
  }
}
byId('map-view').addEventListener('click', () => switchView(false));
initDiary();

try {
  const maplibre = await import('https://unpkg.com/maplibre-gl@6.22.0/dist/maplibre-gl.mjs');
  map = new maplibre.Map({
    container: 'map',
    style: themes[theme].style,
    bounds: mapBounds(photos),
    fitBoundsOptions: { padding: 38, maxZoom: 13 },
    maxZoom: 20,
    dragRotate: false,
  });
  map.addControl(new maplibre.NavigationControl({ showCompass: false }));
  map.on('error', () => {
    if (!mapReady) elements['map-message'].textContent = 'The base map could not load. Check your connection.';
  });
  map.on('style.load', () => {
    addMapLayers();
    mapReady = true;
    elements['map-message'].hidden = true;
    elements.fit.disabled = !filteredPhotos.length;
    setMode(mode);
    if (pendingFit) {
      pendingFit = false;
      fitResults();
    }
    updateVisiblePhotos();
  });
  map.on('moveend', () => {
    if (!mapReady) return;
    visibleLimit = pageSize;
    elements['result-scroll'].scrollTop = 0;
    updateVisiblePhotos();
  });
  map.on('click', ({ point, lngLat }) => {
    if (!mapReady) return;
    const matches = photoHits(point, lngLat.lng);
    showDetails(matches[0], matches);
  });
  map.on('mouseenter', 'photo-dots', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'photo-dots', () => { map.getCanvas().style.cursor = ''; });
} catch (error) {
  elements['map-message'].textContent = 'The map needs an internet connection and a browser with WebGL.';
  console.error(error);
}
