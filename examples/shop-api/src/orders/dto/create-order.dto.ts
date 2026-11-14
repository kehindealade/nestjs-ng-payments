import { IsEmail, IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { ProviderName } from '@kehindealade/nestjs-ng-payments';

export class CreateOrderDto {
  @IsEmail()
  email!: string;

  @IsInt()
  @Min(100)
  @Max(1000000000)
  amount!: number;

  @IsOptional()
  @IsIn(['PAYSTACK', 'FLUTTERWAVE'])
  provider?: ProviderName;
}
