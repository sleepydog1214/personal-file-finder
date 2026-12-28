// Separate, single-tab fixture viewer. Not imported by the application.
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {openCatalog} from '../catalog.js';
import {fixtures} from './fixtures.js';
import {page} from './page.js';

const css = readFileSync(new URL('./preview.css', import.meta.url), 'utf8');
export async function startPreview() {
  const db = await openCatalog();
  const demo = await fixtures(db).catch(async error => { await db.close(); throw error; });
  const {session, versions} = demo;
  let query = 'Bowl of fruit', busy = false;
  const host = () => '127.0.0.1:' + server.address().port;
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy',
      "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    const reject = code => res.writeHead(code, {'Content-Type': 'text/plain'}).end('Preview unavailable.');
    if (req.headers.host !== host()) return reject(403);
    if (req.method === 'GET' && req.url === '/preview.css') {
      return res.writeHead(200, {'Content-Type': 'text/css'}).end(css);
    }
    if (req.url !== '/' || !['GET','POST'].includes(req.method)) return reject(404);
    if (req.method === 'POST' && (req.headers.origin !== 'http://' + host() ||
        req.headers['content-type'] !== 'application/x-www-form-urlencoded')) return reject(403);
    if (busy) return reject(409);
    busy = true;
    try {
      let notice = '';
      // Never echo the last submitted text to a new visitor.
      if (req.method === 'GET') query = 'Bowl of fruit';
      if (req.method === 'POST') {
        let body = '';
        for await (const part of req.setEncoding('utf8')) {
          body += part;
          if (body.length > 2048) return reject(413);
        }
        const form = new URLSearchParams(body);
        if (form.has('action')) {
          const action = form.get('action');
          const ok = await session.act(form.get('ref'), action);
          notice = ok ? (action === 'open' ? 'Open' : 'Download') + ' simulated. Access verified; no file transferred.'
            : 'File changed or access expired. Review the refreshed results.';
        } else if (form.has('drive')) {
          const drive = form.get('drive');
          const change = form.get('change');
          if (!versions.has(drive) || !change) return reject(400);
          if (versions.get(drive) !== form.get('version')) {
            notice = 'Drive status changed. Review the current controls and try again.';
          } else if (!await demo.simulate(drive, change)) return reject(400);
          else if (change === 'purge') notice = 'Disconnected and cleared the local sample index for ' +
            (drive === 'dropbox' ? 'Dropbox.' : 'OneDrive.');
        } else {
          if (form.has('phase') || form.has('change') || form.has('version')) return reject(400);
          const term = (form.get('example') ?? form.get('query') ?? '').trim();
          if (term.length > 120) return reject(400);
          query = term;
          if (!/[a-z0-9]/i.test(term)) notice = 'Enter a file name or description to search.';
        }
      }
      const result = await session.search(query);
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'}).end(page({query, versions, result, notice}));
    } catch {
      reject(500);
    } finally {
      busy = false;
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  }).catch(async error => { await db.close(); throw error; });
  return {
    origin: 'http://' + host(),
    async close() {
      await new Promise(resolve => server.close(resolve));
      await db.close();
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const preview = await startPreview();
  console.log('Synthetic files only. Open ' + preview.origin + ' in one tab. Ctrl+C to stop.');
  process.once('SIGINT', () => preview.close());
  process.once('SIGTERM', () => preview.close());
}
