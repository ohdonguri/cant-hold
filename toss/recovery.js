const bytes = text => new TextEncoder().encode(text);

// A support ID is scoped to this game. The original Toss hash stays on the device.
export async function recoveryId(hash) {
  if (typeof hash !== 'string' || !hash.trim()) throw Error('Missing user');
  const digest = await crypto.subtle.digest('SHA-256', bytes('canthold/player/v1/' + hash));
  return [...new Uint8Array(digest, 0, 8)].map(n => n.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function recoveryGesture() {
  let times = [];
  return (x, y, now = performance.now()) => {
    if (x < 8 || x > 116 || y < 90 || y >= 128) {
      times = [];
      return false;
    }
    times = times.filter(t => now - t <= 3000);
    times.push(now);
    if (times.length < 7) return false;
    times = [];
    return true;
  };
}

export async function verifyCode(raw, id, publicJwk, maxStage, now = Date.now()) {
  const code = raw.replace(/\s/g, '');
  const match = /^CH1\.([1-9]\d{0,2})\.(\d{10})\.([A-Za-z0-9_-]{86})$/.exec(code);
  if (!match || Number(match[1]) > maxStage) throw Error('코드를 다시 확인하세요.');
  const [, stage, until, sig] = match;
  const signature = Uint8Array.from(atob(sig.replace(/-/g, '+').replace(/_/g, '/') + '=='), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('jwk', publicJwk, {name: 'ECDSA', namedCurve: 'P-256'}, false, ['verify']);
  const message = bytes(['canthold', 'CH1', id, stage, until].join('.'));
  if (!await crypto.subtle.verify({name: 'ECDSA', hash: 'SHA-256'}, key, signature, message)) {
    throw Error('이 계정에서 사용할 수 없는 코드입니다.');
  }
  if (now >= Number(until) * 1000) throw Error('사용 기한이 지난 코드입니다.');
  return Number(stage);
}
