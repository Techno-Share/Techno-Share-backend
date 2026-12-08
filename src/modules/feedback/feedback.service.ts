import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { DevAlertService } from '../../common/alerts/dev-alert.service';
import type { RequestCtx } from '../../common/alerts/request-context';
import { User } from '../users/entities/user.entity';
import { CreateFeedbackDto } from './dto/create-feedback.dto';
import { Feedback } from './entities/feedback.entity';

@Injectable()
export class FeedbackService {
  constructor(
    @InjectRepository(Feedback)
    private readonly feedback: Repository<Feedback>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    private readonly alerts: DevAlertService,
  ) {}

  /**
   * Save first, then announce. The Telegram message is fire-and-forget: the
   * sender gets their answer whether or not Telegram is reachable.
   */
  async create(userId: string, dto: CreateFeedbackDto, ctx?: RequestCtx) {
    const row = await this.feedback.save(
      this.feedback.create({
        user_id: userId,
        type: dto.type,
        message: dto.message,
        page_url: dto.page_url || null,
      }),
    );

    const user = await this.users.findOne({
      where: { id: userId },
      select: { id: true, first_name: true, last_name: true, email: true },
    });

    this.alerts.feedback(
      {
        id: row.id,
        type: row.type,
        message: row.message,
        pageUrl: row.page_url ?? undefined,
        name: user ? `${user.first_name} ${user.last_name}`.trim() : undefined,
        email: user?.email,
      },
      ctx,
    );

    return { id: row.id, created_at: row.created_at };
  }
}
