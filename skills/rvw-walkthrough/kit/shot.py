#!/usr/bin/env python3
"""
各ステップの最終静止を PNG に撮る自己確認用（Chrome/Chromium だけ使う。pip/npm 依存なし）。
  usage: python3 -B shot.py story.html OUTDIR [--chrome google-chrome] [--width 1100] [--height 900] [--at 1.0]
  -> OUTDIR/step<n>.png（ページ全体）。ステップ数は radio(input.pick:not(.pa)) から、秒数は k<n>* のアニメから読む。
`google-chrome --headless --screenshot` は環境によって終わらないので、DevTools をパイプで直接叩く（ポートは開かない）。
"""
import argparse, base64, json, os, select, shutil, subprocess, sys, tempfile, time
from pathlib import Path

ap = argparse.ArgumentParser()
ap.add_argument('html'); ap.add_argument('out')
ap.add_argument('--chrome', default=os.environ.get('CHROME') or next((c for c in ('google-chrome', 'chromium', 'chromium-browser') if shutil.which(c)), 'google-chrome'))
ap.add_argument('--width', type=int, default=1100); ap.add_argument('--height', type=int, default=900)
ap.add_argument('--at', type=float, default=1.0, help='撮る時刻（各ステップの秒数に対する比。1.0 = 最終静止）')
a = ap.parse_args()
out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
url = Path(a.html).resolve().as_uri()

req_r, req_w = os.pipe(); res_r, res_w = os.pipe()
prof = tempfile.mkdtemp(prefix='rvw-shot-')
chrome = subprocess.Popen(['bash', '-c', f'exec 3<&{req_r} 4>&{res_w}; exec "$@"', 'chrome', a.chrome, '--headless=new', '--no-sandbox',
                           '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--remote-debugging-pipe', f'--user-data-dir={prof}', 'about:blank'],
                          pass_fds=(req_r, res_w), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
os.close(req_r); os.close(res_w)
buf, seq = b'', 0

def cdp(method, params=None, session=None, timeout=20):
    global buf, seq
    seq += 1
    msg = {'id': seq, 'method': method, 'params': params or {}}
    if session: msg['sessionId'] = session
    os.write(req_w, json.dumps(msg).encode() + b'\0')
    end = time.time() + timeout
    while True:
        while b'\0' not in buf:
            if not select.select([res_r], [], [], max(0, end - time.time()))[0]: raise TimeoutError(method)
            chunk = os.read(res_r, 1 << 16)
            if not chunk: raise EOFError(method)
            buf += chunk
        line, buf = buf.split(b'\0', 1)
        r = json.loads(line)
        if r.get('id') == seq:
            if 'error' in r: raise RuntimeError(f"{method}: {r['error']}")
            return r['result']

def js(expr, s):
    return cdp('Runtime.evaluate', {'expression': expr, 'returnByValue': True, 'awaitPromise': True}, s)['result'].get('value')

try:
    s = cdp('Target.attachToTarget', {'targetId': cdp('Target.createTarget', {'url': 'about:blank'})['targetId'], 'flatten': True})['sessionId']
    cdp('Emulation.setDeviceMetricsOverride', {'width': a.width, 'height': a.height, 'deviceScaleFactor': 1, 'mobile': False}, s)
    n_steps = None; n = 1
    while n_steps is None or n <= n_steps:
        cdp('Page.navigate', {'url': url}, s)
        for _ in range(100):
            if js('document.readyState', s) == 'complete' and js('location.href', s) == url: break
            time.sleep(.1)
        n_steps = n_steps or js("document.querySelectorAll('input.pick[name=step]:not(.pa)').length", s) or 1
        js(f"(() => {{ const i = document.getElementById('s{n}'); if (i) {{ i.checked = true; i.dispatchEvent(new Event('change', {{bubbles: true}})); }} }})()", s)
        time.sleep(.2)
        T = js(f"Math.max(0, ...document.getAnimations().filter(x => (x.animationName || '').startsWith('k{n}')).map(x => x.effect.getComputedTiming().duration).filter(Number.isFinite)) / 1000", s) or 3
        time.sleep(T * a.at + .3)
        h = js('Math.ceil(document.documentElement.scrollHeight)', s)
        png = cdp('Page.captureScreenshot', {'format': 'png', 'captureBeyondViewport': True,
                                             'clip': {'x': 0, 'y': 0, 'width': a.width, 'height': h, 'scale': 1}}, s)['data']
        p = out / f'step{n}.png'; p.write_bytes(base64.b64decode(png))
        print(f'{p}  ({T:.1f}s, shot at {T * a.at:.1f}s)')
        n += 1
finally:
    chrome.terminate()
    try: chrome.wait(5)
    except subprocess.TimeoutExpired: chrome.kill()
    shutil.rmtree(prof, ignore_errors=True)
