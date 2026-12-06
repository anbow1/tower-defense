import { describe, it, expect } from 'vitest';
import { FrameGovernor } from '../src/render/frameGovernor';

/**
 * Feed exactly one one-second window of uniform `frameMs` frames and return
 * the sample result of that window (null when no step happened). Because the
 * frame times are integers the window fills deterministically after
 * ceil(1000 / frameMs) frames, and the governor resets its window on
 * evaluation, so each call leaves a clean slate for the next.
 */
function feedOneWindow(g: FrameGovernor, frameMs: number): number | null {
  const frames = Math.ceil(1000 / frameMs);
  let result: number | null = null;
  for (let i = 0; i < frames; i++) {
    const r = g.sample(frameMs);
    if (r !== null) result = r;
  }
  return result;
}

describe('FrameGovernor', () => {
  it('returns null until a full second of frames is collected', () => {
    const g = new FrameGovernor();
    expect(g.sample(16)).toBeNull();
    expect(g.sample(16)).toBeNull();
    expect(g.sample(16)).toBeNull();
  });

  it('steps down one step when a second is slow (p70 > 20ms)', () => {
    const g = new FrameGovernor();
    expect(g.scale).toBe(1);
    expect(feedOneWindow(g, 30)).toBe(0.85);
    expect(g.scale).toBe(0.85);
  });

  it('keeps stepping down on consecutive slow seconds', () => {
    const g = new FrameGovernor();
    const seq: Array<number | null> = [];
    for (let i = 0; i < 6; i++) seq.push(feedOneWindow(g, 30));
    // Four step-downs to the bottom (0.5), then null once already there.
    expect(seq.filter((x) => x !== null)).toEqual([0.85, 0.7, 0.6, 0.5]);
    expect(g.scale).toBe(0.5);
  });

  it('steps up only after 8 consecutive fast seconds (p70 < 12ms)', () => {
    const g = new FrameGovernor();
    feedOneWindow(g, 30); // step down to 0.85
    expect(g.scale).toBe(0.85);
    for (let i = 0; i < 7; i++) {
      expect(feedOneWindow(g, 8)).toBeNull(); // fast streak 1..7
      expect(g.scale).toBe(0.85);
    }
    expect(feedOneWindow(g, 8)).toBe(1); // fast streak 8 -> step up
    expect(g.scale).toBe(1);
  });

  it('does not step up before 8 fast seconds have passed', () => {
    const g = new FrameGovernor();
    feedOneWindow(g, 30); // 0.85
    for (let i = 0; i < 7; i++) feedOneWindow(g, 8);
    expect(g.scale).toBe(0.85); // only 7 fast seconds so far
  });

  it('never steps past the bottom step', () => {
    const g = new FrameGovernor([1, 0.5]);
    expect(feedOneWindow(g, 30)).toBe(0.5); // 1 -> 0.5
    expect(g.scale).toBe(0.5);
    expect(feedOneWindow(g, 30)).toBeNull(); // already at the bottom
    expect(feedOneWindow(g, 30)).toBeNull();
    expect(g.scale).toBe(0.5);
  });

  it('never steps past the top step', () => {
    const g = new FrameGovernor([1, 0.5]);
    feedOneWindow(g, 30); // 1 -> 0.5
    for (let i = 0; i < 8; i++) feedOneWindow(g, 8); // 0.5 -> 1
    expect(g.scale).toBe(1);
    // More fast seconds cannot climb above the top.
    expect(feedOneWindow(g, 8)).toBeNull();
    expect(g.scale).toBe(1);
  });

  it('stays put in the dead band (12ms <= p70 <= 20ms)', () => {
    const g = new FrameGovernor();
    feedOneWindow(g, 30); // 0.85
    expect(feedOneWindow(g, 16)).toBeNull(); // 12 < 16 < 20
    expect(g.scale).toBe(0.85);
  });

  it('resets the fast streak when a second is not fast', () => {
    const g = new FrameGovernor();
    feedOneWindow(g, 30); // 0.85
    for (let i = 0; i < 4; i++) feedOneWindow(g, 8); // streak 4
    feedOneWindow(g, 16); // dead band resets streak to 0
    for (let i = 0; i < 4; i++) feedOneWindow(g, 8); // streak 4 again
    expect(g.scale).toBe(0.85); // never reached 8 in a row
  });

  it('stops stepping up for good after stepping down within 15s of a step up', () => {
    const g = new FrameGovernor();
    feedOneWindow(g, 30); // 1 -> 0.85
    for (let i = 0; i < 8; i++) feedOneWindow(g, 8); // 0.85 -> 1
    expect(g.scale).toBe(1);
    // 16 window seconds of mixed frames pass (a few slow, mostly fast, so no
    // extra step down) and then one slow second: within 15 collected seconds
    // of the step up (16s of frame time at p70 16ms), so it locks stepping up.
    for (let i = 0; i < 13; i++) feedOneWindow(g, 16);
    feedOneWindow(g, 30);
    expect(g.scale).toBe(0.85);
    // Even after long fast stretches it never climbs back.
    for (let i = 0; i < 20; i++) feedOneWindow(g, 8);
    expect(g.scale).toBe(0.85);
    // Slow again: it still steps down normally.
    expect(feedOneWindow(g, 30)).toBe(0.7);
    expect(g.scale).toBe(0.7);
  });

  it('may step up again after a step down more than 15s past the step up', () => {
    const g = new FrameGovernor();
    feedOneWindow(g, 30); // 1 -> 0.85
    for (let i = 0; i < 8; i++) feedOneWindow(g, 8); // 0.85 -> 1
    expect(g.scale).toBe(1);
    // 16 window seconds of fast frames pass with no slow second: past the
    // window, so a later step down does not lock.
    for (let i = 0; i < 16; i++) feedOneWindow(g, 8);
    feedOneWindow(g, 30); // slow, but >15s after the step up: no lock
    expect(g.scale).toBe(0.85);
    for (let i = 0; i < 8; i++) feedOneWindow(g, 8); // 0.85 -> 1 again
    expect(g.scale).toBe(1);
  });
});