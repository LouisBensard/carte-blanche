"""Record the README demo GIF (docs/demo.gif) by playing the game in headless Chrome.

Needs Google Chrome and Pillow. Uses the Chrome DevTools Protocol over a small
standard-library WebSocket client, so there is nothing else to install.

    python3 tools/record_demo.py

The run is deterministic: Math.random is seeded, and the saved progress starts from
a fixed sample (some countries already coloured in) so the home globe isn't blank.
"""

from __future__ import annotations

import base64
import functools
import http.server
import io
import json
import logging
import os
import shutil
import socket
import struct
import subprocess
import tempfile
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path

from PIL import Image, ImageDraw

logger = logging.getLogger(__name__)

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "demo.gif"
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
WIDTH, HEIGHT = 390, 844
FPS = 10
# Playback runs this much faster than real time, so the demo doesn't drag.
PLAYBACK_SPEED = 1.4
GIF_COLORS = 128
# Finger marker drawn on frames after a tap, so viewers can see where it landed.
TOUCH_RADIUS = 16
TOUCH_FRAMES = 4
# Small but important colours (right / wrong / target, continent inks) get their own palette slots;
# otherwise the big beige areas use up the palette and they turn brown. Values from css/style.css.
KEY_COLOURS = [
    "#23935f", "#d2463c", "#f29d1a", "#4a7fd6", "#e07a3f", "#d8a72b", "#cf5576", "#3f9e6e", "#8a64cf",
    "#1d2733", "#ffffff",
]

# Countries shown as already learned on the home globe at the start of the demo.
SAMPLE_LEARNED = [
    "FRA", "ESP", "PRT", "ITA", "DEU", "GBR", "IRL", "BEL", "NLD", "CHE", "AUT", "POL", "SWE", "NOR", "FIN", "DNK", "GRC",
    "USA", "CAN", "MEX", "BRA", "ARG", "CHL", "PER", "COL", "MAR", "EGY", "ZAF", "KEN", "NGA", "IND", "CHN", "JPN", "AUS",
]

# Seeded Math.random (mulberry32) so the rounds pick the same places every run.
SEED_SCRIPT = """
(() => {
  let a = 20261128;
  Math.random = () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
})();
"""

# Finds a point inside a feature that a tap would actually hit, scanning its bounding box from the centre out.
FIND_POINT_JS = """
((id) => {
  const el = document.querySelector(`#game-map path[data-id="${id}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const offsets = [];
  for (let i = -8; i <= 8; i++) for (let j = -8; j <= 8; j++) offsets.push([i / 18, j / 18]);
  offsets.sort((p, q) => Math.hypot(...p) - Math.hypot(...q));
  for (const [dx, dy] of offsets) {
    const x = r.x + r.width * (0.5 + dx);
    const y = r.y + r.height * (0.5 + dy);
    const hit = document.elementFromPoint(x, y)?.closest?.('[data-id]');
    if (hit && hit.getAttribute('data-id') === id) return [x, y];
  }
  return null;
})
"""


