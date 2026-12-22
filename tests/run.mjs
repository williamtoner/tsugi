// node tests/run.mjs [--live]   (--live also checks against the real public Toei feed)
import * as core from '../core.js';
import https from 'https';

let fails = 0;
function eq(a, b, name) {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (!ok) { fails++; console.log('FAIL', name, '\n  got ', JSON.stringify(a), '\n  want', JSON.stringify(b)); }
  else console.log('ok  ', name);
}

const jst = (s) => Date.parse(s + '+09:00');

// time handling
eq(core.tokyoNow(jst('2026-12-22T12:05:30')), { date: '2026-12-22', minutes: 725, seconds: 30 }, 'midday');
eq(core.tokyoNow(jst('2026-12-23T00:20:00')), { date: '2026-12-22', minutes: 1460, seconds: 0 }, 'after midnight belongs to previous day');
eq(core.tokyoNow(jst('2026-12-23T03:00:00')).date, '2026-12-23', '03:00 starts the new day');
eq(core.depMinutes('00:07'), 1447, 'post-midnight departure');
eq(core.addDays('2026-12-31', 1), '2027-01-01', 'addDays');

// calendars
eq(core.dayKind('2026-12-22', {}), 'weekday', 'Tuesday');
eq(core.dayKind('2026-12-26', {}), 'saturday', 'Saturday');
eq(core.dayKind('2026-12-27', {}), 'holiday', 'Sunday');
eq(core.dayKind('2026-12-31', {}), 'holiday', 'year end');
eq(core.dayKind('2026-11-23', { '2026-11-23': 'x' }), 'holiday', 'public holiday');

const line = {
  'odpt:ascendingRailDirection': 'dir:South', 'odpt:descendingRailDirection': 'dir:North',
  'odpt:stationOrder': ['A', 'B', 'C', 'D', 'E'].map((s, i) => ({ 'odpt:index': i + 1, 'odpt:station': s }))
};
const plan = core.planRoute(line, 'B', 'D');
eq([plan.direction, plan.ascending, plan.stops], ['dir:South', true, 2], 'plan ascending');
eq(core.planRoute(line, 'D', 'B').direction, 'dir:North', 'plan descending');
eq(core.planRoute(line, 'B', 'B'), null, 'same station');
eq(core.reaches({ 'odpt:destinationStation': ['C'] }, line, plan), false, 'short-turn train dropped');
eq(core.reaches({ 'odpt:destinationStation': ['D'] }, line, plan), true, 'terminates at our stop');
eq(core.reaches({ 'odpt:destinationStation': ['OtherLine.X'] }, line, plan), true, 'through train kept');

const mk = (cal, times) => ({ 'odpt:railDirection': 'dir:South', 'odpt:calendar': 'odpt.Calendar:' + cal,
  'odpt:stationTimetableObject': times.map((t, i) => ({ 'odpt:train': cal + i, 'odpt:departureTime': t[0], 'odpt:destinationStation': [t[1]] })) });
const wk = mk('Weekday', [['05:00', 'E'], ['12:00', 'C'], ['12:10', 'E'], ['12:20', 'X'], ['00:05', 'E']]);
const hol = mk('SaturdayHoliday', [['05:30', 'E']]);
eq(core.pickTimetable([wk, hol], 'dir:South', 'saturday'), hol, 'pick Saturday table');
eq(core.pickTimetable([wk, hol], 'dir:South', 'weekday'), wk, 'pick weekday table');

let up = core.upcoming({ today: wk, tomorrow: wk, railway: line, plan, nowMinutes: 12 * 60 + 1, count: 3, delays: {} });
eq(up.map((u) => u.time), ['12:10', '12:20', '00:05'], 'upcoming skips short-turn and past trains');
up = core.upcoming({ today: wk, tomorrow: hol, railway: line, plan, nowMinutes: 1450, count: 2, delays: {} });
eq(up.map((u) => [u.time, u.tomorrow]), [['05:30', true]], 'after last train shows tomorrow first train');
up = core.upcoming({ today: wk, tomorrow: null, railway: line, plan, nowMinutes: 12 * 60 + 12, count: 1, delays: { Weekday2: 240 } });
eq([up[0].time, up[0].delayMin], ['12:10', 4], 'late train still shown with delay');

