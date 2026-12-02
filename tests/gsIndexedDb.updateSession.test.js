import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createChromeStub } from './setup/chrome-stub.js';

// updateSession() is the once-a-second snapshot write. Before this change every call
// read the whole session back (to find its row id) and rewrote it even when nothing but
// the date had changed. The row id and a signature of the written content are cached;
// both must be invalidated by every path that removes or trims the row.

let originalChrome;
let gsIndexedDb;
let db;
let fetchSpy;

function makeSession(overrides = {}) {
  return {
    sessionId: '1700000000000',
    date: '2026-01-01T00:00:00.000Z',
    windows: [{
      id: 1,
      tabs: [{ id: 11, url: 'https://example.com', title: 'Example', pinned: false, favIconUrl: 'https://example.com/f.ico' }],
    }],
    tabGroups: [],
    ...overrides,
  };
}

beforeEach(async () => {
  originalChrome = globalThis.chrome;
  vi.resetModules();
  globalThis.chrome = createChromeStub();
  ({ gsIndexedDb } = await import('../src/js/gsIndexedDb.js'));

  db = {
    add: vi.fn(async () => 42),
    put: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
    clear: vi.fn(async () => undefined),
    getAllFromIndex: vi.fn(async () => [{ id: 42 }]),
  };
  vi.spyOn(gsIndexedDb, 'getDb').mockResolvedValue(db);
  fetchSpy = vi.spyOn(gsIndexedDb, 'fetchSessionBySessionId').mockResolvedValue(null);
});

afterEach(() => {
  vi.restoreAllMocks();
  globalThis.chrome = originalChrome;
});

describe('gsIndexedDb.updateSession: session write cache', () => {
  it('writes the first snapshot and skips an identical one, date aside', async () => {
    const first = makeSession();
    expect(await gsIndexedDb.updateSession(first)).toBe(true);
    expect(db.add).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const second = makeSession({ date: '2026-01-02T00:00:00.000Z' });
    expect(await gsIndexedDb.updateSession(second)).toBe(false);
    expect(db.add).toHaveBeenCalledTimes(1);
    expect(db.put).not.toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('always writes a saved session, even when the signature looks unchanged', async () => {
    const saved = makeSession({ sessionId: '_saved-session' });
    expect(await gsIndexedDb.updateSession(saved)).toBe(true);
    expect(await gsIndexedDb.updateSession(makeSession({ sessionId: '_saved-session' }))).toBe(true);

    expect(db.add).toHaveBeenCalledTimes(1);
    expect(db.put).toHaveBeenCalledTimes(1);
    expect(db.put.mock.calls[0][0]).toBe(gsIndexedDb.DB_SAVED_SESSIONS);
  });

  it('writes a changed snapshot with the cached row id, without reading it back', async () => {
    await gsIndexedDb.updateSession(makeSession());

    const changed = makeSession();
    changed.windows[0].tabs[0].title = 'Renamed';
    expect(await gsIndexedDb.updateSession(changed)).toBe(true);

    expect(db.put).toHaveBeenCalledTimes(1);
    expect(db.put.mock.calls[0][0]).toBe(gsIndexedDb.DB_CURRENT_SESSIONS);
    expect(db.put.mock.calls[0][1].id).toBe(42);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('treats pinned and favIconUrl changes as real changes', async () => {
    await gsIndexedDb.updateSession(makeSession());

    const pinnedChanged = makeSession();
    pinnedChanged.windows[0].tabs[0].pinned = true;
    expect(await gsIndexedDb.updateSession(pinnedChanged)).toBe(true);

    const faviconChanged = makeSession();
    faviconChanged.windows[0].tabs[0].favIconUrl = 'data:image/png;base64,AA==';
    expect(await gsIndexedDb.updateSession(faviconChanged)).toBe(true);
    expect(db.put).toHaveBeenCalledTimes(2);
  });

  it('reuses the row id of an existing row on the first write in a new context', async () => {
    fetchSpy.mockResolvedValueOnce({ id: 7, sessionId: '1700000000000' });
    expect(await gsIndexedDb.updateSession(makeSession())).toBe(true);

    expect(db.add).not.toHaveBeenCalled();
    expect(db.put.mock.calls[0][1].id).toBe(7);
  });

  it('forgets the row id when the session is deleted from history', async () => {
    await gsIndexedDb.updateSession(makeSession());
    await gsIndexedDb.removeSessionFromHistory('1700000000000');

    expect(db.delete).toHaveBeenCalledWith(gsIndexedDb.DB_CURRENT_SESSIONS, 42);

    // The row is gone, so the next snapshot has to look it up and add it again.
    expect(await gsIndexedDb.updateSession(makeSession())).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(db.add).toHaveBeenCalledTimes(2);
  });

  it('forgets every row id when the database is cleared', async () => {
    await gsIndexedDb.updateSession(makeSession());
    await gsIndexedDb.clearGsDatabase();

    expect(db.clear).toHaveBeenCalledTimes(2);
    expect(await gsIndexedDb.updateSession(makeSession())).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('does not trust the cache after a failed write', async () => {
    await gsIndexedDb.updateSession(makeSession());

    db.put.mockRejectedValueOnce(new Error('quota'));
    const changed = makeSession();
    changed.windows[0].tabs[0].url = 'https://example.org';
    expect(await gsIndexedDb.updateSession(changed)).toBe(false);

    expect(await gsIndexedDb.updateSession(changed)).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
