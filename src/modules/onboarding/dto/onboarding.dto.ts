import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export const BIO_MAX_LENGTH = 300;
const HEADLINE_MAX_LENGTH = 200;
const SUBHEADLINE_MAX_LENGTH = 400;
const ACKNOWLEDGMENT_MAX_LENGTH = 400;
const PERSON_FIELD_MAX_LENGTH = 120;
const ITEM_ID_MAX_LENGTH = 80;
const ITEM_TITLE_MAX_LENGTH = 160;
const ITEM_CATEGORY_MAX_LENGTH = 80;
const ITEM_ICON_MAX_LENGTH = 80;
const ITEM_ROUTE_MAX_LENGTH = 200;
const ITEM_TEXT_MAX_LENGTH = 1000;
const BULLET_MAX_LENGTH = 500;
const MEDIUM_TEXT_MAX_LENGTH = 2000;
const LONG_TEXT_MAX_LENGTH = 5000;
const MAX_SECTION_ITEMS = 30;
const MAX_BULLET_ITEMS = 20;

function trimStringValue({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

function trimStringArray({ value }: { value: unknown }): unknown {
  if (!Array.isArray(value)) return value;
  return (value as unknown[]).map((item) => (typeof item === 'string' ? item.trim() : item));
}

export class CompleteOnboardingDTO {
  @IsOptional()
  @IsString()
  @MaxLength(BIO_MAX_LENGTH)
  bio?: string | null;
}

export class UpdateMyBioDTO {
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(BIO_MAX_LENGTH)
  bio!: string | null;
}

export class OnboardingCoreValueDTO {
  @Transform(trimStringValue)
  @IsString()
  @IsNotEmpty()
  @MaxLength(ITEM_ID_MAX_LENGTH)
  id!: string;

  @Transform(trimStringValue)
  @IsString()
  @IsNotEmpty()
  @MaxLength(ITEM_TITLE_MAX_LENGTH)
  title!: string;

  @Transform(trimStringValue)
  @IsString()
  @MaxLength(ITEM_TEXT_MAX_LENGTH)
  description!: string;

  @Transform(trimStringValue)
  @IsString()
  @MaxLength(ITEM_ICON_MAX_LENGTH)
  icon!: string;
}

export class OnboardingRuleItemDTO {
  @Transform(trimStringValue)
  @IsString()
  @IsNotEmpty()
  @MaxLength(ITEM_ID_MAX_LENGTH)
  id!: string;

  @Transform(trimStringValue)
  @IsString()
  @IsNotEmpty()
  @MaxLength(ITEM_TITLE_MAX_LENGTH)
  title!: string;

  @Transform(trimStringValue)
  @IsString()
  @MaxLength(ITEM_CATEGORY_MAX_LENGTH)
  category!: string;

  @Transform(trimStringValue)
  @IsString()
  @MaxLength(ITEM_TEXT_MAX_LENGTH)
  summary!: string;

  @Transform(trimStringArray)
  @IsArray()
  @ArrayMaxSize(MAX_BULLET_ITEMS)
  @IsString({ each: true })
  @MaxLength(BULLET_MAX_LENGTH, { each: true })
  points!: string[];

  @Transform(trimStringValue)
  @IsString()
  @MaxLength(ITEM_ICON_MAX_LENGTH)
  icon!: string;
}

export class OnboardingBenefitItemDTO {
  @Transform(trimStringValue)
  @IsString()
  @IsNotEmpty()
  @MaxLength(ITEM_ID_MAX_LENGTH)
  id!: string;

  @Transform(trimStringValue)
  @IsString()
  @IsNotEmpty()
  @MaxLength(ITEM_TITLE_MAX_LENGTH)
  title!: string;

  @Transform(trimStringValue)
  @IsString()
  @MaxLength(ITEM_CATEGORY_MAX_LENGTH)
  category!: string;

  @Transform(trimStringValue)
  @IsString()
  @MaxLength(ITEM_TEXT_MAX_LENGTH)
  description!: string;

  @Transform(trimStringArray)
  @IsArray()
  @ArrayMaxSize(MAX_BULLET_ITEMS)
  @IsString({ each: true })
  @MaxLength(BULLET_MAX_LENGTH, { each: true })
  highlights!: string[];

  @Transform(trimStringValue)
  @IsString()
  @MaxLength(ITEM_ICON_MAX_LENGTH)
  icon!: string;
}

export class OnboardingWalkthroughStepDTO {
  @Transform(trimStringValue)
  @IsString()
  @IsNotEmpty()
  @MaxLength(ITEM_ID_MAX_LENGTH)
  id!: string;

  @Transform(trimStringValue)
  @IsString()
  @IsNotEmpty()
  @MaxLength(ITEM_TITLE_MAX_LENGTH)
  title!: string;

  @Transform(trimStringValue)
  @IsString()
  @MaxLength(ITEM_ROUTE_MAX_LENGTH)
  route!: string;

  @Transform(trimStringValue)
  @IsString()
  @MaxLength(ITEM_TEXT_MAX_LENGTH)
  summary!: string;

  @Transform(trimStringArray)
  @IsArray()
  @ArrayMaxSize(MAX_BULLET_ITEMS)
  @IsString({ each: true })
  @MaxLength(BULLET_MAX_LENGTH, { each: true })
  steps!: string[];

  @Transform(trimStringValue)
  @IsString()
  @MaxLength(ITEM_ICON_MAX_LENGTH)
  icon!: string;
}

export class UpdateOnboardingSettingsDTO {
  @IsBoolean()
  isEnabled!: boolean;

  @Transform(trimStringValue)
  @IsString()
  @IsNotEmpty()
  @MaxLength(HEADLINE_MAX_LENGTH)
  welcomeHeadline!: string;

  @IsOptional()
  @Transform(trimStringValue)
  @IsString()
  @MaxLength(SUBHEADLINE_MAX_LENGTH)
  welcomeSubheadline?: string;

  @Transform(trimStringValue)
  @IsString()
  @MaxLength(LONG_TEXT_MAX_LENGTH)
  ceoMessage!: string;

  @IsOptional()
  @Transform(trimStringValue)
  @IsString()
  @MaxLength(PERSON_FIELD_MAX_LENGTH)
  ceoName?: string;

  @IsOptional()
  @Transform(trimStringValue)
  @IsString()
  @MaxLength(PERSON_FIELD_MAX_LENGTH)
  ceoTitle?: string;

  @IsOptional()
  @Transform(trimStringValue)
  @IsString()
  @MaxLength(LONG_TEXT_MAX_LENGTH)
  companyStory?: string;

  @IsOptional()
  @Transform(trimStringValue)
  @IsString()
  @MaxLength(MEDIUM_TEXT_MAX_LENGTH)
  mission?: string;

  @IsOptional()
  @Transform(trimStringValue)
  @IsString()
  @MaxLength(MEDIUM_TEXT_MAX_LENGTH)
  vision?: string;

  @IsArray()
  @ArrayMaxSize(MAX_SECTION_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => OnboardingCoreValueDTO)
  coreValues!: OnboardingCoreValueDTO[];

  @IsArray()
  @ArrayMaxSize(MAX_SECTION_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => OnboardingRuleItemDTO)
  rules!: OnboardingRuleItemDTO[];

  @IsArray()
  @ArrayMaxSize(MAX_SECTION_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => OnboardingBenefitItemDTO)
  benefits!: OnboardingBenefitItemDTO[];

  @IsArray()
  @ArrayMaxSize(MAX_SECTION_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => OnboardingWalkthroughStepDTO)
  walkthroughSteps!: OnboardingWalkthroughStepDTO[];

  @Transform(trimStringValue)
  @IsString()
  @IsNotEmpty()
  @MaxLength(ACKNOWLEDGMENT_MAX_LENGTH)
  acknowledgmentText!: string;
}
