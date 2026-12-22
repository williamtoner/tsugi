<p align="center">
  <img src="docs/hero.png" alt="Tsugi showing three saved routes with countdowns, and the type-to-search route picker" width="100%">
</p>

<h1 align="center">Tsugi 次</h1>

<p align="center">
  <b>Your next Tokyo subway train, at a glance.</b><br>
  Save the routes you actually ride. Open the app. See the minutes.
</p>

<p align="center">
  <a href="https://williamtoner.net/tsugi/"><img src="https://img.shields.io/badge/Open_the_app-00AC9B?style=for-the-badge&logo=safari&logoColor=white" alt="Open the app"></a>
  &nbsp;
  <img src="https://img.shields.io/badge/iPhone_home_screen-ready-CF3366?style=for-the-badge&logo=apple&logoColor=white" alt="iPhone home screen ready">
  &nbsp;
  <img src="https://img.shields.io/badge/no_account-no_tracking-0067B0?style=for-the-badge" alt="No account, no tracking">
  &nbsp;
  <img src="https://img.shields.io/badge/licence-MIT-FF9500?style=for-the-badge" alt="MIT licence">
</p>

<br>

<table>
<tr>
<td width="46%" valign="top">
  <img src="docs/demo.gif" alt="Adding a route by typing a few letters" width="100%">
</td>
<td valign="top">

### Three letters to a route

Tap **+**, type `kas`, tap **Kasuga**, type `ropp`, tap **Roppongi**. Done. No dropdowns, no scrolling through 180 stations with your thumb.

### What you get

- ⏱ **A big countdown** to the next train, plus the three after it
- 🟢 **Live delays** on Toei lines, train by train
- 🚇 **All of Tokyo Metro and Toei**, with through-service destinations
- 🎯 **Only trains that reach your stop**: ones that turn back early are left out
- 📅 **Weekday and holiday timetables** picked automatically, including after midnight
- 📴 **Works underground**: the timetable is kept on the phone
- 🔒 **Private**: no account, no server, your routes never leave the device

</td>
</tr>
</table>

## Pick your look

Four designs, switchable any time under ⚙︎ → **Design**.

<table>
<tr>
<td align="center" width="25%"><img src="docs/signage.png" alt="Signage design" width="100%"><br><b>Signage</b><br><sub>Every card in its line colour</sub></td>
<td align="center" width="25%"><img src="docs/board.png" alt="Departure board design" width="100%"><br><b>Departure board</b><br><sub>Black, amber, monospace</sub></td>
<td align="center" width="25%"><img src="docs/ticket.png" alt="Paper ticket design" width="100%"><br><b>Paper ticket</b><br><sub>Cream stock and serif numerals</sub></td>
<td align="center" width="25%"><img src="docs/neon.png" alt="Neon night design" width="100%"><br><b>Neon night</b><br><sub>Glass cards that glow</sub></td>
</tr>
</table>

## Put it on your iPhone

1. Open **[williamtoner.net/tsugi](https://williamtoner.net/tsugi/)** in Safari.
2. Tap **Share → Add to Home Screen**.
3. Tap **+** and add your routes.

It then opens full screen like any other app. Android works the same way from Chrome's menu.

## Good to know

| | Toei lines | Tokyo Metro lines |
|---|---|---|
| Next departures | ✅ | ✅ |
| Live per-train delays | ✅ | With a data key |
| Disruption notices | ✅ | With a data key |
| Needs setup | No | No |

- **Tokyo Metro without a key** shows scheduled times from a timetable shipped with the app. Adding a free key from [developer.odpt.org](https://developer.odpt.org/) under ⚙︎ switches those lines to the official feed. The key stays on your phone.
- **One line per route.** Journeys with a change are not planned for you; save each leg as its own card.

## Run your own copy

It is a static site: no build step, no backend.

```bash
git clone https://github.com/williamtoner/tsugi.git
cd tsugi
python3 -m http.server 8000
```

Then open `http://localhost:8000`. To host it yourself, fork the repo and turn on GitHub Pages for the `main` branch.

<details>
<summary><b>How it is put together</b></summary>

<br>

| File | What it does |
|---|---|
| `index.html`, `style.css` | The page and the four designs (one `data-theme` attribute each) |
| `app.js` | Loading data, the dashboard, search, settings |
| `core.js` | Pure logic: service days, calendars, which trains reach your stop, search ranking |
| `sw.js` | Keeps the app available offline |
| `data/metro/` | Tokyo Metro timetables shipped with the app |
| `pipeline/bake_metro.py` | Rebuilds `data/metro/` when timetables change |
| `tests/run.mjs` | Tests for `core.js` |

```bash
node tests/run.mjs          # unit tests
node tests/run.mjs --live   # also checks against the real Toei feed
python3 pipeline/bake_metro.py   # refresh the Tokyo Metro timetables
```

</details>

## Data and credits

- Toei timetables and live train data: [Public Transportation Open Data Center](https://www.odpt.org/) (ODPT).
- Tokyo Metro timetables in `data/metro/` were collected from public timetable pages on [Ekitan](https://ekitan.com/). Timetable data belongs to its respective owners and is not covered by this repository's licence.
- Japanese public holidays: [holidays-jp](https://holidays-jp.github.io/).

Tsugi is an unofficial personal project and is not affiliated with Tokyo Metro, Toei or Ekitan. Check the station boards before you run for a train.

## Licence

The code is released under the [MIT licence](LICENSE).
