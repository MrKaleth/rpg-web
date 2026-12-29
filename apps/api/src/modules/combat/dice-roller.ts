import { randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { DiceRoller } from '@rpg/engine';

@Injectable()
export class ServerDiceRoller implements DiceRoller {
  roll(sides: number): number {
    return randomInt(1, sides + 1);
  }
}
