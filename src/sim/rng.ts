// Seeded RNG (mulberry32). State is a single uint32 so it saves cleanly.
export class Rng {
  constructor(public state: number) {
    this.state = state >>> 0;
  }

  next(): number {
    let t = (this.state = (this.state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  int(min: number, maxExclusive: number): number {
    return min + Math.floor(this.next() * (maxExclusive - min));
  }

  pick<T>(list: readonly T[]): T {
    return list[this.int(0, list.length)];
  }
}

export function randomSeed(): number {
  return (Math.random() * 2 ** 32) >>> 0;
}
