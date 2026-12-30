import { useEffect, useRef, useState } from "react";
import { API_BASE, CREDENTIALS } from "../api.js";
import { fixed, fs, ui } from "../theme.js";
import { frameCounter, useMeasuredVideo } from "./liveInfo.js";

// The camera played by the service Mainsail has it set to:
//   mjpegstreamer, uv4l-mjpeg, ipstream   the MJPEG stream itself, in an <img>
//   webrtc-go2rtc                         WebRTC, set up over go2rtc's websocket
//   webrtc-camerastreamer                 WebRTC, set up with camera-streamer's POSTs, sent through Farmhand's API
//                                         (signal_url): a printer's web server may refuse them from this page
//   iframe                                the stream address in a frame
//   anything else (the adaptive MJPEG one, HLS, ...)  its snapshots, at the frame rate set in Mainsail
// and a camera Farmhand plays itself (a Buddy3D's, "farmhand-go2rtc"): video sent over go2rtc's websocket.
// onMeasure({ width, height, fps }) is told what the picture really is, as far as this browser can see it: a video's
// decoded size and frames shown per second, snapshots' size and how many arrive per second, an MJPEG stream's size
// (its frames can't be counted from an <img>).
export function CameraPicture({ cam, label, style, onState, onMeasure = () => {} }) {
  const s = cam.service;
  if (s === "farmhand-go2rtc" && cam.streamUrl) return <StreamedVideo cam={cam} style={style} onState={onState} onMeasure={onMeasure} />;
  if (s === "webrtc-go2rtc" && cam.streamUrl) return <WebrtcVideo cam={cam} connect={go2rtc} style={style} onState={onState} onMeasure={onMeasure} />;
  if (s === "webrtc-camerastreamer" && cam.streamUrl) return <WebrtcVideo cam={cam} connect={cameraStreamer} style={style} onState={onState} onMeasure={onMeasure} />;
  if (s === "iframe" && cam.streamUrl) return <iframe src={cam.streamUrl} title={label} style={{ ...style, pointerEvents: "none" }} onLoad={() => onState("showing")} />;
  if (cam.mjpeg) return <img src={cam.streamUrl} alt={label} draggable={false} style={style} onLoad={(e) => (onState("showing"), onMeasure({ width: e.currentTarget.naturalWidth || null, height: e.currentTarget.naturalHeight, fps: null }))} onError={() => onState("failed")} />;
  return <Snapshots cam={cam} label={label} style={style} onState={onState} onMeasure={onMeasure} />;
}

// The next snapshot is fetched once the last one has loaded, no faster than the camera's frame rate, and only while the
// page is in view. It replaces the last picture only once loaded, so the picture never blanks in between.
function Snapshots({ cam, label, style, onState, onMeasure }) {
  const [src, setSrc] = useState(null);
  const url = cam.snapshotUrl;

  useEffect(() => {
    if (!url) return onState("failed");
    let live = true;
    let timer;
    const gap = 1000 / Math.max(1, cam.targetFps || 15);
    const counted = frameCounter();
    let size = null;
    const measure = setInterval(() => !document.hidden && size && onMeasure({ ...size, fps: counted.rate() }), 2000);
    const fresh = () => (/^https?:/i.test(url) ? `${url}${url.includes("?") ? "&" : "?"}t=${Date.now()}` : url);
    const next = () => {
      if (!live) return;
      if (document.hidden) return (timer = setTimeout(next, 1000));
      const began = Date.now();
      const img = new Image();
      const again = (wait) => live && (timer = setTimeout(next, wait));
      img.onload = () => {
        if (!live) return;
        setSrc(img.src);
        onState("showing");
        counted.frame();
        size = img.naturalWidth ? { width: img.naturalWidth, height: img.naturalHeight } : null;
        again(Math.max(0, gap - (Date.now() - began)));
      };
      img.onerror = () => {
        if (!live) return;
        onState("failed");
        again(3000);
      };
      img.src = fresh();
    };
    next();
    return () => {
      live = false;
      clearTimeout(timer);
      clearInterval(measure);
    };
  }, [url, cam.targetFps]);

  return src ? <img src={src} alt={label} draggable={false} style={style} /> : null;
}

