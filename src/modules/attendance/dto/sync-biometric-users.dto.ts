import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class SyncBiometricUserItemDTO {
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  employeeNo!: string;

  @Transform(trimString)
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @Transform(trimString)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  userType?: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class SyncBiometricUsersDTO {
  @IsArray()
  @ArrayMaxSize(3000)
  @ValidateNested({ each: true })
  @Type(() => SyncBiometricUserItemDTO)
  users!: SyncBiometricUserItemDTO[];
}
