import {
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { UsersService } from './users.service';
import type { User } from './entities/user.entity';

/**
 * The promotion flow as the API runs it: after a scheduled date, a student
 * below year 5 is asked for department and year again (`getMe` flags it), and
 * their answer through `updateMe` settles it. Nobody is advanced automatically.
 *
 * Built by hand rather than through a Nest testing module: the only
 * collaborators are the two repositories, the department lookup and the
 * schedule.
 */

const ROLLOVER = new Date('2026-07-01T00:00:00Z');
const ACCOUNT_CREATED = new Date('2024-09-01T00:00:00Z');

const MAJORS: Record<string, { id: string; acronym: string }> = {
  'm-tc': { id: 'm-tc', acronym: 'TC' },
  'm-gic': { id: 'm-gic', acronym: 'GIC' },
  'm-ams': { id: 'm-ams', acronym: 'AMS' },
  'm-dfl': { id: 'm-dfl', acronym: 'DFL' },
};

type Captured = {
  values: Record<string, unknown>[];
  /** Set when the insert is told to swallow a unique-key conflict. */
  ignored: boolean;
};

function build(
  user: Partial<User>,
  options: { insertFails?: boolean; rolloverAt?: Date | null } = {},
) {
  const captured: Captured = { values: [], ignored: false };
  const row = {
    id: 'u1',
    year_level: null,
    major_id: null,
    major: null,
    promoted_rollover_at: null,
    created_at: ACCOUNT_CREATED,
    telegram_handles: [],
    ...user,
  } as unknown as User;

  const users = {
    findOne: jest.fn().mockResolvedValue(row),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    manager: {
      findOne: jest.fn((_entity: unknown, opts: { where: { id: string } }) =>
        Promise.resolve(MAJORS[opts.where.id] ?? null),
      ),
    },
  };

  const insertBuilder = {
    insert: () => insertBuilder,
    values: (v: Record<string, unknown>) => {
      captured.values.push(v);
      return insertBuilder;
    },
    orIgnore: () => {
      captured.ignored = true;
      return insertBuilder;
    },
    execute: () =>
      options.insertFails
        ? Promise.reject(
            new Error('duplicate key value violates unique constraint'),
          )
        : Promise.resolve({ identifiers: [] }),
  };

  const promotions = { createQueryBuilder: jest.fn(() => insertBuilder) };

  const service = new UsersService(
    users as never,
    promotions as never,
    { countBy: jest.fn().mockResolvedValue(0) } as never,
    {} as never,
    {
      rolloverAt: jest
        .fn()
        .mockResolvedValue(
          options.rolloverAt === undefined ? ROLLOVER : options.rolloverAt,
        ),
    } as never,
  );

  return { service, captured, users };
}

const gic3 = { year_level: 3, major_id: 'm-gic', major: MAJORS['m-gic'] };

describe('promotion: asking again after the date', () => {
  beforeEach(() =>
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {}),
  );
  afterEach(() => jest.restoreAllMocks());

  describe('getMe', () => {
    it('asks a student below year 5 once the date has passed', async () => {
      const { service, users } = build(gic3 as never);
      const me = await service.getMe('u1');
      expect(me.needs_department_choice).toBe(true);
      // Asking is all it does: the year is not touched.
      expect(me.year_level).toBe(3);
      expect(users.update).not.toHaveBeenCalled();
    });

    it('skips a year 5 student', async () => {
      const { service } = build({ ...gic3, year_level: 5 } as never);
      expect((await service.getMe('u1')).needs_department_choice).toBe(false);
    });

    it('asks nobody when no date is scheduled', async () => {
      const { service } = build(gic3 as never, { rolloverAt: null });
      expect((await service.getMe('u1')).needs_department_choice).toBe(false);
    });

    it('no longer reports promoted_to_year', async () => {
      const { service } = build(gic3 as never);
      expect(await service.getMe('u1')).not.toHaveProperty('promoted_to_year');
    });
  });

  describe('updateMe with the answer', () => {
    it('saves the answer and stamps the promotion as settled', async () => {
      const { service, users } = build(gic3 as never);
      await service.updateMe('u1', { major_id: 'm-gic', year_level: 4 });
      expect(users.update).toHaveBeenCalledWith(
        { id: 'u1' },
        expect.objectContaining({
          major_id: 'm-gic',
          year_level: 4,
          promoted_rollover_at: ROLLOVER,
        }),
      );
    });

    it('accepts any department and year, including a lower one', async () => {
      const { service, users } = build(gic3 as never);
      await service.updateMe('u1', { major_id: 'm-tc', year_level: 2 });
      expect(users.update).toHaveBeenCalledWith(
        { id: 'u1' },
        expect.objectContaining({ major_id: 'm-tc', year_level: 2 }),
      );
    });

    it('records a row, dated by the rollover, when the year went up', async () => {
      const { service, captured } = build(gic3 as never);
      await service.updateMe('u1', { major_id: 'm-gic', year_level: 4 });
      expect(captured.values).toEqual([
        {
          user_id: 'u1',
          from_year: 3,
          to_year: 4,
          major_id: 'm-gic',
          rollover_at: ROLLOVER,
        },
      ]);
      expect(captured.ignored).toBe(true);
    });

    it('records the department they were promoted out of', async () => {
      const { service, captured } = build({
        year_level: 2,
        major_id: 'm-tc',
        major: MAJORS['m-tc'],
      } as never);
      await service.updateMe('u1', { major_id: 'm-gic', year_level: 3 });
      expect(captured.values[0]).toMatchObject({
        major_id: 'm-tc',
        from_year: 2,
        to_year: 3,
      });
    });

    it('records nothing when the year stayed or went down', async () => {
      const { service, captured } = build(gic3 as never);
      await service.updateMe('u1', { major_id: 'm-ams', year_level: 3 });
      expect(captured.values).toHaveLength(0);
    });

    it('keeps the answer when the history write fails', async () => {
      const { service, users } = build(gic3 as never, { insertFails: true });
      await expect(
        service.updateMe('u1', { major_id: 'm-gic', year_level: 4 }),
      ).resolves.toBeDefined();
      expect(users.update).toHaveBeenCalled();
    });

    it('refuses half an answer', async () => {
      const { service } = build(gic3 as never);
      await expect(
        service.updateMe('u1', { year_level: 4 }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it.each([
      ['a year the department does not have', 'm-gic', 2],
      ['a Foundation year past 2', 'm-tc', 3],
      ['DFL', 'm-dfl', 1],
      ['an unknown department', 'm-nope', 3],
    ])('refuses %s', async (_why, major_id, year_level) => {
      const { service } = build(gic3 as never);
      await expect(
        service.updateMe('u1', { major_id, year_level }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses a change when no promotion is due', async () => {
      const { service } = build(gic3 as never, { rolloverAt: null });
      await expect(
        service.updateMe('u1', { major_id: 'm-gic', year_level: 4 }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('refuses a year 5 student, who is never asked', async () => {
      const { service } = build({ ...gic3, year_level: 5 } as never);
      await expect(
        service.updateMe('u1', { major_id: 'm-gic', year_level: 4 }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('still lets an incomplete profile be filled in, without stamping', async () => {
      const { service, users, captured } = build({}, { rolloverAt: null });
      await service.updateMe('u1', { major_id: 'm-tc', year_level: 1 });
      expect(users.update).toHaveBeenCalledWith(
        { id: 'u1' },
        { major_id: 'm-tc', year_level: 1 },
      );
      expect(captured.values).toHaveLength(0);
    });
  });
});