// A WebRTC camera: `connect` sets up the peer connection its own way; the picture plays muted, as a camera has no sound
// worth hearing. A dropped connection is tried again after a few seconds.
function WebrtcVideo({ cam, connect, style, onState, onMeasure }) {
  const video = useRef(null);

  useEffect(() => {
    let live = true;
    let stop = () => {};
    let retry;
    const start = () => {
      const pc = new RTCPeerConnection();
      let over = false; // this try is over: fail only once for it
      const fail = () => {
        if (!live || over) return;
        over = true;
        onState("failed");
        stop();
        retry = setTimeout(start, 5000);
      };
      pc.ontrack = (e) => {
        if (video.current) video.current.srcObject = e.streams[0] || new MediaStream([e.track]);
      };
      // "disconnected" often comes back by itself on a busy Wi-Fi link: only a dropped connection that stays down counts,
      // as each new try takes one of the camera's few viewer places (a Snapmaker U1's camera has 4)
      let down;
      pc.onconnectionstatechange = () => {
        clearTimeout(down);
        if (pc.connectionState === "failed") fail();
        else if (pc.connectionState === "disconnected") down = setTimeout(fail, 10000);
      };
      // camera-streamer's set-up goes through Farmhand's API when it gives one; the video still comes from the printer
      const hangUp = connect(pc, cam.signalUrl ? `${API_BASE}${cam.signalUrl}` : cam.streamUrl, fail);
      stop = () => {
        clearTimeout(down);
        hangUp?.();
        pc.close();
      };
    };
    start();
    return () => {
      live = false;
      clearTimeout(retry);
      stop();
    };
  }, [cam.streamUrl]);

  useMeasuredVideo(video, onMeasure);

  return (
    <video
      ref={video} autoPlay muted playsInline style={style}
      onPlaying={() => onState("showing")}
    />
  );
}

// go2rtc, as Mainsail talks to it: its stream page ("http://host:1984/stream.html?src=chamber") becomes the websocket
// beside it ("ws://host:1984/api/ws?src=chamber"); the offer, answer and candidates go back and forth over it.
function go2rtc(pc, streamUrl, fail) {
  const u = new URL(streamUrl);
  const src = u.searchParams.get("src");
  u.pathname = u.pathname.replace(/[^/]*$/, "") + "api/ws";
  u.search = src ? `?src=${encodeURIComponent(src)}` : "";
  u.hash = "";
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  pc.addTransceiver("video", { direction: "recvonly" });
  const ws = new WebSocket(u);
  const send = (type, value) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ type, value }));
  pc.onicecandidate = (e) => e.candidate && send("webrtc/candidate", e.candidate.candidate);
  ws.onopen = async () => {
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      send("webrtc/offer", offer.sdp);
    } catch {
      fail();
    }
  };
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.type === "webrtc/answer") pc.setRemoteDescription({ type: "answer", sdp: msg.value }).catch(fail);
    else if (msg.type === "webrtc/candidate") pc.addIceCandidate({ candidate: msg.value, sdpMid: "0" }).catch(() => {});
    else if (msg.type === "error") fail();
  };
  ws.onerror = fail;
  return () => ws.close();
}

