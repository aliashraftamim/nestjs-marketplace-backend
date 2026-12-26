import { ApiProperty, PartialType } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, IsUrl, Min, MinLength } from 'class-validator';

export class CreateProductDto {
  @ApiProperty({ example: 'Handmade Ceramic Mug' })
  @IsString()
  @MinLength(3)
  title!: string;

  @ApiProperty({ example: 'Small-batch stoneware mug, 350ml.' })
  @IsString()
  @MinLength(10)
  description!: string;

  @ApiProperty({ example: 2400, description: 'Price in minor units (cents)' })
  @IsInt()
  @Min(1)
  priceCents!: number;

  @ApiProperty({ example: 40 })
  @IsInt()
  @Min(0)
  stock!: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUrl()
  imageUrl?: string;
}

export class UpdateProductDto extends PartialType(CreateProductDto) {}
