"""
kit.py: the generic half of an animated step walkthrough generator for rvw.
Static artifact rules apply (no script, CSS + inline SVG only). Nothing here knows about any story;
a story (build.py) does `from kit import *`, sets `cfg`, and supplies its own art, timelines and text.

  tracks   kf() / track() / op()        one @keyframes + one rule per (step, selector)
  moves    camera() drive() nod() puff() pos() at()
  hand-offs  handoff()                  a world object flies to a carrier; a held copy takes over
  poses    swap()                       exactly one of several states (faces, lamps) visible at a time
  page     chrome_css() page_css() page() sub() band()   step-count-aware page chrome (N steps, any N >= 1)

cfg (set once at the top of the story; helpers read it):
  cam_focus  (x, y)   world point the camera zooms about
  y          default y of pos()      (the carrier's ground-line translate)
  wheel      wheel radius in px incl. art scale (drive() spins `.spin` by distance)
  nod        (tilt, squash) css strings used by nod() as ("-3.2deg", ".965")
"""
import math
import re

E = dict(
    out="cubic-bezier(.16,1,.3,1)",        # expo-out: arrivals, slides
    inout="cubic-bezier(.65,0,.35,1)",     # camera, parking
    spring="cubic-bezier(.34,1.56,.64,1)",  # pops, stamps, chips (overshoot)
    anticip="cubic-bezier(.5,-.4,.75,.1)",  # wind-up before a lift
    accel="cubic-bezier(.5,0,.9,.55)",     # leaving / accelerating
    lin="linear",
)
FONT_SANS = '"Hiragino Sans","Noto Sans CJK JP","Yu Gothic",system-ui,sans-serif'
FONT_MONO = 'ui-monospace,SFMono-Regular,Menlo,"Noto Sans Mono CJK JP",monospace'
cfg = dict(cam_focus=(520, 430), y=0, wheel=14.0, nod=("-3.2deg", ".965"))
W, H = 1040, 585

tracks, kfs = [], []
allt, durs, _all = {}, {}, False        # play_all(): see "opt-in play-all" below

# ---------------------------------------------------------------- tracks
def kf(name, T, pts):
    out = [f"@keyframes {name} {{"]
    for t, decl, ease in pts:
        decl = decl.strip().rstrip(";")
        e = f";animation-timing-function:{ease}" if ease else ""
        out.append(f"  {round(t/T*100,3)}% {{ {decl}{e}; }}")
    out.append("}")
    return "\n".join(out)

def track(step, sel, name, T, pts, extra=""):
    """pts: [(t seconds, css declarations, easing toward the NEXT point or None)]. Runs only while #s{step} is checked."""
    pts = sorted(pts, key=lambda p: p[0])
    if pts[0][0] > 0: pts.insert(0, (0, pts[0][1], None))
    if pts[-1][0] < T: pts.append((T, pts[-1][1], None))
    kfs.append(kf(name, T, pts))
    tracks.append(f"#s{step}:checked ~ .stage {sel} {{ animation: {name} {T}s {extra} both; }}")
    durs[step] = max(durs.get(step, 0), T)
    if _all:    # play-all runs the same choreography under a second name (see play_all)
        kfs.append(kf(name + "_a", T, pts))
        allt.setdefault(sel, []).append((step, name + "_a", T, extra))

def op(step, sel, name, T, seq, ease=None, off="", on="", dur=.28):
    """Switch visibility at time t (quick fade of `dur`), holding the previous value until then.
    seq=[(t,0|1),...]; off/on = extra declarations for the hidden / visible states (e.g. a transform for a pop)."""
    d = lambda v: f"opacity:{v};" + (on if v else off)
    cur = seq[0][1]; pts = [(0, d(cur), None)]
    for t, v in seq[1:]:
        pts.append((t, d(cur), ease or E["out"])); pts.append((t + dur, d(v), None)); cur = v
    track(step, sel, name, T, pts)

# ---------------------------------------------------------------- moves
def pos(x, y=None): return f"transform:translate({x}px,{cfg['y'] if y is None else y}px)"
def at(x, y, extra=""): return f"transform:translate({x}px,{y}px) {extra}".strip()

def camera(step, T, keys):
    """keys: [(t, scale, dx, dy, ease)] world camera: zoom about cfg['cam_focus'] plus pan. Target is `.cam`."""
    fx, fy = cfg["cam_focus"]
    pts = [(t, f"transform:translate({fx+dx}px,{fy+dy}px) scale({s}) translate({-fx}px,{-fy}px)", e) for t, s, dx, dy, e in keys]
    track(step, ".cam", f"k{step}cam", T, pts)

