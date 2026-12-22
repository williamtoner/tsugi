import * as core from './core.js';

const PUBLIC_API = 'https://api-public.odpt.org/api/v4/';
const KEYED_API = 'https://api.odpt.org/api/v4/';
const OPERATORS = {
  'odpt.Operator:Toei': { name: 'Toei', needsKey: false },
  'odpt.Operator:TokyoMetro': { name: 'Tokyo Metro', needsKey: true }
};
const METRO_COLORS = { G: '#FF9500', M: '#F62E36', Mb: '#F62E36', H: '#B5B5AC', T: '#009BBF', C: '#00BB85',
  Y: '#C1A470', Z: '#8F76D6', N: '#00AC9B', F: '#9C5E31' };
const DAY = 86400000;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- storage ----------
const store = {
  get(k, dflt) { try { const v = localStorage.getItem('tsugi.' + k); return v == null ? dflt : JSON.parse(v); } catch (e) { return dflt; } },
  set(k, v) { try { localStorage.setItem('tsugi.' + k, JSON.stringify(v)); } catch (e) { /* storage full: carry on without cache */ } },
  del(k) { localStorage.removeItem('tsugi.' + k); }
};

const DEFAULT_ROUTES = [
  { id: 'd1', operator: 'odpt.Operator:TokyoMetro', railway: 'odpt.Railway:TokyoMetro.Namboku', railwayName: 'Namboku Line', lineCode: 'N', color: '#00AC9B',
    from: 'odpt.Station:TokyoMetro.Namboku.Korakuen', fromName: 'Korakuen', to: 'odpt.Station:TokyoMetro.Namboku.Meguro', toName: 'Meguro' },
  { id: 'd2', operator: 'odpt.Operator:TokyoMetro', railway: 'odpt.Railway:TokyoMetro.Namboku', railwayName: 'Namboku Line', lineCode: 'N', color: '#00AC9B',
    from: 'odpt.Station:TokyoMetro.Namboku.RoppongiItchome', fromName: 'Roppongi-itchome', to: 'odpt.Station:TokyoMetro.Namboku.Korakuen', toName: 'Korakuen' }
];

