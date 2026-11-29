#!/usr/bin/env python3
"""
お手本: createComment の許可チェック (rvw-service.ts L1717) を、ベルトコンベア + 検品ゲートで説明する5ステップ。
AUTHORING.md §2b の密度ルールに従う: 固定フレーム / 色相は琥珀と赤だけ / 1場面の主役は箱1つ(+ランプ) / 絵の中の文字は 14px 以上で最小限。
物語はスキルディレクトリの外に置く。
  PYTHONPATH=<kit dir> python3 -B build.py > conveyor.html && python3 -B <kit>/check.py conveyor.html
  <kit>/publish.sh conveyor.html refs.json [rvw://walkthrough/<id>]
通し再生を外すとき、main の print はこの1行にする:
  print(page(css(), TEXT.replace("__SVG__", SVG())))
"""
import sys
sys.dont_write_bytecode = True
import os, re
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
from kit import *

# ============================================================ 1. TOKENS  (neutrals + amber = allowChanges/permission + red = throw)
C = dict(
    paper="#F5EFE3", ink="#1B2430", ink2="#2E3A4D", cream="#FBF6EA", sand="#E9DFCC",
    deny="#E03131", amber="#F59F00", slate="#8A97A8",
)
INK, AMB, RED, GRY = C["ink"], C["amber"], C["deny"], C["slate"]
GX, BY, N = 425, 330, 5            # gate centre x, belt surface y, steps
CLI_X, HTTP_X, REST_X = 56, 152, 250
ST_X, EXIT_X = 632, 700            # save pad centre (comment_posts), where a saved box waits
RD_X, FK_X, DEST_X = 805, 835, 957 # reader, fork, destination boxes
cfg.update(cam_focus=(520, 300), y=0)

# ============================================================ 2. ART
def mono(x, y, s, fs, fill, anchor="middle", w=800):
    return f'<text x="{x}" y="{y}" text-anchor="{anchor}" class="t-mono" font-size="{fs}" font-weight="{w}" fill="{fill}">{s}</text>'

def carton(cls, who, tag=False, row=None):
    """a post: label = lastModifiedBy (outline = human, filled = agent), amber flag = allowChanges, amber chip = allow_changes as saved"""
    fillc, fg = ("#fff", INK) if who == "human" else (INK, "#fff")
    o = [f'<g class="it {cls}"><rect x="-44" y="-52" width="88" height="52" rx="6" fill="#fff" stroke="{INK}" stroke-width="2.5"/>',
         f'<g class="lab"><rect x="-32" y="-39" width="64" height="26" rx="13" fill="{fillc}" stroke="{INK}" stroke-width="2"/>{mono(0, -21, who, 14, fg)}</g>']
    if tag:
        o.append(f'<g class="tag"><path d="M22 -52 V-90" stroke="{INK}" stroke-width="2.5"/><rect x="-92" y="-90" width="114" height="24" rx="4" fill="{AMB}"/>{mono(-35, -72, "allowChanges", 14, INK)}</g>')
    if row is not None:
        on = row == 1
        o.append(f'<g class="row"><rect x="-72" y="-94" width="144" height="26" rx="13" fill="{AMB if on else "#fff"}" stroke="{AMB if on else GRY}" stroke-width="2"/>{mono(0, -76, f"allow_changes={row}", 14, INK if on else "#667085")}</g>')
    o.append("</g>")
    return "".join(o)

def belt(x1, x2, y=BY):
    return f'<rect x="{x1}" y="{y}" width="{x2-x1}" height="10" rx="5" fill="{GRY}"/>'

def lamp(cx, cy, cls):
    return (f'<circle cx="{cx}" cy="{cy}" r="10" fill="#3A4558"/>'
            f'<g class="{cls}"><circle cx="{cx}" cy="{cy}" r="18" fill="{AMB}" fill-opacity=".3"/><circle cx="{cx}" cy="{cy}" r="10" fill="{AMB}"/></g>')

