import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gsUtils } from '../src/js/gsUtils.js';

// gsUtils.debounce() returned an arrow function that read `arguments` from debounce()
// itself, so every debounced call forwarded no arguments and bound `this` to the gsUtils
// module. options.js only uses it for handlers that ignore both, which is why it went
// unnoticed; the helper still promises to call func with the caller's arguments.

describe('gsUtils.debounce', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('calls func with the arguments of the call that settled the wait', () => {
    const func = vi.fn();
    const debounced = gsUtils.debounce(func, 200);

    debounced('first', 1);
    debounced('second', 2);
    expect(func).not.toHaveBeenCalled();

    vi.advanceTimersByTime(199);
    expect(func).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);

    expect(func).toHaveBeenCalledTimes(1);
    expect(func).toHaveBeenCalledWith('second', 2);
  });

  it('calls func with the this of the call it runs for', () => {
    const func = vi.fn();
    const debounced = gsUtils.debounce(func, 50);
    const context = { name: 'options page' };

    debounced.call(context, 'value');
    vi.advanceTimersByTime(50);

    expect(func).toHaveBeenCalledTimes(1);
    expect(func.mock.instances[0]).toBe(context);
    expect(func).toHaveBeenCalledWith('value');
  });

  it('runs once per quiet period, not once per call', () => {
    const func = vi.fn();
    const debounced = gsUtils.debounce(func, 100);

    for (let i = 0; i < 5; i++) {
      debounced(i);
      vi.advanceTimersByTime(99);
    }
    expect(func).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(func).toHaveBeenCalledTimes(1);
    expect(func).toHaveBeenCalledWith(4);

    debounced('later');
    vi.advanceTimersByTime(100);
    expect(func).toHaveBeenCalledTimes(2);
    expect(func).toHaveBeenLastCalledWith('later');
  });
});