const state = {
  routes: store.get('routes', null) || DEFAULT_ROUTES,
  key: store.get('key', ''),
  railways: {},      // railway id -> railway
  stationNames: {},  // station id -> English name
  tables: {},        // route id -> timetables for that route's direction
  plans: {},         // route id -> plan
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

async function loadRailways(operator) {
  const list = await cached('rail.' + operator, 7 * DAY, async () =>
    (await getJson(apiUrl(operator, 'odpt:Railway', { 'odpt:operator': operator }))).map(slimRailway));
  list.forEach((r) => {
    state.railways[r['owl:sameAs']] = r;
    r['odpt:stationOrder'].forEach((s) => { state.stationNames[s['odpt:station']] = s.en; });
  });
  return list;
}

async function loadTables(route, plan) {
  return cached('tt.' + route.from + '.' + plan.direction, DAY, async () => {
    const all = await getJson(apiUrl(route.operator, 'odpt:StationTimetable', { 'odpt:station': route.from }));
    return all.filter((t) => t['odpt:railDirection'] === plan.direction).map((t) => ({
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

function usable(route) { return !OPERATORS[route.operator].needsKey || !!state.key; }

async function prepareRoute(route) {
  delete state.errors[route.id];
  if (!usable(route)) { state.errors[route.id] = 'NOKEY'; return; }
  try {
    if (!state.railways[route.railway]) await loadRailways(route.operator);
    const railway = state.railways[route.railway];
    const plan = railway && core.planRoute(railway, route.from, route.to);
    if (!plan) throw new Error('Route not found on this line');
    state.plans[route.id] = plan;
    state.tables[route.id] = await loadTables(route, plan);
  } catch (e) {
    state.errors[route.id] = e.message;
  }
}

async function refreshLive() {
  const ops = [...new Set(state.routes.filter(usable).map((r) => r.operator))];
  await Promise.all(ops.map(async (op) => {
    try {
      const trains = await getJson(apiUrl(op, 'odpt:Train', { 'odpt:operator': op }));
      Object.keys(state.delays).forEach((k) => { if (k.indexOf(op.split(':')[1] + '.') > 0) delete state.delays[k]; });
      trains.forEach((t) => { state.delays[t['owl:sameAs']] = t['odpt:delay'] || 0; });
      if (trains.length) state.liveAt[op] = Date.now();
    } catch (e) { /* timetable still shows */ }
    try {
      const info = await getJson(apiUrl(op, 'odpt:TrainInformation', { 'odpt:operator': op }));
      info.forEach((i) => {
        const text = (i['odpt:trainInformationText'] || {}).en || (i['odpt:trainInformationText'] || {}).ja || '';
        const ja = (i['odpt:trainInformationText'] || {}).ja || '';
        if (core.statusIsNormal(ja) || !text) delete state.status[i['odpt:railway']];
        else state.status[i['odpt:railway']] = text;
      });
    } catch (e) { /* ignore */ }
  }));
  render();
}

// ---------- rendering ----------
function stationName(id) { return state.stationNames[id] || core.prettyId(id); }

function cardHtml(route, now, idx) {
  const c = esc(route.color || '#4c9bff');
  let body;
  const err = state.errors[route.id];
  if (err === 'NOKEY') {
    body = '<div class="note">Tokyo Metro times need your free data key. Tap ⚙︎ to add it.</div>';
  } else if (err === 'BADKEY') {
    body = '<div class="note">The data key was rejected. Check it in ⚙︎ Settings.</div>';
  } else if (err) {
    body = '<div class="note">Could not load times (' + esc(err) + '). Will retry.</div>';
  } else if (!state.tables[route.id]) {
    body = '<div class="note">Loading…</div>';
  } else {
    const plan = state.plans[route.id];
    const railway = state.railways[route.railway];
    const tables = state.tables[route.id];
    const deps = core.upcoming({
      today: core.pickTimetable(tables, plan.direction, core.dayKind(now.date, state.holidays)),
      tomorrow: core.pickTimetable(tables, plan.direction, core.dayKind(core.addDays(now.date, 1), state.holidays)),
      railway, plan, nowMinutes: now.minutes, count: 4, delays: state.delays
    });
    if (!deps.length) {
      body = '<div class="note">No trains found in the timetable.</div>';
    } else {
      const d = deps[0];
      const cd = core.countdownLabel(d.due, now);
      const live = d.train && state.delays[d.train] !== undefined && Date.now() - (state.liveAt[route.operator] || 0) < 5 * 60000;
      const type = core.trainTypeLabel(d.type);
      body = '<div class="next"><span class="big">' + esc(cd.big) + '</span><span class="unit">' + esc(cd.unit) + '</span>' +
        '<div class="nextinfo"><b>' + esc(d.time) + '</b>' + (d.tomorrow ? ' tomorrow' : '') +
        (d.delayMin > 0 ? ' <span class="late">+' + d.delayMin + ' late</span>' : (live ? ' <span class="live">● live</span>' : '')) +
        '<br>' + [d.dest ? 'to ' + esc(stationName(d.dest)) : '', esc(type), d.last ? 'last train' : ''].filter(Boolean).join(' · ') + '</div></div>';
      if (deps.length > 1) {
        body += '<div class="later">' + deps.slice(1).map((x) =>
          '<span class="chip">' + esc(x.time) + (x.delayMin > 0 ? ' <span class="late">+' + x.delayMin + '</span>' : '') +
          '<small>' + [esc(stationName(x.dest)), esc(core.trainTypeLabel(x.type))].filter(Boolean).join(' · ') + '</small></span>').join('') + '</div>';
      }
    }
    if (state.status[route.railway]) body += '<div class="status">⚠︎ ' + esc(state.status[route.railway]) + '</div>';
  }
  const actions = state.openMenu === route.id
    ? '<div class="actions"><button data-act="up" data-id="' + esc(route.id) + '"' + (idx === 0 ? ' disabled' : '') + '>Move up</button>' +
      '<button data-act="rev" data-id="' + esc(route.id) + '">Add return</button>' +
      '<button class="del" data-act="del" data-id="' + esc(route.id) + '">Remove</button></div>' : '';
  return '<section class="card" style="--c:' + c + '"><div class="top"><div>' +
    '<div class="route">' + esc(route.fromName) + '<span class="arrow">→</span>' + esc(route.toName) + '</div>' +
    '<div class="sub"><span class="badge">' + esc(route.lineCode || '') + '</span>' + esc(OPERATORS[route.operator].name) + ' ' + esc(route.railwayName) + '</div>' +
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
  $('foot').textContent = (navigator.onLine === false ? 'Offline: showing the saved timetable. ' : '') +
    (lives.length ? 'Live delays updated ' + Math.max(0, Math.round((Date.now() - Math.max(...lives)) / 1000)) + 's ago.' : 'Timetable times.');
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
    const rev = Object.assign({}, r, { id: 'r' + Date.now(), from: r.to, fromName: r.toName, to: r.from, toName: r.fromName });
    state.routes.splice(i + 1, 0, rev);
    prepareRoute(rev).then(refreshLive);
  }
  state.openMenu = null;
  saveRoutes();
  render();
});

// ---------- add route ----------
let pickerLines = [];

async function openAdd() {
  $('add-msg').textContent = 'Loading lines…';
  $('sel-line').innerHTML = ''; $('sel-from').innerHTML = ''; $('sel-to').innerHTML = '';
  $('chk-return').checked = false;
  $('dlg-add').showModal();
  pickerLines = [];
  let html = '';
  for (const op of ['odpt.Operator:TokyoMetro', 'odpt.Operator:Toei']) {
    if (OPERATORS[op].needsKey && !state.key) {
      html += '<optgroup label="' + OPERATORS[op].name + ' (add key in Settings first)"></optgroup>';
      continue;
    }
    try {
      const list = (await loadRailways(op)).slice().sort((a, b) => a.name.localeCompare(b.name));
      html += '<optgroup label="' + OPERATORS[op].name + '">' + list.map((r) => {
        pickerLines.push(r);
        return '<option value="' + (pickerLines.length - 1) + '">' + esc(r.name) + (r.nameJa ? ' ' + esc(r.nameJa) : '') + '</option>';
      }).join('') + '</optgroup>';
    } catch (e) {
      html += '<optgroup label="' + OPERATORS[op].name + (e.message === 'BADKEY' ? ' (key rejected)' : ' (could not load)') + '"></optgroup>';
    }
  }
  $('sel-line').innerHTML = html;
  $('add-msg').textContent = pickerLines.length ? '' : 'No lines could be loaded. Check your connection.';
  fillStations();
}

function fillStations() {
  const r = pickerLines[+$('sel-line').value];
  if (!r) return;
  const opts = r['odpt:stationOrder'].map((s) => '<option value="' + esc(s['odpt:station']) + '">' + esc(s.en) + (s.ja ? ' ' + esc(s.ja) : '') + '</option>');
  $('sel-from').innerHTML = opts.join('');
  $('sel-to').innerHTML = opts.join('');
  $('sel-to').selectedIndex = opts.length - 1;
}

function makeRoute(r, from, to) {
  return { id: 'r' + Date.now() + Math.floor(Math.random() * 1000), operator: r['odpt:operator'], railway: r['owl:sameAs'],
    railwayName: r.name, lineCode: r['odpt:lineCode'], color: r.color,
    from, fromName: state.stationNames[from], to, toName: state.stationNames[to] };
}

$('sel-line').addEventListener('change', fillStations);
$('btn-add').addEventListener('click', openAdd);
$('btn-save-route').addEventListener('click', (ev) => {
  const r = pickerLines[+$('sel-line').value];
  const from = $('sel-from').value, to = $('sel-to').value;
  if (!r || !from || !to || !core.planRoute(r, from, to)) {
    ev.preventDefault();
    $('add-msg').textContent = 'Pick two different stations.';
    return;
  }
  const added = [makeRoute(r, from, to)];
  if ($('chk-return').checked) added.push(makeRoute(r, to, from));
  state.routes.push(...added);
  saveRoutes();
  Promise.all(added.map(prepareRoute)).then(refreshLive);
  render();
});

// ---------- settings ----------
$('btn-settings').addEventListener('click', () => {
  $('inp-key').value = state.key;
  $('set-msg').textContent = '';
  $('dlg-settings').showModal();
});
$('btn-save-key').addEventListener('click', () => {
  state.key = $('inp-key').value.trim();
  store.set('key', state.key);
  reloadAll();
});

// ---------- lifecycle ----------
setInterval(render, 5000);
setInterval(() => { if (!document.hidden) refreshLive(); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) reloadAll(); });
window.addEventListener('online', reloadAll);

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');

loadHolidays().then(render);
reloadAll();