def SVG():
    L, R = GX - 65, GX + 65
    gl, gr = GX - 66, GX + 66
    w = [f'<svg viewBox="0 0 {W} {H}" role="img" aria-label="ベルトコンベアと検品ゲートの比喩の絵：箱（ポスト）に入口がラベル（lastModifiedBy）を付け、ゲートが旗（allowChanges）とラベルを検査する">',
         '<g class="cam">']
    for x, name in ((CLI_X, "CLI"), (HTTP_X, "HTTP")):          # two entrances: boxes drop from them
        w.append(f'<rect x="{x-34}" y="86" width="68" height="28" rx="14" fill="none" stroke="{INK}" stroke-width="2"/>{mono(x, 106, name, 14, INK)}'
                 f'<path d="M{x} 120 V{BY-70}" stroke="{GRY}" stroke-width="2" class="bd"/>')
    w.append(belt(30, gl)); w.append(belt(gr, FK_X + 5))
    w.append(f'<rect x="{ST_X-62}" y="{BY}" width="124" height="10" rx="5" fill="{INK}"/>{mono(ST_X, BY+34, "comment_posts", 14, INK)}')   # save pad: the box stops here
    w.append(f'<rect x="{gl}" y="410" width="{gr-gl}" height="76" rx="8" fill="{RED}"/>{mono(GX, 454, "throw RvwError", 14, "#fff")}')
    w.append(f'<g class="trap"><rect x="{gl}" y="{BY}" width="{gr-gl}" height="10" rx="5" fill="{GRY}"/></g>')
    # post-save stage: separate, dashed; the reader and the two destinations are drawn before the boxes
    zx = 745
    w.append(f'<rect x="{zx}" y="56" width="291" height="444" rx="18" fill="none" stroke="{GRY}" stroke-width="2.5" class="zd"/>'
             f'<text x="{zx}" y="42" class="t-sans" font-size="14" font-weight="700" fill="#667085">保存後（createComment の外）</text>')
    w.append(f'<path d="M{FK_X} {BY+5} V200 H880 M{FK_X} {BY+5} V470 H880" stroke="{GRY}" stroke-width="10" fill="none"/>')
    w.append(f'<rect x="880" y="76" width="154" height="150" rx="12" fill="#fff" stroke="{AMB}" stroke-width="3"/><text x="{DEST_X}" y="100" text-anchor="middle" class="t-sans" font-size="18" font-weight="800" fill="{INK}">変更作業</text>')
    w.append(f'<rect x="880" y="346" width="154" height="150" rx="12" fill="#fff" stroke="{GRY}" stroke-width="3"/><text x="{DEST_X}" y="370" text-anchor="middle" class="t-sans" font-size="18" font-weight="800" fill="{INK}">保存だけ</text>')
    w.append(f'<path d="M{RD_X} {BY} V190" stroke="{GRY}" stroke-width="3"/><circle cx="{RD_X}" cy="176" r="15" fill="#fff" stroke="{INK}" stroke-width="3"/><g class="ring"><circle cx="{RD_X}" cy="176" r="24" fill="none" stroke="{AMB}" stroke-width="4"/></g>{mono(RD_X, 146, "allow_changes", 14, INK)}')
    # boxes (one per step; the step brings its own)
    w.append(carton("s1a", "agent")); w.append(carton("s1h", "human"))
    w.append(carton("s2a", "agent")); w.append(carton("s3a", "agent", tag=True))
    w.append(carton("s4h", "human", tag=True, row=1))
    w.append(carton("s5h", "human", row=1)); w.append(carton("s5a", "agent", row=0))
    # the gate: two lamps = the two conditions of the if; red && when both are lit
    w.append(f'''<g class="gate"><rect x="{GX-130}" y="150" width="14" height="{BY+10-150}" fill="{C['ink2']}"/><rect x="{GX+116}" y="150" width="14" height="{BY+10-150}" fill="{C['ink2']}"/>
      <rect x="{GX-140}" y="106" width="280" height="96" rx="12" fill="{INK}"/>
      {lamp(L, 132, "lampT")}{lamp(R, 132, "lampL")}
      {mono(GX, 138, "&amp;&amp;", 16, "#CBD5E1")}<g class="andR">{mono(GX, 138, "&amp;&amp;", 16, RED)}</g>
      {mono(L, 168, "allowChanges", 14, "#E2E8F0")}{mono(L, 188, "=== true", 14, "#94A3B8", w=700)}
      {mono(R, 168, "lastModifiedBy", 14, "#E2E8F0")}{mono(R, 188, '!== "human"', 14, "#94A3B8", w=700)}
      {mono(GX, 92, "createComment", 15, INK)}</g>''')
    w.append('</g>')
    w.append(band(C))
    caps = {
        1: 'HTTP ルートは "human"、CLI は "agent" を入口が付ける',
        2: f'<tspan fill="{AMB}">allowChanges</tspan> が無ければ、agent でも通る',
        3: f'<tspan fill="{AMB}">allowChanges: true</tspan> かつ <tspan fill="#FF8787">!== "human"</tspan> で <tspan fill="#FF8787">throw</tspan>',
        4: f'human なら通過し、<tspan fill="{AMB}">allow_changes = 1</tspan> で保存される',
        5: f'保存後は、読む側が <tspan fill="{AMB}">allow_changes</tspan> で振り分ける',
    }
    for n, c in caps.items():
        w.append(sub(C, n, c))
    w.append('</svg>')
    return re.sub(r' stroke-line(?:cap|join)="\w+"', "", "\n".join(w))

