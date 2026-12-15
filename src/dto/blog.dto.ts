import { IsString, IsOptional, IsNumber, IsEnum, IsBoolean, IsArray, Min, Max } from 'class-validator';
import { Transform } from 'class-transformer';

export class BlogGenerationDto {
  @IsString()
  topic: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  keywords?: string[];

  @IsOptional()
  @IsNumber()
  @Min(100)
  @Max(5000)
  @Transform(({ value }) => parseInt(value))
  targetWordCount?: number;

  @IsOptional()
  @IsEnum(['professional', 'casual', 'technical', 'executive'])
  tone?: 'professional' | 'casual' | 'technical' | 'executive';

  @IsOptional()
  @IsBoolean()
  @Transform(({ value }) => value === 'true' || value === true)
  includeRegulatoryInfo?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  selectedLinks?: string[];

  @IsOptional()
  @IsString()
  metaTitle?: string;

  @IsOptional()
  @IsString()
  metaDescription?: string;

  @IsOptional()
  @IsString()
  angle?: string;

  @IsOptional()
  @IsString()
  cta?: string;

  @IsOptional()
  @IsString()
  authorVoice?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  researchQuestions?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  portfolioReferences?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  testimonials?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  services?: string[];

  @IsOptional()
  @IsString()
  introGuidance?: string;

  @IsOptional()
  @IsString()
  conclusionGuidance?: string;
}

export class BlogPostDto {
  @IsString()
  title: string;

  @IsString()
  summary: string;

  @IsString()
  content: string;

  @IsString()
  topic: string;

  @IsArray()
  @IsString({ each: true })
  keywords: string[];

  @IsNumber()
  wordCount: number;

  @IsNumber()
  readingTime: number;

  @IsString()
  status: string;

  @IsString()
  createdAt: string;
} 
export class ResearchQuestionsPromptDto {
  @IsString()
  topic: string;

  @IsArray()
  @IsString({ each: true })
  primaryKeywords: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  secondaryKeywords?: string[];
}
