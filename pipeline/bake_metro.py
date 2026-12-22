#!/usr/bin/env python3
"""Bake Tokyo Metro timetables into data/metro/*.json so the app works without a data key.

Source: ekitan.com public timetable pages (one page per station, both directions).
Run a few times a year when timetables change:   python3 pipeline/bake_metro.py
Pages are cached in pipeline/.cache; delete that folder to re-download.
"""
import json, os, re, sys, time, urllib.request, collections

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, 'pipeline', '.cache')
OUT = os.path.join(ROOT, 'data', 'metro')
UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15'
BASE = 'https://ekitan.com/timetable/railway/'

# ekitan line id, our line key (matches ODPT railway names), English name, Japanese, letter, colour
LINES = [
    (2100, 'Ginza', 'Ginza Line', '銀座線', 'G', '#FF9500'),
    (2400, 'Marunouchi', 'Marunouchi Line', '丸ノ内線', 'M', '#F62E36'),
    (2300, 'Hibiya', 'Hibiya Line', '日比谷線', 'H', '#B5B5AC'),
    (2700, 'Tozai', 'Tozai Line', '東西線', 'T', '#009BBF'),
    (2600, 'Chiyoda', 'Chiyoda Line', '千代田線', 'C', '#00BB85'),
    (2800, 'Yurakucho', 'Yurakucho Line', '有楽町線', 'Y', '#C1A470'),
    (2200, 'Hanzomon', 'Hanzomon Line', '半蔵門線', 'Z', '#8F76D6'),
    (2500, 'Namboku', 'Namboku Line', '南北線', 'N', '#00AC9B'),
    (56800, 'Fukutoshin', 'Fukutoshin Line', '副都心線', 'F', '#9C5E31'),
]
BRANCH = ['中野坂上', '中野新橋', '中野富士見町', '方南町']  # Marunouchi branch, listed after the main line
SEIBU = set('小手指 飯能 所沢 清瀬 保谷 石神井公園 練馬 西武球場前 豊島園 ひばりケ丘 西武秩父 入間市 仏子'.split())

EN = {}
def _names(s):
    for pair in s.strip().split('|'):
        ja, en = pair.strip().split('=')
        EN[ja] = en
