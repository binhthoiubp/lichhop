function hydrateTimestamps(obj) {
  if (obj === null || obj === undefined) return obj;
  if (Array.isArray(obj)) return obj.map(hydrateTimestamps);
  if (typeof obj === 'object') {
    if (typeof obj.__tsMs === 'number') {
      const ms = obj.__tsMs;
      return {
        toMillis: () => ms,
        toDate: () => new Date(ms),
      };
    }
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = hydrateTimestamps(v);
    }
    return out;
  }
  return obj;
}

export function getFirestore() {
  return { __local: true };
}

export function collection(_db, ...segments) {
  return { __type: 'collection', path: segments.join('/') };
}

export function doc(parent, ...segments) {
  if (parent && parent.__type === 'collection') {
    const id = segments[0] || `auto_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    return { __type: 'doc', id, path: `${parent.path}/${id}` };
  }
  const path = segments.join('/');
  const parts = path.split('/');
  return { __type: 'doc', id: parts[parts.length - 1], path };
}

export function where(field, op, value) {
  return { __constraint: 'where', field, op, value };
}

export function orderBy(field, dir = 'asc') {
  return { __constraint: 'orderBy', field, dir };
}

export function limit(count) {
  return { __constraint: 'limit', count };
}

export function query(colRef, ...constraints) {
  return { __type: 'query', colPath: colRef.path, constraints };
}

export function serverTimestamp() {
  return { __tsMs: Date.now() };
}

export async function getDoc(docRef) {
  const res = await fetch(`/_local_db/doc?path=${encodeURIComponent(docRef.path)}`);
  const json = await res.json();
  const data = json.exists ? hydrateTimestamps(json.data) : undefined;
  return {
    id: docRef.id,
    exists: () => Boolean(json.exists),
    data: () => data,
  };
}

export async function getDocs(refOrQuery) {
  const colPath = refOrQuery.__type === 'query' ? refOrQuery.colPath : refOrQuery.path;
  const constraints = refOrQuery.constraints || [];
  const filters = constraints.filter((c) => c.__constraint === 'where');
  const orderByList = constraints.filter((c) => c.__constraint === 'orderBy');
  const lim = constraints.find((c) => c.__constraint === 'limit')?.count || null;

  const res = await fetch('/_local_db/query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ colPath, filters, orderByList, limitCount: lim }),
  });
  const json = await res.json();
  const docs = (json.docs || []).map((d) => {
    const hydrated = hydrateTimestamps(d.data);
    return {
      id: d.id,
      exists: () => true,
      data: () => hydrated,
    };
  });
  return {
    docs,
    forEach: (fn) => docs.forEach(fn),
  };
}

export async function setDoc(docRef, data, options = {}) {
  await fetch(`/_local_db/doc?path=${encodeURIComponent(docRef.path)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data, merge: Boolean(options?.merge) }),
  });
}

export async function addDoc(colRef, data) {
  const res = await fetch('/_local_db/add', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ colPath: colRef.path, data }),
  });
  const json = await res.json();
  return { id: json.id };
}

export async function deleteDoc(docRef) {
  await fetch(`/_local_db/doc?path=${encodeURIComponent(docRef.path)}`, {
    method: 'DELETE',
  });
}
