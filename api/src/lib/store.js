// Storage layer. Uses Azure Table Storage when a connection string is set,
// otherwise an in-memory store (optionally persisted to a JSON file) for local dev.
const fs = require('fs');

const CONN = process.env.STORAGE_CONNECTION_STRING || process.env.AzureWebJobsStorage_Tables || '';
const DEV_FILE = process.env.DEV_DATA_FILE || '';

const TABLES = { users: 'QuizUsers', attempts: 'QuizAttempts' };

function encodeEntity(e) {
  // Table Storage only supports primitive types; JSON-encode objects/arrays.
  const out = {};
  for (const [k, v] of Object.entries(e)) {
    if (v !== null && typeof v === 'object') out[k + '__json'] = JSON.stringify(v);
    else if (v !== undefined) out[k] = v;
  }
  return out;
}

function decodeEntity(e) {
  if (!e) return null;
  const out = {};
  for (const [k, v] of Object.entries(e)) {
    if (k.startsWith('odata') || k === 'etag' || k === 'timestamp') continue;
    if (k.endsWith('__json')) out[k.slice(0, -6)] = JSON.parse(v);
    else out[k] = v;
  }
  return out;
}

// ---------------- Azure Table Storage ----------------
function azureStore() {
  const { TableClient } = require('@azure/data-tables');
  const clients = {};
  const ready = {};
  async function client(name) {
    if (!clients[name]) {
      clients[name] = TableClient.fromConnectionString(CONN, TABLES[name], { allowInsecureConnection: CONN.includes('127.0.0.1') });
      ready[name] = clients[name].createTable().catch((err) => {
        if (err.statusCode !== 409) throw err;
      });
    }
    await ready[name];
    return clients[name];
  }
  return {
    async get(table, pk, rk) {
      const c = await client(table);
      try {
        return decodeEntity(await c.getEntity(pk, rk));
      } catch (err) {
        if (err.statusCode === 404) return null;
        throw err;
      }
    },
    async insert(table, entity) {
      const c = await client(table);
      await c.createEntity(encodeEntity(entity));
    },
    async upsert(table, entity) {
      const c = await client(table);
      await c.upsertEntity(encodeEntity(entity), 'Replace');
    },
    async remove(table, pk, rk) {
      const c = await client(table);
      try {
        await c.deleteEntity(pk, rk);
      } catch (err) {
        if (err.statusCode !== 404) throw err;
      }
    },
    async list(table, pk) {
      const c = await client(table);
      const filter = pk ? `PartitionKey eq '${String(pk).replace(/'/g, "''")}'` : undefined;
      const rows = [];
      for await (const e of c.listEntities({ queryOptions: filter ? { filter } : {} })) rows.push(decodeEntity(e));
      return rows;
    },
  };
}

// ---------------- In-memory (local dev) ----------------
function memoryStore() {
  let db = { users: {}, attempts: {} };
  if (DEV_FILE && fs.existsSync(DEV_FILE)) db = JSON.parse(fs.readFileSync(DEV_FILE, 'utf8'));
  const save = () => DEV_FILE && fs.writeFileSync(DEV_FILE, JSON.stringify(db));
  const key = (e) => `${e.partitionKey}|${e.rowKey}`;
  const clone = (x) => (x ? JSON.parse(JSON.stringify(x)) : null);
  return {
    async get(table, pk, rk) {
      return clone(db[table][`${pk}|${rk}`]);
    },
    async insert(table, entity) {
      if (db[table][key(entity)]) {
        const err = new Error('Conflict');
        err.statusCode = 409;
        throw err;
      }
      db[table][key(entity)] = clone(entity);
      save();
    },
    async upsert(table, entity) {
      db[table][key(entity)] = clone(entity);
      save();
    },
    async remove(table, pk, rk) {
      delete db[table][`${pk}|${rk}`];
      save();
    },
    async list(table, pk) {
      return Object.values(db[table]).filter((e) => !pk || e.partitionKey === pk).map(clone);
    },
  };
}

module.exports = CONN ? azureStore() : memoryStore();
module.exports.mode = CONN ? 'azure' : 'memory';
