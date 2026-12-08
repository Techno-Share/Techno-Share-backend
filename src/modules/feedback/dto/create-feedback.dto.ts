import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { FEEDBACK_TYPES, type FeedbackType } from '../entities/feedback.entity';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateFeedbackDto {
  @ApiProperty({ enum: FEEDBACK_TYPES, example: 'bug' })
  @IsIn(FEEDBACK_TYPES, { message: 'Choose bug, feature or other' })
  type: FeedbackType;

  /** Trimmed before the length check, so ten spaces are not ten characters. */
  @ApiProperty({
    minLength: 10,
    maxLength: 2000,
    example: 'The download button does nothing on the book page.',
  })
  @Transform(trim)
  @IsString()
  @Length(10, 2000, {
    message: 'Feedback must be between 10 and 2000 characters',
  })
  message: string;

  @ApiPropertyOptional({
    description: 'The page the sender was on. Filled in by the app.',
    example: '/books/3f2c…',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  page_url?: string;
}