// camera-streamer: the stream address (or Farmhand's API passing it on: signal_url) answers a POSTed request with its
// offer; the answer and this side's candidates are POSTed back to it.
// keepAlive, as the camera's own player asks: the camera pings over a "keepalive" data channel and this side answers, so
// a viewer that's gone (a closed tab, a page reloaded, a try given up) is dropped within 30 s. Without it the camera
// keeps sending it the video for up to 15 minutes, and a few of those fill all its viewer places and its Wi-Fi.
function cameraStreamer(pc, streamUrl, fail) {
  const post = async (body) => {
    // (Farmhand's sign-in goes to Farmhand's API only: a printer allows any page to ask, which a browser refuses with one)
    const credentials = streamUrl.startsWith(`${API_BASE}/`) ? CREDENTIALS : "omit";
    const r = await fetch(streamUrl, { method: "POST", credentials, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r;
  };
  pc.ondatachannel = (e) => {
    if (e.channel.label === "keepalive") e.channel.onmessage = () => e.channel.readyState === "open" && e.channel.send("pong");
  };
  (async () => {
    const offer = await (await post({ type: "request", res: null, keepAlive: true })).json();
    if (offer.error || !offer.sdp) throw new Error(offer.error || "no offer"); // e.g. "max clients reached"
    pc.onicecandidate = (e) => e.candidate && post({ type: "remote_candidate", id: offer.id, candidates: [e.candidate] });
    await pc.setRemoteDescription(offer);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await post({ type: "answer", id: offer.id, sdp: answer.sdp });
  })().catch(fail);
}

// The video go2rtc can send over the websocket itself (MSE): fragments of MP4 the browser adds to a <video> as they come.
// Unlike WebRTC it needs no ports beyond the web page's own, so it passes through Farmhand's web server
// ("/go2rtc/api/ws?src=farmhand_5" on the address the page came from). It stays near the newest picture, keeps only
// the last few seconds, and connects again a few seconds after a drop.
const CODECS = ["avc1.640029", "avc1.64002A", "avc1.640033", "hvc1.1.6.L153.B0", "mp4a.40.2", "mp4a.40.5", "opus"];
const KEEP = 10; // seconds of video kept behind the newest

// The browser's MSE: MediaSource, or on an iPhone (iOS 17.1 and later, which has no MediaSource) ManagedMediaSource. An
// older iPhone has neither, and is told so: go2rtc could only send it JPEGs by re-encoding the camera with ffmpeg.
const mse = () => (typeof window === "undefined" ? null : window.MediaSource ? { MS: window.MediaSource, managed: false }
  : window.ManagedMediaSource ? { MS: window.ManagedMediaSource, managed: true } : null);

function StreamedVideo(props) {
  return mse() ? <MseVideo {...props} /> : <CantPlay onState={props.onState} />;
}

function CantPlay({ onState }) {
  useEffect(() => onState("showing"), []); // the note below says what's wrong, rather than "Waiting for the camera…"
  return (
    <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", padding: 12, textAlign: "center", ...ui, fontSize: fs(12), color: fixed.cameraMessage }}>
      This browser can't play this camera. On an iPhone or iPad it needs iOS 17.1 or later.
    </div>
  );
}

// The websocket to go2rtc for a camera's stream address (on the address the page came from)
const socketTo = (streamUrl) => {
  const page = new URL(streamUrl, window.location.href);
  page.protocol = page.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(page);
  ws.binaryType = "arraybuffer";
  return ws;
};

function MseVideo({ cam, style, onState, onMeasure }) {
  const video = useRef(null);

  useEffect(() => {
    let live = true;
    let retry;
    let stop = () => {};
    // As go2rtc's own player does it: the media source goes on the video first, and once it's open the websocket asks
    // go2rtc for the stream in the codecs this browser plays
    const start = () => {
      const v = video.current;
      if (!v) return;
      const { MS, managed } = mse();
      const ms = new MS();
      let ws = null;
      let buffer = null;
      const waiting = []; // pieces that came while the buffer was busy (or not made yet)
      let over = false;
      let blocked = null; // while the phone won't start a video by itself: the tap that starts it
      const fail = () => {
        if (!live || over) return;
        over = true;
        onState("failed");
        stop();
        retry = setTimeout(start, 5000);
      };
      // a muted video may start by itself, but an iPhone can still refuse (Low Power Mode, say): then the next tap
      // anywhere on the page starts it
      const play = () => {
        if (!v.paused || blocked) return;
        v.muted = true;
        v.play().catch((err) => {
          if (!live || over || err?.name !== "NotAllowedError" || blocked) return;
          onState("tap");
          blocked = () => {
            blocked = null;
            v.play().catch(() => {});
          };
          document.addEventListener("pointerup", blocked, { once: true, capture: true });
        });
      };
      const feed = () => {
        if (!buffer || buffer.updating || !waiting.length) return;
        const r = buffer.buffered;
        if (r.length && r.end(r.length - 1) - r.start(0) > KEEP * 2) return buffer.remove(0, r.end(r.length - 1) - KEEP);
        const piece = waiting.length === 1 ? waiting.shift() : join(waiting.splice(0));
        try {
          buffer.appendBuffer(piece);
        } catch {
          fail();
        }
      };
      ms.addEventListener("sourceopen", () => {
        if (!live || over) return;
        ws = socketTo(cam.streamUrl);
        ws.onopen = () => {
          const ok = CODECS.filter((c) => MS.isTypeSupported(`video/mp4; codecs="${c}"`));
          ws.send(JSON.stringify({ type: "mse", value: ok.join(",") }));
        };
        ws.onmessage = (e) => {
          if (typeof e.data !== "string") {
            waiting.push(e.data);
            return feed();
          }
          const msg = JSON.parse(e.data);
          if (msg.type === "error") return fail();
          if (msg.type !== "mse" || buffer) return;
          try {
            buffer = ms.addSourceBuffer(msg.value);
          } catch {
            return fail();
          }
          buffer.mode = "segments";
          buffer.addEventListener("updateend", () => {
            // fallen behind (a tab in the background, a slow moment): jump to the newest picture
            const r = buffer.buffered;
            if (r.length && v.currentTime < r.end(r.length - 1) - 3) v.currentTime = r.end(r.length - 1) - 0.5;
            feed();
            play(); // stopped for want of pictures, or not started yet: go again now there are some
          });
          feed();
        };
        ws.onerror = fail;
        ws.onclose = fail;
      }, { once: true });
      if (managed) {
        // Safari plays a ManagedMediaSource only as the video's srcObject, and only with AirPlay off for it
        v.disableRemotePlayback = true;
        v.srcObject = ms;
      } else {
        v.src = URL.createObjectURL(ms);
      }
      play();
      stop = () => {
        if (blocked) document.removeEventListener("pointerup", blocked, { capture: true });
        blocked = null;
        if (ws) {
          ws.onclose = null;
          ws.close();
        }
        v.srcObject = null;
        v.removeAttribute("src");
      };
    };
    start();
    return () => {
      live = false;
      clearTimeout(retry);
      stop();
    };
  }, [cam.streamUrl]);

  useMeasuredVideo(video, onMeasure);

  return <video ref={video} autoPlay muted playsInline style={style} onPlaying={() => onState("showing")} />;
}

function join(pieces) {
  const out = new Uint8Array(pieces.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const p of pieces) {
    out.set(new Uint8Array(p), at);
    at += p.byteLength;
  }
  return out;
}
