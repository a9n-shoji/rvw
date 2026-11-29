#!/usr/bin/env python3
"""
絵の密度を機械で数える助言用 linter。rvw の validator ではない。
  usage: python3 -B check.py story.html [--min-font 14] [--max-hues 2] [--max-tracks 6] [--max-step-chars 120]
errors (exit 1): 絵の中の最小フォント未満 / 色相が max-hues 超 / グラデーション・影・filter / カメラ（.cam）が動く
warnings       : 1ステップに見える絵の中の文字数が --max-step-chars 超 / 帰属できない文字（unmeasured） / 1ステップのアニメ対象(キーフレーム名)が max-tracks 超 / 読めない font-size
 info           : 図形数・文字数・色数（比較用）
色相は「彩度のある色（max-min >= 48）」を色相角で束ねた数。束の幅は 30° まで（隣同士を連鎖させて1色にしない）。
インク/紙/グレーなど無彩色は数えない。解釈できない font-size は warning で、例外にはしない。
"""
import re, sys, colorsys, argparse

# CSS named colors that carry a hue or a gray. Unknown names are ignored.
NAMED = {
    "aliceblue":"#f0f8ff","antiquewhite":"#faebd7","aqua":"#00ffff","aquamarine":"#7fffd4","azure":"#f0ffff",
    "beige":"#f5f5dc","bisque":"#ffe4c4","black":"#000000","blanchedalmond":"#ffebcd","blue":"#0000ff",
    "blueviolet":"#8a2be2","brown":"#a52a2a","burlywood":"#deb887","cadetblue":"#5f9ea0","chartreuse":"#7fff00",
    "chocolate":"#d2691e","coral":"#ff7f50","cornflowerblue":"#6495ed","cornsilk":"#fff8dc","crimson":"#dc143c",
    "cyan":"#00ffff","darkblue":"#00008b","darkcyan":"#008b8b","darkgoldenrod":"#b8860b","darkgray":"#a9a9a9",
    "darkgreen":"#006400","darkgrey":"#a9a9a9","darkkhaki":"#bdb76b","darkmagenta":"#8b008b","darkolivegreen":"#556b2f",
    "darkorange":"#ff8c00","darkorchid":"#9932cc","darkred":"#8b0000","darksalmon":"#e9967a","darkseagreen":"#8fbc8f",
    "darkslateblue":"#483d8b","darkslategray":"#2f4f4f","darkslategrey":"#2f4f4f","darkturquoise":"#00ced1",
    "darkviolet":"#9400d3","deeppink":"#ff1493","deepskyblue":"#00bfff","dimgray":"#696969","dimgrey":"#696969",
    "dodgerblue":"#1e90ff","firebrick":"#b22222","floralwhite":"#fffaf0","forestgreen":"#228b22","fuchsia":"#ff00ff",
    "gainsboro":"#dcdcdc","ghostwhite":"#f8f8ff","gold":"#ffd700","goldenrod":"#daa520","gray":"#808080",
    "green":"#008000","greenyellow":"#adff2f","grey":"#808080","honeydew":"#f0fff0","hotpink":"#ff69b4",
    "indianred":"#cd5c5c","indigo":"#4b0082","ivory":"#fffff0","khaki":"#f0e68c","lavender":"#e6e6fa",
    "lavenderblush":"#fff0f5","lawngreen":"#7cfc00","lemonchiffon":"#fffacd","lightblue":"#add8e6","lightcoral":"#f08080",
    "lightcyan":"#e0ffff","lightgoldenrodyellow":"#fafad2","lightgray":"#d3d3d3","lightgreen":"#90ee90",
    "lightgrey":"#d3d3d3","lightpink":"#ffb6c1","lightsalmon":"#ffa07a","lightseagreen":"#20b2aa",
    "lightskyblue":"#87cefa","lightslategray":"#778899","lightslategrey":"#778899","lightsteelblue":"#b0c4de",
    "lightyellow":"#ffffe0","lime":"#00ff00","limegreen":"#32cd32","linen":"#faf0e6","magenta":"#ff00ff",
    "maroon":"#800000","mediumaquamarine":"#66cdaa","mediumblue":"#0000cd","mediumorchid":"#ba55d3",
    "mediumpurple":"#9370db","mediumseagreen":"#3cb371","mediumslateblue":"#7b68ee","mediumspringgreen":"#00fa9a",
    "mediumturquoise":"#48d1cc","mediumvioletred":"#c71585","midnightblue":"#191970","mintcream":"#f5fffa",
    "mistyrose":"#ffe4e1","moccasin":"#ffe4b5","navajowhite":"#ffdead","navy":"#000080","oldlace":"#fdf5e6",
    "olive":"#808000","olivedrab":"#6b8e23","orange":"#ffa500","orangered":"#ff4500","orchid":"#da70d6",
    "palegoldenrod":"#eee8aa","palegreen":"#98fb98","paleturquoise":"#afeeee","palevioletred":"#db7093",
    "papayawhip":"#ffefd5","peachpuff":"#ffdab9","peru":"#cd853f","pink":"#ffc0cb","plum":"#dda0dd",
    "powderblue":"#b0e0e6","purple":"#800080","rebeccapurple":"#663399","red":"#ff0000","rosybrown":"#bc8f8f",
    "royalblue":"#4169e1","saddlebrown":"#8b4513","salmon":"#fa8072","sandybrown":"#f4a460","seagreen":"#2e8b57",
    "seashell":"#fff5ee","sienna":"#a0522d","silver":"#c0c0c0","skyblue":"#87ceeb","slateblue":"#6a5acd",
    "slategray":"#708090","slategrey":"#708090","snow":"#fffafa","springgreen":"#00ff7f","steelblue":"#4682b4",
    "tan":"#d2b48c","teal":"#008080","thistle":"#d8bfd8","tomato":"#ff6347","turquoise":"#40e0d0","violet":"#ee82ee",
    "wheat":"#f5deb3","white":"#ffffff","whitesmoke":"#f5f5f5","yellow":"#ffff00","yellowgreen":"#9acd32",
}

