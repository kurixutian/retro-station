const RING_BUFFER_SIZE = 16384;

class PilasAudioWorklet extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(RING_BUFFER_SIZE);
    this.head = 0;
    this.tail = 0;
    this.count = 0;
    this.port.onmessage = (event) => {
      const data = event.data;
      if (data?.type === "clear") {
        this.head = 0;
        this.tail = 0;
        this.count = 0;
        return;
      }
      if (data?.type === "samples" && data.samples) {
        const samples = data.samples;
        const len = samples.length & ~1;
        if (len <= 0) return;
        if (len >= RING_BUFFER_SIZE) {
          this.buffer.set(samples.subarray(len - RING_BUFFER_SIZE, len), 0);
          this.head = 0;
          this.tail = 0;
          this.count = RING_BUFFER_SIZE;
          return;
        }
        const overflow = this.count + len - RING_BUFFER_SIZE;
        if (overflow > 0) {
          const drop = (overflow + 1) & ~1;
          this.tail = (this.tail + drop) % RING_BUFFER_SIZE;
          this.count -= drop;
        }
        const first = Math.min(len, RING_BUFFER_SIZE - this.head);
        this.buffer.set(samples.subarray(0, first), this.head);
        if (first < len) {
          this.buffer.set(samples.subarray(first, len), 0);
        }
        this.head = (this.head + len) % RING_BUFFER_SIZE;
        this.count += len;
      }
    };
  }

  process(_, outputs) {
    const output = outputs[0];
    if (!output || !output[0]) return true;
    const left = output[0];
    const right = output[1] || output[0];

    for (let i = 0; i < left.length; i++) {
      if (this.count >= 2) {
        left[i] = this.buffer[this.tail];
        right[i] = this.buffer[this.tail + 1];
        this.tail = (this.tail + 2) % RING_BUFFER_SIZE;
        this.count -= 2;
      } else {
        left[i] = 0;
        right[i] = 0;
      }
    }

    return true;
  }
}

registerProcessor("pilas-audio-worklet", PilasAudioWorklet);
