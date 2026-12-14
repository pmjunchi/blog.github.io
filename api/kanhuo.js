// Visitor-only catalog. No user-supplied hosts, request headers, credentials or writes.
const source = 'https://shike-catalog-8736.wujunchi.chatgpt.site';
const mediaKey = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(?:webp|jpg|png)$/;

function visitorPhoto(path) {
  const sample = /^\/goods\/(t|d)?([0-8])\.webp$/.exec(path);
  if (sample) return '/kanhuo/img/' + (sample[1] || 't') + sample[2] + '.webp';
  if (typeof path === 'string' && path.startsWith('/media/') && mediaKey.test(path.slice(7))) {
    return '/api/kanhuo?image=' + path.slice(7);
  }
  return '';
}

function visitorCatalog(data) {
  const { title, phone, wechat, qq } = data.shop;
  const products = data.products.filter(p => p.active === true).map(p => ({
    code: p.code, name: p.name, date: p.date, models: p.models,
    tiers: p.tiers.map(({name, price, colors}) => ({name, price, colors})),
    photos: p.photos.map(i => ({ src: visitorPhoto(i.src), thumb: visitorPhoto(i.thumb) }))
  }));
  return {
    today: data.today, demo: data.demo === true, products,
    shop: { title, phone, wechat: visitorPhoto(wechat), qq: visitorPhoto(qq) }
  };
}

export default async function handler(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Robots-Tag', 'noindex');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).end();
  }
  const params = new URL(req.url, 'https://www.wujunchi.com').searchParams;
  const key = params.get('image');
  if ([...params.keys()].some(k => k !== 'image') ||
      (key !== null && (params.getAll('image').length !== 1 || !mediaKey.test(key)))) {
    return res.status(400).end();
  }
  try {
    const upstream = await fetch(source + (key ? '/media/' + key : '/api/shop'), {
      redirect: 'error', signal: AbortSignal.timeout(7500),
      headers: { Accept: key ? 'image/webp,image/jpeg,image/png' : 'application/json' }
    });
    if (!upstream.ok) return res.status(upstream.status === 404 ? 404 : 502).end();
    const type = (upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (key) {
      if (!['image/jpeg','image/png','image/webp'].includes(type)) return res.status(502).end();
      const raw = Buffer.from(await upstream.arrayBuffer());
      if (raw.length > 4194304) return res.status(502).end();
      res.setHeader('Content-Type', type);
      res.setHeader('Content-Security-Policy', "default-src 'none'");
      res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
      res.setHeader('Vercel-CDN-Cache-Control', 'max-age=604800');
      return res.status(200).end(req.method === 'HEAD' ? undefined : raw);
    }
    if (type !== 'application/json') return res.status(502).end();
    const json = visitorCatalog(await upstream.json());
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.status(200).end(req.method === 'HEAD' ? undefined : JSON.stringify(json));
  } catch {
    return res.status(502).end();
  }
}
