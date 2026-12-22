// Камерата: пуска се само на екран „Сканирай“, кадрите не се записват никъде.
export class Camera {
  constructor(video, onCodes, onState) { Object.assign(this, { video, onCodes, onState, on: false, busy: false, id: 0 }); this.cv = document.createElement('canvas'); this.ctx = this.cv.getContext('2d', { willReadFrequently: true }); }
  worker() {
    if (this.w) return;
    this.w = new Worker('decode-worker.js');
    this.w.onmessage = ({ data }) => { if (data.fail) return this.onState('decoder', data.fail); if (data.ready) { this.ready = true; return; } this.busy = false; if (this.on) this.onCodes(data.codes); };
    this.w.onerror = (e) => { this.busy = false; this.onState('decoder', e.message); };
  }
  async start() {
    if (this.on || this.starting) return;
    this.starting = true; this.want = true;
    try {
      this.worker();
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(), { name: 'NotFoundError' });
      const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
      if (!this.want) { s.getTracks().forEach((t) => t.stop()); return; }
      this.stream = s; this.track = s.getVideoTracks()[0]; this.video.srcObject = s; await this.video.play();
      this.caps = this.track.getCapabilities?.() ?? {};
      if (this.caps.focusMode?.includes('continuous')) this.track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
      this.track.onended = () => { this.stop(); this.onState('lost'); };
      this.on = true; this.onState('on'); this.loop();
    } catch (e) { this.onState({ NotAllowedError: 'denied', NotFoundError: 'none', NotReadableError: 'busy' }[e.name] ?? 'fail', e.message); } finally { this.starting = false; }
  }
  stop() { this.want = false; this.on = false; this.torch = false; clearTimeout(this.tm); this.stream?.getTracks().forEach((t) => t.stop()); this.stream = null; this.video.srcObject = null; }
  loop() {
    if (!this.on) return;
    if (!this.busy || performance.now() - this.sent > 4000) this.grab();
    this.tm = setTimeout(() => this.loop(), 70);
  }
  grab() {
    const v = this.video, W = v.videoWidth, H = v.videoHeight, cw = v.clientWidth, ch = v.clientHeight;
    if (!W || !cw) return;
    const k = Math.max(cw / W, ch / H), sw = Math.min(W, cw / k), sh = Math.min(H, ch / k), f = Math.min(1, 1400 / Math.max(sw, sh)); // само видимото в прозореца
    this.cv.width = Math.round(sw * f); this.cv.height = Math.round(sh * f);
    this.ctx.drawImage(v, (W - sw) / 2, (H - sh) / 2, sw, sh, 0, 0, this.cv.width, this.cv.height);
    const image = this.ctx.getImageData(0, 0, this.cv.width, this.cv.height);
    this.busy = true; this.sent = performance.now(); this.w.postMessage({ id: ++this.id, image }, [image.data.buffer]);
  }
  async setTorch(x) { await this.track.applyConstraints({ advanced: [{ torch: x }] }); this.torch = x; }
  async setZoom(z) { await this.track.applyConstraints({ advanced: [{ zoom: z }] }); this.zoom = z; }
}