_names('''浅草=Asakusa|田原町=Tawaramachi|稲荷町=Inaricho|上野=Ueno|上野広小路=Ueno-hirokoji|末広町=Suehirocho|神田=Kanda|三越前=Mitsukoshimae|
日本橋=Nihombashi|京橋=Kyobashi|銀座=Ginza|新橋=Shimbashi|虎ノ門=Toranomon|溜池山王=Tameike-sanno|赤坂見附=Akasaka-mitsuke|青山一丁目=Aoyama-itchome|
外苑前=Gaiemmae|表参道=Omote-sando|渋谷=Shibuya|池袋=Ikebukuro|新大塚=Shin-otsuka|茗荷谷=Myogadani|後楽園=Korakuen|本郷三丁目=Hongo-sanchome|
御茶ノ水=Ochanomizu|淡路町=Awajicho|大手町=Otemachi|東京=Tokyo|霞ケ関=Kasumigaseki|国会議事堂前=Kokkai-gijidomae|四ツ谷=Yotsuya|四谷三丁目=Yotsuya-sanchome|
新宿御苑前=Shinjuku-gyoemmae|新宿三丁目=Shinjuku-sanchome|新宿=Shinjuku|西新宿=Nishi-shinjuku|中野坂上=Nakano-sakaue|新中野=Shin-nakano|
東高円寺=Higashi-koenji|新高円寺=Shin-koenji|南阿佐ケ谷=Minami-asagaya|荻窪=Ogikubo|中野新橋=Nakano-shimbashi|中野富士見町=Nakano-fujimicho|方南町=Honancho|
北千住=Kita-senju|南千住=Minami-senju|三ノ輪=Minowa|入谷=Iriya|仲御徒町=Naka-okachimachi|秋葉原=Akihabara|小伝馬町=Kodemmacho|人形町=Ningyocho|
茅場町=Kayabacho|八丁堀=Hatchobori|築地=Tsukiji|東銀座=Higashi-ginza|日比谷=Hibiya|虎ノ門ヒルズ=Toranomon Hills|神谷町=Kamiyacho|六本木=Roppongi|
広尾=Hiro-o|恵比寿=Ebisu|中目黒=Naka-meguro|中野=Nakano|落合=Ochiai|高田馬場=Takadanobaba|早稲田=Waseda|神楽坂=Kagurazaka|飯田橋=Iidabashi|
九段下=Kudanshita|竹橋=Takebashi|門前仲町=Monzen-nakacho|木場=Kiba|東陽町=Toyocho|南砂町=Minami-sunamachi|西葛西=Nishi-kasai|葛西=Kasai|浦安=Urayasu|
南行徳=Minami-gyotoku|行徳=Gyotoku|妙典=Myoden|原木中山=Baraki-nakayama|西船橋=Nishi-funabashi|北綾瀬=Kita-ayase|綾瀬=Ayase|町屋=Machiya|
西日暮里=Nishi-nippori|千駄木=Sendagi|根津=Nezu|湯島=Yushima|新御茶ノ水=Shin-ochanomizu|二重橋前=Nijubashimae|赤坂=Akasaka|乃木坂=Nogizaka|
明治神宮前=Meiji-jingumae|代々木公園=Yoyogi-koen|代々木上原=Yoyogi-uehara|和光市=Wakoshi|地下鉄成増=Chikatetsu-narimasu|地下鉄赤塚=Chikatetsu-akatsuka|
平和台=Heiwadai|氷川台=Hikawadai|小竹向原=Kotake-mukaihara|千川=Senkawa|要町=Kanamecho|東池袋=Higashi-ikebukuro|護国寺=Gokokuji|江戸川橋=Edogawabashi|
市ケ谷=Ichigaya|麹町=Kojimachi|永田町=Nagatacho|桜田門=Sakuradamon|有楽町=Yurakucho|銀座一丁目=Ginza-itchome|新富町=Shintomicho|月島=Tsukishima|
豊洲=Toyosu|辰巳=Tatsumi|新木場=Shin-kiba|半蔵門=Hanzomon|神保町=Jimbocho|水天宮前=Suitengumae|清澄白河=Kiyosumi-shirakawa|住吉=Sumiyoshi|
錦糸町=Kinshicho|押上=Oshiage|赤羽岩淵=Akabane-iwabuchi|志茂=Shimo|王子神谷=Oji-kamiya|王子=Oji|西ケ原=Nishigahara|駒込=Komagome|本駒込=Hon-komagome|
東大前=Todaimae|六本木一丁目=Roppongi-itchome|麻布十番=Azabu-juban|白金高輪=Shirokane-takanawa|白金台=Shirokanedai|目黒=Meguro|
雑司が谷=Zoshigaya|西早稲田=Nishi-waseda|東新宿=Higashi-shinjuku|北参道=Kita-sando|
浦和美園=Urawa-misono|鳩ケ谷=Hatogaya|日吉=Hiyoshi|新横浜=Shin-yokohama|武蔵小杉=Musashi-kosugi|海老名=Ebina|湘南台=Shonandai|西谷=Nishiya|
元町・中華街=Motomachi-Chukagai|横浜=Yokohama|菊名=Kikuna|自由が丘=Jiyugaoka|川越市=Kawagoeshi|森林公園=Shinrin-koen|志木=Shiki|小手指=Kotesashi|
飯能=Hanno|所沢=Tokorozawa|清瀬=Kiyose|保谷=Hoya|石神井公園=Shakujii-koen|西武球場前=Seibukyujo-mae|我孫子=Abiko|柏=Kashiwa|松戸=Matsudo|取手=Toride|
唐木田=Karakida|本厚木=Hon-atsugi|伊勢原=Isehara|向ケ丘遊園=Mukogaoka-yuen|成城学園前=Seijogakuen-mae|相模大野=Sagami-ono|箱根湯本=Hakone-yumoto|
北春日部=Kita-kasukabe|東武動物公園=Tobu-dobutsu-koen|南栗橋=Minami-kurihashi|久喜=Kuki|北越谷=Kita-koshigaya|竹ノ塚=Takenotsuka|草加=Soka|
中央林間=Chuo-rinkan|長津田=Nagatsuta|鷺沼=Saginuma|二子玉川=Futako-tamagawa|三鷹=Mitaka|津田沼=Tsudanuma|東葉勝田台=Toyo-katsutadai|
八千代緑が丘=Yachiyo-midorigaoka|小川町=Ogawamachi|上福岡=Kami-fukuoka|ひばりケ丘=Hibarigaoka|練馬=Nerima|豊島園=Toshimaen|大和=Yamato|
いずみ野=Izumino|かしわ台=Kashiwadai|二俣川=Futamatagawa|奥沢=Okusawa|元住吉=Motosumiyoshi|新宿三丁目=Shinjuku-sanchome|春日部=Kasukabe|
館林=Tatebayashi|南越谷=Minami-koshigaya|せんげん台=Sengendai|町田=Machida|小田原=Odawara|片瀬江ノ島=Katase-enoshima|多摩センター=Tama-center|
成城学園前=Seijogakuen-mae|新百合ケ丘=Shin-yurigaoka|藤沢=Fujisawa|秦野=Hadano|新松田=Shin-matsuda|北千住=Kita-senju|青葉台=Aobadai|
溝の口=Mizonokuchi|用賀=Yoga|桜新町=Sakura-shimmachi|つきみ野=Tsukimino|あざみ野=Azamino|西武秩父=Seibu-chichibu|入間市=Irumashi|
川越=Kawagoe|ふじみ野=Fujimino|朝霞台=Asakadai|成増=Narimasu|新鎌ケ谷=Shin-kamagaya|八千代中央=Yachiyo-chuo|三鷹=Mitaka|霞ケ関=Kasumigaseki''')

