// 음성 안내(Web Speech API, ko-KR) · 찰칵 사운드(Web Audio 합성) · 화면 플래시

export class AudioFx {
  constructor() {
    this.voiceOn = true;
    this.ctx = null;
    this.lastSpoken = null;
    this.spokenLog = [];
    this.events = { spoken: 0, shutter: 0, flash: 0, beep: 0 };
    this.flashEl = null;
    this.voice = null;
  }

  attachFlash(el) { this.flashEl = el; }

  setVoice(on) { this.voiceOn = !!on; }

  /** 사용자 제스처(버튼 클릭) 시 호출 — iOS Safari 오디오 잠금 해제 */
  unlock() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!this.ctx && Ctx) this.ctx = new Ctx();
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch { /* noop */ }
    try {
      if ('speechSynthesis' in window) {
        if (!this.voice) this._pickVoice();
        // 일부 브라우저는 빈 발화를 한 번 해야 목소리 목록이 채워진다
        if (!window.__pmaWarmed) {
          window.__pmaWarmed = true;
          const u = new SpeechSynthesisUtterance(' ');
          u.volume = 0;
          window.speechSynthesis.speak(u);
        }
      }
    } catch { /* noop */ }
  }

  _pickVoice() {
    if (!('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices?.() || [];
    const ko = voices.find((v) => v.lang === 'ko-KR') || voices.find((v) => /^ko/i.test(v.lang));
    this.voice = ko || null;
    return this.voice;
  }

  /** 음성 안내. voiceOn=false 여도 마지막 문구는 기록해 테스트·접근성 대체 표시에 사용 */
  speak(text, { interrupt = true, rate = 1.0 } = {}) {
    this.lastSpoken = text;
    this.spokenLog.push({ at: Date.now(), text });
    if (this.spokenLog.length > 50) this.spokenLog.shift();
    this.events.spoken += 1;
    if (!this.voiceOn) return;
    try {
      if (!('speechSynthesis' in window)) return;
      if (interrupt) window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ko-KR';
      u.rate = rate;
      u.pitch = 1.0;
      const v = this.voice || this._pickVoice();
      if (v) u.voice = v;
      window.speechSynthesis.speak(u);
    } catch { /* TTS 미지원 환경 무시 */ }
  }

  stopSpeech() {
    try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch { /* noop */ }
  }

  _ctx() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!this.ctx && Ctx) this.ctx = new Ctx();
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch { /* noop */ }
    return this.ctx;
  }

  /** 찰칵 사운드 — Web Audio API 합성 (클릭 2회 + 노이즈 버스트) */
  shutter() {
    this.events.shutter += 1;
    const ctx = this._ctx();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      // 1) 기계 클릭(고주파 → 저주파 스윕)
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(2400, now);
      osc.frequency.exponentialRampToValueAtTime(700, now + 0.025);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(0.28, now + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);
      osc.connect(g).connect(ctx.destination);
      osc.start(now); osc.stop(now + 0.035);

      // 2) 미러 슬램(필터드 노이즈 버스트 2개)
      const bursts = [[now + 0.004, 0.035, 0.32, 2600], [now + 0.07, 0.05, 0.22, 1800]];
      for (const [t0, dur, vol, cutoff] of bursts) {
        const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
        const buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < len; i++) {
          const env = Math.pow(1 - i / len, 2.2);
          d[i] = (Math.random() * 2 - 1) * env;
        }
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const flt = ctx.createBiquadFilter();
        flt.type = 'bandpass'; flt.frequency.value = cutoff; flt.Q.value = 0.9;
        const gg = ctx.createGain();
        gg.gain.value = vol;
        src.connect(flt).connect(gg).connect(ctx.destination);
        src.start(t0);
      }
    } catch { /* noop */ }
  }

  beep(freq = 880, dur = 0.12, vol = 0.18) {
    this.events.beep += 1;
    const ctx = this._ctx();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(vol, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(g).connect(ctx.destination);
      osc.start(now); osc.stop(now + dur + 0.02);
    } catch { /* noop */ }
  }

  /** 화면 플래시(기록 완료 표시) */
  flash(color = '#ffffff', ms = 420) {
    this.events.flash += 1;
    const el = this.flashEl;
    if (!el) return;
    el.style.background = color;
    el.classList.remove('flash-on');
    // 강제 리플로우로 애니메이션 재시작
    void el.offsetWidth;
    el.classList.add('flash-on');
    clearTimeout(this._flashTimer);
    this._flashTimer = setTimeout(() => el.classList.remove('flash-on'), ms);
  }
}
