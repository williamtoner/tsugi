import * as core from './core.js';

const PUBLIC_API = 'https://api-public.odpt.org/api/v4/';
const KEYED_API = 'https://api.odpt.org/api/v4/';
const TOEI = 'odpt.Operator:Toei', METRO = 'odpt.Operator:TokyoMetro';
const OPERATORS = { [TOEI]: { name: 'Toei', needsKey: false }, [METRO]: { name: 'Tokyo Metro', needsKey: true } };
const METRO_COLORS = { G: '#FF9500', M: '#F62E36', Mb: '#F62E36', H: '#B5B5AC', T: '#009BBF', C: '#00BB85',
  Y: '#C1A470', Z: '#8F76D6', N: '#00AC9B', F: '#9C5E31' };
const THEMES = [['signage', 'Signage'], ['board', 'Departure board'], ['ticket', 'Paper ticket'], ['neon', 'Neon night'], ['plain', 'Plain']];
const DAY = 86400000;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const normJa = (s) => String(s || '').replace(/[〈<（(].*$/, '').replace(/ヶ/g, 'ケ').replace(/ッ/g, 'ツ').trim();

// ---------- storage ----------
const store = {
  get(k, dflt) { try { const v = localStorage.getItem('tsugi.' + k); return v == null ? dflt : JSON.parse(v); } catch (e) { return dflt; } },
  set(k, v) { try { localStorage.setItem('tsugi.' + k, JSON.stringify(v)); } catch (e) { /* storage full: carry on without cache */ } }
};

const NB = 'odpt.Station:TokyoMetro.Namboku.';
const DEFAULT_ROUTES = [
  { id: 'd1', operator: METRO, railway: 'odpt.Railway:TokyoMetro.Namboku', railwayName: 'Namboku Line', lineCode: 'N', color: '#00AC9B',
    from: NB + 'Korakuen', fromName: 'Korakuen', fromJa: '後楽園', to: NB + 'Meguro', toName: 'Meguro', toJa: '目黒' },
  { id: 'd2', operator: METRO, railway: 'odpt.Railway:TokyoMetro.Namboku', railwayName: 'Namboku Line', lineCode: 'N', color: '#00AC9B',
    from: NB + 'RoppongiItchome', fromName: 'Roppongi-itchome', fromJa: '六本木一丁目', to: NB + 'Korakuen', toName: 'Korakuen', toJa: '後楽園' }
];

const state = {
  routes: store.get('routes', null) || DEFAULT_ROUTES,
  key: store.get('key', ''),
  theme: store.get('theme', 'signage'),
  railways: {},      // ODPT railway id -> railway (live source)
  baked: {},         // file -> promise of baked line
  bakedDate: '',
  stationNames: {},  // station id -> English name
  ready: {},         // route id -> { rw, plan, tables, live }
  errors: {},        // route id -> message
  delays: {},        // train id -> seconds
  liveAt: {},        // operator -> ms of last live update
  status: {},        // railway id -> text (only when not normal)
  holidays: store.get('holidays', { t: 0, data: {} }).data,
  openMenu: null
};

// ---------- network ----------
function apiUrl(operator, type, params) {
  const needsKey = OPERATORS[operator].needsKey;
  if (needsKey && !state.key) throw new Error('NOKEY');
  const q = Object.keys(params).map((k) => k + '=' + encodeURIComponent(params[k]));
  if (needsKey) q.push('acl:consumerKey=' + encodeURIComponent(state.key));
  return (needsKey ? KEYED_API : PUBLIC_API) + type + '?' + q.join('&');
}

async function getJson(url) {
  const r = await fetch(url, { cache: 'no-store' });
  if (r.status === 401 || r.status === 403) throw new Error('BADKEY');
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

// Cached fetch: fresh cache -> use it; else network; if the network fails, fall back to a stale copy.
async function cached(cacheKey, ttl, loader) {
  const hit = store.get('c.' + cacheKey, null);
  if (hit && Date.now() - hit.t < ttl) return hit.data;
  try {
    const data = await loader();
    store.set('c.' + cacheKey, { t: Date.now(), data });
    return data;
  } catch (e) {
    if (hit && e.message !== 'BADKEY') return hit.data;
    throw e;
  }
}

function slimRailway(r) {
  const code = r['odpt:lineCode'] || '';
  return {
    'owl:sameAs': r['owl:sameAs'], 'odpt:operator': r['odpt:operator'], 'odpt:lineCode': code,
    name: (r['odpt:railwayTitle'] || {}).en || r['dc:title'], nameJa: (r['odpt:railwayTitle'] || {}).ja || '',
    color: r['odpt:color'] || METRO_COLORS[code] || '#4c9bff',
    'odpt:ascendingRailDirection': r['odpt:ascendingRailDirection'], 'odpt:descendingRailDirection': r['odpt:descendingRailDirection'],
    'odpt:stationOrder': (r['odpt:stationOrder'] || []).map((s) => ({
      'odpt:index': s['odpt:index'], 'odpt:station': s['odpt:station'],
      en: (s['odpt:stationTitle'] || {}).en || core.prettyId(s['odpt:station']), ja: (s['odpt:stationTitle'] || {}).ja || '' }))
  };
}

function remember(rw) {
  rw['odpt:stationOrder'].forEach((s) => { state.stationNames[s['odpt:station']] = s.en; });
  return rw;
}

async function loadRailways(operator) {
  const list = await cached('rail.' + operator, 7 * DAY, async () =>
    (await getJson(apiUrl(operator, 'odpt:Railway', { 'odpt:operator': operator }))).map(slimRailway));
  list.forEach((r) => { state.railways[r['owl:sameAs']] = remember(r); });
  return list;
}

async function loadTables(operator, station, direction) {
  return cached('tt.' + station + '.' + direction, DAY, async () => {
    const all = await getJson(apiUrl(operator, 'odpt:StationTimetable', { 'odpt:station': station }));
    return all.filter((t) => t['odpt:railDirection'] === direction).map((t) => ({
      'odpt:railDirection': t['odpt:railDirection'], 'odpt:calendar': t['odpt:calendar'],
      'odpt:stationTimetableObject': (t['odpt:stationTimetableObject'] || []).map((o) => ({
        'odpt:train': o['odpt:train'], 'odpt:trainType': o['odpt:trainType'], 'odpt:departureTime': o['odpt:departureTime'],
        'odpt:destinationStation': o['odpt:destinationStation'], 'odpt:isLast': o['odpt:isLast'] }))
    }));
  });
}

async function loadHolidays() {
  const hit = store.get('holidays', null);
  if (hit && Date.now() - hit.t < 30 * DAY) return;
  try {
    const data = await getJson('https://holidays-jp.github.io/api/v1/date.json');
    state.holidays = data;
    store.set('holidays', { t: Date.now(), data });
  } catch (e) { /* weekends still handled without it */ }
}

// ---------- Tokyo Metro timetable shipped with the app (no key needed) ----------
async function sameOrigin(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

let bakedIndexP = null;
function bakedIndex() {
  if (!bakedIndexP) {
    bakedIndexP = sameOrigin('data/metro/index.json').then((ix) => {
      state.bakedDate = ix.baked;
      return ix.lines.map((l) => remember(bakedRailway(l)));
    });
    bakedIndexP.catch(() => { bakedIndexP = null; });
  }
  return bakedIndexP;
}

function bakedRailway(l) {
  return {
    'owl:sameAs': l.id, 'odpt:operator': METRO, 'odpt:lineCode': l.code, name: l.name, nameJa: l.nameJa, color: l.color, file: l.file,
    'odpt:ascendingRailDirection': 'asc', 'odpt:descendingRailDirection': 'desc',
    'odpt:stationOrder': l.stations.map((s, i) => ({ 'odpt:index': i + 1, 'odpt:station': s.id, en: s.en, ja: s.ja }))
  };
}

function bakedLine(file) {
  if (!state.baked[file]) {
    state.baked[file] = sameOrigin('data/metro/' + file);
    state.baked[file].catch(() => { delete state.baked[file]; });
  }
  return state.baked[file];
}

function bakedTables(line, stationId, dir) {
  const per = (line.tables[stationId] || {})[dir] || {};
  const pad = (n) => (n < 10 ? '0' : '') + n;
  return Object.keys(per).map((cal) => {
    const flat = per[cal], objs = [];
    for (let i = 0; i < flat.length; i += 3) {
      const d = line.dests[flat[i + 1]], type = line.types[flat[i + 2]];
      objs.push({
        'odpt:departureTime': pad(Math.floor(flat[i] / 100)) + ':' + pad(flat[i] % 100),
        'odpt:destinationStation': [d[0] >= 0 ? line.railway.stations[d[0]].id : 'x:' + d[2]],
        destName: d[1], 'odpt:trainType': type ? 'x:' + type : null
      });
    }
    return { 'odpt:railDirection': dir, 'odpt:calendar': 'odpt.Calendar:' + (cal === 'wk' ? 'Weekday' : 'SaturdayHoliday'), 'odpt:stationTimetableObject': objs };
  });
}

// ---------- routes ----------
function stationIn(rw, id, ja) {
  const order = rw['odpt:stationOrder'];
  const hit = order.find((s) => s['odpt:station'] === id) || (ja && order.find((s) => normJa(s.ja) === normJa(ja)));
  return hit ? hit['odpt:station'] : null;
}

async function prepareLive(route) {
  if (!state.railways[route.railway]) await loadRailways(route.operator);
  const rw = state.railways[route.railway];
  if (!rw) throw new Error('Line not found');
  const from = stationIn(rw, route.from, route.fromJa), to = stationIn(rw, route.to, route.toJa);
  const plan = from && to && core.planRoute(rw, from, to);
  if (!plan) throw new Error('Route not found on this line');
  return { rw, plan, tables: await loadTables(route.operator, from, plan.direction), live: true };
}

async function prepareBaked(route) {
  const lines = await bakedIndex();
  const rw = lines.find((l) => l['owl:sameAs'] === route.railway);
  if (!rw) throw new Error('Line not found');
  const from = stationIn(rw, route.from, route.fromJa), to = stationIn(rw, route.to, route.toJa);
  const plan = from && to && core.planRoute(rw, from, to);
  if (!plan) throw new Error('Route not found on this line');
  return { rw, plan, tables: bakedTables(await bakedLine(rw.file), from, plan.direction), live: false };
}

async function prepareRoute(route) {
  delete state.errors[route.id];
  try {
    if (route.operator === METRO) {
      let done = null;
      if (state.key) { try { done = await prepareLive(route); } catch (e) { state.errors[route.id] = e.message === 'BADKEY' ? 'BADKEY' : ''; } }
      state.ready[route.id] = done || await prepareBaked(route);
      if (!state.errors[route.id]) delete state.errors[route.id];
    } else {
      state.ready[route.id] = await prepareLive(route);
    }
  } catch (e) {
    if (!state.ready[route.id]) state.errors[route.id] = e.message;
  }
}

async function refreshLive() {
  const ops = [...new Set(state.routes.filter((r) => !OPERATORS[r.operator].needsKey || state.key).map((r) => r.operator))];
  await Promise.all(ops.map(async (op) => {
    try {
      const trains = await getJson(apiUrl(op, 'odpt:Train', { 'odpt:operator': op }));
      const tag = 'odpt.Train:' + op.split(':')[1] + '.';
      Object.keys(state.delays).forEach((k) => { if (k.indexOf(tag) === 0) delete state.delays[k]; });
      trains.forEach((t) => { state.delays[t['owl:sameAs']] = t['odpt:delay'] || 0; });
      if (trains.length) state.liveAt[op] = Date.now();
    } catch (e) { /* timetable still shows */ }
    try {
      const info = await getJson(apiUrl(op, 'odpt:TrainInformation', { 'odpt:operator': op }));
      info.forEach((i) => {
        const txt = i['odpt:trainInformationText'] || {};
        if (core.statusIsNormal(txt.ja) || !(txt.en || txt.ja)) delete state.status[i['odpt:railway']];
        else state.status[i['odpt:railway']] = txt.en || txt.ja;
      });
    } catch (e) { /* ignore */ }
  }));
  render();
}

// ---------- rendering ----------
function stationName(id) { return state.stationNames[id] || core.prettyId(id); }
function destLabel(d) { return d.destName || (d.dest ? stationName(d.dest) : ''); }

function cardHtml(route, now, idx) {
  const color = route.color || '#4c9bff';
  const ready = state.ready[route.id], err = state.errors[route.id];
  let body;
  if (!ready && err) {
    body = '<div class="note">Could not load times (' + esc(err) + '). Will retry.</div>';
  } else if (!ready) {
    body = '<div class="note">Loading…</div>';
  } else {
    const deps = core.upcoming({
      today: core.pickTimetable(ready.tables, ready.plan.direction, core.dayKind(now.date, state.holidays)),
      tomorrow: core.pickTimetable(ready.tables, ready.plan.direction, core.dayKind(core.addDays(now.date, 1), state.holidays)),
      railway: ready.rw, plan: ready.plan, nowMinutes: now.minutes, count: 4, delays: state.delays
    });
    if (!deps.length) {
      body = '<div class="note">No trains found in the timetable.</div>';
    } else {
      const d = deps[0];
      const cd = core.countdownLabel(d.due, now);
      const live = d.train && state.delays[d.train] !== undefined && Date.now() - (state.liveAt[route.operator] || 0) < 5 * 60000;
      const tag = d.delayMin > 0 ? '<span class="late">+' + d.delayMin + ' late</span>'
        : live ? '<span class="live">● live</span>' : '<span class="sched">scheduled</span>';
      const info = [destLabel(d) ? 'to ' + esc(destLabel(d)) : '', esc(core.trainTypeLabel(d.type)), d.last ? 'last train' : ''].filter(Boolean).join(' · ');
      body = '<div class="next"><div class="count"><span class="big">' + esc(cd.big) + '</span><span class="unit">' + esc(cd.unit) + '</span></div>' +
        '<div class="nextinfo"><div><b>' + esc(d.time) + '</b>' + (d.tomorrow ? ' <span class="sched">tomorrow</span>' : '') + ' ' + tag + '</div>' +
        '<div class="dest">' + info + '</div></div></div>';
      if (deps.length > 1) {
        body += '<div class="later">' + deps.slice(1).map((x) =>
          '<span class="chip"><b>' + esc(x.time) + '</b>' + (x.delayMin > 0 ? ' <span class="late">+' + x.delayMin + '</span>' : '') +
          '<small>' + [esc(destLabel(x)), esc(core.trainTypeLabel(x.type))].filter(Boolean).join(' · ') + '</small></span>').join('') + '</div>';
      }
    }
    if (err === 'BADKEY') body += '<div class="status">The data key was rejected, so these are timetable times. Check it in Settings.</div>';
    if (state.status[route.railway]) body += '<div class="status">⚠︎ ' + esc(state.status[route.railway]) + '</div>';
  }
  const actions = state.openMenu === route.id
    ? '<div class="actions"><button data-act="up" data-id="' + esc(route.id) + '"' + (idx === 0 ? ' disabled' : '') + '>Move up</button>' +
      '<button data-act="rev" data-id="' + esc(route.id) + '">Add return</button>' +
      '<button class="del" data-act="del" data-id="' + esc(route.id) + '">Remove</button></div>' : '';
  return '<section class="card" style="--c:' + esc(color) + ';--on:' + core.inkOn(color) + '"><div class="top">' +
    '<span class="roundel">' + esc(route.lineCode || '') + '</span><div class="title">' +
    '<div class="route">' + esc(route.fromName) + '<span class="arrow">→</span>' + esc(route.toName) + '</div>' +
    '<div class="sub">' + esc(OPERATORS[route.operator].name) + ' ' + esc(route.railwayName) + '</div>' +
    '</div><button class="menu" data-act="menu" data-id="' + esc(route.id) + '" aria-label="Route options">⋯</button></div>' +
    body + actions + '</section>';
}

function render() {
  const now = core.tokyoNow(Date.now());
  const hh = Math.floor(now.minutes / 60) % 24, mm = now.minutes % 60;
  $('clock').textContent = (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
  $('dash').innerHTML = state.routes.length
    ? state.routes.map((r, i) => cardHtml(r, now, i)).join('')
    : '<div class="empty">No routes yet.<br>Tap + to add one.</div>';
  const lives = Object.values(state.liveAt);
  const parts = [];
  if (navigator.onLine === false) parts.push('Offline: showing the saved timetable.');
  if (lives.length) parts.push('Live delays updated ' + Math.max(0, Math.round((Date.now() - Math.max(...lives)) / 1000)) + 's ago.');
  if (state.routes.some((r) => r.operator === METRO && state.ready[r.id] && state.ready[r.id].live) && !state.liveAt[METRO]) {
    parts.push('Tokyo Metro: official timetable via your key; no live train positions received.');
  }
  if (state.routes.some((r) => state.ready[r.id] && !state.ready[r.id].live)) {
    parts.push('Tokyo Metro shows scheduled times' + (state.bakedDate ? ' (timetable saved ' + state.bakedDate + ')' : '') + '.');
  }
  $('foot').textContent = parts.join(' ');
}

async function reloadAll() {
  render();
  await Promise.all(state.routes.map(prepareRoute));
  render();
  refreshLive();
}

function saveRoutes() { store.set('routes', state.routes); }

$('dash').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-act]');
  if (!b) return;
  const id = b.dataset.id, i = state.routes.findIndex((r) => r.id === id);
  if (i < 0) return;
  const act = b.dataset.act;
  if (act === 'menu') { state.openMenu = state.openMenu === id ? null : id; render(); return; }
  if (act === 'del') { state.routes.splice(i, 1); }
  if (act === 'up' && i > 0) { const r = state.routes.splice(i, 1)[0]; state.routes.splice(i - 1, 0, r); }
  if (act === 'rev') {
    const r = state.routes[i];
    const rev = Object.assign({}, r, { id: newId(), from: r.to, fromName: r.toName, fromJa: r.toJa, to: r.from, toName: r.fromName, toJa: r.fromJa });
    state.routes.splice(i + 1, 0, rev);
    prepareRoute(rev).then(refreshLive);
  }
  state.openMenu = null;
  saveRoutes();
  render();
});

// ---------- add route: type to search ----------
const picker = { stations: [], from: null, results: [] };
const newId = () => 'r' + Date.now() + Math.floor(Math.random() * 1000);

async function loadPicker() {
  const lines = [];
  const got = await Promise.all([bakedIndex().catch(() => []), loadRailways(TOEI).catch(() => [])]);
  got.forEach((l) => lines.push(...l));
  const byName = {};
  lines.forEach((rw) => rw['odpt:stationOrder'].forEach((s) => {
    const k = normJa(s.ja) || s.en;
    if (!byName[k]) byName[k] = { en: s.en, ja: s.ja, stops: [] };
    if (!byName[k].stops.some((x) => x.rw === rw)) byName[k].stops.push({ rw, id: s['odpt:station'], en: s.en, ja: s.ja });
  }));
  picker.stations = Object.values(byName);
}

const badge = (rw) => '<span class="roundel sm" style="--c:' + esc(rw.color) + ';--on:' + core.inkOn(rw.color) + '">' + esc(rw['odpt:lineCode'] || '') + '</span>';

function renderPicker() {
  const from = picker.from;
  $('from-chip').hidden = !from;
  $('inp-from').hidden = !!from;
  $('to-wrap').hidden = !from;
  if (from) $('from-chip').innerHTML = '<span>' + from.stops.map((s) => badge(s.rw)).join('') + ' <b>' + esc(from.en) + '</b> ' + esc(from.ja) + '</span><button type="button" id="from-clear" aria-label="Change">✕</button>';
  const q = (from ? $('inp-to') : $('inp-from')).value;
  let rows = [];
  if (!from) {
    rows = core.searchStations(picker.stations, q, 8).map((st) => ({ st, html: st.stops.map((s) => badge(s.rw)).join('') + ' <b>' + esc(st.en) + '</b> <small>' + esc(st.ja) + '</small>' }));
  } else {
    // Only stations you can reach without changing: one row per (station, line).
    const reach = [];
    from.stops.forEach((f) => f.rw['odpt:stationOrder'].forEach((s) => {
      if (s['odpt:station'] !== f.id) reach.push({ en: s.en, ja: s.ja, rw: f.rw, fromId: f.id, toId: s['odpt:station'] });
    }));
    rows = core.searchStations(reach, q, 10).map((r) => ({ leg: r, html: badge(r.rw) + ' <b>' + esc(r.en) + '</b> <small>' + esc(r.ja) + ' · ' + esc(r.rw.name) + '</small>' }));
  }
  picker.results = rows;
  $('sugg').innerHTML = rows.map((r, i) => '<li><button type="button" data-i="' + i + '">' + r.html + '</button></li>').join('');
  $('add-msg').textContent = !picker.stations.length ? 'Loading stations…'
    : q && !rows.length ? (from ? 'No direct station matches. Routes must be on one line.' : 'No station matches.')
    : !q ? (from ? 'Type where you are going.' : 'Type the first letters of a station.') : '';
}

function addLeg(leg) {
  const rw = leg.rw, from = picker.from;
  const mk = (a, b, an, bn, aj, bj) => ({ id: newId(), operator: rw['odpt:operator'], railway: rw['owl:sameAs'], railwayName: rw.name,
    lineCode: rw['odpt:lineCode'], color: rw.color, from: a, fromName: an, fromJa: aj, to: b, toName: bn, toJa: bj });
  const added = [mk(leg.fromId, leg.toId, from.en, leg.en, from.ja, leg.ja)];
  if ($('chk-return').checked) added.push(mk(leg.toId, leg.fromId, leg.en, from.en, leg.ja, from.ja));
  state.routes.push(...added);
  saveRoutes();
  $('dlg-add').close();
  render();
  Promise.all(added.map(prepareRoute)).then(refreshLive);
}

$('btn-add').addEventListener('click', () => {
  picker.from = null;
  $('inp-from').value = ''; $('inp-to').value = ''; $('chk-return').checked = false;
  $('dlg-add').showModal();
  renderPicker();
  $('inp-from').focus();
  loadPicker().then(renderPicker);
});
$('inp-from').addEventListener('input', renderPicker);
$('inp-to').addEventListener('input', renderPicker);
$('sugg').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-i]');
  if (!b) return;
  const row = picker.results[+b.dataset.i];
  if (row.st) { picker.from = row.st; $('inp-to').value = ''; renderPicker(); $('inp-to').focus(); }
  else addLeg(row.leg);
});
$('from-chip').addEventListener('click', (ev) => {
  if (!ev.target.closest('#from-clear')) return;
  picker.from = null; renderPicker(); $('inp-from').focus();
});
$('dlg-add').addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter') { ev.preventDefault(); const first = $('sugg').querySelector('button'); if (first) first.click(); }
});