TYPES = {'普通': '', '各停': '', '各駅停車': '', '急行': 'Express', '快速': 'Rapid', '通勤快速': 'Commuter Rapid', '通勤急行': 'Commuter Express',
         '準急': 'Semi Express', '区間準急': 'Section Semi Express', '快速急行': 'Rapid Express', '通勤準急': 'Commuter Semi Express',
         '特急': 'Limited Express', '通勤特急': 'Commuter Ltd Express', 'F快速': 'F Rapid', 'F急行': 'F Express', '区間快速': 'Section Rapid',
         '区間急行': 'Section Express', 'Fライナー': 'F Liner', 'S-TRAIN': 'S-Train', 'THライナー': 'TH Liner',
         'Ｆライナー': 'F Liner', 'Ｓ−ＴＲＡＩＮ': 'S-Train', 'ＴＨライナー': 'TH Liner', 'メトロえのしま': 'Romancecar', 'メトロはこね': 'Romancecar', 'メトロホームウェイ': 'Romancecar', 'メトロモーニングウェイ': 'Romancecar'}


def norm(name):
    name = re.sub(r'[(（].*?[)）]', '', name).strip()
    if name.endswith('駅'):
        name = name[:-1]
    return name.replace('ヶ', 'ケ').replace('ッ', 'ツ')


def fetch(path):
    os.makedirs(CACHE, exist_ok=True)
    f = os.path.join(CACHE, re.sub(r'[^A-Za-z0-9=-]', '_', path) + '.html')
    if os.path.exists(f) and os.path.getsize(f) > 5000:
        return open(f, encoding='utf8').read()
    for attempt in range(4):
        try:
            req = urllib.request.Request(BASE + path, headers={'User-Agent': UA, 'Accept-Language': 'ja'})
            html = urllib.request.urlopen(req, timeout=40).read().decode('utf8', 'replace')
            if len(html) > 5000:
                open(f, 'w', encoding='utf8').write(html)
                time.sleep(1.0)
                return html
        except Exception as e:  # noqa
            err = e
        time.sleep(5 * (attempt + 1))
    raise RuntimeError('could not fetch ' + path + ': ' + str(err))


def line_stations(line_id):
    h = fetch('line/%d' % line_id)
    out = []
    for m in re.finditer(r'href="/timetable/railway/(station/\d+|line-station/[\d-]+/d\d)"[^>]*>(.*?)</a>', h, re.S):
        text = re.sub(r'<[^>]+>|\s+', '', m.group(2))
        if m.group(1).startswith('station'):
            out.append({'ja': norm(text), 'page': None})
        elif out and not out[-1]['page']:
            out[-1]['page'] = m.group(1)
    return [s for s in out if s['page']]


def page_tables(page, dw):
    """-> list of (d, [(hhmm, dest_ja, type_ja), ...]) for one station page and day type."""
    h = fetch('%s?dw=%d' % (page, dw))
    want = {0: '平日', 1: '土曜', 2: '休日'}[dw]
    tables = []
    for tb in re.finditer(r'<table class="search-result-data ek-search-result">(.*?)</table>', h, re.S):
        t = tb.group(1)
        day = re.findall(r'class="select-day">([^<]*)', t)
        if not day or day[0].strip() != want:
            raise RuntimeError('%s dw=%d shows %r' % (page, dw, day))
        ent = re.findall(r'data-tr-type="([^"]*)" data-dest="([^"]*)".*?departure=(\d{4})&SFF=[\d-]+&d=(\d)', t, re.S)
        if ent:
            tables.append((ent[0][3], [(e[2], norm(e[1]), e[0]) for e in ent]))
    return tables


def camel(en):
    return ''.join(w[:1].upper() + w[1:] for w in re.split(r'[- ]', en))