def drive(step, who, T, segs, extra_pts=()):
    """segs: [(t0,t1,x0,x1,ease)] -> `.{who} .pos` translate + `.{who} .spin` wheel rotation. extra_pts add (t,x,ease) points (recoil etc.)."""
    pts, w, rot = [], [], 0.0
    x0 = segs[0][2]; pts.append((0, pos(x0), None)); w.append((0, "transform:rotate(0deg)", None))
    for t0, t1, a, b, ease in segs:
        pts.append((t0, pos(a), ease)); w.append((t0, f"transform:rotate({rot:.1f}deg)", ease))
        rot += (b - a) / cfg["wheel"] * 180 / math.pi
        pts.append((t1, pos(b), None)); w.append((t1, f"transform:rotate({rot:.1f}deg)", None))
    for t, x, ease in extra_pts: pts.append((t, pos(x), ease))
    track(step, f".{who} .pos", f"k{step}{who}p", T, pts)
    track(step, f".{who} .spin", f"k{step}{who}w", T, w)

def nod(step, who, T, t):
    """brake dip + rebound on `.{who} .nod` at time t"""
    tilt, squash = cfg["nod"]
    track(step, f".{who} .nod", f"k{step}{who}n", T, [(0, "transform:rotate(0deg) scaleY(1)", None), (t, "transform:rotate(0deg) scaleY(1)", E["out"]),
          (t+.14, f"transform:rotate({tilt}) scaleY({squash})", E["spring"]), (t+.6, "transform:rotate(0deg) scaleY(1)", None)])

def puff(step, name, T, t):
    """dust puff: three circles `.{name} .c0 .c1 .c2` (placed in the art), appearing at time t"""
    for i, (dx, dy, s) in enumerate([(-14, -4, 1.0), (-26, -14, 1.35), (-6, -20, .8)]):
        track(step, f".{name} .c{i}", f"k{step}{name}{i}", T,
              [(0, "opacity:0;transform:translate(0,0) scale(.3)", None), (t-.01, "opacity:0;transform:translate(0,0) scale(.3)", E["out"]), (t, "opacity:.7;transform:translate(0,0) scale(.3)", E["out"]),
               (t+.7, f"opacity:0;transform:translate({dx*1.8}px,{dy*1.8}px) scale({s*1.7})", None)])

# ---------------------------------------------------------------- hand-offs and poses
def handoff(step, sel, name, T, path, held=None):
    """A world object (`sel`, invisible by default) travels `path` and is handed over at the last point.
    path: [(t, (x, y), scale|None, ease)] ; the object appears at path[0] and vanishes just after path[-1];
    `held` (a hidden copy that lives inside the receiver, e.g. in a hand) switches on at the same moment."""
    a = lambda p: at(*p[1], f"scale({p[2]})" if p[2] is not None else "")
    first, last = path[0], path[-1]
    pts = [(first[0] - .01, f"opacity:0;{a(first)}", None)]
    pts += [(p[0], f"opacity:1;{a(p)}", p[3]) for p in path]
    pts.append((last[0] + .01, f"opacity:0;{a(last)}", None))
    track(step, sel, name, T, pts)
    if held: op(step, held, name + "h", T, [(0, 0), (last[0] - .05, 1)], dur=.08)

def swap(step, T, key, seq, states):
    """Exactly one pose visible at a time. states: {name: selector}; seq: [(t, name)] -> the pose from time t on.
    Replaces one op() per face/lamp/mouth:  swap(3, T, 'face', [(0,'ok'), (.5,'x')], {'ok': '.bot .eyes-ok', 'x': '.bot .eyes-x'})"""
    for st, sel in states.items():
        op(step, sel, f"k{step}{key}{st}", T, [(t, 1 if s == st else 0) for t, s in seq])

# ---------------------------------------------------------------- page
def sub(C, n, s):
    """lower-third caption of step n (shown only while that step is selected; see sub_on). Needs C['amber'], C['cream']."""
    return (f'<g class="sub sub{n}"><text x="40" y="560" class="t-mono" font-size="15" font-weight="800" fill="{C["amber"]}">STEP {n}</text>'
            f'<text x="116" y="562" class="t-sans" font-size="28" font-weight="800" fill="{C["cream"]}">{s}</text></g>')

def band(C):
    """dark lower-third behind the captions; put it in the svg once, before the sub() calls, so white captions stay readable on any art"""
    return f'<rect y="519" width="{W}" height="{H-519}" fill="{C["ink"]}"/>'

