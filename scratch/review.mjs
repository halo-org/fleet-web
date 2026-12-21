// Loopback-only fixture. Never start Fleet, read credentials, proxy or fetch a component.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { registry } from '../../fleet/fleet/tests/workspace_review/registry.mjs';

export function demo() {
  const db = registry();
  const { own, review } = db.preview({ plugin: 'model' }).workspace_choices[0];
  db.put('personal', { plugin: 'model', capabilities: { workspaces: { own, review } } });
  db.put('files', { plugin: 'tools', capabilities: { blobs: true, workspaces: ['dev', 'helpers'] } });
  let upgraded = false;
  return createServer(async (req, res) => {
    const path = req.url;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'");
    if (req.method === 'GET') {
      if (path === '/api/providers') return json(db.list());
      if (path === '/vendor/marked.js' || path === '/vendor/purify.js') {
        // The form imports node() and icon(), not Markdown. Don't load either dependency.
        res.setHeader('Content-Type', 'text/javascript');
        return res.end('export class Marked {} export default null;');
      }
      const file = path === '/' ? 'review.html' : /^\/[\w-]+\.(js|css)$/.test(path) && `../public${path}`;
      if (file) {
        const data = await readFile(new URL(file, import.meta.url)).catch(() => null);
        if (data) {
          res.setHeader('Content-Type', path === '/' ? 'text/html' : path.endsWith('.js') ? 'text/javascript' : 'text/css');
          return res.end(data);
        }
      }
    }
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = chunks.length && JSON.parse(Buffer.concat(chunks));
      if (req.method === 'POST' && path === '/api/provider-previews') return json(db.preview(body));
      if (req.method === 'POST' && path === '/api/plugin-previews') return json(db.pluginPreview());
      const provider = path.match(/^\/api\/providers\/([\w-]{1,64})$/);
      if (req.method === 'PUT' && provider) {
        const expected = req.headers['if-match'];
        if (!expected && req.headers['if-none-match'] !== '*') throw new Error('Missing precondition.');
        db.put(provider[1], body, expected && JSON.parse(expected));
        return json({});
      }
      if (req.method === 'PUT' && path === '/api/plugins/model') {
        if (upgraded || req.headers['if-match'] !== '"1"') throw new Error('Restart the demo server to reset.');
        db.upgrade(body);
        upgraded = true;
        return json({});
      }
      res.writeHead(404).end();
    } catch (error) {
      res.statusCode = error.message === 'Provider changed.' ? 412 : 400;
      json({ error: { message: error.message } });
    }
    function json(value) {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(value));
    }
  });
}

if (import.meta.main) demo().listen(3035, '127.0.0.1', () => console.log('http://127.0.0.1:3035'));
