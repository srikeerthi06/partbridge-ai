/* eslint-disable require-jsdoc */
/**
 * Minimal in-memory stand-in for the parts of firebase-admin Firestore that
 * PARTBRIDGE uses. It lets the Cloud Function logic run in environments
 * where the real Firestore Emulator is unavailable. It is NOT a substitute
 * for emulator testing: security rules and index behaviour are not modelled.
 */
const Module = require("node:module");
const crypto = require("node:crypto");

class Timestamp {
  constructor(ms) {
    this.ms = ms;
  }
  static fromMillis(ms) {
    return new Timestamp(ms);
  }
  static now() {
    return new Timestamp(Date.now());
  }
  toMillis() {
    return this.ms;
  }
}
const SERVER_TS = {__serverTimestamp: true};
const FieldValue = {serverTimestamp: () => SERVER_TS};

function prepare(value, path) {
  if (value === undefined) {
    throw new Error(`Firestore rejects undefined value at ${path}`);
  }
  if (value === null || typeof value !== "object") return value;
  if (value === SERVER_TS) return Timestamp.now();
  if (value instanceof Timestamp) return new Timestamp(value.ms);
  if (Array.isArray(value)) {
    return value.map((v, i) => prepare(v, `${path}[${i}]`));
  }
  const out = {};
  Object.keys(value).forEach((k) => {
    out[k] = prepare(value[k], `${path}.${k}`);
  });
  return out;
}
const clone = (v) => prepare(v, "$");

function ordered(a) {
  return a instanceof Timestamp ? a.ms : a;
}

class FakeDb {
  constructor() {
    this.docs = new Map();
  }
  reset() {
    this.docs.clear();
  }
  collection(path) {
    return new CollectionRef(this, path);
  }
  doc(path) {
    return new DocRef(this, path);
  }
  snapshot(path) {
    const rec = this.docs.get(path);
    return {
      id: path.split("/").pop(),
      ref: new DocRef(this, path),
      exists: !!rec,
      data: () => (rec ? clone(rec.data) : undefined),
    };
  }
  version(path) {
    const rec = this.docs.get(path);
    return rec ? rec.version : 0;
  }
  put(path, data) {
    const prev = this.docs.get(path);
    this.docs.set(path, {data, version: (prev ? prev.version : 0) + 1});
  }
  async runTransaction(fn) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tx = new Transaction(this);
      const result = await fn(tx);
      if (tx.commit()) return result;
    }
    throw new Error("Transaction contention: too many retries");
  }
}

class DocRef {
  constructor(db, path) {
    this.db = db;
    this.path = path;
    this.id = path.split("/").pop();
  }
  collection(name) {
    return new CollectionRef(this.db, `${this.path}/${name}`);
  }
  async get() {
    return this.db.snapshot(this.path);
  }
  async set(data) {
    this.db.put(this.path, clone(data));
  }
  async create(data) {
    if (this.db.docs.has(this.path)) throw codeError(6, "already exists");
    this.db.put(this.path, clone(data));
  }
  async update(data) {
    const rec = this.db.docs.get(this.path);
    if (!rec) throw codeError(5, "not found");
    this.db.put(this.path, Object.assign({}, rec.data, clone(data)));
  }
  async delete() {
    this.db.docs.delete(this.path);
  }
}

