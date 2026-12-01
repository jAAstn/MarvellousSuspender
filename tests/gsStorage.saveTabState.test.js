import { afterEach, describe, expect, it, vi } from 'vitest';
import { gsStorage } from '../src/js/gsStorage.js';

// H5: saveTabState() used to start saveStorage() without awaiting or returning it. A
// caller could not wait for persistence, and a failed write became an unhandled
// rejection. These cases pin the awaited contract.

function deferred() {
  let resolveWrite;
  let rejectWrite;
  const promise = new Promise((resolve, reject) => {
    resolveWrite = resolve;
    rejectWrite = reject;
  });
  return { promise, resolve: resolveWrite, reject: rejectWrite };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('gsStorage.saveTabState', () => {
  it('resolves only after the session write settles', async () => {
    const write = deferred();
    vi.spyOn(gsStorage, 'saveStorage').mockReturnValue(write.promise);
    let settled = false;
    const saving = gsStorage.saveTabState(7, { a: 1 }).then(() => {
      settled = true;
      return undefined;
    });

    await Promise.resolve();
    expect(gsStorage.saveStorage).toHaveBeenCalledWith('session', 'gsTab7', { a: 1 });
    expect(settled).toBe(false);

    write.resolve();
    await saving;
    expect(settled).toBe(true);
  });

  it('propagates a failed session write to the caller', async () => {
    const write = deferred();
    vi.spyOn(gsStorage, 'saveStorage').mockReturnValue(write.promise);
    const saving = gsStorage.saveTabState(7, { a: 1 });

    write.reject(new Error('session write failed'));

    await expect(saving).rejects.toThrow('session write failed');
  });
});
