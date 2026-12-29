import type { DiceRoller } from '../../src/index.js';

type ExpectedRoll = number | { sides: number; value: number };

export class SequenceDiceRoller implements DiceRoller {
  consumed = 0;

  constructor(private readonly sequence: readonly ExpectedRoll[]) {}

  roll(sides: number): number {
    const expected = this.sequence[this.consumed];
    if (expected === undefined) throw new Error(`Exhausted dice sequence at d${sides}`);
    if (typeof expected !== 'number' && expected.sides !== sides) {
      throw new Error(`Expected d${expected.sides}, received d${sides}`);
    }
    const value = typeof expected === 'number' ? expected : expected.value;
    if (!Number.isInteger(value) || value < 1 || value > sides) {
      throw new Error(`Invalid result ${value} for d${sides}`);
    }
    this.consumed++;
    return value;
  }

  assertExhausted(): void {
    if (this.consumed !== this.sequence.length) throw new Error('Unconsumed dice rolls');
  }
}
