"""Real Chromium smoke test; the REST/static tests also run on headless servers without a browser."""
import json
import hashlib
import os
import shutil
import subprocess
import time
from pathlib import Path
from urllib.request import urlopen

import pytest
from websockets.sync.client import connect


def test_react_reads_backend_and_receives_file_events(lab, tmp_path, png):
    browser = (os.environ.get("STUDIO_TEST_BROWSER") or shutil.which("google-chrome") or shutil.which("chromium")
               or next((str(p) for p in (Path("C:/Program Files/Google/Chrome/Application/chrome.exe"),
                           Path("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe")) if p.is_file()), None))
    if not browser:
        pytest.skip("Chrome/Edge 未安装")
    profile = tmp_path / "profile"
    proc = subprocess.Popen([browser, "--headless=new", "--disable-gpu", "--disable-extensions",
                             "--no-first-run", "--remote-debugging-port=0", "--user-data-dir=" + str(profile),
                             "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        portfile = profile / "DevToolsActivePort"
        for _ in range(100):
            if portfile.is_file() and portfile.stat().st_size:
                break
            time.sleep(.1)
        port = portfile.read_text().splitlines()[0]
        tabs = json.load(urlopen(f"http://127.0.0.1:{port}/json/list", timeout=5))
        page = next(tab for tab in tabs if tab["type"] == "page")
        with connect(page["webSocketDebuggerUrl"]) as ws:
            seq = 0

            def command(method, params):
                nonlocal seq
                seq += 1
                ws.send(json.dumps(dict(id=seq, method=method, params=params)))
                while True:
                    reply = json.loads(ws.recv(timeout=10))
                    if reply.get("id") == seq:
                        assert "error" not in reply
                        return reply["result"]

            command("Page.enable", {})
            command("Page.navigate", {"url":lab.url + "/"})
            for _ in range(100):
                ready = command("Runtime.evaluate", {"expression":"!!document.querySelector('button[title=远端连接设置]')"})
                if ready["result"]["value"]:
                    break
                time.sleep(.1)
            (lab.db.parent / ".pair").write_text(f"{time.time()+60} {hashlib.sha256(b'test-code').hexdigest()}")
            for _ in range(80):
                if command("Runtime.evaluate", {"expression":"!!document.querySelector('input[type=password]') && !document.querySelector('button[type=submit]').disabled"})["result"]["value"]:
                    break
                time.sleep(.1)
            command("Runtime.evaluate", {"expression":"""
                (() => {
                    const input = document.querySelector('input[type=password]');
                    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'test-code');
                    input.dispatchEvent(new Event('input', {bubbles:true}));
                    document.querySelector('button[type=submit]').click();
                })()
            """})
            for _ in range(100):
                if command("Runtime.evaluate", {"expression":"document.body.innerText.includes('进入工作台')"})["result"]["value"]:
                    break
                time.sleep(.1)
            assert command("Runtime.evaluate", {"expression":"document.body.innerText.includes('进入工作台')"})["result"]["value"]
            assert not command("Runtime.evaluate", {"expression":"JSON.stringify(localStorage).includes('test-code') || document.cookie.includes('brige_session')"})["result"]["value"]
            for path in ("/", "/studio/history"):
                command("Page.navigate", {"url":lab.url + path})
                name = "browser-" + ("root" if path == "/" else "nested") + ".png"
                (lab.assets / name).write_bytes(png)
                for _ in range(100):
                    dom = command("Runtime.evaluate", {"expression":"document.body?.innerText", "returnByValue":True})
                    content = dom["result"].get("value", "")
                    if "素材库" in content and name in content and "GPU-Brige" in content:
                        break
                    time.sleep(.1)
                else:
                    pytest.fail("未渲染真实素材: " + content[:500])
            # A file added after the page has loaded must appear without a refresh.
            (lab.assets / "browser-live.png").write_bytes(png)
            for _ in range(50):
                dom = command("Runtime.evaluate", {"expression":"document.body.innerText.includes('browser-live.png')"})
                if dom["result"]["value"]:
                    break
                time.sleep(.1)
            assert dom["result"]["value"]

            def evaluate(expression):
                result = command("Runtime.evaluate", {"expression":expression, "returnByValue":True})
                assert "exceptionDetails" not in result, result
                return result["result"].get("value")

            assert evaluate("document.querySelector('[data-mode]').dataset.mode") == 't2v'
            assert not evaluate("!!document.querySelector('#generation-modes')")
            evaluate("""
                (() => {
                    const box = document.querySelector('textarea');
                    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, 'browser-shot');
                    box.dispatchEvent(new Event('input', {bubbles:true}));
                })()
            """)
            evaluate("[...document.querySelectorAll('[data-prompt-console] button')].find(b=>b.textContent.trim()==='立即生成').click()")
            for _ in range(100):
                ready = evaluate("[...document.querySelectorAll('article')].some(a=>a.innerText.includes('browser-shot') && a.querySelector('a[download]'))")
                if ready:
                    break
                time.sleep(.1)
            assert ready, evaluate("document.body.innerText")
            evaluate("[...document.querySelectorAll('article')].find(a=>a.innerText.includes('browser-shot')).querySelector('button[title^=抽取本视频]').click()")
            for _ in range(50):
                if evaluate("document.body.innerText.includes('frame_job_')"):
                    break
                time.sleep(.1)
            assert evaluate("document.body.innerText.includes('frame_job_')")
            assert evaluate("document.body.innerText.includes('耗时')")
            assert evaluate("document.querySelector('[data-mode]').dataset.mode") == 'i2v'
            assert not evaluate("document.querySelector('[data-mode]').textContent.includes('图生视频')")
            assert not evaluate("[...document.querySelectorAll('button')].some(b => b.textContent.trim()==='一键重试')")
            failed = lab.api.post("/api/jobs", json=dict(mode="t2v", prompt="fail", count=1,
                                  quality="480p", duration_sec=3, aspect_ratio="16:9")).raise_for_status().json()
            retry = "[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='一键重试')"
            for _ in range(80):
                if evaluate("!!" + retry):
                    break
                time.sleep(.1)
            draft = evaluate("document.querySelector('textarea').value")
            before = lab.api.get("/api/jobs").json()["total"]
            evaluate("(() => { const b = " + retry + "; b.click(); b.click(); })()")
            for _ in range(80):
                if evaluate("document.body.innerText.includes('已重新提交')"):
                    break
                time.sleep(.1)
            data = lab.api.get("/api/jobs").json()
            assert data["total"] == before + 1 and data["jobs"][0]["seed"] == failed["seed"]
            assert evaluate("document.querySelector('textarea').value") == draft
            assert evaluate("document.querySelector('[data-mode]').dataset.mode") == 'i2v'
            evaluate("document.querySelector('button[title=移除素材]').click()")
            assert evaluate("document.querySelector('[data-mode]').dataset.mode") == 't2v'
    finally:
        proc.terminate()
        proc.wait(timeout=15)