def each(n, tpl):
    """", ".join over steps 1..n of tpl with {i}"""
    return ", ".join(tpl.format(i=i) for i in range(1, n + 1))

def sub_on(n):
    """css selector list that reveals `.sub{i}` for the selected step; use as  `{sub_on(n)} {{ opacity:1; ... }}`"""
    return each(n, "#s{i}:checked ~ .stage .sub{i}")

def chrome_css(C, n, accents=None):
    """page chrome for n steps (radios #s1..#sn, nav .l1..ln, .progress, .panel .p1..pn). C needs ink paper cream sand amber;
    accents={step: color} sets that panel's left border."""
    pct = lambda i: f"{100*i/n:g}%"
    nav_on = each(n, "#s{i}:checked ~ nav .l{i}")
    nav_on_b = each(n, "#s{i}:checked ~ nav .l{i} b")
    prog = " ".join(f"#s{i}:checked ~ .progress i {{ width:{pct(i)}; }}" for i in range(2, n + 1))
    panel_on = each(n, "#s{i}:checked ~ .panels .p{i}")
    accent_rules = " ".join(f"#s{i}:checked ~ .panels .p{i} {{ border-left-color:{c}; }}" for i, c in (accents or {}).items())
    return f'''
  :root {{ --ink:{C['ink']}; --paper:{C['paper']}; --cream:{C['cream']}; --sand:{C['sand']}; --accent:{C['amber']}; --muted:#667085; }}
  html {{ background:var(--paper); color:var(--ink); }}
  body {{ margin:0; font:16px/1.8 {FONT_SANS}; }}
  main {{ max-width:64rem; margin:0 auto; padding:1.6rem 1.4rem 2.6rem; }}
  h1 {{ font-size:1.45rem; line-height:1.4; margin:0 0 .35rem; letter-spacing:.01em; font-weight:800; }}
  .lead {{ margin:.1rem 0 1rem; color:var(--muted); font-size:.95rem; }}
  .pick {{ position:absolute; opacity:0; pointer-events:none; }}
  nav.steps {{ display:flex; gap:.5rem; flex-wrap:wrap; margin:.5rem 0 .9rem; }}
  nav.steps label {{ display:flex; align-items:center; gap:.45rem; padding:.3rem .95rem .3rem .4rem; border-radius:999px; background:var(--cream); border:1px solid var(--sand); cursor:pointer; font-size:.9rem; font-weight:700; color:#475467; transition:background .25s, color .25s, border-color .25s, transform .25s {E['spring']}; }}
  nav.steps label:hover {{ transform:translateY(-2px); }}
  nav.steps b {{ display:inline-grid; place-items:center; width:1.55rem; height:1.55rem; border-radius:50%; background:var(--sand); color:#475467; font-size:.8rem; transition:background .25s,color .25s; }}
  {nav_on} {{ background:var(--ink); color:#fff; border-color:var(--ink); }}
  {nav_on_b} {{ background:var(--accent); color:var(--ink); }}
  .stage {{ border-radius:20px; overflow:hidden; background:#fff; border:1px solid rgba(27,36,48,.12); }}
  .stage svg {{ display:block; width:100%; height:auto; }}
  .progress {{ height:5px; background:var(--sand); margin:.7rem 0 0; border-radius:5px; overflow:hidden; }}
  .progress i {{ display:block; height:100%; width:{pct(1)}; background:{C['amber']}; border-radius:5px; transition:width .6s {E['out']}; }}
  {prog}
  .panel {{ display:none; margin-top:1rem; background:var(--cream); border:1px solid var(--sand); border-left:6px solid var(--accent); border-radius:14px; padding:1rem 1.3rem 1.1rem; }}
  {panel_on} {{ display:block; animation:rise .6s {E['out']} both; }}
  {accent_rules}
  .panel h2 {{ font-size:1.1rem; margin:.1rem 0 .5rem; font-weight:800; }}
  .panel h2 span {{ display:inline-block; background:var(--ink); color:var(--accent); border-radius:7px; padding:0 .55rem; margin-right:.55rem; font:800 .85rem {FONT_MONO}; }}
  .panel p {{ margin:.45rem 0; }}
  .panel pre {{ margin:.6rem 0; padding:.75rem 1rem; border-radius:12px; background:var(--ink); color:#E2E8F0; font:13.5px/1.65 {FONT_MONO}; overflow:auto; }}
  .panel pre mark {{ background:rgba(250,176,5,.2); color:#FFE08A; border-radius:4px; padding:0 .2rem; }}
  .panel .note {{ color:var(--muted); font-size:.88rem; }}
  .go {{ display:flex; justify-content:space-between; margin-top:.8rem; }}
  .go label {{ cursor:pointer; padding:.28rem 1rem; border-radius:999px; background:var(--ink); color:#fff; font-size:.85rem; font-weight:700; transition:transform .25s {E['spring']}; }}
  .go label:hover {{ transform:translateX(2px); }} .go label.ghost {{ background:var(--sand); color:#475467; }} .go label.ghost:hover {{ transform:translateX(-2px); }}
  @keyframes rise {{ from {{ opacity:0; transform:translateY(12px); }} to {{ opacity:1; transform:none; }} }}
  @keyframes drift {{ from {{ transform:translateX(-40px); }} to {{ transform:translateX(40px); }} }}
  @keyframes march {{ to {{ stroke-dashoffset:-36; }} }}
  @keyframes flow {{ to {{ stroke-dashoffset:-60; }} }}
  @keyframes glowp {{ 0%,100% {{ opacity:.65; }} 50% {{ opacity:1; }} }}
  @keyframes idle {{ from {{ transform:translateY(0); }} to {{ transform:translateY(-1.4px); }} }}
  @keyframes subin {{ from {{ opacity:0; transform:translateY(14px); }} to {{ opacity:1; transform:none; }} }}

'''

