// IndexedDB 案例持久化
// 单个 store 保存完整 BpaCase(含面、图像、血滴、分析结果),dataURL 随案存储

import type { BpaCase } from './lib/types.ts';

const DB_NAME = 'bpa-reconstruction';
const DB_VERSION = 1;
const STORE = 'cases';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const req = fn(t.objectStore(STORE));
        req.onsuccess = () => resolve(req.result as T);
        req.onerror = () => reject(req.error);
        t.oncomplete = () => db.close();
      })
  );
}

export const caseDb = {
  async getAll(): Promise<BpaCase[]> {
    const list = await tx<BpaCase[]>('readonly', (s) => s.getAll());
    return list.sort((a, b) => b.updatedAt - a.updatedAt);
  },

  async get(id: string): Promise<BpaCase | undefined> {
    return tx<BpaCase | undefined>('readonly', (s) => s.get(id));
  },

  async put(c: BpaCase): Promise<void> {
    await tx('readwrite', (s) => s.put(c));
  },

  async delete(id: string): Promise<void> {
    await tx('readwrite', (s) => s.delete(id));
  },

  async clear(): Promise<void> {
    await tx('readwrite', (s) => s.clear());
  },
};