def build(key, name, name_ja, code, color, stations):
    """stations: list of {'ja', 'page'} in line order. Returns the baked object for one line."""
    idx = {s['ja']: i for i, s in enumerate(stations)}
    n = len(stations)
    rail = {
        'id': 'odpt.Railway:TokyoMetro.' + key, 'name': name, 'nameJa': name_ja, 'code': code, 'color': color,
        'stations': [{'id': 'odpt.Station:TokyoMetro.%s.%s' % (key, camel(EN.get(s['ja'], 'X%d' % i))), 'en': EN.get(s['ja'], s['ja']), 'ja': s['ja']}
                     for i, s in enumerate(stations)]
    }
    dests, types, missing = [], [], set()

    def dest_ref(ja, i, asc):
        # where the train leaves this line, for "does it reach my stop" (None = runs through past the end)
        at = idx.get(ja)
        if at is None:
            if key == 'Marunouchi' and ja in BRANCH: at = idx['中野坂上']
            elif key == 'MarunouchiBranch' and asc: at = 0
            elif key == 'Yurakucho' and asc: at = idx['小竹向原']
            elif key == 'Fukutoshin' and asc and ja in YURAKUCHO_ONLY: at = idx['小竹向原']
            elif key in ('Yurakucho', 'Fukutoshin') and not asc and ja in SEIBU: at = idx['小竹向原']
            elif key == 'Chiyoda' and not asc: at = idx['綾瀬']
        if ja not in EN: missing.add(ja)
        d = [at if at is not None else -1, EN.get(ja, ja), ja]
        if d not in dests: dests.append(d)
        return dests.index(d)

    tables = {}
    for i, s in enumerate(stations):
        per = {}
        for cal, dw in (('wk', 0), ('hol', 2)):
            page = page_tables(s['page'], dw)
            for d, ent in page:
                on = [idx[e[1]] for e in ent if e[1] in idx and idx[e[1]] != i]
                up = sum(1 for x in on if x > i); down = len(on) - up
                if up == down and len(page) > 1 and i in (0, n - 1): continue  # other line's direction on a shared page
                if up != down: asc = up > down
                elif i == 0: asc = True
                elif i == n - 1: asc = False
                else: asc = d == '2'
                flat = []
                for hhmm, dest, typ in ent:
                    typ = typ.split(':')[0]  # e.g. '急行:東急線内急行' -> how it runs on the Metro section
                    if typ not in TYPES: missing.add('TYPE ' + typ)
                    label = TYPES.get(typ, typ)
                    if label not in types: types.append(label)
                    flat += [int(hhmm), dest_ref(dest, i, asc), types.index(label)]
                per.setdefault('asc' if asc else 'desc', {})[cal] = flat
        tables[rail['stations'][i]['id']] = per
        sys.stderr.write('  %s %s %s\n' % (key, s['ja'], {k: sorted(v) for k, v in per.items()}))
    return {'railway': rail, 'dests': dests, 'types': types, 'tables': tables}, missing


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    lists = {key: line_stations(lid) for lid, key, *_ in LINES}
    YURAKUCHO_ONLY = set(s['ja'] for s in lists['Yurakucho']) - set(s['ja'] for s in lists['Fukutoshin'])
    branch = [s for s in lists['Marunouchi'] if s['ja'] in BRANCH]
    branch.sort(key=lambda s: BRANCH.index(s['ja']))
    lists['Marunouchi'] = [s for s in lists['Marunouchi'] if s['ja'] not in BRANCH[1:]]
    jobs = [(key, name, ja, code, color, lists[key]) for _, key, name, ja, code, color in LINES]
    jobs.insert(2, ('MarunouchiBranch', 'Marunouchi Branch Line', '丸ノ内線支線', 'Mb', '#F62E36', branch))
    only = sys.argv[1:]
    index, all_missing = [], set()
    for job in jobs:
        if only and job[0] not in only:
            continue
        baked, missing = build(*job)
        all_missing |= missing
        json.dump(baked, open(os.path.join(OUT, job[0] + '.json'), 'w', encoding='utf8'), ensure_ascii=False, separators=(',', ':'))
    for job in jobs:  # index of every baked line, for the station search
        f = os.path.join(OUT, job[0] + '.json')
        if os.path.exists(f):
            index.append(dict(json.load(open(f, encoding='utf8'))['railway'], file=job[0] + '.json'))
    json.dump({'baked': time.strftime('%Y-%m-%d'), 'lines': index}, open(os.path.join(OUT, 'index.json'), 'w', encoding='utf8'),
              ensure_ascii=False, separators=(',', ':'))
    print('lines:', [l['name'] for l in index])
    print('names still in Japanese / unknown types:', sorted(all_missing))
