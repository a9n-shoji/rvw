#!/usr/bin/env python3
"""
AUTHORING.md §2b の密度ルールを機械で確かめる。  usage: python3 check.py story.html [--min-font 14] [--max-hues 2] [--max-tracks 6]
 errors (exit 1): 絵の中の最小フォント未満 / 色相が max-hues 超 / グラデーション・影・filter / カメラ（.cam）が動く
 warnings       : 1ステップのアニメ対象(キーフレーム名)が max-tracks 超
 info           : 図形数・文字数・色数（比較用）
色相は「彩度のある色（max-min >= 48）」を色相角で 30° ごとに束ねた数。インク/紙/グレーなど無彩色は数えない。
"""
import re, sys, colorsys, argparse

def keyframes(src):
    out = {}
    for m in re.finditer(r'@keyframes\s+([\w-]+)\s*\{', src):
        i, d = m.end(), 1
        while d and i < len(src):
            d += (src[i] == '{') - (src[i] == '}'); i += 1
        out[m.group(1)] = src[m.end():i - 1]
    return out

def hexes(s):
    for m in re.finditer(r'#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b', s):
        h = m.group(1).lower()
        if len(h) == 3: h = ''.join(c * 2 for c in h)
        yield '#' + h[:6]

def hue_clusters(cols, chroma_min=48, gap=30):
    chrom = []
    for c in sorted(set(cols)):
        r, g, b = (int(c[i:i + 2], 16) for i in (1, 3, 5))
        if max(r, g, b) - min(r, g, b) >= chroma_min:
            chrom.append((colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)[0] * 360, c))
    chrom.sort()
    groups = []
    for h, c in chrom:
        if groups and h - groups[-1][-1][0] < gap: groups[-1].append((h, c))
        else: groups.append([(h, c)])
    if len(groups) > 1 and groups[0][0][0] + 360 - groups[-1][-1][0] < gap:      # red wraps around 0°
        groups[0] = groups.pop() + groups[0]
    return groups

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('html'); ap.add_argument('--min-font', type=float, default=14)
    ap.add_argument('--max-hues', type=int, default=2); ap.add_argument('--max-tracks', type=int, default=6)
    a = ap.parse_args(); src = open(a.html, encoding='utf-8').read()
    m = re.search(r'<svg\b.*?</svg>', src, re.S)
    if not m: sys.exit('no <svg> found')
    svg = m.group(0); err, warn = [], []
    css_svg = ' '.join(r for r in re.findall(r'[^{}]*svg[^{}]*\{[^{}]*\}', src) if 'svg' in r)   # story CSS rules that style the picture
    pic = svg + ' ' + css_svg

    small = []
    for t in re.finditer(r'<(text|tspan)\b([^>]*)>(.*?)</\1>', svg, re.S):
        fs = re.search(r'font-size="([\d.]+)"', t.group(2))
        if fs and float(fs.group(1)) < a.min_font: small.append((float(fs.group(1)), re.sub(r'<[^>]+>', '', t.group(3))[:24]))
    texts = re.findall(r'<text\b[^>]*>(.*?)</text>', svg, re.S)
    chars = sum(len(re.sub(r'\s', '', re.sub(r'<[^>]+>', '', t))) for t in texts)
    if small: err.append(f'in-picture text below {a.min_font:g}px: ' + ', '.join(f'{s:g}px "{t}"' for s, t in sorted(small)[:8]) + (f' …(+{len(small)-8})' if len(small) > 8 else ''))

    cols = list(hexes(pic)); groups = hue_clusters(cols)
    names = ' '.join(f'[{", ".join(c for _, c in g)}]' for g in groups)
    if len(groups) > a.max_hues: err.append(f'{len(groups)} accent hues (max {a.max_hues}): {names}')

    if re.search(r'<(linear|radial)Gradient|<filter|url\(#|drop-shadow|box-shadow|text-shadow', pic): err.append('gradient / shadow / filter in the picture (flat fills only)')

    kfs = keyframes(src)
    moving_cam = [n for n, b in kfs.items() if re.match(r'k\d+cam', n) and len(set(re.findall(r'transform\s*:\s*([^;}]+)', b))) > 1]
    if moving_cam: err.append(f'camera moves in {len(moving_cam)} keyframes ({", ".join(sorted(moving_cam)[:4])}…): fixed frame only')

    per = {}
    for n in kfs:
        k = re.match(r'k(\d+)', n)
        if k and not n.endswith('_a') and not re.match(r'k\d+cam', n): per.setdefault(int(k.group(1)), []).append(n)
    over = {s: len(v) for s, v in per.items() if len(v) > a.max_tracks}
    if over: warn.append(f'steps with more than {a.max_tracks} animated targets: ' + ', '.join(f'step {s}: {c}' for s, c in sorted(over.items())))

    sizes = [float(x) for x in re.findall(r'font-size="([\d.]+)"', svg)]
    shapes = len(re.findall(r'<(?:rect|circle|ellipse|path|line|polygon|polyline|text)\b', svg))
    print(f'{a.html}: {shapes} shapes, {len(texts)} text, {chars} chars, {len(set(cols))} hex colours, {len(groups)} accent hue(s) {names}, '
          f'min font {min(sizes or [0]):g}px, tracks/step {dict(sorted((s, len(v)) for s, v in per.items()))}, {len(src.encode())} bytes')
    for w in warn: print('WARN ', w)
    for e in err: print('ERROR', e)
    if not err: print('OK    density rules (AUTHORING.md §2b)')
    sys.exit(1 if err else 0)

main()
