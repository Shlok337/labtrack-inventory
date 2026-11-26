# LabTrack: Electronics Lab Component Inventory

**Tier: B (software)** · Node.js · REST API · SQLite · HTML/JS frontend · automated tests · zero npm dependencies

Every college electronics lab has the same problem: Arduinos, sensors and multimeters are lent to students
for projects, and some never come back. Nobody knows what's on the shelf until it's too late.
**LabTrack** is a small web app for the lab assistant:

- **Components:** name, category, quantity on the shelf, minimum stock, location (search + category filter)
- **Issue to a student:** name + **VTU USN** (validated, e.g. `4VV22EC001`), quantity, number of days → due date
- **Return:** stock goes back up automatically
- **Overdue list** (past the due date and not returned) and **low-stock report** (below the minimum → order more)
- **CSV export** of the inventory (opens in Excel)

```
 Browser (lab assistant) ──HTTP/JSON──► Node.js server ──SQL──► SQLite file (labtrack.db)
   Components | Issue & return | Reports      app.js (routes, validation)   db.js (tables, transactions)
```

## API
| Method & path | What it does |
|---|---|
| `GET /api/components?search=&category=` | List components with how many are issued out |
| `POST /api/components` | Add `{name, category, in_stock, min_stock, location}` |
| `PATCH /api/components/:id` | Change stock, minimum or location |
| `DELETE /api/components/:id` | Delete (refused with 409 if it was ever lent: history is kept) |
| `POST /api/issues` | Issue `{component_id, student_name, usn, qty, days}` |
| `POST /api/issues/:id/return` | Mark returned, add stock back |
| `GET /api/issues?status=open\|overdue\|issued\|returned` | Loans |
| `GET /api/reports/low-stock` | Components below their minimum |
| `GET /api/export/components.csv` | Download the inventory |

**Status codes:** 201 created, 204 deleted, 400 bad input, 404 not found, **409 conflict** (not enough stock, duplicate name, already returned, cannot delete).

## Design points worth talking about
- **Database design:** two tables, `components` and `issues`, linked by `component_id` (**foreign key**). An issue with `returned_on = NULL` is still out.
- **Transactions:** issuing checks the stock *and* reduces it in one transaction, so two people can never hand out the last ESP32 twice.
- **Constraints in the database too:** `CHECK (in_stock >= 0)`, `UNIQUE(name)`. The database itself refuses impossible data.
- **"Issued out" with a JOIN + SUM:** the components list shows how many pieces students currently hold, computed by SQL.
- **Dates as `YYYY-MM-DD` text** sort correctly, so "overdue" is just `due_on < today`.
- **Testable "today":** tests can move the date forward to check overdue logic.

## Run it
Needs Node.js 22.5 or newer.
```sh
npm run seed    # demo data: 12 components, 4 loans (2 overdue)
npm start       # http://localhost:3001
npm test        # 12 tests
```

## Files
| File | Purpose |
|---|---|
| `server.js` | Starts the server |
| `src/app.js` | Routes, validation (USN regex, numbers), status codes, CSV export |
| `src/db.js` | Tables, queries, transactions for issue/return |
| `public/index.html` | Three tabs: Components, Issue & return, Reports |
| `tools/seed.js` | Demo data |
| `test/api.test.js` | 12 tests: add, search, issue, stock limits, USN, overdue, return, delete rules, CSV |

## Honest limits / next steps
- No login. Fine on one lab PC; for wider use add accounts (lab assistant vs HOD) and passwords.
- Next: email reminders for overdue items, barcode/QR scan of components, a history page per student.
