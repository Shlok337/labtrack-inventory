// All SQL for LabTrack lives here. Uses Node's built-in SQLite.
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS components (
  id        INTEGER PRIMARY KEY,
  name      TEXT    NOT NULL UNIQUE,                    -- "Arduino Uno"
  category  TEXT    NOT NULL,                           -- Boards, Sensors, Modules, Tools...
  in_stock  INTEGER NOT NULL CHECK (in_stock >= 0),     -- pieces on the shelf right now
  min_stock INTEGER NOT NULL DEFAULT 0,                 -- warn when stock falls below this
  location  TEXT    NOT NULL DEFAULT ''                 -- "Cabinet A, drawer 2"
);
CREATE TABLE IF NOT EXISTS issues (
  id           INTEGER PRIMARY KEY,
  component_id INTEGER NOT NULL REFERENCES components(id),
  student_name TEXT    NOT NULL,
  usn          TEXT    NOT NULL,                        -- VTU university seat number, e.g. 4VV22EC001
  qty          INTEGER NOT NULL CHECK (qty > 0),
  issued_on    TEXT    NOT NULL,                        -- dates stored as 'YYYY-MM-DD'
  due_on       TEXT    NOT NULL,
  returned_on  TEXT                                     -- NULL while the student still has it
);
`;

export class NotEnoughStock extends Error {}
export class NotFound extends Error {}
export class Conflict extends Error {}

export function openDb(file = ':memory:') {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(SCHEMA);

  const q = {
    listComponents: db.prepare(`
      SELECT c.*, COALESCE(SUM(CASE WHEN i.returned_on IS NULL THEN i.qty END), 0) AS issued_out
      FROM components c LEFT JOIN issues i ON i.component_id = c.id
      WHERE c.name LIKE ? AND c.category LIKE ?
      GROUP BY c.id ORDER BY c.category, c.name`),
    getComponent: db.prepare('SELECT * FROM components WHERE id = ?'),
    insertComponent: db.prepare('INSERT INTO components (name, category, in_stock, min_stock, location) VALUES (?, ?, ?, ?, ?)'),
    updateComponent: db.prepare('UPDATE components SET in_stock = ?, min_stock = ?, location = ? WHERE id = ?'),
    changeStock: db.prepare('UPDATE components SET in_stock = in_stock + ? WHERE id = ?'),
    deleteComponent: db.prepare('DELETE FROM components WHERE id = ?'),
    openIssuesFor: db.prepare('SELECT COUNT(*) AS n FROM issues WHERE component_id = ? AND returned_on IS NULL'),
    anyIssuesFor: db.prepare('SELECT COUNT(*) AS n FROM issues WHERE component_id = ?'),
    insertIssue: db.prepare(`INSERT INTO issues (component_id, student_name, usn, qty, issued_on, due_on)
                             VALUES (?, ?, ?, ?, ?, ?)`),
    getIssue: db.prepare('SELECT * FROM issues WHERE id = ?'),
    markReturned: db.prepare('UPDATE issues SET returned_on = ? WHERE id = ?'),
    listIssues: db.prepare(`
      SELECT i.*, c.name AS component FROM issues i JOIN components c ON c.id = i.component_id
      ORDER BY i.due_on, i.id`),
    lowStock: db.prepare('SELECT * FROM components WHERE in_stock < min_stock ORDER BY in_stock - min_stock'),
  };

  // Runs fn inside a transaction: all changes are saved together, or none are.
  function transaction(fn) {
    db.exec('BEGIN');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  return {
    listComponents: (search = '', category = '') => q.listComponents.all(`%${search}%`, category ? category : '%'),
    getComponent: (id) => q.getComponent.get(id),

    addComponent(c) {
      try {
        return Number(q.insertComponent.run(c.name, c.category, c.in_stock, c.min_stock, c.location).lastInsertRowid);
      } catch (err) {
        if (String(err.message).includes('UNIQUE')) throw new Conflict(`"${c.name}" already exists`);
        throw err;
      }
    },

    updateComponent(id, changes) {
      const cur = q.getComponent.get(id);
      if (!cur) throw new NotFound('no such component');
      const next = { ...cur, ...changes };
      q.updateComponent.run(next.in_stock, next.min_stock, next.location, id);
      return q.getComponent.get(id);
    },

    deleteComponent(id) {
      if (!q.getComponent.get(id)) throw new NotFound('no such component');
      if (q.openIssuesFor.get(id).n > 0) throw new Conflict('students still have this component; it cannot be deleted');
      // Keep the lending history intact: set its stock to 0 instead of deleting it.
      if (q.anyIssuesFor.get(id).n > 0) throw new Conflict('this component has lending history; set its stock to 0 instead of deleting');
      q.deleteComponent.run(id);
    },

    // Issue: check stock and reduce it in ONE transaction, so two lab assistants
    // can never hand out the same last piece twice.
    issue({ component_id, student_name, usn, qty, issued_on, due_on }) {
      return transaction(() => {
        const c = q.getComponent.get(component_id);
        if (!c) throw new NotFound('no such component');
        if (c.in_stock < qty) throw new NotEnoughStock(`only ${c.in_stock} ${c.name} left`);
        q.changeStock.run(-qty, component_id);
        return Number(q.insertIssue.run(component_id, student_name, usn, qty, issued_on, due_on).lastInsertRowid);
      });
    },

    returnIssue(id, returned_on) {
      return transaction(() => {
        const i = q.getIssue.get(id);
        if (!i) throw new NotFound('no such issue');
        if (i.returned_on) throw new Conflict(`already returned on ${i.returned_on}`);
        q.markReturned.run(returned_on, id);
        q.changeStock.run(i.qty, i.component_id);
        return q.getIssue.get(id);
      });
    },

    listIssues: () => q.listIssues.all(),
    lowStock: () => q.lowStock.all(),
    close: () => db.close(),
  };
}
