import { describe, expect, it, vi } from 'vitest';
import { hedge } from '../src/core/hedge';

const after = <T>(ms: number, value: T) => new Promise<T>((resolve) => setTimeout(resolve, ms, value));
const never = (signal: AbortSignal) =>
  new Promise<string>((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));

describe('hedge', () => {
  it('does not start the second attempt when the first answers in time', async () => {
    const second = vi.fn(async () => 'b');
    await expect(hedge([async () => 'a', second], 20)).resolves.toBe('a');
    await after(40, null);
    expect(second).not.toHaveBeenCalled();
  });

  it('takes the second source when the first hangs, and aborts the first', async () => {
    let firstSignal: AbortSignal | undefined;
    const first = (signal: AbortSignal) => never((firstSignal = signal));
    await expect(hedge([first, async () => 'b'], 10)).resolves.toBe('b');
    expect(firstSignal?.aborted).toBe(true);
  });

  it('starts the next attempt at once after a failure', async () => {
    const startedAt = performance.now();
    await expect(hedge([() => Promise.reject(new Error('x')), async () => 'b'], 5_000)).resolves.toBe('b');
    expect(performance.now() - startedAt).toBeLessThan(1_000);
  });

  it('hands a late success over for disposal', async () => {
    const discard = vi.fn();
    await expect(hedge([() => after(30, 'late'), async () => 'b'], 5, discard)).resolves.toBe('b');
    await after(50, null);
    expect(discard).toHaveBeenCalledWith('late');
  });

  it('rejects with every error in order when all fail', async () => {
    const failing = ['first', 'second'].map((m) => () => Promise.reject(new Error(m)));
    const err: AggregateError = await hedge(failing, 5).catch((e) => e);
    expect(err.errors.map((e: Error) => e.message)).toEqual(['first', 'second']);
  });
});
