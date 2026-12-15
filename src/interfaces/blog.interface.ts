export interface BlogPost {
  title: string;
  summary: string;
  content: string;
  topic: string;
  keywords: string[];
  wordCount: number;
  readingTime: number;
  status: 'draft' | 'published' | 'archived';
  createdAt: Date;
  docxBuffer?: Buffer;
  htmlBuffer?: Buffer;
}

export interface BlogGenerationRequest {
  topic: string;
  keywords?: string[];
  targetWordCount?: number;
  tone?: 'professional' | 'casual' | 'technical' | 'executive';
  includeRegulatoryInfo?: boolean;
  selectedLinks?: string[];
  metaTitle?: string;
  metaDescription?: string;
  angle?: string;
  cta?: string;
  /** Author voice / style notes */
  authorVoice?: string;
  /** Questions the article body must cover (not an FAQ) */
  researchQuestions?: string[];
  /** Real portfolio / case study summaries the article may reference */
  portfolioReferences?: string[];
  /** Client testimonials, formatted as: "quote" - Name, Company */
  testimonials?: string[];
  /** Services to highlight */
  services?: string[];
  introGuidance?: string;
  conclusionGuidance?: string;
}

export interface BlogGenerationResponse {
  success: boolean;
  blogPost?: BlogPost;
  error?: string;
  generationTime: number;
}

export interface EmailTemplate {
  subject: string;
  htmlContent: string;
  attachments?: Array<{
    filename: string;
    content: Buffer;
    contentType: string;
  }>;
} 