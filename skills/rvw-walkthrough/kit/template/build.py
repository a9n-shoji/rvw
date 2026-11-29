#!/usr/bin/env python3
"""
雛形（3ステップ、そのまま動く）。物語はスキルディレクトリの外に置く。
  PYTHONPATH=<kit dir> python3 -B build.py > mystory.html && python3 -B <kit>/check.py mystory.html
  <kit>/publish.sh mystory.html refs.json [rvw://walkthrough/<id> で更新]
密度ルール（AUTHORING.md §2b）に沿った最小の絵: ベルト1本 + 検品ゲート（ランプ1つ）+ 赤いビン + 箱1つ。固定フレーム。
物語 = TOKENS / ART(SVG と CSS の初期状態) / TIMELINES / TEXT の4つ。汎用 helper は kit.py（物語ごとに編集しない）。
ステップ数 = N。足すなら timelines() にブロック、TEXT に radio/label/panel、SVG に sub() を足す（ほかにステップ数を数える所は無い）。
通し再生を外すとき、main の print はこの1行にする:
  print(page(css(), TEXT.replace("__SVG__", SVG())))
"""
import sys
sys.dont_write_bytecode = True
import os
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from kit import *

# ============================================================ 1. TOKENS  (neutrals + ONE accent (amber) + red for the failure)
C = dict(paper="#F5EFE3", ink="#1B2430", ink2="#2E3A4D", cream="#FBF6EA", sand="#E9DFCC", deny="#E03131", amber="#F59F00", slate="#8A97A8")
INK, AMB, RED, GRY = C["ink"], C["amber"], C["deny"], C["slate"]
N, BY, GX = 3, 330, 520           # steps, belt surface y, gate x
cfg.update(cam_focus=(520, 300), y=0)

# ============================================================ 2. ART  (flat fills, 14px+ text, few labels)
def SVG():
    gl, gr = GX - 70, GX + 70     # the trapdoor gap under the gate
    return f'''
<svg viewBox="0 0 {W} {H}" role="img" aria-label="TEMPLATE: 絵の比喩を1文で（読み上げ用）">
  <g class="cam">
    <rect x="30" y="{BY}" width="{gl-30}" height="10" rx="5" fill="{GRY}"/><rect x="{gr}" y="{BY}" width="{W-gr-30}" height="10" rx="5" fill="{GRY}"/>
    <rect x="{gl}" y="410" width="{gr-gl}" height="76" rx="8" fill="{RED}"/><text x="{GX}" y="454" text-anchor="middle" class="t-mono" font-size="14" font-weight="800" fill="#fff">throw</text>
    <g class="trap"><rect x="{gl}" y="{BY}" width="{gr-gl}" height="10" rx="5" fill="{GRY}"/></g>
    <g class="box"><rect x="-44" y="-52" width="88" height="52" rx="6" fill="#fff" stroke="{INK}" stroke-width="2.5"/><text x="0" y="-20" text-anchor="middle" class="t-mono" font-size="14" font-weight="800" fill="{INK}">input</text></g>
    <rect x="{GX-100}" y="150" width="14" height="{BY+10-150}" fill="{C['ink2']}"/><rect x="{GX+86}" y="150" width="14" height="{BY+10-150}" fill="{C['ink2']}"/>
    <rect x="{GX-110}" y="106" width="220" height="96" rx="12" fill="{INK}"/>
    <circle cx="{GX}" cy="134" r="10" fill="#3A4558"/><g class="lamp"><circle cx="{GX}" cy="134" r="18" fill="{AMB}" fill-opacity=".3"/><circle cx="{GX}" cy="134" r="10" fill="{AMB}"/></g>
    <text x="{GX}" y="172" text-anchor="middle" class="t-mono" font-size="14" font-weight="800" fill="#E2E8F0">cond</text>
    <text x="{GX}" y="92" text-anchor="middle" class="t-mono" font-size="15" font-weight="800" fill="{INK}">functionName</text>
  </g>
  {band(C)}
  {sub(C, 1, '入力が関数に渡される')}
  {sub(C, 2, 'cond を検査する')}
  {sub(C, 3, 'cond が true なら throw')}
</svg>'''