def keyframes(src):
    out = {}
    for m in re.finditer(r'@keyframes\s+([\w-]+)\s*\{', src):
        i, d = m.end(), 1
        while d and i < len(src):
            d += (src[i] == '{') - (src[i] == '}'); i += 1
        out[m.group(1)] = src[m.end():i - 1]
    return out

def hex_of(r, g, b):
    return '#{:02x}{:02x}{:02x}'.format(max(0, min(255, int(round(r)))), max(0, min(255, int(round(g)))), max(0, min(255, int(round(b)))))

def parse_px(raw):
    s = re.sub(r'\s*!important\s*$', '', raw.strip(), flags=re.I).strip()
    m = re.fullmatch(r'([0-9]*\.?[0-9]+)\s*(px)?', s, re.I)
    if not m or m.group(1) in ('', '.'):
        return None
    try:
        return float(m.group(1))
    except ValueError:
        return None

def channel(token):
    token = token.strip()
    if token.endswith('%'):
        return float(token[:-1]) * 2.55
    return float(token)

def parse_rgb(args):
    parts = [p for p in re.split(r'[\s,/]+', args.split('/', 1)[0].strip()) if p]
    if len(parts) < 3:
        return None
    return hex_of(*(channel(p) for p in parts[:3]))

def parse_hsl(args):
    parts = [p for p in re.split(r'[\s,/]+', args.split('/', 1)[0].strip()) if p]
    if len(parts) < 3:
        return None
    hraw = parts[0].lower()
    if hraw.endswith('deg'): h = float(hraw[:-3])
    elif hraw.endswith('turn'): h = float(hraw[:-4]) * 360
    elif hraw.endswith('rad'): h = float(hraw[:-3]) * 180 / 3.141592653589793
    else: h = float(hraw)
    def pct(p):
        return float(p[:-1]) / 100 if p.endswith('%') else float(p)
    r, g, b = colorsys.hls_to_rgb((h % 360) / 360, pct(parts[2]), pct(parts[1]))
    return hex_of(r * 255, g * 255, b * 255)

def colors_in(text):
    out = []
    for m in re.finditer(r'#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b', text):
        h = m.group(1).lower()
        if len(h) == 3: h = ''.join(c * 2 for c in h)
        out.append('#' + h[:6])
    for m in re.finditer(r'(rgba?|hsla?)\(\s*([^)]*)\)', text, re.I):
        try:
            parsed = parse_hsl(m.group(2)) if m.group(1).lower().startswith('hsl') else parse_rgb(m.group(2))
        except ValueError:
            parsed = None
        if parsed: out.append(parsed)
    for m in re.finditer(r'(?:^|[\s:="\'])([A-Za-z]+)(?=$|[\s;"\'\)])', text):
        hexed = NAMED.get(m.group(1).lower())
        if hexed: out.append(hexed)
    return out

