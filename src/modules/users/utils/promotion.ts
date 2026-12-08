/**
 * Students move up a year when an admin schedules a promotion. This module owns
 * that rule; nothing else should reason about the date.
 *
 * Once the scheduled moment passes, every student is asked for their
 * department and year again, on their next visit, through the welcome page —
 * nobody is advanced automatically. The institute's year does not move every
 * student the same way (some repeat a year, some change department, Foundation
 * students join one), so the student says where they are now rather than the
 * server guessing.
 *
 * Final-year students are not asked: there is no year after 5.
 *
 * The question is lazy, asked on the student's next visit rather than by a
 * batch job at the moment itself, because it needs an answer only they can
 * give. isRolloverDue compares stored state, so it can be asked any number of
 * times and corrects itself.
 */

/** The last year of any department. Students in it are not asked again. */
export const FINAL_YEAR = 5;

/**
 * Whether a student is owed the manually scheduled rollover.
 *
 * An admin schedules one instant and every student advances once when it
 * passes. The student's own stamp records which rollover they have already had,
 * so a second one can be scheduled inside the same academic year — something
 * the year-counting rule could not express, because two dates in one year are
 * the same number to it. That is why setting a new date used to advance nobody.
 *
 * Pure, and takes the schedule rather than reading it, so the rule stays
 * testable and the database access stays in one place.
 */
export function isRolloverDue(
  rolloverAt: Date | null,
  appliedAt: Date | null,
  now = new Date(),
  /**
   * When the account was created. A rollover that fired before the student
   * existed is not theirs to receive — they were not here for that year.
   *
   * This used to be handled by stamping `promoted_rollover_at` on first sight
   * of an unstamped account, which was wrong twice over: that branch could
   * only ever be reached for a rollover still in the FUTURE (a past one with
   * no stamp is simply due), so it never protected a new account from an old
   * rollover — and what it did instead was consume the upcoming one, leaving
   * `appliedAt === rolloverAt` so the student was skipped when the moment
   * finally came. Expressed as a comparison, it needs no write at all.
   */
  createdAt: Date | null = null,
): boolean {
  if (!rolloverAt) return false;
  if (rolloverAt > now) return false; // scheduled, not yet reached
  if (createdAt && rolloverAt <= createdAt) return false; // predates the account
  return !appliedAt || appliedAt < rolloverAt;
}

/**
 * Whether a student must give their department and year again: a scheduled
 * rollover is due for them and they are not in their final year.
 *
 * Takes the same arguments as isRolloverDue, plus the current year. A student
 * with no year yet is already sent to the welcome page as incomplete, so this
 * stays false for them rather than describing the same prompt twice.
 */
export function needsProfileConfirmation(
  rolloverAt: Date | null,
  appliedAt: Date | null,
  yearLevel: number | null,
  createdAt: Date | null = null,
  now = new Date(),
): boolean {
  if (yearLevel === null || yearLevel >= FINAL_YEAR) return false;
  return isRolloverDue(rolloverAt, appliedAt, now, createdAt);
}
