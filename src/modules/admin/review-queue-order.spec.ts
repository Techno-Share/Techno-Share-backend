import { sortQueueNewestFirst } from './admin.service';

/**
 * The approvals queue must put the newest submission first, whether it is a
 * new upload or a file added to an upload that was already approved. Those
 * two used to be concatenated, so an added file always sat at the bottom.
 */
describe('review queue order', () => {
  const row = (group_id: string, uploaded_at: string, id = group_id) => ({
    id,
    group_id,
    uploaded_at: new Date(uploaded_at),
  });

  it('puts a file added today above a new upload from yesterday', () => {
    const newUpload = row('upload-new', '2026-11-20T09:00:00Z');
    const addedFile = row('upload-old', '2026-11-21T09:00:00Z');

    // The order the two queries produced: new uploads, then added files.
    const sorted = sortQueueNewestFirst([newUpload, addedFile]);

    expect(sorted.map((r) => r.group_id)).toEqual(['upload-old', 'upload-new']);
  });

  it('keeps the files of one submission together, placed by the newest', () => {
    const sorted = sortQueueNewestFirst([
      row('a', '2026-11-19T00:00:00Z', 'a1'),
      row('b', '2026-11-20T00:00:00Z', 'b1'),
      row('a', '2026-11-21T00:00:00Z', 'a2'),
    ]);

    expect(sorted.map((r) => r.id)).toEqual(['a1', 'a2', 'b1']);
  });

  it('keeps the query order for equal times', () => {
    const at = '2026-11-21T00:00:00Z';
    const sorted = sortQueueNewestFirst([row('x', at), row('y', at)]);
    expect(sorted.map((r) => r.group_id)).toEqual(['x', 'y']);
  });

  it('accepts dates as ISO strings too', () => {
    const sorted = sortQueueNewestFirst([
      { group_id: 'old', uploaded_at: '2026-01-01T00:00:00Z' },
      { group_id: 'new', uploaded_at: '2026-11-01T00:00:00Z' },
    ]);
    expect(sorted[0].group_id).toBe('new');
  });
});