function codeError(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

class Query {
  constructor(db, colPath, filters, order, lim) {
    this.db = db;
    this.colPath = colPath;
    this.filters = filters || [];
    this.order = order || null;
    this.lim = lim || null;
  }
  where(field, op, value) {
    return new Query(this.db, this.colPath,
        this.filters.concat([{field, op, value}]), this.order, this.lim);
  }
  orderBy(field, dir) {
    return new Query(this.db, this.colPath, this.filters,
        {field, dir: dir || "asc"}, this.lim);
  }
  limit(n) {
    return new Query(this.db, this.colPath, this.filters, this.order, n);
  }
  matches(data) {
    return this.filters.every(({field, op, value}) => {
      const v = data[field];
      if (op === "==") return v === value;
      if (op === "array-contains") return Array.isArray(v) && v.includes(value);
      if (op === "array-contains-any") {
        return Array.isArray(v) && v.some((x) => value.includes(x));
      }
      throw new Error(`Unsupported operator ${op}`);
    });
  }
  async get() {
    const prefix = `${this.colPath}/`;
    let snaps = [];
    for (const [path, rec] of this.db.docs.entries()) {
      if (!path.startsWith(prefix)) continue;
      if (path.slice(prefix.length).includes("/")) continue;
      if (this.matches(rec.data)) snaps.push(this.db.snapshot(path));
    }
    if (this.order) {
      const {field, dir} = this.order;
      const sign = dir === "desc" ? -1 : 1;
      snaps.sort((a, b) => {
        const x = ordered(a.data()[field]);
        const y = ordered(b.data()[field]);
        return x < y ? -sign : x > y ? sign : 0;
      });
    }
    if (this.lim !== null) snaps = snaps.slice(0, this.lim);
    return {
      docs: snaps, size: snaps.length, empty: snaps.length === 0,
      forEach: (fn) => snaps.forEach(fn),
    };
  }
}

class CollectionRef extends Query {
  constructor(db, path) {
    super(db, path);
    this.path = path;
  }
  doc(id) {
    return new DocRef(this.db, `${this.path}/${id || crypto.randomUUID()}`);
  }
  async add(data) {
    const ref = this.doc();
    await ref.set(data);
    return ref;
  }
}

class Transaction {
  constructor(db) {
    this.db = db;
    this.reads = new Map();
    this.ops = [];
  }
  async get(ref) {
    if (this.ops.length > 0) {
      throw new Error("Firestore transactions require all reads first");
    }
    if (!(ref instanceof DocRef)) throw new Error("tx.get supports docs");
    await Promise.resolve();
    this.reads.set(ref.path, this.db.version(ref.path));
    return this.db.snapshot(ref.path);
  }
  create(ref, data) {
    this.ops.push({op: "create", ref, data: clone(data)});
  }
  set(ref, data) {
    this.ops.push({op: "set", ref, data: clone(data)});
  }
  update(ref, data) {
    this.ops.push({op: "update", ref, data: clone(data)});
  }
  delete(ref) {
    this.ops.push({op: "delete", ref});
  }
  commit() {
    for (const [path, version] of this.reads) {
      if (this.db.version(path) !== version) return false;
    }
    const overlay = new Map();
    const current = (p) => (overlay.has(p) ? overlay.get(p) :
      (this.db.docs.has(p) ? this.db.docs.get(p).data : undefined));
    for (const o of this.ops) {
      const p = o.ref.path;
      const cur = current(p);
      if (o.op === "create") {
        if (cur !== undefined) throw codeError(6, "already exists");
        overlay.set(p, o.data);
      } else if (o.op === "update") {
        if (cur === undefined) throw codeError(5, "not found");
        overlay.set(p, Object.assign({}, cur, o.data));
      } else if (o.op === "set") {
        overlay.set(p, o.data);
      } else {
        overlay.set(p, undefined);
      }
    }
    for (const [p, data] of overlay) {
      if (data === undefined) this.db.docs.delete(p);
      else this.db.put(p, data);
    }
    return true;
  }
}

function install() {
  const db = new FakeDb();
  const mocks = {
    "firebase-admin/firestore": {
      getFirestore: () => db, FieldValue, Timestamp,
    },
    "firebase-admin/app": {
      initializeApp: () => ({}), deleteApp: async () => {},
    },
    "firebase-admin/storage": {
      getStorage: () => ({bucket: () => {
        throw new Error("Storage is not available in the fake.");
      }}),
    },
  };
  const original = Module._load;
  Module._load = function(request, ...rest) {
    if (Object.prototype.hasOwnProperty.call(mocks, request)) {
      return mocks[request];
    }
    return original.call(this, request, ...rest);
  };
  return db;
}

module.exports = {install};