// ---------- settings ----------
function applyTheme() {
  document.body.dataset.theme = state.theme;
  $('themes').innerHTML = THEMES.map(([id, label]) =>
    '<button type="button" data-theme-id="' + id + '"' + (id === state.theme ? ' class="on"' : '') + '>' + label + '</button>').join('');
}
$('themes').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-theme-id]');
  if (!b) return;
  state.theme = b.dataset.themeId;
  store.set('theme', state.theme);
  applyTheme();
});
// Ask the keyed service a few direct questions and say in plain words what came back.
async function checkKey() {
  const el = $('key-msg'), key = $('inp-key').value.trim();
  if (!key) { el.textContent = 'No key entered.'; return; }
  el.textContent = 'Checking the key…';
  const probe = async (type, params) => {
    try {
      const r = await fetch(KEYED_API + type + '?' + params + '&acl:consumerKey=' + encodeURIComponent(key), { cache: 'no-store' });
      if (!r.ok) return { err: 'refused (code ' + r.status + ')' };
      const data = await r.json();
      return Array.isArray(data) ? { data } : { err: 'unexpected reply' };
    } catch (e) { return { err: 'no answer (' + e.message + ')' }; }
  };
  const op = 'odpt:operator=' + METRO;
  const got = await Promise.all([
    probe('odpt:Railway', op),
    probe('odpt:StationTimetable', 'odpt:station=odpt.Station:TokyoMetro.Namboku.Korakuen'),
    probe('odpt:Train', op),
    probe('odpt:TrainInformation', op)
  ]);
  const say = (g, ok, none) => g.err ? g.err : g.data.length ? ok(g.data) : none;
  const lines = [
    'Key: ' + say(got[0], (d) => 'accepted (' + d.length + ' Tokyo Metro lines)', 'accepted, but no Tokyo Metro lines came back'),
    'Timetables: ' + say(got[1], () => 'available', 'none came back'),
    'Live train positions: ' + say(got[2], (d) => d.length + ' trains' + (d.some((t) => t['odpt:delay'] !== undefined) ? ', with delays' : ', without delays'), 'not provided with this key, so times stay marked "scheduled"'),
    'Disruption notices: ' + say(got[3], () => 'available', 'none came back')
  ];
  el.innerHTML = lines.map(esc).join('<br>');
}
$('btn-check-key').addEventListener('click', checkKey);
$('btn-settings').addEventListener('click', () => {
  $('inp-key').value = state.key;
  $('key-msg').textContent = '';
  $('dlg-settings').showModal();
  if (state.key) checkKey();
});
$('btn-save-key').addEventListener('click', () => {
  const key = $('inp-key').value.trim();
  if (key === state.key) return;
  state.key = key;
  store.set('key', state.key);
  reloadAll();
});

// ---------- lifecycle ----------
applyTheme();
setInterval(render, 5000);
setInterval(() => { if (!document.hidden) refreshLive(); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) reloadAll(); });
window.addEventListener('online', reloadAll);

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');

loadHolidays().then(render);
reloadAll();
