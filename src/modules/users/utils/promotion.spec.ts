import { isRolloverDue, needsProfileConfirmation } from './promotion';

/**
 * The promotion rule, which decides what every student can see. Pure functions,
 * so they are tested directly rather than through a request.
 */
describe('promotion', () => {
  /**
   * The regression this guards: an account seen BEFORE the moment arrived
   * used to be stamped with the upcoming rollover, which made it equal to
   * the schedule and therefore never due. Two real students were skipped.
   */
  it('is still due for an account that was seen before the moment arrived', () => {
    const scheduled = new Date('2026-10-04T08:00:00Z');
    const after = new Date('2026-10-04T08:04:00Z');
    // Visited at 07:55 and nothing was recorded — the stamp stays null.
    expect(isRolloverDue(scheduled, null, after)).toBe(true);
  });

  it('does not apply a rollover that fired before the account existed', () => {
    const scheduled = new Date('2026-10-04T08:00:00Z');
    const after = new Date('2026-10-04T09:00:00Z');
    const createdLater = new Date('2026-10-04T08:30:00Z');
    expect(isRolloverDue(scheduled, null, after, createdLater)).toBe(false);
  });

  it('does apply a rollover that fired after the account existed', () => {
    const scheduled = new Date('2026-10-04T08:00:00Z');
    const after = new Date('2026-10-04T09:00:00Z');
    const createdEarlier = new Date('2026-09-01T00:00:00Z');
    expect(isRolloverDue(scheduled, null, after, createdEarlier)).toBe(true);
  });

  describe('isRolloverDue', () => {
    const scheduled = new Date('2026-09-16T07:31:00Z');
    const before = new Date('2026-09-16T07:30:00Z');
    const after = new Date('2026-09-16T07:32:00Z');

    it('is not due when nothing is scheduled', () => {
      expect(isRolloverDue(null, null, after)).toBe(false);
    });

    it('is not due before the moment arrives', () => {
      expect(isRolloverDue(scheduled, null, before)).toBe(false);
    });

    it('is due once it has passed and the student has never had one', () => {
      expect(isRolloverDue(scheduled, null, after)).toBe(true);
    });

    it('is not due twice for the same rollover', () => {
      expect(isRolloverDue(scheduled, scheduled, after)).toBe(false);
    });

    it('is due again for a LATER rollover in the same academic year', () => {
      // The case the old year-counting rule could not express: two dates inside
      // one year are the same number to it, so the second one moved nobody.
      const earlier = new Date('2026-09-16T07:20:00Z');
      expect(isRolloverDue(scheduled, earlier, after)).toBe(true);
    });

    it('ignores a rollover older than the one already applied', () => {
      // Re-scheduling backwards must not re-run something already done.
      const older = new Date('2026-09-01T00:00:00Z');
      expect(isRolloverDue(older, scheduled, after)).toBe(false);
    });
  });

  describe('needsProfileConfirmation', () => {
    const scheduled = new Date('2026-09-16T07:31:00Z');
    const after = new Date('2026-09-16T07:32:00Z');
    const created = new Date('2025-09-01T00:00:00Z');

    it.each([1, 2, 3, 4])(
      'asks a year %i student again once the date passes',
      (year) => {
        expect(
          needsProfileConfirmation(scheduled, null, year, created, after),
        ).toBe(true);
      },
    );

    it('never asks a year 5 student', () => {
      expect(needsProfileConfirmation(scheduled, null, 5, created, after)).toBe(
        false,
      );
    });

    it('does not ask before the date', () => {
      const before = new Date('2026-09-16T07:30:00Z');
      expect(
        needsProfileConfirmation(scheduled, null, 3, created, before),
      ).toBe(false);
    });

    it('asks once: not again after they have answered', () => {
      expect(
        needsProfileConfirmation(scheduled, scheduled, 3, created, after),
      ).toBe(false);
    });

    it('leaves an incomplete profile to the ordinary welcome prompt', () => {
      expect(
        needsProfileConfirmation(scheduled, null, null, created, after),
      ).toBe(false);
    });

    it('does not ask an account created after the date', () => {
      const createdLater = new Date('2026-09-16T07:31:30Z');
      expect(
        needsProfileConfirmation(scheduled, null, 3, createdLater, after),
      ).toBe(false);
    });
  });
});
