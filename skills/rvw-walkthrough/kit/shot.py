#!/usr/bin/env python3
"""
各ステップの静止を PNG に撮る自己確認用（Chrome/Chromium だけ使う。pip/npm 依存なし）。
  usage: python3 -B shot.py story.html OUTDIR [--chrome google-chrome] [--width 1100] [--height 900] [--at 1.0]
  -> OUTDIR/step<n>.png（ページ全体）。ステップ数は radio(input.pick:not(.pa)) から読む。
秒数 T は animationName が ^k<n>($|[^0-9]) のアニメの endTime（delay を含む）の最大。
撮る時刻はちょうど T*--at。style を flush してから、ページ上で動いているアニメを全部
（k<n> だけでなく字幕の subin やパネルの rise も）pause してその時刻へ seek する。待ち時間でずれない。
ページ側の script は止める（viewer と同じく CSS アニメだけが動く）。
radio は input.pick[type=radio][name=step]:not(.pa) だけで、id がちょうど s1..sN で重複が無いときだけ撮る。
PNG は一時ディレクトリに書き、全部成功してから出力先の既存 stepN.png を消して移す。
POSIX と bash が必要。Windows には対応しない。Chrome のパスは起動前に絶対パスへ解決する。
`google-chrome --headless --screenshot` は環境によって終わらないので、DevTools をパイプで直接叩く（ポートは開かない）。
"""
import argparse, base64, json, math, os, re, select, shutil, subprocess, sys, tempfile, time
from pathlib import Path

STEP_SELECTOR = 'input.pick[type=radio][name=step]:not(.pa)'

def fraction(value):
    try:
        number = float(value)
    except ValueError as error:
        raise argparse.ArgumentTypeError('--at must be a finite number in [0, 1]') from error
    if not math.isfinite(number) or number < 0 or number > 1:
        raise argparse.ArgumentTypeError('--at must be a finite number in [0, 1]')
    return number

def executable(path):
    return bool(path) and os.path.isfile(path) and os.access(path, os.X_OK)