# ============================================================ 3. TIMELINES  (fixed frame: no camera track anywhere)
def mv(step, cls, T, pts):
    out = []
    for p in pts:
        t, x, y = p[:3]; e = p[3] if len(p) > 3 else None; o = p[4] if len(p) > 4 else 1; r = p[5] if len(p) > 5 else 0
        out.append((t, f"opacity:{o};transform:translate({x}px,{y}px) rotate({r}deg)", e))
    track(step, f".{cls}", f"k{step}{cls}", T, out)

def drop(x):   # a box falls out of its entrance onto the belt
    return [(0, x, 130, None, 0), (.25, x, 130, E['accel'], 1), (1.0, x, BY, E['spring'])]

def timelines():
    T = 5.8   # step 1: the entrance puts lastModifiedBy on each box
    mv(1, "s1a", T, drop(CLI_X) + [(1.6, CLI_X, BY, E['inout']), (2.8, REST_X, BY)])
    op(1, ".s1a .lab", "k1alab", T, [(0, 0), (1.05, 1)], E['spring'], "transform:scale(.4)", "transform:none")
    mv(1, "s1h", T, [(0, HTTP_X, 130, None, 0), (2.9, HTTP_X, 130, E['accel'], 0), (3.05, HTTP_X, 130, E['accel'], 1), (3.8, HTTP_X, BY)])
    op(1, ".s1h .lab", "k1hlab", T, [(0, 0), (3.9, 1)], E['spring'], "transform:scale(.4)", "transform:none")

    T = 5.8   # step 2: no allowChanges -> only the lastModifiedBy lamp lights; passes
    mv(2, "s2a", T, drop(CLI_X) + [(1.4, CLI_X, BY, E['inout']), (2.5, GX, BY, E['lin']), (3.7, GX, BY, E['inout']), (4.6, ST_X, BY, E['lin']), (5.5, EXIT_X, BY)])
    op(2, ".lampL", "k2lL", T, [(0, 0), (2.8, 1), (3.7, 0)], dur=.12); op(2, ".lampT", "k2lT", T, [(0, 0)])

    T = 6.8   # step 3: both lamps -> red && -> trapdoor -> throw bin
    mv(3, "s3a", T, drop(CLI_X) + [(1.4, CLI_X, BY, E['inout']), (2.5, GX, BY), (4.3, GX, BY, E['accel']), (5.3, GX, 436, E['out'], 1, 10), (5.6, GX, 432, None, 1, 10)])
    op(3, ".lampT", "k3lT", T, [(0, 0), (2.9, 1)], dur=.12); op(3, ".lampL", "k3lL", T, [(0, 0), (3.4, 1)], dur=.12)
    op(3, ".andR", "k3and", T, [(0, 0), (3.9, 1)], dur=.12)
    track(3, ".trap", "k3trap", T, [(0, "transform:scaleX(1)", None), (4.2, "transform:scaleX(1)", E['inout']), (4.7, "transform:scaleX(0)", None)])

    T = 7.0   # step 4: human + flag -> only the flag lamp lights; passes; the station turns the flag into allow_changes=1
    mv(4, "s4h", T, drop(HTTP_X) + [(1.4, HTTP_X, BY, E['inout']), (2.5, GX, BY, E['lin']), (4.0, GX, BY, E['inout']), (4.9, ST_X, BY, E['inout']), (5.4, ST_X, BY, E['inout']), (6.2, EXIT_X, BY)])
    op(4, ".lampT", "k4lT", T, [(0, 0), (2.9, 1), (4.0, 0)], dur=.12); op(4, ".lampL", "k4lL", T, [(0, 0)])
    swap(4, T, "tr", [(0, 'tag'), (5.1, 'row')], {"tag": ".s4h .tag", "row": ".s4h .row"})

    T = 9.8   # step 5 (after saving, outside createComment): the reader forks on allow_changes
    mv(5, "s5h", T, [(0, EXIT_X, BY), (1.2, RD_X, BY, E['inout']), (2.5, RD_X, BY, E['inout']), (3.1, FK_X, BY, E['inout']), (4.0, FK_X, 200, E['inout']), (4.9, DEST_X, 200)])
    mv(5, "s5a", T, [(0, EXIT_X, BY, None, 0), (5.0, EXIT_X, BY, E['lin'], 0), (5.1, EXIT_X, BY, E['out'], 1), (5.9, RD_X, BY, E['inout']), (7.0, RD_X, BY, E['inout']), (7.5, FK_X, BY, E['inout']), (8.4, FK_X, 470, E['inout']), (9.2, DEST_X, 470)])
    op(5, ".ring", "k5ring", T, [(0, 0), (1.4, 1), (2.4, 0), (6.1, 1), (6.9, 0)], dur=.15)