eq(core.countdownLabel(730, { minutes: 725, seconds: 30 }), { big: '4', unit: 'min' }, 'countdown');
eq(core.countdownLabel(725, { minutes: 725, seconds: 50 }).big, 'Now', 'countdown now');
eq(core.prettyId('odpt.Station:Toei.Mita.NishiTakashimadaira'), 'Nishi Takashimadaira', 'prettyId');
eq(core.statusIsNormal('現在、１５分以上の遅延はありません。'), true, 'status normal');
eq(core.statusIsNormal('人身事故の影響で運転を見合わせています'), false, 'status disrupted');

const st = [{ en: 'Korakuen', ja: '後楽園' }, { en: 'Roppongi-itchome', ja: '六本木一丁目' }, { en: 'Roppongi', ja: '六本木' }, { en: 'Higashi-koenji', ja: '東高円寺' }, { en: 'Kokkai-gijidomae', ja: '国会議事堂前' }];
eq(core.searchStations(st, 'kora', 5).map((s) => s.en), ['Korakuen'], 'search prefix');
eq(core.searchStations(st, 'ko', 5).map((s) => s.en), ['Korakuen', 'Kokkai-gijidomae', 'Higashi-koenji'], 'search ranks name start before word start');
eq(core.searchStations(st, 'roppongi i', 5).map((s) => s.en), ['Roppongi-itchome'], 'search ignores spaces and hyphens');
eq(core.searchStations(st, 'itch', 5).map((s) => s.en), ['Roppongi-itchome'], 'search second word');
eq(core.searchStations(st, '後楽', 5).map((s) => s.en), ['Korakuen'], 'search Japanese');
eq([core.inkOn('#B5B5AC'), core.inkOn('#00AC9B')], ['#14161a', '#fff'], 'ink colour');

function get(url) {
  return new Promise((res, rej) => https.get(url, (r) => {
    let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } });
  }).on('error', rej));
}

async function live() {
  const P = 'https://api-public.odpt.org/api/v4/';
  const rails = await get(P + 'odpt:Railway?odpt:operator=odpt.Operator:Toei');
  const mita = rails.find((r) => r['owl:sameAs'] === 'odpt.Railway:Toei.Mita');
  const from = 'odpt.Station:Toei.Mita.Meguro', to = 'odpt.Station:Toei.Mita.Suidobashi';
  const p = core.planRoute(mita, from, to);
  eq(p.direction, 'odpt.RailDirection:Northbound', 'live: Meguro to Suidobashi is northbound');
  const tt = await get(P + 'odpt:StationTimetable?odpt:station=' + from);
  const now = core.tokyoNow(Date.now());
  const today = core.pickTimetable(tt, p.direction, core.dayKind(now.date, {}));
  const trains = await get(P + 'odpt:Train?odpt:operator=odpt.Operator:Toei');
  const delays = {}; trains.forEach((t) => (delays[t['owl:sameAs']] = t['odpt:delay'] || 0));
  const next = core.upcoming({ today, tomorrow: today, railway: mita, plan: p, nowMinutes: now.minutes, count: 4, delays });
  eq(next.length, 4, 'live: four upcoming departures');
  console.log('     now', now, '\n     next:', next.map((n) => n.time + ' ' + core.prettyId(n.dest) + (n.train in delays ? ' (live, +' + n.delayMin + ')' : '')).join(', '));
}

(process.argv.includes('--live') ? live() : Promise.resolve()).then(() => {
  console.log(fails ? fails + ' FAILED' : 'all passed');
  process.exit(fails ? 1 : 0);
}).catch((e) => { console.log('live check error', e); process.exit(1); });