class CDP:
    """Just enough of a WebSocket client to talk to Chrome's DevTools endpoint."""

    def __init__(self, ws_url: str) -> None:
        u = urllib.parse.urlparse(ws_url)
        self.sock = socket.create_connection((u.hostname, u.port), timeout=30)
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall(
            (
                f"GET {u.path} HTTP/1.1\r\nHost: {u.hostname}:{u.port}\r\nUpgrade: websocket\r\n"
                f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n"
            ).encode()
        )
        head = b""
        while b"\r\n\r\n" not in head:
            chunk = self.sock.recv(1)
            if not chunk:
                raise ConnectionError("DevTools closed the connection during the handshake")
            head += chunk
        status = head.split(b"\r\n", 1)[0]
        if b" 101 " not in status:
            raise ConnectionError(f"WebSocket handshake failed: {status!r}")
        self.next_id = 0

    def _send(self, text: str) -> None:
        data = text.encode()
        header = bytearray([0x81])
        n = len(data)
        if n < 126:
            header.append(0x80 | n)
        elif n < 65536:
            header.append(0x80 | 126)
            header += struct.pack(">H", n)
        else:
            header.append(0x80 | 127)
            header += struct.pack(">Q", n)
        mask = os.urandom(4)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
        self.sock.sendall(bytes(header) + mask + masked)

    def _recv_exact(self, n: int) -> bytes:
        buf = bytearray()
        while len(buf) < n:
            chunk = self.sock.recv(n - len(buf))
            if not chunk:
                raise ConnectionError("DevTools connection closed")
            buf += chunk
        return bytes(buf)

    def _recv(self) -> str:
        message = b""
        while True:
            b1, b2 = self._recv_exact(2)
            n = b2 & 0x7F
            if n == 126:
                n = struct.unpack(">H", self._recv_exact(2))[0]
            elif n == 127:
                n = struct.unpack(">Q", self._recv_exact(8))[0]
            payload = self._recv_exact(n)
            if b1 & 0x0F == 0x8:
                raise ConnectionError("DevTools closed the WebSocket")
            message += payload
            if b1 & 0x80:
                return message.decode()

    def call(self, method: str, **params: object) -> dict:
        self.next_id += 1
        call_id = self.next_id
        self._send(json.dumps({"id": call_id, "method": method, "params": params}))
        while True:
            msg = json.loads(self._recv())
            if msg.get("id") != call_id:
                continue  # an event we didn't subscribe to on purpose
            if "error" in msg:
                raise RuntimeError(f"{method} failed: {msg['error']}")
            return msg.get("result", {})

    def eval(self, expression: str) -> object:
        result = self.call("Runtime.evaluate", expression=expression, returnByValue=True, awaitPromise=True)
        if "exceptionDetails" in result:
            raise RuntimeError(f"Page error: {result['exceptionDetails'].get('text')} in {expression[:80]}")
        return result["result"].get("value")


