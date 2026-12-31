// Random number generator of main.exe (scripts/game_rng.py). State: dword at DS:0xC6F4.
// 19f6:00a2 rand(), 19f6:00ca srand(AX), 19f6:00d4 random(AX): AX == 0 gives 0 without a draw.
export const STATE_DS = 0xC6F4;

export class GameRng {
  state: number;

  constructor(state = 0) { this.state = state >>> 0; }

  srand(seed: number): void { this.state = seed & 0xFFFF; }

  rand(): number {
    this.state = (Math.imul(this.state, 0x41C64E6D) + 0x3039) >>> 0;
    return this.state >>> 16 & 0x7FFF;
  }

  random(n: number): number {
    n &= 0xFFFF;
    return n ? this.rand() % n : 0;
  }
}
