const ALLOWED_PATHS = new Set(['/', '/index.html', '/admin.html', '/login.html']);
const MAX_VIDS_PER_IP_PER_DAY = 20;

async function sha256Hex16(input) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 16);
}

export class CounterDO {
  constructor(state, env) {
    this.state = state;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
    let rawPath = (typeof body.path === 'string' && body.path) || url.searchParams.get('path') || '/';
    let path = rawPath.trim().slice(0, 128);
    if (!ALLOWED_PATHS.has(path)) {
      path = '/';
    } else if (path === '/index.html') {
      path = '/';
    }

    if (request.method === 'POST') {
      let total = (await this.state.storage.get('total')) || 0;
      let pathViews = (await this.state.storage.get(`path:${path}`)) || 0;

      if (request.headers.get('x-test-run') === '1') {
        return new Response(JSON.stringify({ success: true, total, pathViews }), {
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const vid = typeof body.vid === 'string' && body.vid.length > 0 && body.vid.length <= 64 ? body.vid : null;
      const ip =
        request.headers.get('CF-Connecting-IP') ||
        request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
        'anon';
      const who = vid ? `v:${vid}` : `ip:${ip}`;
      const day = new Date().toISOString().slice(0, 10);
      const hash = await sha256Hex16(`${day}:${who}`);
      const seenKey = `seen:${day}:${hash}`;

      if (await this.state.storage.get(seenKey)) {
        return new Response(JSON.stringify({ success: true, total, pathViews }), {
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const updates = { [seenKey]: 1 };
      if (vid) {
        const ipCapKey = `ipcap:${day}:${await sha256Hex16(`${day}:${ip}`)}`;
        const ipCount = (await this.state.storage.get(ipCapKey)) || 0;
        if (ipCount >= MAX_VIDS_PER_IP_PER_DAY) {
          return new Response(JSON.stringify({ success: true, total, pathViews }), {
            headers: { 'Content-Type': 'application/json' },
          });
        }
        updates[ipCapKey] = ipCount + 1;
      }

      total++;
      pathViews++;

      await this.state.storage.put({
        total,
        [`path:${path}`]: pathViews,
        ...updates,
      });

      if (!(await this.state.storage.getAlarm())) {
        await this.state.storage.setAlarm(Date.now() + 24 * 60 * 60 * 1000);
      }

      return new Response(JSON.stringify({ success: true, total, pathViews }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (request.method === 'GET') {
      const total = (await this.state.storage.get('total')) || 0;
      const pathViews = (await this.state.storage.get(`path:${path}`)) || 0;
      return new Response(JSON.stringify({ total, pathViews }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response('Not found', { status: 404 });
  }

  async alarm() {
    const today = new Date().toISOString().slice(0, 10);
    const stale = [];
    for (const prefix of ['seen:', 'ipcap:']) {
      const entries = await this.state.storage.list({ prefix });
      for (const key of entries.keys()) {
        const keyDay = key.split(':')[1];
        if (keyDay && keyDay < today) stale.push(key);
      }
    }
    if (stale.length) await this.state.storage.delete(stale);
  }
}