def hue_clusters(cols, chroma_min=48, gap=30):
    chrom = []
    for c in sorted(set(cols)):
        r, g, b = (int(c[i:i + 2], 16) for i in (1, 3, 5))
        if max(r, g, b) - min(r, g, b) >= chroma_min:
            chrom.append((colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)[0] * 360, c))
    chrom.sort()
    groups = []
    for h, c in chrom:
        # Cap the cluster's span at `gap` from its first hue. Consecutive 15° steps must not chain into one hue.
        if groups and h - groups[-1][0][0] < gap: groups[-1].append((h, c))
        else: groups.append([(h, c)])
    if len(groups) > 1:
        span = groups[0][-1][0] + 360 - groups[-1][0][0]   # red wraps around 0°; still cap the combined span
        if span < gap:
            groups[0] = groups.pop() + groups[0]
    return groups

def attr_value(attrs, name):
    m = re.search(r'''\b''' + name + r'''\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))''', attrs, re.I)
    if not m: return None
    return next(g for g in m.groups() if g is not None)

def shorthand_size(value):
    for tok in re.split(r'\s+', value.strip().split(',', 1)[0]):
        size = tok.split('/', 1)[0]
        if re.fullmatch(r'[1-9]00', size):
            continue
        if re.fullmatch(r'[0-9]*\.?[0-9]+px', size, re.I):
            n = parse_px(size)
            return ('px', n) if n is not None else ('bad', size)
    return ('bad', value.strip())

def size_from_style(style):
    m = re.search(r'font-size\s*:\s*([^;]+)', style, re.I)
    if m:
        n = parse_px(m.group(1))
        return ('px', n) if n is not None else ('bad', m.group(1).strip())
    m = re.search(r'(?:^|;)\s*font\s*:\s*([^;]+)', style, re.I)
    if m:
        return shorthand_size(m.group(1))
    return None

def declared_size(attrs):
    style = attr_value(attrs, 'style')
    if style is not None:
        got = size_from_style(style)
        if got is not None:
            return got
    fs = attr_value(attrs, 'font-size')
    if fs is None:
        return None
    n = parse_px(fs)
    return ('px', n) if n is not None else ('bad', fs)

def norm_stops(sel):
    out = []
    for part in sel.split(','):
        p = part.strip()
        if p in ('from', '0%', '0'): out.append('from')
        elif p in ('to', '100%'): out.append('to')
        else: out.append(p)
    return out

def camera_moves(body):
    """True when a camera keyframe changes transform, including a lone from or to (the other end is the underlying style)."""
    transforms = []
    i = 0
    while True:
        m = re.search(r'([^{}]+)\{', body[i:])
        if not m: break
        j = i + m.end()
        depth, k = 1, j
        while k < len(body) and depth:
            depth += (body[k] == '{') - (body[k] == '}')
            k += 1
        decl = body[j:k - 1]
        found = re.findall(r'transform\s*:\s*([^;}]+)', decl)
        if found:
            value = ' '.join(found[-1].split())
            for stop in norm_stops(m.group(1)):
                transforms.append((stop, value))
        i = k
    if not transforms:
        return False
    kinds = {stop for stop, _ in transforms}
    if kinds <= {'from'} or kinds <= {'to'}:
        return True
    return len({value for _, value in transforms}) > 1

def picture_has_effects(pic):
    if re.search(r'<(?:linear|radial)Gradient\b|<filter\b', pic):
        return True
    if re.search(r'(?:linear|radial|conic)-gradient\s*\(', pic, re.I):
        return True
    if re.search(r'(?:^|[;{\s])(?:backdrop-filter|filter|box-shadow|text-shadow)\s*:', pic, re.I):
        return True
    if re.search(r'drop-shadow\s*\(', pic, re.I):
        return True
    return False

