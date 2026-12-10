/** Source-block partitioning: how a transfer payload maps onto blocks and symbols. */

export interface BlockPlan {
  symbolSize: number;
  transferLength: number;
  /** Total source symbols across all blocks. */
  totalSymbols: number;
  blockCount: number;
  /** Source symbols in each block. */
  blockK: Uint32Array;
  /** Index of each block's first symbol in the global symbol sequence. */
  blockStart: Uint32Array;
}

/**
 * Split `transferLength` bytes into symbols of `symbolSize` and group them into
 * `ceil(Kt / maxBlockSymbols)` blocks whose sizes differ by at most one symbol.
 */
export function makePlan(transferLength: number, symbolSize: number, maxBlockSymbols: number): BlockPlan {
  const totalSymbols = Math.ceil(transferLength / symbolSize);
  const blockCount = Math.ceil(totalSymbols / maxBlockSymbols);
  const blockK = new Uint32Array(blockCount);
  const blockStart = new Uint32Array(blockCount);
  if (blockCount > 0) {
    const small = Math.floor(totalSymbols / blockCount);
    const larger = totalSymbols % blockCount;
    let start = 0;
    for (let i = 0; i < blockCount; i++) {
      blockStart[i] = start;
      blockK[i] = small + (i < larger ? 1 : 0);
      start += blockK[i]!;
    }
  }
  return { symbolSize, transferLength, totalSymbols, blockCount, blockK, blockStart };
}
