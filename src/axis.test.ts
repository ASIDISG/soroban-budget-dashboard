import { describe, it, expect, beforeEach } from 'vitest';
import { computeAxis, hasExtremeValue, loadAxisModes, logUseful, niceStep, saveAxisModes } from './axis';
import type { AxisMode } from './axis';

describe('niceStep', () => {
  it.each([
    [0.3, 1],
    [1, 1],
    [1.5, 2],
    [3, 5],
    [7, 10],
    [12, 20],
    [240_000, 500_000],
    [0, 1],
  ])('turns %d into %d', (raw, step) => {
    expect(niceStep(raw)).toBe(step);
  });
});

describe('computeAxis', () => {
  it.each<[string, (number | null)[], AxisMode, [number, number], number[]]>([
    ['one value from zero', [7], 'zero', [0, 8], [0, 2, 4, 6, 8]],
    ['one value fitted sits in the middle', [1_000_000], 'fit', [900_000, 1_100_000], [900_000, 950_000, 1_000_000, 1_050_000, 1_100_000]],
    ['equal values fitted', [3, 3, 3], 'fit', [1, 5], [1, 2, 3, 4, 5]],
    ['all zeros', [0, 0], 'zero', [0, 1], [0, 1]],
    ['all zeros fitted', [0, 0], 'fit', [0, 1], [0, 1]],
    ['zeros and values fitted start at zero', [0, 40, 80], 'fit', [0, 100], [0, 20, 40, 60, 80, 100]],
    ['gaps are ignored', [null, 100, null, 104], 'fit', [99, 105], [99, 100, 101, 102, 103, 104, 105]],
    ['room above a value on a tick', [0, 100], 'zero', [0, 150], [0, 50, 100, 150]],
    ['a small change from zero', [1_000_000, 1_010_000], 'zero', [0, 1_500_000], [0, 500_000, 1_000_000, 1_500_000]],
    ['a small change fitted', [1_000_000, 1_010_000], 'fit', [995_000, 1_015_000], [995_000, 1_000_000, 1_005_000, 1_010_000, 1_015_000]],
    ['small entry counts never get fractions', [1, 2], 'fit', [0, 3], [0, 1, 2, 3]],
  ])('%s', (_name, values, mode, domain, ticks) => {
    expect(computeAxis(values, mode)).toEqual({ domain, ticks });
  });

  it('returns null when nothing was measured', () => {
    expect(computeAxis([], 'zero')).toBeNull();
    expect(computeAxis([null, null], 'log')).toBeNull();
  });

  it('keeps every tick a whole number', () => {
    for (const mode of ['zero', 'fit'] as const) {
      for (const values of [[1, 2, 3], [5], [0, 1], [2, 3, 4, 5, 6, 7]]) {
        expect(computeAxis(values, mode)!.ticks.every(Number.isInteger)).toBe(true);
      }
    }
  });

  it('keeps every value inside the range', () => {
    const values = [12, 980, 40_000_000, 0, 77];
    for (const mode of ['zero', 'fit', 'log'] as const) {
      const [low, high] = computeAxis(values, mode)!.domain;
      expect(values.every(v => v >= low && v <= high)).toBe(true);
    }
  });

  it('uses powers of ten on a log axis and keeps zero', () => {
    expect(computeAxis([0, 30, 40_000_000], 'log')).toEqual({
      domain: [0, 100_000_000],
      ticks: [0, 10, 100, 1_000, 10_000, 100_000, 1_000_000, 10_000_000, 100_000_000],
    });
    expect(computeAxis([300, 45_000], 'log')).toEqual({ domain: [100, 100_000], ticks: [100, 1_000, 10_000, 100_000] });
  });

  it('falls back to a linear axis when log would not help', () => {
    expect(computeAxis([5, 6], 'log')).toEqual(computeAxis([5, 6], 'zero'));
  });
});

describe('logUseful', () => {
  it.each<[(number | null)[], boolean]>([
    [[100, 999], false],
    [[100, 1_000], true],
    [[0, 0], false],
    [[0, 9], false],
    [[0, 10], true],
    [[null, 1, null, 40_000_000], true],
    [[], false],
  ])('%j → %s', (values, useful) => {
    expect(logUseful(values)).toBe(useful);
  });
});

describe('hasExtremeValue', () => {
  it.each<[(number | null)[], boolean]>([
    [[100, 110, 120, 40_000_000], true],
    [[100, 110, 120, 2_000], false],
    [[100, 40_000_000], false],
    [[0, 0, 0, 50], true],
    [[null, 5, null, 5, 5], false],
  ])('%j → %s', (values, extreme) => {
    expect(hasExtremeValue(values)).toBe(extreme);
  });
});

describe('saved axis modes', () => {
  beforeEach(() => localStorage.clear());

  it('round-trips through this browser', () => {
    saveAxisModes({ cpu: 'log', entries: 'fit' });
    expect(loadAxisModes()).toEqual({ cpu: 'log', entries: 'fit' });
  });

  it('ignores unreadable or unknown values', () => {
    localStorage.setItem('budgetgate.axisModes', '{"cpu":"cubic","bytes":"fit"}');
    expect(loadAxisModes()).toEqual({ bytes: 'fit' });
    localStorage.setItem('budgetgate.axisModes', 'not json');
    expect(loadAxisModes()).toEqual({});
    localStorage.setItem('budgetgate.axisModes', 'null');
    expect(loadAxisModes()).toEqual({});
  });
});