def css():
    story = f'''  svg .t-sans {{ font-family:{FONT_SANS}; }} svg .t-mono {{ font-family:{FONT_MONO}; }}
  svg path {{ stroke-linecap:round; stroke-linejoin:round; }}
  svg .bd {{ stroke-dasharray:3 6; }} svg .zd {{ stroke-dasharray:10 8; }}
  svg .it {{ opacity:0; }} svg .it .lab {{ transform-box:fill-box; transform-origin:center; }}
  svg .it .row {{ opacity:0; }} svg .s5h .row, svg .s5a .row {{ opacity:1; }}
  svg .lampT, svg .lampL, svg .andR, svg .ring {{ opacity:0; }}
  svg .trap {{ transform-origin:{GX-66}px {BY+5}px; }}
  svg .sub {{ opacity:0; }}
  {sub_on(N)} {{ opacity:1; animation:subin .7s {E['out']} .1s both; }}
  @media (prefers-reduced-motion: reduce) {{ svg *, .panel {{ animation-duration:.01s !important; animation-timing-function:steps(1,end) !important; }} }}
'''
    return page_css(C, N, story, accents={3: C['deny'], 4: C['amber'], 5: C['slate']})

# ============================================================ 4. TEXT  (real code terms; the metaphor is explained once, in the lead)
TEXT = '''
  <main>
    <h1>変更許可（allowChanges）を、Agent が自分では付けられない仕組み<br>createComment の検査を読む</h1>
    <p class="lead">絵は比喩です（箱 = ポスト、箱のラベル = <code>lastModifiedBy</code>、琥珀色の旗 = <code>allowChanges: true</code>、検品ゲート = <code>createComment</code> の <code>if</code>）。見出し・字幕・解説は実際のコードの言葉で書いています。ステップを押す、または「通し再生」で絵が動きます（スクリプトなし・CSS と SVG だけ）。文中のチップは実際のコード行です。絵の中の文字は最小限にし、詳しい説明は字幕とこのパネルに書いています。</p>

    <input class="pick" type="radio" name="step" id="s1" checked>
    <input class="pick" type="radio" name="step" id="s2">
    <input class="pick" type="radio" name="step" id="s3">
    <input class="pick" type="radio" name="step" id="s4">
    <input class="pick" type="radio" name="step" id="s5">
    <nav class="steps">
      <label class="l1" for="s1"><b>1</b>入口が lastModifiedBy を付ける</label>
      <label class="l2" for="s2"><b>2</b>allowChanges 無しは通る</label>
      <label class="l3" for="s3"><b>3</b>agent + allowChanges は throw</label>
      <label class="l4" for="s4"><b>4</b>human は通って保存</label>
      <label class="l5" for="s5"><b>5</b>保存後の振り分け</label>
    </nav>

    <div class="stage">__SVG__
    </div>
    <div class="progress"><i></i></div>

    <div class="panels">
      <section class="panel p1">
        <h2><span>1</span>lastModifiedBy は、送る本人でなく入口が付ける</h2>
        <p>コメント作成の入口は <a href="rvw-ref:sig">createComment</a> です。HTTP の作成ルートは、必ず <a href="rvw-ref:route"><code>lastModifiedBy: "human"</code></a> を付けて呼びます。CLI 経由の <a href="rvw-ref:cli">createCommentForReference</a> は、必ず <code>lastModifiedBy: "agent"</code> を付けます。</p>
        <p>つまり <code>lastModifiedBy</code> は呼び出し側の自己申告ではなく、どの入口から来たかで決まる固定値です。</p>
        <p class="note">この時点ではまだ何も検査されていません。次のステップから、箱が検品ゲート（= <code>createComment</code> の <code>if</code>）を通ります。</p>
        <div class="go"><span></span><label for="s2">次へ ▶</label></div>
      </section>
      <section class="panel p2">
        <h2><span>2</span>allowChanges が無いポストは、agent でも通る</h2>
        <p>検査の条件は <a href="rvw-ref:gate">1か所だけ</a>です。<code>allowChanges</code> が <code>true</code> で、<em>かつ</em> <code>lastModifiedBy</code> が <code>"human"</code> でないときだけ、エラーを投げます。</p>
<pre><code>if (<mark>input.allowChanges === true</mark> &amp;&amp; <mark>input.lastModifiedBy !== "human"</mark>) {
  throw new RvwError(...)
}</code></pre>
        <p>タグ（<code>allowChanges</code>）が無い agent のポストは、1つ目の式が <code>false</code> なので、ラベルが agent でも拒否されません。ゲートの2つのランプのうち、点くのはラベル読み取り（<code>lastModifiedBy !== "human"</code>）だけです。</p>
        <div class="go"><label class="ghost" for="s1">◀ 前へ</label><label for="s3">次へ ▶</label></div>
      </section>
      <section class="panel p3">
        <h2><span>3</span>allowChanges: true を付けた agent のポストは throw される</h2>
        <p>タグも点き、ラベルも非 human で点くと、2つの式が両方 <code>true</code> になり、<a href="rvw-ref:deny">throw</a> が実行されます。メッセージは「変更許可は人間のUI操作でのみ設定できます。」です。</p>
        <p>Agent が <code>allowChanges: true</code> を付けて呼んでも、コメントは作られません。つまり Agent は、自分で自分に変更許可を付けられません。</p>
        <p class="note">拒否されるのは、この「両方」の組み合わせだけです。片方だけなら通ります。</p>
        <div class="go"><label class="ghost" for="s2">◀ 前へ</label><label for="s4">次へ ▶</label></div>
      </section>
      <section class="panel p4">
        <h2><span>4</span>human のポストは通り、allow_changes = 1 で保存される</h2>
        <p>HTTP の作成ルートは <code>lastModifiedBy: "human"</code> を付けるので、2つ目の式が <code>false</code> になり、throw は実行されません。ゲートは通過します。</p>
        <p>保存時にも同じ条件が <a href="rvw-ref:store">この1行</a>で再計算されます。</p>
<pre><code>allowChanges: <mark>input.allowChanges === true &amp;&amp; input.lastModifiedBy === "human"</mark>,</code></pre>
        <p class="note">保存後の箱に <code>allow_changes = 1</code> の札が付くのは、この再計算の結果です（旗は保存ステーションの中で札に替わります）。</p>
        <div class="go"><label class="ghost" for="s3">◀ 前へ</label><label for="s5">次へ ▶</label></div>
      </section>
      <section class="panel p5">
        <h2><span>5</span>保存後は、読む側が allow_changes を見て振り分ける</h2>
        <p>ここから先は <code>createComment</code> の検査とは別の段階です。Agent は、コメントを取得するときに <a href="rvw-ref:proto">rootPost.allowChanges</a> として保存された値を受け取ります。Agent が値を書き換える道はありません。返信側にも<a href="rvw-ref:reply">同じ形のチェック</a>があります。</p>
        <p><a href="rvw-ref:decide">decisions.md</a> には、<code>allowChanges</code> が「変更を許可する範囲」を表し、Agent のコマンドは設定できないこと、書き込みの前に最新の許可を再読込することが記録されています。<code>allow_changes = 1</code> のポストだけが変更作業の対象になり、<code>0</code> のポストは保存されるだけです。</p>
        <p class="note">絵の振り分けは、decisions.md の記述に基づく概念図です。変更作業を実際に選ぶ処理（watcher 側）は、このウォークスルーでは読んでいません。</p>
        <div class="go"><label class="ghost" for="s4">◀ 前へ</label><span></span></div>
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
