const g = globalThis as any;
const store = new Map<string, string>();
g.window = g;
g.location = { search: '', hostname: 'localhost', origin: 'http://localhost', protocol: 'http:', pathname: '/totem/' };
g.localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
};
g.document = { addEventListener() {}, querySelector: () => null, visibilityState: 'visible' };
g.addEventListener ??= () => {};
g.RTCPeerConnection = class {
  addTransceiver() {
    return { sender: { replaceTrack: async () => {}, getParameters: () => ({ encodings: [{}] }), setParameters: async () => {} } };
  }
  addTrack() {
    return { replaceTrack: async () => {} };
  }
  getSenders() {
    return [];
  }
  getTransceivers() {
    return [];
  }
  close() {}
  addEventListener() {}
  createOffer = async () => ({});
  setLocalDescription = async () => {};
  getStats = async () => new Map();
};
g.MediaStream = class {
  getTracks() {
    return [];
  }
  getAudioTracks() {
    return [];
  }
  getVideoTracks() {
    return [];
  }
  addTrack() {}
};

g.RTCRtpReceiver = { getCapabilities: () => null };