def css():
    # default (hidden / parked) state of everything animated; each step's tracks bring it in
    story = f'''  svg .t-sans {{ font-family:{FONT_SANS}; }} svg .t-mono {{ font-family:{FONT_MONO}; }}
  svg path {{ stroke-linecap:round; stroke-linejoin:round; }}
  svg .box {{ transform:translate(60px,{BY}px); }}
  svg .lamp {{ opacity:0; }}
  svg .trap {{ transform-origin:{GX-70}px {BY+5}px; }}
  svg .sub {{ opacity:0; }}
  {sub_on(N)} {{ opacity:1; animation:subin .7s {E['out']} .1s both; }}
  @media (prefers-reduced-motion: reduce) {{ svg *, .panel {{ animation-duration:.01s !important; animation-timing-function:steps(1,end) !important; }} }}
'''
    return page_css(C, N, story, accents={3: C['deny']})

# ============================================================ 3. TIMELINES  (each step starts from its OWN state; one mover per moment)
def timelines():
    T = 4.6   # S1: the box rolls in and waits at the gate
    track(1, ".box", "k1box", T, [(0, f"transform:translate(60px,{BY}px)", E['inout']), (2.0, f"transform:translate({GX}px,{BY}px)", None)])
    T = 4.6   # S2: the lamp lights = the condition holds (the box stays put)
    track(2, ".box", "k2box", T, [(0, f"transform:translate({GX}px,{BY}px)", None)])
    op(2, ".lamp", "k2lamp", T, [(0, 0), (1.2, 1)], dur=.12)
    T = 5.6   # S3: the trapdoor opens and the box falls into the red bin
    track(3, ".box", "k3box", T, [(0, f"transform:translate({GX}px,{BY}px) rotate(0deg)", E['accel']), (1.6, f"transform:translate({GX}px,{BY}px) rotate(0deg)", E['accel']), (2.6, f"transform:translate({GX}px,436px) rotate(10deg)", E['out']), (2.9, f"transform:translate({GX}px,432px) rotate(10deg)", None)])
    op(3, ".lamp", "k3lamp", T, [(0, 1)])
    track(3, ".trap", "k3trap", T, [(0, "transform:scaleX(1)", None), (1.4, "transform:scaleX(1)", E['inout']), (1.9, "transform:scaleX(0)", None)])

# ============================================================ 4. TEXT  (real code terms; the metaphor is explained once, in the lead)
TEXT = '''
  <main>
    <h1>TEMPLATE: これが何を説明するか（コードの言葉で1行）</h1>
    <p class="lead">絵は比喩です（箱 = 入力、ゲートのランプ = <code>cond</code>、赤いビン = <code>throw</code>）。見出し・字幕・解説は実際のコードの言葉で書きます。文中のチップは実際のコード行です。スクリプトなし（CSS と SVG だけ）。</p>

    <input class="pick" type="radio" name="step" id="s1" checked>
    <input class="pick" type="radio" name="step" id="s2">
    <input class="pick" type="radio" name="step" id="s3">
    <nav class="steps">
      <label class="l1" for="s1"><b>1</b>入口</label>
      <label class="l2" for="s2"><b>2</b>cond を検査</label>
      <label class="l3" for="s3"><b>3</b>throw</label>
    </nav>

    <div class="stage">__SVG__
    </div>
    <div class="progress"><i></i></div>

    <div class="panels">
      <section class="panel p1">
        <h2><span>1</span>コードの事実</h2>
        <p>入口は <a href="rvw-ref:r1">この関数</a> です。絵では、箱がゲートへ着くところです。</p>
        <div class="go"><span></span><label for="s2">次へ ▶</label></div>
      </section>
      <section class="panel p2">
        <h2><span>2</span>検査の条件</h2>
        <p>検査は <a href="rvw-ref:r2">この1つの条件</a> です。</p>
<pre><code>if (<mark>cond</mark>) throw ...</code></pre>
        <div class="go"><label class="ghost" for="s1">◀ 前へ</label><label for="s3">次へ ▶</label></div>
      </section>
      <section class="panel p3">
        <h2><span>3</span>結果</h2>
        <p>条件が成り立つと <a href="rvw-ref:r2">この throw</a> が実行されます。</p>
        <p class="note">比喩の限界: 絵がコードのどこまで正しいかをここに書く。</p>
        <div class="go"><label class="ghost" for="s2">◀ 前へ</label><span></span></div>
      </section>
    </div>
  </main>
'''

def main():
    play_all()          # 通し再生 / 一時停止 / ここから通し再生。外すときは下の print を docstring の1行にする
    timelines()
    print(page(css(), play_all_apply(TEXT, N).replace("__SVG__", SVG())))

if __name__ == "__main__":
    main()
