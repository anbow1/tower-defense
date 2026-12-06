import { describe, it, expect } from 'vitest';
import { Wallet, Score } from '../src/logic/economy';

describe('Wallet', () => {
  it('starts with the given points', () => {
    expect(new Wallet(100).points).toBe(100);
    expect(new Wallet(0).points).toBe(0);
  });

  it('canAfford is true at exactly the cost', () => {
    const wallet = new Wallet(50);
    expect(wallet.canAfford(50)).toBe(true);
    expect(wallet.canAfford(51)).toBe(false);
  });

  it('spend deducts the cost and returns true', () => {
    const wallet = new Wallet(100);
    expect(wallet.spend(60)).toBe(true);
    expect(wallet.points).toBe(40);
  });

  it('spend fails without enough points and changes nothing', () => {
    const wallet = new Wallet(30);
    expect(wallet.spend(50)).toBe(false);
    expect(wallet.points).toBe(30);
  });

  it('earn adds points', () => {
    const wallet = new Wallet(10);
    wallet.earn(25);
    expect(wallet.points).toBe(35);
  });

  it('earn ignores negative, zero and NaN amounts', () => {
    const wallet = new Wallet(10);
    wallet.earn(-5);
    wallet.earn(0);
    wallet.earn(Number.NaN);
    expect(wallet.points).toBe(10);
  });
});

describe('Score', () => {
  it('starts at zero and accumulates', () => {
    const score = new Score();
    expect(score.total).toBe(0);
    score.add(120);
    score.add(80);
    expect(score.total).toBe(200);
  });

  it('never decreases on negative amounts', () => {
    const score = new Score();
    score.add(100);
    score.add(-500);
    expect(score.total).toBe(100);
  });

  it('is independent from the wallet', () => {
    const wallet = new Wallet(100);
    const score = new Score();
    score.add(100);
    wallet.spend(100);
    expect(wallet.points).toBe(0);
    expect(score.total).toBe(100);
  });
});