def resolve_chrome(explicit):
    """Return an absolute executable path. Relative paths and PATH names are resolved before launch."""
    if explicit:
        if executable(explicit):
            return os.path.abspath(explicit)
        found = shutil.which(explicit)
        if executable(found):
            return os.path.abspath(found)
        raise RuntimeError(f'Chrome executable not found: {explicit}')
    env = os.environ.get('CHROME')
    if env:
        return resolve_chrome(env)
    for name in ('google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome'):
        found = shutil.which(name)
        if executable(found):
            return os.path.abspath(found)
    home = os.path.expanduser('~')
    for path in (
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
        '/Applications/Chromium.app/Contents/MacOS/Chromium',
        os.path.join(home, 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
        os.path.join(home, 'Applications/Chromium.app/Contents/MacOS/Chromium'),
    ):
        if executable(path):
            return os.path.abspath(path)
    raise RuntimeError('Chrome executable not found (looked for google-chrome, chromium, and the macOS app paths)')

def main():
    if os.name == 'nt' or sys.platform.startswith('win'):
        print('shot.py requires POSIX and bash. Windows is not supported.', file=sys.stderr)
        return 1
    ap = argparse.ArgumentParser()
    ap.add_argument('html'); ap.add_argument('out')
    ap.add_argument('--chrome', default=None)
    ap.add_argument('--width', type=int, default=1100); ap.add_argument('--height', type=int, default=900)
    ap.add_argument('--at', type=fraction, default=1.0, help='撮る時刻（各ステップの秒数に対する比。1.0 = 最終静止）')
    a = ap.parse_args()

    req_r = req_w = res_r = res_w = None
    prof = None
    shots = None
    chrome = None
    err_fh = None
    try:
        html = Path(a.html)
        if not html.is_file():
            raise RuntimeError(f'shot.py: not a regular file: {html}')
        if not shutil.which('bash'):
            raise RuntimeError('shot.py requires bash')
        chrome_bin = resolve_chrome(a.chrome)
        if not os.path.isabs(chrome_bin):
            raise RuntimeError(f'shot.py: Chrome path is not absolute: {chrome_bin}')
        out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
        url = html.resolve().as_uri()
        prof = tempfile.mkdtemp(prefix='rvw-shot-')
        err_path = os.path.join(prof, 'chrome-stderr.txt')
        err_fh = open(err_path, 'w', encoding='utf-8')
        req_r, req_w = os.pipe(); res_r, res_w = os.pipe()
        chrome = subprocess.Popen(
            ['bash', '-c', f'exec 3<&{req_r} 4>&{res_w}; exec "$@"', 'chrome', chrome_bin, '--headless=new', '--no-sandbox',
             '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--remote-debugging-pipe', f'--user-data-dir={prof}', 'about:blank'],
            pass_fds=(req_r, res_w), stdout=subprocess.DEVNULL, stderr=err_fh)
        os.close(req_r); req_r = None
        os.close(res_w); res_w = None
        buf, seq = b'', 0

        def chrome_stderr():
            err_fh.flush()
            try:
                with open(err_path, encoding='utf-8', errors='replace') as handle:
                    text = handle.read()
            except OSError:
                return ''
            text = text.strip()
            return text[-4000:] if len(text) > 4000 else text

        def fail(message):
            err = chrome_stderr()
            if err:
                message = f'{message}\nChrome stderr:\n{err}'
            raise RuntimeError(message)

        def cdp(method, params=None, session=None, timeout=20):
            nonlocal buf, seq
            seq += 1
            msg = {'id': seq, 'method': method, 'params': params or {}}
            if session: msg['sessionId'] = session
            os.write(req_w, json.dumps(msg).encode() + b'\0')
            end = time.time() + timeout
            while True:
                while b'\0' not in buf:
                    if chrome.poll() is not None:
                        fail(f'Chrome exited while waiting for {method}')
                    if not select.select([res_r], [], [], max(0, end - time.time()))[0]:
                        fail(f'timed out waiting for {method}')
                    chunk = os.read(res_r, 1 << 16)
                    if not chunk:
                        fail(f'Chrome closed the DevTools pipe during {method}')
                    buf += chunk
                line, buf = buf.split(b'\0', 1)
                reply = json.loads(line)
                if reply.get('id') == seq:
                    if 'error' in reply:
                        fail(f"{method}: {reply['error']}")
                    return reply['result']

        def js(expr, session):
            # exceptionDetails is a sibling of result on the Runtime.evaluate payload, not a field of result.
            payload = cdp('Runtime.evaluate', {'expression': expr, 'returnByValue': True, 'awaitPromise': True}, session)
            details = payload.get('exceptionDetails')
            if details:
                exception = details.get('exception') or {}
                description = exception.get('description') or details.get('text') or str(details)
                fail(f'JavaScript failed: {description}')
            result = payload.get('result') or {}
            if 'value' not in result:
                fail(f'JavaScript returned no value: {result}')
            return result['value']

        def navigate(session):
            nav = cdp('Page.navigate', {'url': url}, session)
            if nav.get('errorText'):
                fail(f"Page.navigate failed: {nav['errorText']}")
            for _ in range(100):
                if js('document.readyState', session) == 'complete' and js('location.href', session) == url:
                    return
                time.sleep(.1)
            fail('timed out waiting for document.readyState to become complete')

        session = cdp('Target.attachToTarget', {'targetId': cdp('Target.createTarget', {'url': 'about:blank'})['targetId'], 'flatten': True})['sessionId']
        cdp('Page.enable', session=session)
        cdp('Runtime.enable', session=session)
        cdp('Emulation.setScriptExecutionDisabled', {'value': True}, session)
        cdp('Emulation.setDeviceMetricsOverride', {'width': a.width, 'height': a.height, 'deviceScaleFactor': 1, 'mobile': False}, session)
        def step_ids(session):
            return js("(() => [...document.querySelectorAll(%s)].map(el => el.id))()" % json.dumps(STEP_SELECTOR), session)

        def require_steps(ids):
            if not isinstance(ids, list) or isinstance(ids, str) or any(not isinstance(item, str) for item in ids) or len(ids) < 1:
                fail(f'no step radios found ({STEP_SELECTOR} count was {ids!r})')
            if len(set(ids)) != len(ids):
                fail(f'step radio ids are not unique: {ids}')
            expected = {f's{n}' for n in range(1, len(ids) + 1)}
            if set(ids) != expected:
                missing = sorted(expected - set(ids), key=lambda item: int(item[1:]))
                extra = sorted(set(ids) - expected)
                fail(f'step radio ids must be exactly s1..s{len(ids)}; missing {missing}; extra {extra}')
            return len(ids)

        def select_js(n):
            return (
                "(() => { const radios = [...document.querySelectorAll(%s)]; const id = %s;"
                " const matches = radios.filter(el => el.id === id); if (matches.length !== 1) return false;"
                " const i = matches[0]; i.checked = true; i.dispatchEvent(new Event('change', {bubbles: true}));"
                " return i.checked === true; })()"
            ) % (json.dumps(STEP_SELECTOR), json.dumps(f's{n}'))

        def seek_js(n):
            # Flush before reading animations so the just-checked step's tracks exist, then seek every
            # active animation (kN, subin captions, rise panels) to the same T*at and flush again.
            return """(() => {
              document.documentElement.getBoundingClientRect();
              const re = new RegExp('^k' + %d + '($|[^0-9])');
              const anims = document.getAnimations();
              let end = 0;
              for (const a of anims) {
                const name = a.animationName || '';
                if (!re.test(name)) continue;
                if (!a.effect || !a.effect.getComputedTiming) throw new Error('animation has no effect: ' + name);
                const t = a.effect.getComputedTiming();
                if (!Number.isFinite(t.endTime)) throw new Error('animation endTime is not finite: ' + name);
                end = Math.max(end, t.endTime);
              }
              const shot = end * %s;
              for (const a of anims) { a.pause(); a.currentTime = shot; }
              document.documentElement.getBoundingClientRect();
              for (const a of anims) {
                const target = a.effect && a.effect.target;
                if (target && target.nodeType === 1) getComputedStyle(target).transform;
              }
              return {seconds: end / 1000, shot: shot / 1000};
            })()""" % (n, json.dumps(a.at))

        navigate(session)
        n_steps = require_steps(step_ids(session))
        for n in range(1, n_steps + 1):
            if js(select_js(n), session) is not True:
                fail(f'step {n} radio #s{n} is not selectable')
        shots = tempfile.mkdtemp(prefix='rvw-shot-png-')
        pending = []
        for n in range(1, n_steps + 1):
            navigate(session)
            if js(select_js(n), session) is not True:
                fail(f'step {n} radio #s{n} is not selectable')
            timing = js(seek_js(n), session)
            if not isinstance(timing, dict) or not isinstance(timing.get('seconds'), (int, float)) or isinstance(timing.get('seconds'), bool) or not isinstance(timing.get('shot'), (int, float)) or isinstance(timing.get('shot'), bool):
                fail(f'step {n} timing was {timing!r}')
            seconds, shot_at = float(timing['seconds']), float(timing['shot'])
            if not math.isclose(shot_at, seconds * a.at, rel_tol=0, abs_tol=1e-6):
                fail(f'step {n} shot time {shot_at} is not T*at ({seconds}*{a.at})')
            height = js('Math.ceil(document.documentElement.scrollHeight)', session)
            if not isinstance(height, (int, float)) or isinstance(height, bool) or height < 1:
                fail(f'step {n} scrollHeight was {height!r}')
            png = cdp('Page.captureScreenshot', {'format': 'png', 'captureBeyondViewport': True,
                                                 'clip': {'x': 0, 'y': 0, 'width': a.width, 'height': height, 'scale': 1}}, session).get('data')
            if not png:
                fail(f'step {n} screenshot was empty')
            path = Path(shots) / f'step{n}.png'
            path.write_bytes(base64.b64decode(png))
            pending.append((path, seconds, shot_at))
        for old in out.iterdir():
            if re.fullmatch(r'step\d+\.png', old.name):
                old.unlink()
        for path, seconds, shot_at in pending:
            dest = out / path.name
            shutil.move(path, dest)
            print(f'{dest}  ({seconds:.1f}s, shot at {shot_at:.1f}s)')
        return 0
    except Exception as error:
        print(error, file=sys.stderr)
        return 1
    finally:
        if chrome is not None:
            if chrome.poll() is None:
                chrome.terminate()
                try:
                    chrome.wait(5)
                except subprocess.TimeoutExpired:
                    chrome.kill()
                    try:
                        chrome.wait(5)
                    except subprocess.TimeoutExpired:
                        pass
        for fd in (req_r, req_w, res_r, res_w):
            if fd is not None:
                try:
                    os.close(fd)
                except OSError:
                    pass
        if err_fh is not None:
            err_fh.close()
        if prof is not None:
            shutil.rmtree(prof, ignore_errors=True)
        if shots is not None:
            shutil.rmtree(shots, ignore_errors=True)

if __name__ == '__main__':
    sys.exit(main())
