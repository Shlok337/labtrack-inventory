// HTTP layer for LabTrack: routes, validation, status codes.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NotEnoughStock, NotFound, Conflict } from './db.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
// VTU USN: region digit, college code (2 letters), year (2 digits), branch (2 letters), roll number (3 digits)
const USN_RE = /^[1-4][A-Z]{2}\d{2}[A-Z]{2}\d{3}$/;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const send = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 10_000) throw new HttpError(413, 'body too large');
  }
  try { return JSON.parse(raw || '{}'); } catch { throw new HttpError(400, 'body must be valid JSON'); }
}

// Small validation helpers
const text = (v, name, max = 60) => {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > max) throw new HttpError(400, `${name} is required (max ${max} characters)`);
  return v.trim();
};
const whole = (v, name, min, max) => {
  if (!Number.isInteger(v) || v < min || v > max) throw new HttpError(400, `${name} must be a whole number ${min}-${max}`);
  return v;
};

// Date helpers: we work with 'YYYY-MM-DD' strings, which also sort correctly as text.
export const isoDate = (d) => d.toISOString().slice(0, 10);
const addDays = (iso, days) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + days); return isoDate(d); };

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;   // quote cells that contain commas/quotes
}

export function createApp({ db, today = () => isoDate(new Date()) }) {
  // Adds a "status" that the frontend can colour: issued / overdue / returned
  const withStatus = (i) => ({ ...i, status: i.returned_on ? 'returned' : i.due_on < today() ? 'overdue' : 'issued' });

  async function route(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname.split('/').filter(Boolean);
    const m = req.method;

    if (m === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(await readFile(path.join(PUBLIC_DIR, 'index.html')));
    }

    // ---------------- components ----------------
    if (p[0] === 'api' && p[1] === 'components') {
      if (p.length === 2 && m === 'GET') {
        return send(res, 200, db.listComponents(url.searchParams.get('search') ?? '', url.searchParams.get('category') ?? ''));
      }
      if (p.length === 2 && m === 'POST') {
        const b = await readJson(req);
        const c = {
          name: text(b.name, 'name'),
          category: text(b.category, 'category', 30),
          in_stock: whole(b.in_stock, 'in_stock', 0, 10000),
          min_stock: whole(b.min_stock ?? 0, 'min_stock', 0, 10000),
          location: typeof b.location === 'string' ? b.location.trim().slice(0, 60) : '',
        };
        const id = db.addComponent(c);
        return send(res, 201, db.getComponent(id));
      }
      const id = Number(p[2]);
      if (p.length === 3 && Number.isInteger(id)) {
        if (m === 'PATCH') {
          const b = await readJson(req), changes = {};
          if (b.in_stock !== undefined) changes.in_stock = whole(b.in_stock, 'in_stock', 0, 10000);
          if (b.min_stock !== undefined) changes.min_stock = whole(b.min_stock, 'min_stock', 0, 10000);
          if (b.location !== undefined) changes.location = String(b.location).trim().slice(0, 60);
          return send(res, 200, db.updateComponent(id, changes));
        }
        if (m === 'DELETE') {
          db.deleteComponent(id);
          res.writeHead(204);
          return res.end();
        }
      }
    }

    // ---------------- issues (lending) ----------------
    if (p[0] === 'api' && p[1] === 'issues') {
      if (p.length === 2 && m === 'GET') {
        const filter = url.searchParams.get('status');   // issued | overdue | returned | open
        let list = db.listIssues().map(withStatus);
        if (filter === 'open') list = list.filter((i) => i.status !== 'returned');
        else if (filter) list = list.filter((i) => i.status === filter);
        return send(res, 200, list);
      }
      if (p.length === 2 && m === 'POST') {
        const b = await readJson(req);
        const usn = text(b.usn, 'usn', 10).toUpperCase();
        if (!USN_RE.test(usn)) throw new HttpError(400, 'usn must look like 4VV22EC001');
        const issued_on = today();
        const id = db.issue({
          component_id: whole(b.component_id, 'component_id', 1, 1e9),
          student_name: text(b.student_name, 'student_name'),
          usn,
          qty: whole(b.qty ?? 1, 'qty', 1, 100),
          issued_on,
          due_on: addDays(issued_on, whole(b.days ?? 7, 'days', 1, 120)),
        });
        return send(res, 201, withStatus(db.listIssues().find((i) => i.id === id)));
      }
      if (p.length === 4 && p[3] === 'return' && m === 'POST') {
        return send(res, 200, withStatus(db.returnIssue(Number(p[2]), today())));
      }
    }

    // ---------------- reports ----------------
    if (m === 'GET' && url.pathname === '/api/reports/low-stock') return send(res, 200, db.lowStock());
    if (m === 'GET' && url.pathname === '/api/export/components.csv') {
      const rows = db.listComponents();
      const cols = ['id', 'name', 'category', 'in_stock', 'issued_out', 'min_stock', 'location'];
      const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n');
      res.writeHead(200, { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="components.csv"' });
      return res.end(csv);
    }

    throw new HttpError(404, 'not found');
  }

  return http.createServer((req, res) => {
    route(req, res).catch((err) => {
      if (err instanceof HttpError) return send(res, err.status, { error: err.message });
      if (err instanceof NotFound) return send(res, 404, { error: err.message });
      if (err instanceof NotEnoughStock || err instanceof Conflict) return send(res, 409, { error: err.message });
      console.error(err);
      send(res, 500, { error: 'internal server error' });
    });
  });
}