def page_css(C, n, story_css, accents=None):
    """chrome + the story's own svg base css + every generated step track"""
    return (chrome_css(C, n, accents) + story_css + (all_css(C, n, accents) if _all else "")
            + "\n/* ---- generated step tracks ---- */\n" + "\n".join(kfs) + "\n" + "\n".join(tracks) + (all_tracks(n) if _all else ""))

def page(css, body, lang="ja"):
    return f'<!doctype html>\n<html lang="{lang}">\n<head>\n<meta charset="utf-8">\n<style>{css}\n</style>\n</head>\n<body>\n{body}\n</body>\n</html>\n'

# ---------------------------------------------------------------- opt-in play-all (CSS only)
# Call play_all() BEFORE timelines() and `text = play_all_apply(TEXT, N)` after it. The reader gets "▶ 通し再生" (steps 1..N back to
# back on one timeline, ending on the last step's final still), a pause checkbox that freezes whatever is running, and a
# "▶ ここから通し再生" per panel. Any step label (or the panel's prev/next) leaves play-all and shows that step as before.
# How: the play-all radios a1..aN join the step radio group, so choosing a step un-checks them. In play-all every stage selector gets ONE
# animation list (step 1's track, step 2's, ...) with cumulative delays D_i = T_1+..+T_(i-1), fill none (a step's pose ends when the next
# step's begins, exactly as when you click through) except the last step, which holds. Nav highlight, panel, caption and progress bar follow
# with their own windowed animations. "From here" = the same list with `--o` (set by radio a_i) subtracted from every delay.
# Steps run back to back, so T of a step must include its resting still, and all tracks of a step must share one T.
# Why `_a` keyframes: Chrome keeps a running animation of the same name when the rule changes (start time kept, delay replaced), so
# solo step k -> play-all would start step k's tracks early; a second name is the only way to get a fresh animation.
# Limits: play-all cannot be restarted while it runs (the ▶ buttons grey out; click a step first); while paused, switching mode shows frame 0 paused.
ALL = ":is(#a1,.pa):checked"

def play_all(labels=("▶ 通し再生", "⏸ 一時停止", "▶ 再開", "▶ ここから通し再生")):
    global _all, _labels
    _all, _labels = True, labels

def _starts(n):
    D, s = {}, 0.0
    for i in range(1, n + 1):
        D[i] = round(s, 3); s += durs[i]
    return D, round(s, 3)

def all_tracks(n):
    D, _ = _starts(n)
    out = []
    for sel, lst in allt.items():
        for step, _, T, _ in lst:
            if T != durs[step]: raise ValueError(f"play_all: step {step} track on {sel} has T={T}, step length is {durs[step]}")
        items = ", ".join(f"{name} {T}s {extra} calc({D[step]:g}s - var(--o,0s)) {'forwards' if step == n else 'none'}".replace("  ", " ") for step, name, T, extra in lst)
        out.append(f"{ALL} ~ .stage {sel} {{ animation: {items}; }}")
    return "\n" + "\n".join(out)