class Recorder:
    def __init__(self, cdp: CDP) -> None:
        self.cdp = cdp
        self.frames: list[Image.Image] = []
        self.durations: list[int] = []
        self.last = time.monotonic()
        self.touch: tuple[float, float] | None = None
        self.touch_frames = 0

    def grab(self) -> None:
        data = self.cdp.call("Page.captureScreenshot", format="png")["data"]
        now = time.monotonic()
        if self.frames:
            self.durations[-1] = max(20, round((now - self.last) * 1000))
        frame = Image.open(io.BytesIO(base64.b64decode(data))).convert("RGB")
        if self.touch and self.touch_frames > 0:
            frame = self.draw_touch(frame, *self.touch)
            self.touch_frames -= 1
        self.frames.append(frame)
        self.durations.append(100)
        self.last = now

    @staticmethod
    def draw_touch(frame: Image.Image, x: float, y: float) -> Image.Image:
        layer = Image.new("RGBA", frame.size, (0, 0, 0, 0))
        r = TOUCH_RADIUS
        ImageDraw.Draw(layer).ellipse((x - r, y - r, x + r, y + r), fill=(29, 39, 51, 70), outline=(255, 255, 255, 220), width=2)
        return Image.alpha_composite(frame.convert("RGBA"), layer).convert("RGB")

    def hold(self, seconds: float) -> None:
        """Capture frames for a while, as close to FPS as screenshots allow."""
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            started = time.monotonic()
            self.grab()
            time.sleep(max(0.0, 1 / FPS - (time.monotonic() - started)))

    def hold_until(self, condition_js: str, max_seconds: float = 4.0) -> None:
        """Keep capturing until a page condition is true (or give up after max_seconds)."""
        end = time.monotonic() + max_seconds
        while time.monotonic() < end and not self.cdp.eval(condition_js):
            self.hold(0.1)

    def mouse(self, kind: str, x: float, y: float, pressed: bool) -> None:
        self.cdp.call(
            "Input.dispatchMouseEvent",
            type=kind, x=x, y=y, button="left", buttons=1 if pressed else 0, clickCount=1,
        )

    def tap(self, x: float, y: float) -> None:
        self.mouse("mousePressed", x, y, True)
        self.mouse("mouseReleased", x, y, False)
        self.touch = (x, y)
        self.touch_frames = TOUCH_FRAMES

    def drag(self, start: tuple[float, float], end: tuple[float, float], seconds: float) -> None:
        self.mouse("mousePressed", *start, True)
        steps = max(2, round(seconds * FPS))
        for i in range(1, steps + 1):
            t = i / steps
            point = (start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t)
            self.mouse("mouseMoved", *point, True)
            self.touch = point
            self.touch_frames = 1
            self.grab()
        self.mouse("mouseReleased", *end, False)

    def save(self, path: Path) -> None:
        path.parent.mkdir(exist_ok=True)
        # One shared palette, built from frames across the whole run, keeps colours steady and the file small.
        samples = self.frames[:: max(1, len(self.frames) // 12)]
        w, h = samples[0].size
        montage = Image.new("RGB", (w * len(samples), h))
        for i, f in enumerate(samples):
            montage.paste(f, (i * w, 0))
        base = montage.quantize(colors=GIF_COLORS - len(KEY_COLOURS), method=Image.Quantize.MEDIANCUT)
        colours = base.getpalette()[: (GIF_COLORS - len(KEY_COLOURS)) * 3]
        for hex_colour in KEY_COLOURS:
            colours += [int(hex_colour[i : i + 2], 16) for i in (1, 3, 5)]
        palette = Image.new("P", (1, 1))
        palette.putpalette(colours)
        frames = [f.quantize(palette=palette, dither=Image.Dither.NONE) for f in self.frames]
        durations = [max(20, round(d / PLAYBACK_SPEED)) for d in self.durations]
        durations[-1] = 1500
        frames[0].save(path, save_all=True, append_images=frames[1:], duration=durations, loop=0, optimize=True)
        logger.info(f"Wrote {path.relative_to(ROOT)}: {len(frames)} frames, {sum(durations) / 1000:.1f} s, {path.stat().st_size / 1e6:.1f} MB")


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def serve_repo() -> tuple[http.server.ThreadingHTTPServer, int]:
    port = free_port()
    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, format: str, *args: object) -> None:
            pass

    handler = functools.partial(QuietHandler, directory=str(ROOT))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, port


def wait_for_page(debug_port: int) -> str:
    for _ in range(100):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{debug_port}/json/list", timeout=1) as res:
                pages = [t for t in json.load(res) if t["type"] == "page"]
            if pages:
                return pages[0]["webSocketDebuggerUrl"]
        except OSError:
            pass
        time.sleep(0.1)
    raise TimeoutError("Chrome's DevTools endpoint never came up")


def play(cdp: CDP, rec: Recorder, names_to_ids: dict[str, str], street_countries: dict[str, str]) -> None:
    def click(selector_js: str) -> None:
        cdp.eval(f"{selector_js}.click()")

    def card(title: str) -> str:
        return f"[...document.querySelectorAll('.card')].find(c => c.textContent.includes({json.dumps(title)}))"

    def prompt() -> str:
        return str(cdp.eval("document.querySelector('#prompt').textContent"))

    def until_prompt_lands() -> None:
        # The next place is shown big in the middle first; taps only count once it reaches the top bar.
        rec.hold_until("!document.querySelector('.prompt-card').dataset.intro")
        rec.hold(0.2)

    def tap_on(element_js: str) -> None:
        """Tap the middle of an element, so the finger marker shows where."""
        x, y = cdp.eval(f"(() => {{ const r = ({element_js}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }})()")
        rec.tap(x, y)

    def open_section(title: str) -> None:
        # Home sections start closed: scroll one into view and tap its title.
        section = f"[...document.querySelectorAll('details.section')].find(d => d.querySelector('h2').textContent === {json.dumps(title)})"
        cdp.eval(f"(() => {{ ({section}).scrollIntoView({{ block: 'start' }}); window.scrollBy(0, -16); }})()")
        rec.hold(0.4)
        tap_on(f"({section}).querySelector('summary')")
        rec.hold(0.7)

    def point_in(feature_id: str) -> list[float]:
        point = cdp.eval(f"({FIND_POINT_JS})({json.dumps(feature_id)})")
        if not point:
            raise RuntimeError(f"Could not find a tappable point for {feature_id}")
        return point

    rec.hold(1.4)  # home: the globe spins, some countries already coloured in

    # Countries: a Europe round.
    open_section("Le Monde")
    tap_on(card("Europe"))
    rec.hold(0.4)
    click("document.querySelector('#mode-quick')")
    until_prompt_lands()

    # First place: answer right.
    rec.tap(*point_in(names_to_ids[prompt()]))
    rec.hold(0.7)
    until_prompt_lands()

    # Second place: spin the globe a little, then answer right.
    rec.drag((200, 560), (290, 500), 0.5)
    rec.hold(0.3)
    rec.tap(*point_in(names_to_ids[prompt()]))
    rec.hold(0.7)
    until_prompt_lands()

    # Third place: a wrong answer, so the right one flashes.
    target = names_to_ids[prompt()]
    wrong = "ESP" if target != "ESP" else "FRA"
    rec.tap(*point_in(wrong))
    rec.hold(1.5)

    # Street photos: a real Mapillary photo; open it big, then tap its country.
    click("document.querySelector('#quit')")
    rec.hold(0.5)
    open_section("Où suis-je ?")
    tap_on(card("Street photos"))
    rec.hold(0.4)
    click("document.querySelector('#mode-quick')")
    rec.hold_until("!document.querySelector('.prompt-card').dataset.loading && document.querySelector('#street-img').naturalWidth > 0", 15)
    rec.hold(1.0)
    tap_on("document.querySelector('#street-img')")
    rec.hold(1.2)
    tap_on("document.querySelector('#street-img')")
    rec.hold(0.4)
    photo_id = str(cdp.eval("new URL(document.querySelector('#street-credit a').href).searchParams.get('pKey')"))
    country = street_countries.get(photo_id)
    point = cdp.eval(f"({FIND_POINT_JS})({json.dumps(country)})") if country else None
    rec.tap(*(point or (WIDTH * 0.5, HEIGHT * 0.62)))  # its country if it faces us, else a guess
    rec.hold(2.2)

def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    if not Path(CHROME).exists():
        raise SystemExit(f"Google Chrome not found at {CHROME}")
    world = json.loads((ROOT / "data" / "world.json").read_text())
    names_to_ids = {f["name"]: f["id"] for f in world["features"]}
    bank = json.loads((ROOT / "data" / "street-photos.json").read_text())
    street_countries = {photo_id: bank["places"][place][1] for photo_id, _, _, place in bank["photos"]}
    progress = {"items": {f"country:{cid}": {"level": 2, "seen": 2, "right": 2} for cid in SAMPLE_LEARNED}, "best": {}, "plays": {}}

    server, port = serve_repo()
    profile = tempfile.mkdtemp(prefix="carte-blanche-chrome-")
    debug_port = free_port()
    chrome = subprocess.Popen(
        [
            CHROME, "--headless=new", f"--remote-debugging-port={debug_port}", f"--user-data-dir={profile}",
            "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", f"--window-size={WIDTH},{HEIGHT}", "about:blank",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        cdp = CDP(wait_for_page(debug_port))
        cdp.call("Page.enable")
        cdp.call("Emulation.setDeviceMetricsOverride", width=WIDTH, height=HEIGHT, deviceScaleFactor=1, mobile=True)
        # A phone has a coarse pointer, which hides the +/- zoom buttons (pinch does that job).
        cdp.call("Emulation.setTouchEmulationEnabled", enabled=True, maxTouchPoints=5)
        cdp.call("Emulation.setEmulatedMedia", features=[{"name": "prefers-color-scheme", "value": "light"}])
        storage = json.dumps(json.dumps(progress))
        cdp.call("Page.addScriptToEvaluateOnNewDocument", source=SEED_SCRIPT + f"localStorage.setItem('carte-blanche:v1', {storage});")
        cdp.call("Page.navigate", url=f"http://127.0.0.1:{port}/")
        for _ in range(100):
            if cdp.eval("document.querySelectorAll('.card').length") >= 17:  # 16 + street photos, once its bank has loaded
                break
            time.sleep(0.1)
        else:
            raise TimeoutError("The app never finished loading")
        time.sleep(0.5)

        rec = Recorder(cdp)
        play(cdp, rec, names_to_ids, street_countries)
        rec.save(OUT)
    finally:
        chrome.terminate()
        chrome.wait(timeout=10)
        server.shutdown()
        shutil.rmtree(profile, ignore_errors=True)


if __name__ == "__main__":
    main()
