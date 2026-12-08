import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { contextFrom } from '../../common/alerts/request-context';
import { RateLimitTier } from '../../common/rate-limit/rate-limit.decorator';
import {
  ApiAuth,
  ApiRateLimited,
  envelope,
} from '../../common/swagger/api-responses.decorator';
import { API_TAGS } from '../../common/swagger/swagger.config';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CreateFeedbackDto } from './dto/create-feedback.dto';
import { FeedbackService } from './feedback.service';

@ApiTags(API_TAGS.feedback)
@Controller('feedback')
export class FeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  /**
   * POST /feedback — a bug, a feature idea, or anything else.
   *
   * Signed in: it keeps out anonymous spam, the rate limit counts per account,
   * and whoever reads it knows who to reply to.
   */
  @ApiAuth()
  @ApiOperation({
    summary: 'Send feedback',
    description:
      'Signed in. Saves the feedback and posts it to the developer Telegram chat. Five per hour per account.',
  })
  @ApiOkResponse({
    description: 'Saved.',
    schema: envelope({
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        created_at: { type: 'string', format: 'date-time' },
      },
    }),
  })
  @ApiRateLimited()
  @RateLimitTier('feedback')
  @Post()
  @UseGuards(JwtAuthGuard)
  create(
    @Body() dto: CreateFeedbackDto,
    @Req() req: Request & { user: { sub: string } },
  ) {
    return this.feedback.create(req.user.sub, dto, contextFrom(req));
  }
}
