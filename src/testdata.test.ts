import { describe, it, expect } from 'vitest';
import { parseHistory } from './api';
import snapshotTestnet from './testdata/snapshot_testnet.json';
import counterV1 from './testdata/counter_snapshot_v1.json';
import counterV2 from './testdata/counter_snapshot_v2.json';

// These are core's real snapshots from testdata/ (see src/testdata/README.md for origin).
describe('core testdata snapshots', () => {
  it('loads core testnet snapshot_testnet.json as a one-entry history', () => {
    const history = parseHistory(snapshotTestnet);

    expect(history.snapshots).toHaveLength(1);
    expect(history.snapshots[0].schema_version).toBe('2.0');
    expect(history.snapshots[0].network).toBe('testnet');
    expect(history.snapshots[0].functions.map(f => f.name)).toEqual(['balance_check', 'transfer_to_contract']);
    expect(history.snapshots[0].functions[1].cpu_instructions).toBe(218663);
  });

  it('loads core counter snapshots as a history ordered by generated_at', () => {
    const history = parseHistory([counterV2, counterV1]);

    expect(history.snapshots.map(s => s.generated_at)).toEqual([
      '2026-10-27T14:07:42Z',
      '2026-10-27T14:07:44Z',
    ]);
    expect(history.snapshots.map(s => s.functions[0].cpu_instructions)).toEqual([291573, 449005]);
  });
});
