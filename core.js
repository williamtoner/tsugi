// Pure logic: no DOM, no network. Kept free of ?. and ?? so the tests run on old Node.

var JST_OFFSET_MS = 9 * 3600 * 1000;
var DAY_START_HOUR = 3; // trains before 03:00 belong to the previous service day

function pad(n) { return (n < 10 ? '0' : '') + n; }

// "Now" in Tokyo, whatever the phone's time zone is.
// Returns { date: 'YYYY-MM-DD' of the service day, minutes: minutes since that day's 00:00 (can exceed 1440), seconds }
export function tokyoNow(ms) {
  var d = new Date(ms + JST_OFFSET_MS);
  var h = d.getUTCHours();
  var minutes = h * 60 + d.getUTCMinutes();
  var day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  if (h < DAY_START_HOUR) {
    day = new Date(day.getTime() - 86400000);
    minutes += 1440;
  }
  return { date: isoDate(day), minutes: minutes, seconds: d.getUTCSeconds() };
}

export function isoDate(d) {
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
}

export function addDays(iso, n) {
  var p = iso.split('-');
  return isoDate(new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n)));
}

// 'weekday' | 'saturday' | 'holiday'
export function dayKind(iso, holidays) {
  var p = iso.split('-');
  var dow = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay();
  var md = p[1] + '-' + p[2];
  // Year-end / New Year: subways run the holiday timetable 30 Dec - 3 Jan.
  if (md === '12-30' || md === '12-31' || md === '01-01' || md === '01-02' || md === '01-03') return 'holiday';
  if (holidays && holidays[iso]) return 'holiday';
  if (dow === 0) return 'holiday';
  if (dow === 6) return 'saturday';
  return 'weekday';
}

// Pick the timetable that applies, from the ones a station actually publishes.
export function pickTimetable(tables, direction, kind) {
  var prefs = kind === 'weekday' ? ['Weekday']
    : kind === 'saturday' ? ['Saturday', 'SaturdayHoliday', 'Holiday']
    : ['Holiday', 'SaturdayHoliday', 'Saturday'];
  var mine = tables.filter(function (t) { return t['odpt:railDirection'] === direction; });
  for (var i = 0; i < prefs.length; i++) {
    for (var j = 0; j < mine.length; j++) {
      var cal = String(mine[j]['odpt:calendar'] || '').split(':').pop();
      if (cal === prefs[i]) return mine[j];
    }
  }
  return mine.length ? mine[0] : null;
}

function indicesOf(railway, stationId) {
  var out = [];
  var order = railway['odpt:stationOrder'] || [];
  for (var i = 0; i < order.length; i++) {
    if (order[i]['odpt:station'] === stationId) out.push(order[i]['odpt:index']);
  }
  return out;
}

// Which way along the line do we travel? Returns { direction, from, to, ascending } or null.
export function planRoute(railway, fromId, toId) {
  var a = indicesOf(railway, fromId), b = indicesOf(railway, toId);
  if (!a.length || !b.length) return null;
  var best = null;
  a.forEach(function (i) {
    b.forEach(function (j) {
      if (i === j) return;
      if (!best || Math.abs(i - j) < Math.abs(best.from - best.to)) best = { from: i, to: j };
    });
  });
  if (!best) return null;
  best.ascending = best.to > best.from;
  best.direction = best.ascending ? railway['odpt:ascendingRailDirection'] : railway['odpt:descendingRailDirection'];
  best.stops = Math.abs(best.to - best.from);
  return best;
}

// Does this departure get as far as our stop? Trains that terminate short are dropped;
// trains that run through onto another company's line go past the end, so they count.
export function reaches(dep, railway, plan) {
  var dests = dep['odpt:destinationStation'];
  if (!dests || !dests.length) return true;
  for (var k = 0; k < dests.length; k++) {
    var idx = indicesOf(railway, dests[k]);
    if (!idx.length) return true;
    for (var m = 0; m < idx.length; m++) {
      if (plan.ascending ? idx[m] >= plan.to : idx[m] <= plan.to) return true;
    }
  }
  return false;
}

export function depMinutes(hhmm) {
  var p = String(hhmm).split(':');
  var h = +p[0], m = +p[1];
  if (h < DAY_START_HOUR) h += 24;
  return h * 60 + m;
}