def all_css(C, n, accents=None):
    D, tot = _starts(n)
    d = lambda i, x=0: f"calc({D[i] + x:g}s - var(--o,0s))"
    fill = lambda i: "forwards" if i == n else "none"
    pct = lambda i: f"{100*i/n:g}%"
    pk = [f"  0% {{ width:{pct(1)}; }}"]
    for i in range(2, n + 1):
        pk.append(f"  {round(D[i]/tot*100, 3)}% {{ width:{pct(i-1)}; animation-timing-function:{E['out']}; }}")
        pk.append(f"  {round((D[i]+.6)/tot*100, 3)}% {{ width:{pct(i)}; }}")
    pk.append(f"  100% {{ width:{pct(n)}; }}")
    r = [f"""
  /* ---- play-all ---- */
  .pbar {{ display:flex; gap:.6rem; margin:.1rem 0 .8rem; }}
  .pbar label, .here {{ cursor:pointer; padding:.28rem 1rem; border-radius:999px; background:var(--ink); color:#fff; font-size:.85rem; font-weight:700; white-space:nowrap; }}
  .pbar .pz {{ background:var(--sand); color:#475467; }} .pbar .pz .b {{ display:none; }}
  #pause:checked ~ .pbar .pz .a {{ display:none; }} #pause:checked ~ .pbar .pz .b {{ display:inline; }}
  .hereline {{ margin-top:.7rem; }} .here {{ display:inline-block; background:var(--sand); color:#475467; }}
  {ALL} ~ .pbar .pgo {{ opacity:.35; pointer-events:none; }} {ALL} ~ .panels .hereline {{ display:none; }}
  #pause:checked ~ {ALL} ~ .stage *, #pause:checked ~ {ALL} ~ nav *, #pause:checked ~ {ALL} ~ .panels *, #pause:checked ~ {ALL} ~ .progress i {{ animation-play-state:paused !important; }}
  @keyframes navon {{ from, to {{ background:var(--ink); color:#fff; border-color:var(--ink); }} }}
  @keyframes navonb {{ from, to {{ background:var(--accent); color:var(--ink); }} }}
  @keyframes pvis {{ from, to {{ visibility:visible; }} }}
  @keyframes subhide {{ to {{ opacity:0; }} }}
  @keyframes pall {{
{chr(10).join(pk)}
  }}
  {ALL} ~ .panels {{ display:grid; }}
  {ALL} ~ .panels .panel {{ display:block; grid-area:1/1; visibility:hidden; }}
  {ALL} ~ .progress i {{ animation: pall {tot:g}s linear calc(0s - var(--o,0s)) forwards; }}"""]
    r += [f"  #a{i}:checked ~ * {{ --o:{D[i]:g}s; }}" for i in range(2, n + 1)]
    for i in range(1, n + 1):
        L = durs[i]
        r.append(f"  {ALL} ~ nav .l{i} {{ animation: navon {L:g}s {d(i)} {fill(i)}; }} {ALL} ~ nav .l{i} b {{ animation: navonb {L:g}s {d(i)} {fill(i)}; }}")
        r.append(f"  {ALL} ~ .panels .p{i} {{ animation: pvis {L:g}s {d(i)} {fill(i)}, rise .6s {E['out']} {d(i)} both; }}")
        r.append(f"  {ALL} ~ .stage .sub{i} {{ opacity:1; animation: subin .7s {E['out']} {d(i, .1)} both" + (f", subhide .01s linear {d(i, L - .02)} forwards" if i < n else "") + "; }")
    return "\n".join(r) + "\n"

def play_all_apply(text, n):
    """inserts the radios (before <nav class="steps">), the control bar (before <div class="stage">) and a 'from here' label above each panel's .go row"""
    lab = _labels
    radios = '    <input class="pick" type="checkbox" id="pause">\n' + "".join(f'    <input class="pick pa" type="radio" name="step" id="a{i}">\n' for i in range(1, n + 1))
    bar = f'    <div class="pbar"><label class="pgo" for="a1">{lab[0]}</label><label class="pz" for="pause"><span class="a">{lab[1]}</span><span class="b">{lab[2]}</span></label></div>\n'
    text = text.replace('<nav class="steps">', radios.lstrip() + '    <nav class="steps">', 1).replace('<div class="stage">', bar + '    <div class="stage">', 1)
    it = iter(range(1, n + 1))
    return re.sub(r'<div class="go">', lambda m: f'<div class="hereline"><label class="here" for="a{next(it)}">{lab[3]}</label></div>\n        <div class="go">', text)
