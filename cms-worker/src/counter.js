const ALLOWED_PATHS = new Set(['/', '/index.html', '/admin.html', '/login.html']);

export class CounterDO {
  constructor(state, env) {
    this.state = state;
  }

  async fetch(request) {
    const url = new URL(request.url);
    let rawPath = url.searchParams.get('path') || '/';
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

      const ip =
        request.headers.get('CF-Connecting-IP') ||
        request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
        'anon';
      const day = new Date().toISOString().slice(0, 10);
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(`${day}:${ip}`)
      );
      const hash = Array.from(new Uint8Array(digest), (b) =>
        b.toString(16).padStart(2, '0')
      )
        .join('')
        .slice(0, 16);
      const seenKey = `seen:${day}:${hash}`;

      if (await this.state.storage.get(seenKey)) {
        return new Response(JSON.stringify({ success: true, total, pathViews }), {
          headers: { 'Content-Type': 'application/json' },
        });
      }

      total++;
      pathViews++;

      await this.state.storage.put({
        total,
        [`path:${path}`]: pathViews,
        [seenKey]: 1,
      });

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
}