def split_animations(value):
    parts, buf, depth = [], [], 0
    for ch in value:
        if ch == '(': depth += 1
        elif ch == ')' and depth: depth -= 1
        if ch == ',' and depth == 0:
            parts.append(''.join(buf).strip()); buf = []
        else:
            buf.append(ch)
    tail = ''.join(buf).strip()
    if tail: parts.append(tail)
    return [part for part in parts if part]

def step_radios(src):
    steps = []
    for m in re.finditer(r'<input\b([^>]*)>', src, re.I):
        attrs = m.group(1)
        if (attr_value(attrs, 'type') or '').lower() != 'radio':
            continue
        classes = set((attr_value(attrs, 'class') or '').split())
        if 'pa' in classes or 'pick' not in classes:
            continue
        if (attr_value(attrs, 'name') or '') != 'step':
            continue
        ident = attr_value(attrs, 'id') or ''
        number = re.fullmatch(r's(\d+)', ident)
        if number: steps.append(int(number.group(1)))
    return sorted(set(steps))

def style_animates(style):
    return bool(re.search(r'(?:^|;)\s*animation(?:-name)?\s*:', style or '', re.I))

def step_chars(src):
    """Count in-picture <text> characters per step radio.

    A rule counts only for the single #sN it names, and only for elements that carry every class/id in that
    selector. The same class in another step is a different rule. Inline style animations and declarations
    with more than one animation are reported as unmeasured instead of being guessed.
    """
    from html.parser import HTMLParser
    steps = step_radios(src)
    css = ' '.join(re.findall(r'<style>(.*?)</style>', src, re.S))
    css = re.sub(r'@keyframes\s+[\w-]+\s*\{(?:[^{}]|\{[^{}]*\})*\}', ' ', css)
    rules, unmeasured = {}, False
    for sel, body in re.findall(r'([^{}@][^{}]*)\{([^{}]*)\}', css):
        declared = re.search(r'(?:^|[;{\s])animation\s*:\s*([^;}]+)', body, re.I)
        if not declared:
            declared = re.search(r'(?:^|[;{\s])animation-name\s*:\s*([^;}]+)', body, re.I)
        if not declared:
            continue
        parts = split_animations(declared.group(1))
        names = []
        for part in parts:
            found = re.search(r'\bk(\d+)(?!\d)', part)
            if found: names.append(int(found.group(1)))
        radios = [int(n) for n in re.findall(r'#s(\d+)\b', sel)]
        tokens = set(re.findall(r'[.#][\w-]+', re.sub(r'#s\d+\b', ' ', sel))) - {'.stage'}
        if len(parts) != 1 or len(set(names)) != 1 or len(radios) != 1 or names[0] != radios[0] or not tokens:
            unmeasured = True
            continue
        rules.setdefault(radios[0], []).append(tokens)
    class P(HTMLParser):
        def __init__(self):
            super().__init__(); self.stack = []; self.texts = []
        def handle_starttag(self, tag, attrs):
            d = dict(attrs)
            toks = {'.' + c for c in (d.get('class') or '').split()} | ({'#' + d['id']} if d.get('id') else set())
            self.stack.append((tag, toks, d.get('style') or ''))
            if tag == 'text':
                toks_all, styles = set(), []
                for _, tok, style in self.stack:
                    toks_all |= tok
                    if style: styles.append(style)
                self.texts.append((toks_all, '', any(style_animates(style) for style in styles)))
            elif self.texts and any(item[0] == 'text' for item in self.stack) and style_animates(d.get('style') or ''):
                toks, text, _flagged = self.texts[-1]
                self.texts[-1] = (toks, text, True)
        def handle_endtag(self, tag):
            if self.stack and self.stack[-1][0] == tag: self.stack.pop()
        def handle_data(self, data):
            if self.texts and any(item[0] == 'text' for item in self.stack):
                toks, text, flagged = self.texts[-1]
                self.texts[-1] = (toks, text + data, flagged)
    texts = []
    for svg in re.findall(r'<svg\b.*?</svg>', src, re.S):
        parser = P(); parser.feed(svg); texts.extend(parser.texts)
    if not steps:
        return {}, True
    out = {n: 0 for n in steps}
    for toks, text, inline_anim in texts:
        count = len(re.sub(r'\s', '', text))
        if inline_anim:
            unmeasured = True
            continue
        caption = [int(m) for token in toks for m in re.findall(r'^\.sub(\d+)$', token)]
        if caption:
            if caption[0] in out: out[caption[0]] += count
            continue
        matched = False
        for step, token_sets in rules.items():
            if step in out and any(needed <= toks for needed in token_sets):
                out[step] += count
                matched = True
        if not matched:
            for step in steps: out[step] += count
    return out, unmeasured

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('html'); ap.add_argument('--min-font', type=float, default=14)
    ap.add_argument('--max-hues', type=int, default=2); ap.add_argument('--max-step-chars', type=int, default=120); ap.add_argument('--max-tracks', type=int, default=6)
    a = ap.parse_args(); src = open(a.html, encoding='utf-8').read()
    m = re.search(r'<svg\b.*?</svg>', src, re.S)
    if not m: sys.exit('no <svg> found')
    svg = m.group(0); err, warn = [], []
    css_svg = ' '.join(r for r in re.findall(r'[^{}]*svg[^{}]*\{[^{}]*\}', src) if 'svg' in r)   # story CSS rules that style the picture
    pic = svg + ' ' + css_svg

    small, parsed_sizes = [], []
    for t in re.finditer(r'<(text|tspan)\b([^>]*)>', svg, re.S):
        label = re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', '', svg[t.end():t.end() + 48])).strip()[:24]
        got = declared_size(t.group(2))
        if got is None:
            continue
        kind, value = got
        if kind == 'bad':
            warn.append(f'unparsable font-size "{value}" on {label or t.group(1)}')
            continue
        parsed_sizes.append(value)
        if value < a.min_font:
            small.append((value, label))
    texts = re.findall(r'<text\b[^>]*>(.*?)</text>', svg, re.S)
    chars = sum(len(re.sub(r'\s', '', re.sub(r'<[^>]+>', '', t))) for t in texts)
    if small: err.append(f'in-picture text below {a.min_font:g}px: ' + ', '.join(f'{s:g}px "{t}"' for s, t in sorted(small)[:8]) + (f' …(+{len(small)-8})' if len(small) > 8 else ''))

    per_step_chars, unmeasured = step_chars(src)
    if unmeasured: warn.append('unmeasured in-picture text (inline style animation, multiple animations, or a selector check.py cannot attribute)')
    over_chars = {n: c for n, c in per_step_chars.items() if c > a.max_step_chars}
    if over_chars: warn.append(f'in-picture text per step above {a.max_step_chars} chars (move words to the panel; keep the picture to the point): ' + ', '.join(f'step {n}: {c}' for n, c in sorted(over_chars.items())))

    cols = colors_in(pic); groups = hue_clusters(cols)
    names = ' '.join(f'[{", ".join(c for _, c in g)}]' for g in groups)
    if len(groups) > a.max_hues: err.append(f'{len(groups)} accent hues (max {a.max_hues}): {names}')

    if picture_has_effects(pic): err.append('gradient / shadow / filter in the picture (flat fills only)')

    kfs = keyframes(src)
    moving_cam = [n for n, b in kfs.items() if re.match(r'k\d+cam', n) and camera_moves(b)]
    if moving_cam: err.append(f'camera moves in {len(moving_cam)} keyframes ({", ".join(sorted(moving_cam)[:4])}…): fixed frame only')

    per = {}
    for n in kfs:
        k = re.match(r'k(\d+)', n)
        if k and not n.endswith('_a') and not re.match(r'k\d+cam', n): per.setdefault(int(k.group(1)), []).append(n)
    over = {s: len(v) for s, v in per.items() if len(v) > a.max_tracks}
    if over: warn.append(f'steps with more than {a.max_tracks} animated targets: ' + ', '.join(f'step {s}: {c}' for s, c in sorted(over.items())))

    shapes = len(re.findall(r'<(?:rect|circle|ellipse|path|line|polygon|polyline|text)\b', svg))
    print(f'{a.html}: {shapes} shapes, {len(texts)} text, {chars} chars, {len(set(cols))} colours, {len(groups)} accent hue(s) {names}, '
          f'min font {min(parsed_sizes or [0]):g}px, chars/step {dict(sorted(per_step_chars.items()))}, tracks/step {dict(sorted((s, len(v)) for s, v in per.items()))}, {len(src.encode())} bytes')
    for w in warn: print('WARN ', w)
    for e in err: print('ERROR', e)
    if not err: print('OK    density rules (check.py)')
    sys.exit(1 if err else 0)

main()
