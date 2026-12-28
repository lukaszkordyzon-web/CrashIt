import { describe, expect, it } from 'vitest';
import { type Ask, emptyCase } from './case';
import { demoCase } from './demo';
import { answered, askFor, ASKS, nextAsk } from './story';

describe('the story asks one question at a time', () => {
  it('leads through an empty case in order', () => {
    const c = emptyCase();
    const seen: Ask[] = [];
    expect(askFor(null, 'place', 'solve', c)).toBe('place');
    let a: Ask = 'place';
    const way: Ask[] = [a];
    while (a !== 'result') {
      seen.push(a);
      a = nextAsk(a, c, 'solve', seen);
      way.push(a);
      if (way.length > 20) break;
    }
    // nothing was answered: every question comes up once, then it returns to the first one skipped
    expect(way.slice(0, 13)).toEqual(ASKS.solve.slice(0, 13));
    expect(way[13]).toBe('car0');
  });
  it('a complete case goes back to the result after one phrase was changed', () => {
    const c = demoCase();
    expect(ASKS.solve.filter((a) => !answered(a, c, []))).toEqual(['more', 'result']);
    expect(nextAsk('car1', c, 'solve', ['more'])).toBe('result');
    c.vehicles[1].rest = null;
    expect(nextAsk('damage1', c, 'solve', ['more'])).toBe('rest1');
    expect(askFor(null, 'crash', 'solve', c)).toBe('rest1');
  });
  it('the other way of working asks for paths, not for the impact or damage', () => {
    const c = emptyCase();
    expect(nextAsk('weather', c, 'free', ['place', 'roads'])).toBe('car0');
    c.vehicles.forEach((v) => (v.modelId = 'vw-golf-7'));
    expect(nextAsk('car1', c, 'free', ['place'])).toBe('path0');
    expect(askFor('impact', 'crash', 'free', c)).toBe('path0');
  });
});
