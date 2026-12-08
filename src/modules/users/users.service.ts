import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from './entities/user.entity';
import { PromotionEvent } from './entities/promotion-event.entity';
import { BUCKETS, StorageService } from '../storage/storage.service';
import { UpdateUserDto } from './dto/update-user.dto';
import { PromotionSettingsService } from '../settings/promotion-settings.service';
import { DepartmentModerator } from '../admin/entities/department-moderator.entity';
import { yearLevelsForMajor } from '../documents/utils/year-levels';
import { Major } from '../majors/entities/major.entity';
import { needsProfileConfirmation } from './utils/promotion';

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @InjectRepository(PromotionEvent)
    private readonly promotions: Repository<PromotionEvent>,
    @InjectRepository(DepartmentModerator)
    private readonly moderators: Repository<DepartmentModerator>,
    private readonly storage: StorageService,
    private readonly promotionSettings: PromotionSettingsService,
  ) {}

  async getMe(userId: string) {
    const user = await this.users.findOne({
      where: { id: userId },
      relations: { major: true },
    });

    if (!user) throw new NotFoundException('User not found');

    // A count, not the list — the client is told THAT they moderate, never
    // which departments. Which ones is an authorisation detail and the server
    // is the only thing that needs it.
    const moderatedCount = await this.moderators.countBy({ user_id: userId });
    const rolloverAt = await this.promotionSettings.rolloverAt();

    return {
      id: user.id,
      first_name: user.first_name,
      last_name: user.last_name,
      email: user.email,
      major_id: user.major_id,
      year_level: user.year_level,
      avatar_url: user.avatar_url,
      /** Contact for book handovers; shown to the other party only after a
          request is accepted. */
      telegram: user.telegram,
      /** Every account they have saved; `telegram` is the one in use. */
      telegram_handles: user.telegram_handles ?? [],
      role: user.role,
      /**
       * Whether this account moderates any department.
       *
       * A capability, not a role: a moderator is an ordinary user who also
       * reviews submissions, and promoting them to admin to make the screen
       * reachable would hand them the whole admin surface. The client uses this
       * only to decide what to show — every review request is still authorised
       * on the server, per department, against the resource itself.
       */
      is_moderator: moderatedCount > 0,
      created_at: user.created_at,
      majors: user.major
        ? {
            id: user.major.id,
            name: user.major.name,
            acronym: user.major.acronym,
          }
        : null,
      /**
       * True when a scheduled promotion has passed and this student has not
       * yet said which department and year they are in now. The client sends
       * them to the welcome page until they answer. Never true in year 5.
       * Computed here so the date rule lives in one place.
       *
       * The name is older than the rule: it once meant "Foundation year 2 must
       * pick a department". Kept, because the router guard reads it.
       */
      needs_department_choice: needsProfileConfirmation(
        rolloverAt,
        user.promoted_rollover_at,
        user.year_level,
        user.created_at,
      ),
    };
  }

  /**
   * Write the history row for a student whose answer to the promotion prompt
   * moved them up a year.
   *
   * Best-effort on purpose. The new department and year are already saved, so
   * a failure to write the log must cost the row, not the student's answer. It
   * is also unrecoverable by retry: the stamp has been written, so this
   * rollover will not ask them again.
   *
   * `orIgnore` rather than a read-then-insert: two answers can be in flight at
   * once (two tabs, or two backend replicas). The unique key on
   * (user_id, rollover_at) is what decides which one records it, instead of a
   * check that both would pass before either wrote.
   */
  private async recordPromotion(
    user: User,
    fromYear: number,
    toYear: number,
    rolloverAt: Date,
  ): Promise<void> {
    try {
      await this.promotions
        .createQueryBuilder()
        .insert()
        .values({
          user_id: user.id,
          from_year: fromYear,
          to_year: toYear,
          /**
           * The department the student was in BEFORE answering, passed in by
           * the caller. A Foundation student who joins GIC was promoted out of
           * Foundation, and the new `major_id` would relabel it as GIC's.
           */
          major_id: user.major_id ?? null,
          rollover_at: rolloverAt,
        })
        .orIgnore()
        .execute();
    } catch (error) {
      this.logger.warn(
        `Promotion ${fromYear} -> ${toYear} applied for user ${user.id} but ` +
          `could not be recorded: ${
            error instanceof Error ? error.message : String(error)
          }`,
      );
    }
  }

  async updateMe(userId: string, dto: UpdateUserDto) {
    // Build the update payload — only include fields that were actually sent
    const updates: Partial<User> = {};
    if (dto.first_name !== undefined) updates.first_name = dto.first_name;
    if (dto.last_name !== undefined) updates.last_name = dto.last_name;
    if (dto.major_id !== undefined) updates.major_id = dto.major_id;
    if (dto.year_level !== undefined) updates.year_level = dto.year_level;
    if (dto.avatar_url !== undefined) updates.avatar_url = dto.avatar_url;
    // Empty string clears it; anything else is stored as typed.
    if (dto.telegram !== undefined)
      updates.telegram = dto.telegram.trim() || null;

    if (dto.telegram_handles !== undefined) {
      // De-duplicated in order, so the list the client sends back next time
      // matches what was stored. The trim is belt-and-braces: the DTO pattern
      // rejects padding before this runs.
      const handles: string[] = [];
      for (const raw of dto.telegram_handles) {
        const handle = raw.trim();
        if (handle && !handles.includes(handle)) handles.push(handle);
      }
      updates.telegram_handles = handles;
    }

    /**
     * `telegram` and `telegram_handles` describe one thing between them — the
     * account in use, and the set it was chosen from — so neither is allowed to
     * drift out of the other.
     *
     * Sending a new list drops the selection if it is no longer in it and falls
     * back to the first saved account. Choosing a handle without sending a list
     * adds it to the list, so a client that only knows about `telegram` still
     * leaves the two consistent.
     */
    if (updates.telegram_handles !== undefined) {
      const handles = updates.telegram_handles;
      let selected = updates.telegram;
      if (selected === undefined) {
        const current = await this.users.findOne({
          where: { id: userId },
          select: { telegram: true },
        });
        selected = current?.telegram ?? null;
      }
      if (selected && !handles.includes(selected)) selected = null;
      updates.telegram = selected ?? handles[0] ?? null;
    } else if (updates.telegram) {
      const current = await this.users.findOne({
        where: { id: userId },
        select: { telegram_handles: true },
      });
      const handles = current?.telegram_handles ?? [];
      if (!handles.includes(updates.telegram))
        updates.telegram_handles = [...handles, updates.telegram];
    }
    /**
     * Department and year are not freely editable.
     *
     * They are what `canView` matches an upload's audience against, so a
     * student who could retype them at will could read any cohort's restricted
     * documents. Only the two legitimate moments are allowed:
     *
     *   - the profile is incomplete, so the welcome page is filling it in for
     *     the first time;
     *   - a scheduled promotion has passed, so the welcome page is asking for
     *     both again. Any department and any year it offers is accepted.
     *
     * Anything else is refused, which is also what makes the read-only fields
     * in ProfileView more than a suggestion.
     */
    let promotion: {
      user: User;
      fromYear: number;
      toYear: number;
      rolloverAt: Date;
    } | null = null;
    if (dto.major_id !== undefined || dto.year_level !== undefined) {
      const current = await this.users.findOne({
        where: { id: userId },
        relations: { major: true },
      });
      if (!current) throw new NotFoundException('User not found');

      const incomplete = !current.major_id || current.year_level === null;
      const rolloverAt = await this.promotionSettings.rolloverAt();
      const promotionDue = needsProfileConfirmation(
        rolloverAt,
        current.promoted_rollover_at,
        current.year_level,
        current.created_at,
      );

      if (!incomplete && !promotionDue)
        throw new ForbiddenException(
          'Your department and year are set by the institute and cannot be changed here',
        );

      // Both, together: half an answer would leave a year from one department
      // paired with another department.
      if (!dto.major_id || dto.year_level === undefined)
        throw new BadRequestException('Choose both your department and year');

      await this.assertYearInDepartment(dto.major_id, dto.year_level);

      // Answering settles this promotion, so they are not asked again on the
      // next page load. `rolloverAt` is non-null whenever promotionDue is.
      if (promotionDue && rolloverAt) {
        updates.promoted_rollover_at = rolloverAt;
        if (current.year_level !== null && dto.year_level > current.year_level)
          promotion = {
            user: current,
            fromYear: current.year_level,
            toYear: dto.year_level,
            rolloverAt,
          };
      }
    }

    if (Object.keys(updates).length === 0) {
      // Nothing to update — just return current profile
      return this.getMe(userId);
    }

    // If the avatar is being changed or removed, remember the old one so we can
    // delete the now-orphaned file from storage after the row is updated.
    let oldAvatarUrl: string | null = null;
    if (dto.avatar_url !== undefined) {
      const current = await this.users.findOne({
        where: { id: userId },
        select: { avatar_url: true },
      });
      oldAvatarUrl = current?.avatar_url ?? null;
    }

    try {
      await this.users.update({ id: userId }, updates);
    } catch {
      throw new InternalServerErrorException('Failed to update profile');
    }

    // After the save, so the log never records an answer that was not kept.
    if (promotion)
      await this.recordPromotion(
        promotion.user,
        promotion.fromYear,
        promotion.toYear,
        promotion.rolloverAt,
      );

    if (oldAvatarUrl && oldAvatarUrl !== dto.avatar_url) {
      await this.deleteAvatarFile(oldAvatarUrl);
    }

    return this.getMe(userId);
  }

  /**
   * The year must exist in the chosen department: Foundation has years 1-2,
   * departments 3-5. DFL is refused, as on the welcome page — nobody
   * registers into it, and its uploads are visible to everyone anyway.
   */
  private async assertYearInDepartment(majorId: string, yearLevel: number) {
    const major = await this.users.manager.findOne(Major, {
      where: { id: majorId },
      select: { id: true, acronym: true },
    });
    const acronym = major?.acronym ?? '';
    if (!major || acronym.toLowerCase() === 'dfl')
      throw new BadRequestException('Choose a valid department');
    if (!yearLevelsForMajor(acronym).includes(yearLevel))
      throw new BadRequestException(
        `Year ${yearLevel} does not exist in ${acronym}`,
      );
  }

  /** Removes an avatar file from storage given its public URL. Best-effort. */
  private async deleteAvatarFile(avatarUrl: string) {
    const key = this.storage.extractKey(avatarUrl);
    if (key) await this.storage.remove([key]);
  }

  async uploadAvatar(userId: string, file: Express.Multer.File) {
    const ext = file.originalname.split('.').pop();
    const key = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;

    try {
      const url = await this.storage.upload(
        BUCKETS.AVATARS,
        key,
        file.buffer,
        file.mimetype,
      );
      return { url };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'unknown error';
      throw new InternalServerErrorException(
        `Avatar upload failed: ${message}`,
      );
    }
  }
}
