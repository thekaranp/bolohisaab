import { SavedTransaction } from '../types/ledger';

const DB_NAME = 'bolohisab_ledger_db_v1';
const DB_VERSION = 1;
const STORE_NAME = 'transactions';

function openLedgerDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available in this browser environment.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
        store.createIndex('dateISO', 'dateISO', { unique: false });
        store.createIndex('type', 'type', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open IndexedDB.'));
  });
}

export async function getAllSavedTransactions(): Promise<SavedTransaction[]> {
  const db = await openLedgerDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();

    req.onsuccess = () => {
      const items: SavedTransaction[] = Array.isArray(req.result) ? req.result : [];
      items.sort((a, b) => b.createdAt - a.createdAt);
      resolve(items);
    };
    req.onerror = () => reject(req.error || new Error('Failed to read transactions from IndexedDB.'));
    tx.oncomplete = () => db.close();
  });
}

export async function saveTransactionsBatch(entries: SavedTransaction[]): Promise<void> {
  if (!entries.length) {
    throw new Error('No transactions provided to save.');
  }

  for (const entry of entries) {
    if (typeof entry.amount !== 'number' || isNaN(entry.amount) || entry.amount <= 0) {
      throw new Error(`Invalid amount for transaction "${entry.category}". Amount must be greater than ₹0.`);
    }
  }

  const db = await openLedgerDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);

    for (const entry of entries) {
      store.put(entry);
    }

    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to persist transactions to local database.'));
    };
  });
}

export async function updateSingleTransaction(entry: SavedTransaction): Promise<void> {
  if (typeof entry.amount !== 'number' || isNaN(entry.amount) || entry.amount <= 0) {
    throw new Error('Transaction amount must be a valid number greater than ₹0.');
  }
  await saveTransactionsBatch([{ ...entry, updatedAt: Date.now() }]);
}

export async function deleteSingleTransaction(id: string): Promise<void> {
  const db = await openLedgerDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.delete(id);

    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to delete transaction.'));
    };
  });
}

export async function clearAllTransactions(): Promise<void> {
  const db = await openLedgerDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.clear();

    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to clear ledger transactions.'));
    };
  });
}