// Next departures. `today` / `tomorrow` are timetables (or null); delays maps train id -> seconds late.
// Each result: { minutes (scheduled, from today's 00:00), delayMin, due (minutes incl. delay), time 'HH:MM', dest, type, train, tomorrow }
export function upcoming(opts) {
  var out = [];
  var delays = opts.delays || {};
  function scan(table, offset, isTomorrow) {
    if (!table) return;
    var objs = table['odpt:stationTimetableObject'] || [];
    for (var i = 0; i < objs.length; i++) {
      var o = objs[i];
      if (!o['odpt:departureTime']) continue;
      if (!reaches(o, opts.railway, opts.plan)) continue;
      var mins = depMinutes(o['odpt:departureTime']) + offset;
      var d = !isTomorrow && delays[o['odpt:train']] ? Math.round(delays[o['odpt:train']] / 60) : 0;
      if (mins + d < opts.nowMinutes) continue;
      out.push({
        minutes: mins, delayMin: d, due: mins + d,
        time: o['odpt:departureTime'],
        dest: (o['odpt:destinationStation'] || [])[0] || null,
        destName: o.destName || null,
        type: o['odpt:trainType'] || null,
        train: o['odpt:train'] || null,
        last: !!o['odpt:isLast'],
        tomorrow: isTomorrow
      });
    }
  }
  scan(opts.today, 0, false);
  if (out.length < opts.count) scan(opts.tomorrow, 1440, true);
  out.sort(function (x, y) { return x.due - y.due; });
  return out.slice(0, opts.count);
}

// "odpt.Station:Toei.Mita.NishiTakashimadaira" -> "Nishi Takashimadaira"
export function prettyId(id) {
  if (!id) return '';
  var s = String(id).split('.').pop().split(':').pop();
  return s.replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/([0-9])([A-Za-z])/g, '$1 $2');
}

export function trainTypeLabel(type) {
  var t = prettyId(type);
  return t === 'Local' ? '' : t;
}

// Is a service-status message just "all normal"?
export function statusIsNormal(text) {
  if (!text) return true;
  return /平常|遅延はありません|ダイヤ乱れはありません/.test(text);
}

export function countdownLabel(dueMinutes, now) {
  var secs = Math.round((dueMinutes - now.minutes) * 60 - now.seconds);
  if (secs < 30) return { big: 'Now', unit: '' };
  var m = Math.floor(secs / 60);
  if (m < 60) return { big: String(Math.max(m, 1)), unit: 'min' };
  return { big: Math.floor(m / 60) + 'h ' + pad(m % 60), unit: '' };
}

// ---------- station search ----------
export function searchKey(s) {
  return String(s || '').toLowerCase().replace(/[ōô]/g, 'o').replace(/[ūû]/g, 'u').replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff]/g, '');
}

// items: [{ en, ja, ... }]. Matches at the start of the name rank first, then matches at the start of a word, then anywhere.
export function searchStations(items, query, limit) {
  var q = searchKey(query);
  if (!q) return [];
  var scored = [];
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    var en = searchKey(it.en), ja = searchKey(it.ja);
    var score = -1;
    if (en.indexOf(q) === 0 || ja.indexOf(q) === 0) score = 0;
    else {
      var words = String(it.en || '').toLowerCase().split(/[- ]/);
      for (var w = 1; w < words.length; w++) if (searchKey(words.slice(w).join('')).indexOf(q) === 0) score = 1;
      if (score < 0 && (en.indexOf(q) > 0 || ja.indexOf(q) > 0)) score = 2;
    }
    if (score >= 0) scored.push({ item: it, score: score, len: en.length });
  }
  scored.sort(function (a, b) { return a.score - b.score || a.len - b.len || (a.item.en < b.item.en ? -1 : 1); });
  return scored.slice(0, limit || 8).map(function (x) { return x.item; });
}

// Text colour that stays readable on a line colour.
export function inkOn(hex) {
  var m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
  if (!m) return '#fff';
  var l = (0.299 * parseInt(m[1], 16) + 0.587 * parseInt(m[2], 16) + 0.114 * parseInt(m[3], 16)) / 255;
  return l > 0.62 ? '#14161a' : '#fff';
}
