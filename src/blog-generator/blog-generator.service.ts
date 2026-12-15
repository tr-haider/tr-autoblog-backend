import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChatOpenAI } from '@langchain/openai';
import { ChatOllama } from '@langchain/ollama';
import { ChatGroq } from '@langchain/groq';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import {
  Document,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  HeadingLevel,
  AlignmentType,
  ExternalHyperlink,
  WidthType,
} from 'docx';
import * as fs from 'fs';
import * as path from 'path';
import {
  BlogPost,
  BlogGenerationRequest,
  BlogGenerationResponse,
} from '../interfaces/blog.interface';
import { EmailService } from '../email-service/email.service';
import { TopicResearchService } from '../topic-research/topic-research.service';
import { SitemapService, SiteLink } from '../sitemap/sitemap.service';
import { buildMediaCard, insertMediaCard, isMediaUrl } from './media-embed';
import {
  buildBlogGenerationPrompt,
  buildClosingPrompt,
  buildExtensionPrompt,
  FALLBACK_TOPICS_PROMPT,
  SUGGESTED_TOPICS_PROMPT,
} from '../constants/prompt';

interface BlogDraft {
  title: string;
  summary: string;
  /** Article HTML without the Additional Resources section */
  content: string;
  topic: string;
  keywords: string[];
  /** True when the model output was cut off and the text was recovered */
  truncated: boolean;
}

@Injectable()
export class BlogGeneratorService {
  private readonly logger = new Logger(BlogGeneratorService.name);
  private llm: BaseChatModel;

  constructor(
    private configService: ConfigService,
    private emailService: EmailService,
    private topicResearchService: TopicResearchService,
    private sitemapService: SitemapService,
  ) {
    const provider = this.configService.get<string>('llm.provider') || 'groq';
    const model = this.configService.get<string>('llm.model') || 'llama-3.1-8b-instant';
    const baseUrl = this.configService.get<string>('llm.baseUrl');
    const apiKey = this.configService.get<string>('llm.apiKey');

    this.logger.log(
      `LLM config: provider=${provider}, model=${model}, baseUrl=${baseUrl ?? '(default)'}, apiKey=${apiKey ? 'set' : 'MISSING'}`,
    );

    if (provider === 'groq') {
      this.llm = new ChatGroq({
        apiKey,
        model,
        temperature: 0.7,
      });
      this.logger.log(`Initialized GROQ LLM with model: ${model}`);
    } else if (provider === 'ollama') {
      this.llm = new ChatOllama({
        model,
        baseUrl: baseUrl || 'http://localhost:11434',
        temperature: 0.7,
      });
      this.logger.log(`Initialized Ollama LLM with model: ${model}`);
    } else if (provider === 'openai') {
      this.llm = new ChatOpenAI({
        apiKey: apiKey,
        modelName: model,
        temperature: 0.7,
      });
      this.logger.log(`Initialized OpenAI LLM with model: ${model}`);
    } else {
      throw new Error(`Unsupported LLM provider: ${provider}`);
    }
  }

  private static readonly TOKEN_BUDGET_BUFFER = 256;

  private estimateTokens(text: string): number {
    return Math.ceil(text.length / 3.5);
  }

  private getRequestTokenLimit(): number {
    const provider = this.configService.get<string>('llm.provider') || 'groq';
    if (provider === 'groq') {
      return this.configService.get<number>('llm.groqRequestTokenLimit') || 6000;
    }
    return 128000;
  }

  /** Upper bound for one completion, regardless of provider limits. */
  private static readonly MAX_COMPLETION_TOKENS = 8192;
  /** JSON-wrapped HTML costs about this many tokens per word (observed ~2). */
  private static readonly TOKENS_PER_WORD_JSON = 2.3;
  /** Plain HTML sections cost fewer tokens per word than JSON-wrapped output. */
  private static readonly TOKENS_PER_WORD_HTML = 1.9;
  private static readonly MAX_EXTENSION_PASSES = 3;
  private static readonly MAX_WORDS_PER_EXTENSION = 1400;

  private desiredCompletionTokens(targetWordCount: number): number {
    return Math.min(
      BlogGeneratorService.MAX_COMPLETION_TOKENS,
      Math.max(1024, Math.ceil(targetWordCount * 2.5)),
    );
  }

  /** Most words a single JSON-wrapped completion can hold for a prompt of this size. */
  private maxWordsForPrompt(prompt: string): number {
    const available =
      this.getRequestTokenLimit() -
      this.estimateTokens(prompt) -
      BlogGeneratorService.TOKEN_BUDGET_BUFFER;
    const tokens = Math.min(BlogGeneratorService.MAX_COMPLETION_TOKENS, available);
    return Math.max(300, Math.floor(tokens / BlogGeneratorService.TOKENS_PER_WORD_JSON));
  }

  private computeMaxCompletionTokens(prompt: string, desiredTokens: number): number {
    const requestLimit = this.getRequestTokenLimit();
    const promptTokens = this.estimateTokens(prompt);
    const available = requestLimit - promptTokens - BlogGeneratorService.TOKEN_BUDGET_BUFFER;

    if (available < 512) {
      throw new Error(
        `Prompt too large (~${promptTokens} tokens) for Groq request limit (${requestLimit}). ` +
          'Reduce outline/research text in the wizard or set GROQ_REQUEST_TOKEN_LIMIT if your tier allows more.',
      );
    }

    return Math.min(desiredTokens, available);
  }

  private truncateForPrompt(value: string | undefined, maxChars: number): string | undefined {
    if (!value?.trim()) return value;
    const trimmed = value.trim();
    if (trimmed.length <= maxChars) return trimmed;
    return `${trimmed.slice(0, maxChars)}… [truncated]`;
  }

  private async invokeLlm(prompt: string, desiredTokens: number): Promise<string> {
    const maxTokens = this.computeMaxCompletionTokens(prompt, desiredTokens);
    this.logger.log(
      `LLM invoke: ~${this.estimateTokens(prompt)} prompt tokens, max completion ${maxTokens}`,
    );
    const response = await this.llm.invoke(prompt, { max_tokens: maxTokens, maxTokens } as object);
    return response.content as string;
  }

  private extractHeadings(content: string): string[] {
    return [...content.matchAll(/<h2[^>]*>(.*?)<\/h2>/gis)]
      .map((m) => this.stripHtmlTags(m[1]))
      .filter(Boolean);
  }

  /** Writes only the final section when the first pass ran out of tokens. */
  private async writeClosing(request: BlogGenerationRequest, draft: BlogDraft): Promise<string> {
    const prompt = buildClosingPrompt({
      topic: request.topic,
      tone: request.tone || 'professional',
      primaryKeyword: request.keywords?.[0] || request.topic,
      existingHeadings: this.extractHeadings(draft.content),
      cta: this.truncateForPrompt(request.cta, 600),
      conclusionGuidance: this.truncateForPrompt(request.conclusionGuidance, 400),
    });
    const raw = await this.invokeLlm(prompt, 700);
    const html = this.cleanHtmlFragment(raw);
    if (!html) throw new Error('Closing section was empty');
    return html;
  }

  /** Writes new sections as plain HTML to reach the word target. Returns null if unusable. */
  private async writeExtension(
    request: BlogGenerationRequest,
    draft: BlogDraft,
    missingWords: number,
  ): Promise<string | null> {
    const wordsToWrite = Math.min(
      Math.max(missingWords, 250),
      BlogGeneratorService.MAX_WORDS_PER_EXTENSION,
    );
    const prompt = buildExtensionPrompt({
      topic: request.topic,
      tone: request.tone || 'professional',
      primaryKeyword: request.keywords?.[0] || request.topic,
      secondaryKeywords: request.keywords?.slice(1) || [],
      existingHeadings: this.extractHeadings(draft.content),
      missingWords: wordsToWrite,
      topicsToCover: request.researchQuestions?.slice(0, 8),
    });
    const raw = await this.invokeLlm(
      prompt,
      Math.ceil(wordsToWrite * BlogGeneratorService.TOKENS_PER_WORD_HTML),
    );
    const html = this.cleanHtmlFragment(raw);
    if (!html || this.calculateWordCount(html) < 60) return null;
    return html;
  }

  /** Strips code fences and stray h1s, starts at the first h2, and closes cut-off tags. */
  private cleanHtmlFragment(raw: string): string | null {
    let html = raw.replace(/```(?:html)?/gi, '').trim();
    if (html.startsWith('{')) return null; // model returned JSON instead of HTML
    html = html.replace(/<h1[^>]*>.*?<\/h1>/gis, '');
    const firstH2 = html.search(/<h2[\s>]/i);
    if (firstH2 < 0) return null;
    html = html.slice(firstH2).replace(/<[^>]*$/, '').trim();
    return html ? this.closeOpenTags(html) : null;
  }

  /**
   * Inserts new sections before the closing section (the last h2). When a checklist section
   * sits right before the closing, they go before that too, so the article still ends on
   * checklist, then closing.
   */
  private insertBeforeClosing(content: string, fragment: string): string {
    const headings = [...content.matchAll(/<h2[\s>]/gi)].map((m) => m.index as number);
    if (headings.length === 0 || headings[headings.length - 1] <= 0) {
      return `${content}\n${fragment}`;
    }

    let at = headings[headings.length - 1];
    if (headings.length >= 3) {
      const penultimate = headings[headings.length - 2];
      const headingText = this.stripHtmlTags(content.slice(penultimate, at).match(/<h2[^>]*>(.*?)<\/h2>/is)?.[1] ?? '');
      if (/check|before you|questions to ask|ready to/i.test(headingText)) at = penultimate;
    }
    return `${content.slice(0, at)}${fragment}\n${content.slice(at)}`;
  }

  /** Closes any tags left open by a cut-off response so the HTML stays valid. */
  private closeOpenTags(html: string): string {
    const voidTags = new Set(['br', 'hr', 'img', 'input', 'meta', 'link']);
    const stack: string[] = [];
    const tagRegex = /<(\/?)([a-z][a-z0-9]*)\b[^>]*?(\/?)>/gi;
    let m;
    while ((m = tagRegex.exec(html)) !== null) {
      const [, closing, name, selfClosing] = m;
      const tag = name.toLowerCase();
      if (voidTags.has(tag) || selfClosing) continue;
      if (closing) {
        const at = stack.lastIndexOf(tag);
        if (at >= 0) stack.length = at;
      } else {
        stack.push(tag);
      }
    }
    return html + stack.reverse().map((t) => `</${t}>`).join('');
  }


  async generateBlogPost(request: BlogGenerationRequest): Promise<BlogGenerationResponse> {
    const startTime = Date.now();
    const targetWordCount = request.targetWordCount || 1200;
    const minWordCount = Math.floor(targetWordCount * 0.9);

    try {
      this.logger.log(
        `Generating blog post for topic: ${request.topic} (target ${targetWordCount} words)`,
      );

      // Pass 1: write as much as fits in one request. A long target is finished by extension passes.
      let prompt = await this.createBlogPrompt(request, targetWordCount);
      const fitWords = this.maxWordsForPrompt(prompt);
      let firstPassWords = targetWordCount;
      if (targetWordCount > fitWords) {
        firstPassWords = fitWords;
        this.logger.warn(
          `Target of ${targetWordCount} words does not fit in one request (about ${fitWords} max). ` +
            `Writing ${fitWords} first, then adding sections.`,
        );
        prompt = await this.createBlogPrompt(request, firstPassWords);
      }

      const rawResponse = await this.invokeLlm(prompt, this.desiredCompletionTokens(firstPassWords));
      this.logger.debug('Raw LLM response:', rawResponse);

      const draft = this.extractDraft(rawResponse, request);

      if (draft.truncated) {
        this.logger.warn('First pass was cut off. Writing the closing section separately.');
        try {
          draft.content += '\n' + (await this.writeClosing(request, draft));
        } catch (error) {
          this.logger.error(`Could not write closing section: ${error.message}`);
        }
      }

      // Extension passes: add new sections (plain HTML) until the minimum is reached.
      let passes = 0;
      while (
        this.calculateWordCount(draft.content) < minWordCount &&
        passes < BlogGeneratorService.MAX_EXTENSION_PASSES
      ) {
        passes += 1;
        const current = this.calculateWordCount(draft.content);
        this.logger.warn(
          `Blog too short (${current}/${minWordCount} words). Adding sections, pass ${passes}/${BlogGeneratorService.MAX_EXTENSION_PASSES}.`,
        );

        try {
          const added = await this.writeExtension(request, draft, targetWordCount - current);
          if (!added) {
            this.logger.warn('Extension pass returned no usable sections. Stopping.');
            break;
          }
          draft.content = this.insertBeforeClosing(draft.content, added);
          this.logger.log(
            `After pass ${passes}: ${this.calculateWordCount(draft.content)} words`,
          );
        } catch (error) {
          // Keep the article we already have rather than failing the whole request
          this.logger.error(`Extension pass ${passes} failed: ${error.message}`);
          break;
        }
      }

      const blogPost = await this.finalizeBlog(draft, request);
      const generationTime = Date.now() - startTime;

      this.logger.log(
        `Blog post generated successfully in ${generationTime}ms (${blogPost.wordCount} words)`,
      );

      return {
        success: true,
        blogPost,
        generationTime,
      };
    } catch (error) {
      this.logger.error('Error generating blog post:', error.message);
      return {
        success: false,
        error: error.message,
        generationTime: Date.now() - startTime,
      };
    }
  }

  async generateBlogPostAsDocx(request: BlogGenerationRequest): Promise<BlogGenerationResponse> {
    const result = await this.generateBlogPost(request);
    
    if (result.success && result.blogPost) {
      try {
        const docxBuffer = await this.createDocxDocument(result.blogPost);
        const htmlBuffer = await this.createHtmlDocument(result.blogPost);
        result.blogPost.docxBuffer = docxBuffer;
        result.blogPost.htmlBuffer = htmlBuffer;
        this.logger.log('DOCX and HTML documents created successfully');
      } catch (error) {
        this.logger.error('Error creating documents:', error.message);
        result.success = false;
        result.error = `Failed to create documents: ${error.message}`;
      }
    }
    
    return result;
  }

  async generateAndSaveBlog(request: BlogGenerationRequest): Promise<BlogGenerationResponse> {
    const result = await this.generateBlogPost(request);
    
    if (result.success && result.blogPost) {
      try {
        const filename = `${result.blogPost.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.json`;
        const filepath = path.join(process.cwd(), 'blogs', filename);
        
        // Ensure blogs directory exists
        const blogsDir = path.dirname(filepath);
        if (!fs.existsSync(blogsDir)) {
          fs.mkdirSync(blogsDir, { recursive: true });
        }
        
        fs.writeFileSync(filepath, JSON.stringify(result.blogPost, null, 2));
        this.logger.log(`Blog saved to: ${filepath}`);
        
      } catch (error) {
        this.logger.error('Error saving blog:', error.message);
        result.success = false;
        result.error = `Failed to save blog: ${error.message}`;
      }
    }
    
    return result;
  }

  async generateAndEmailBlog(request: BlogGenerationRequest): Promise<BlogGenerationResponse> {
    const result = await this.generateBlogPostAsDocx(request);
    
    if (result.success && result.blogPost) {
      const emailSent = await this.emailService.sendBlogToMarketingTeam(result.blogPost);
      
      if (!emailSent) {
        result.success = false;
        result.error = 'Blog generated but failed to send email';
      } else {
        this.logger.log('Blog generated and emailed successfully with DOCX attachment');
      }
    }
    
    return result;
  }

  async generateBlogFromTrendingTopic(): Promise<BlogGenerationResponse> {
    try {
      this.logger.log('Getting random trending topic for blog generation...');
      
      const trendingTopic = await this.topicResearchService.getRandomTrendingTopic();
      
      this.logger.log(`Selected trending topic: ${trendingTopic.title}`);
      
      const request: BlogGenerationRequest = {
        topic: trendingTopic.title,
        keywords: trendingTopic.keywords,
        targetWordCount: 1200,
        tone: 'professional',
        includeRegulatoryInfo: true,
      };
      
      return await this.generateBlogPost(request);
    } catch (error) {
      this.logger.error('Error generating blog from trending topic:', error.message);
      return {
        success: false,
        error: error.message,
        generationTime: 0,
      };
    }
  }

  async generateTrendingBlogs(count: number = 3): Promise<BlogPost[]> {
    const blogs: BlogPost[] = [];

    for (let i = 0; i < count; i++) {
      const result = await this.generateBlogFromTrendingTopic();
      if (result.success && result.blogPost) {
        blogs.push(result.blogPost);
      }
    }

    return blogs;
  }

  async getSeparatedLinks(
    forceRefresh = false,
  ): Promise<{ resources: SiteLink[]; blogs: SiteLink[]; portfolio: SiteLink[] }> {
    try {
      return await this.sitemapService.getAllLinks(forceRefresh);
    } catch (error) {
      this.logger.error('Failed to get sitemap links:', error.message);
      return { resources: [], blogs: [], portfolio: [] };
    }
  }

  async generateSuggestedTopics(): Promise<any[]> {
    try {
      const response = await this.llm.invoke(SUGGESTED_TOPICS_PROMPT);
      const content = response.content as string;

      this.logger.log('Generated topics from LLM:', content.substring(0, 200) + '...');

      // Extract JSON from response
      const jsonMatch = content.match(/\[[\s\S]*\]/);
      if (jsonMatch) {
        const sanitized = this.sanitizeJsonString(jsonMatch[0]);
        const topics = JSON.parse(sanitized);
        return topics.map((topic: any) => ({
          ...topic,
          source: 'ai-generated',
          generatedAt: new Date().toISOString()
        }));
      }

      // If no JSON found, try to parse the whole response
      try {
        const sanitized = this.sanitizeJsonString(content);
        const topics = JSON.parse(sanitized);
        if (Array.isArray(topics)) {
          return topics.map((topic: any) => ({
            ...topic,
            source: 'ai-generated',
            generatedAt: new Date().toISOString()
          }));
        }
      } catch (parseError) {
        this.logger.warn('Failed to parse LLM response as JSON, using fallback');
      }

      // Fallback if parsing fails - but these should also be AI-generated
      return await this.generateFallbackTopics();
    } catch (error) {
      this.logger.error('Failed to generate AI topics:', error.message);
      return await this.generateFallbackTopics();
    }
  }

  private async generateFallbackTopics(): Promise<any[]> {
    try {
      const response = await this.llm.invoke(FALLBACK_TOPICS_PROMPT);
      const content = response.content as string;

      // Try to extract JSON
      const jsonMatch = content.match(/\[[\s\S]*\]/);
      if (jsonMatch) {
        const sanitized = this.sanitizeJsonString(jsonMatch[0]);
        const topics = JSON.parse(sanitized);
        return topics.map((topic: any) => ({
          ...topic,
          source: 'ai-fallback',
          generatedAt: new Date().toISOString()
        }));
      }
    } catch (error) {
      this.logger.error('AI fallback generation failed:', error.message);
    }

    // Last resort: minimal hardcoded topics with HIPAA/AI focus
    return [
      {
        title: 'Automating HIPAA Compliance Audits with AI-Powered Monitoring Tools',
        description: 'How AI can streamline HIPAA compliance monitoring and reduce manual audit workload',
        keywords: ['hipaa', 'ai', 'compliance', 'automation', 'monitoring'],
        category: 'healthcare-software-development',
        relevance: 10,
        trendingLevel: 'high',
        source: 'emergency-fallback',
        generatedAt: new Date().toISOString()
      },
      {
        title: 'Building AI-Powered Healthcare APIs with FHIR and Cloud Integration',
        description: 'Modern approaches to developing HIPAA-compliant healthcare APIs using AI and cloud technologies',
        keywords: ['hipaa', 'ai', 'fhir', 'apis', 'cloud', 'healthcare'],
        category: 'healthcare-software-development',
        relevance: 9,
        trendingLevel: 'high',
        source: 'emergency-fallback',
        generatedAt: new Date().toISOString()
      },
      {
        title: 'Implementing Zero-Trust Security in Healthcare Software with AI Detection',
        description: 'Using AI-powered threat detection to implement zero-trust security models in healthcare applications',
        keywords: ['hipaa', 'ai', 'zero-trust', 'security', 'healthcare', 'threat-detection'],
        category: 'healthcare-software-development',
        relevance: 9,
        trendingLevel: 'high',
        source: 'emergency-fallback',
        generatedAt: new Date().toISOString()
      },
      {
        title: 'Accelerating HIPAA-Compliant CI/CD Pipelines with AI-Driven Testing',
        description: 'How AI can enhance continuous integration and deployment while maintaining HIPAA compliance',
        keywords: ['hipaa', 'ai', 'cicd', 'testing', 'devops', 'automation'],
        category: 'healthcare-software-development',
        relevance: 8,
        trendingLevel: 'medium',
        source: 'emergency-fallback',
        generatedAt: new Date().toISOString()
      },
      {
        title: 'Real-Time Healthcare Data Processing with Edge AI and HIPAA Compliance',
        description: 'Implementing edge computing and AI for real-time healthcare data processing while maintaining compliance',
        keywords: ['hipaa', 'ai', 'edge-computing', 'real-time', 'healthcare', 'data-processing'],
        category: 'healthcare-software-development',
        relevance: 8,
        trendingLevel: 'high',
        source: 'emergency-fallback',
        generatedAt: new Date().toISOString()
      },
      {
        title: 'Building Microservices Architecture for HIPAA-Compliant Healthcare Platforms',
        description: 'Modern microservices patterns for scalable, compliant healthcare software development',
        keywords: ['hipaa', 'microservices', 'healthcare', 'architecture', 'scalability', 'compliance'],
        category: 'healthcare-software-development',
        relevance: 8,
        trendingLevel: 'medium',
        source: 'emergency-fallback',
        generatedAt: new Date().toISOString()
      }
    ];
  }

  private contentHasLink(html: string, url: string): boolean {
    const norm = (u: string) => u.trim().replace(/\/+$/, '').toLowerCase();
    const target = norm(url);
    const hrefs = [...html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)].map((m) => norm(m[1]));
    return hrefs.includes(target);
  }

  /**
   * Resolves the links the writer chose (sitemap blogs, pages, portfolio, podcasts,
   * external or manual URLs) into titled links. Unknown URLs are kept, not dropped.
   * With no selection, falls back to up to 3 keyword matches.
   */
  private async resolveLinks(request: BlogGenerationRequest): Promise<SiteLink[]> {
    const { resources, blogs, portfolio } = await this.getSeparatedLinks();
    const known = [...resources, ...blogs, ...(portfolio ?? [])];
    const selected = request.selectedLinks ?? [];

    if (selected.length === 0) {
      return known
        .filter((link) =>
          request.keywords?.some(
            (k) =>
              link.title.toLowerCase().includes(k.toLowerCase()) ||
              link.description?.toLowerCase().includes(k.toLowerCase()),
          ),
        )
        .slice(0, 3);
    }

    const norm = (u: string) => u.trim().replace(/\/+$/, '').toLowerCase();
    const byUrl = new Map(known.map((l) => [norm(l.url), l]));
    const seen = new Set<string>();
    const result: SiteLink[] = [];
    for (const url of selected) {
      const key = norm(url);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const hit = byUrl.get(key);
      if (hit) {
        result.push(hit);
        continue;
      }
      const slug = url.split(/[?#]/)[0].split('/').filter(Boolean).pop() ?? url;
      const title = decodeURIComponent(slug)
        .replace(/[-_]+/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());
      result.push({ title, url, category: 'external', type: 'resource' });
    }
    return result;
  }

  private async createBlogPrompt(
    request: BlogGenerationRequest,
    wordCountOverride?: number,
  ): Promise<string> {
    const relevantLinks = await this.resolveLinks(request);

    const wordCount = wordCountOverride ?? (request.targetWordCount || 1200);

    return buildBlogGenerationPrompt({
      topic: request.topic,
      tone: request.tone || 'professional',
      wordCount,
      minWordCount: Math.floor(wordCount * 0.9),
      includeRegulatoryInfo: request.includeRegulatoryInfo !== false,
      primaryKeyword: request.keywords?.[0] || request.topic,
      secondaryKeywords: request.keywords?.slice(1) || [],
      keywords: request.keywords || ['healthcare', 'compliance'],
      metaTitle: request.metaTitle,
      metaDescription: request.metaDescription,
      angle: this.truncateForPrompt(request.angle, 1200),
      cta: this.truncateForPrompt(request.cta, 2000),
      authorVoice: this.truncateForPrompt(request.authorVoice, 600),
      researchQuestions: request.researchQuestions?.slice(0, 10),
      portfolioReferences: request.portfolioReferences
        ?.slice(0, 3)
        .map((p) => this.truncateForPrompt(p, 700) ?? ''),
      testimonials: request.testimonials
        ?.slice(0, 3)
        .map((t) => this.truncateForPrompt(t, 400) ?? ''),
      services: request.services?.slice(0, 5),
      introGuidance: this.truncateForPrompt(request.introGuidance, 600),
      conclusionGuidance: this.truncateForPrompt(request.conclusionGuidance, 600),
      relevantLinks: relevantLinks.map((l) => ({ title: l.title, url: l.url })),
      createdAt: new Date().toISOString(),
    });
  }

  /**
   * Sanitizes JSON string by properly escaping control characters in string values
   * This fixes issues where LLM returns JSON with unescaped newlines, tabs, etc.
   */
  private sanitizeJsonString(jsonStr: string): string {
    try {
      // First, try parsing as-is
      JSON.parse(jsonStr);
      return jsonStr;
    } catch (e) {
      // If parsing fails, sanitize control characters in string values
      let result = '';
      let inString = false;
      let escapeNext = false;
      
      for (let i = 0; i < jsonStr.length; i++) {
        const char = jsonStr[i];
        const prevChar = i > 0 ? jsonStr[i - 1] : '';
        
        if (escapeNext) {
          result += char;
          escapeNext = false;
          continue;
        }
        
        if (char === '\\') {
          result += char;
          escapeNext = true;
          continue;
        }
        
        if (char === '"' && prevChar !== '\\') {
          inString = !inString;
          result += char;
          continue;
        }
        
        if (inString) {
          // Inside a string, escape control characters
          const controlCharMap: { [key: string]: string } = {
            '\n': '\\n',
            '\r': '\\r',
            '\t': '\\t',
            '\f': '\\f',
            '\b': '\\b',
            '\v': '\\v',
          };
          
          if (controlCharMap[char]) {
            result += controlCharMap[char];
          } else {
            result += char;
          }
        } else {
          // Outside a string, keep as-is
          result += char;
        }
      }
      
      return result;
    }
  }

  /** Reads the model's JSON. If the output was cut off, recovers the article text written so far. */
  private extractDraft(response: string, request: BlogGenerationRequest): BlogDraft {
    const complete = this.tryParseCompleteJson(response);
    if (complete) {
      return {
        title: complete.title,
        summary: complete.summary || 'Generated blog post summary',
        content: complete.content,
        topic: complete.topic || request.topic,
        keywords: complete.keywords || request.keywords || [],
        truncated: false,
      };
    }

    const recovered = this.recoverTruncatedDraft(response);
    if (recovered && this.calculateWordCount(recovered.content) >= 200) {
      this.logger.warn(
        `Model output was cut off. Recovered ${this.calculateWordCount(recovered.content)} words.`,
      );
      return {
        title: recovered.title || this.titleFromContent(recovered.content) || request.topic,
        summary: recovered.summary || 'Generated blog post summary',
        content: this.closeOpenTags(recovered.content),
        topic: request.topic,
        keywords: request.keywords || [],
        truncated: true,
      };
    }

    throw new Error(
      'The model did not return a usable article. Please try again, or lower the target word count.',
    );
  }

  private tryParseCompleteJson(
    response: string,
  ): { title: string; summary?: string; content: string; topic?: string; keywords?: string[] } | null {
    try {
      const jsonMatch = response.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return null;

      let jsonStr = jsonMatch[0];
      // Clean up common LLM response artifacts
      jsonStr = jsonStr.replace(/```json\s*/g, '').replace(/```\s*$/g, '');
      // Fix unescaped newlines, tabs, etc. inside string literals
      jsonStr = this.sanitizeJsonString(jsonStr);

      const parsed = JSON.parse(jsonStr);
      if (!parsed.title || !parsed.content) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  /** Pulls title, summary and the (unfinished) content string out of cut-off JSON. */
  private recoverTruncatedDraft(
    raw: string,
  ): { title?: string; summary?: string; content: string } | null {
    const keyIdx = raw.indexOf('"content"');
    if (keyIdx < 0) return null;
    const colon = raw.indexOf(':', keyIdx);
    const quote = colon < 0 ? -1 : raw.indexOf('"', colon + 1);
    if (quote < 0) return null;

    let content = '';
    let i = quote + 1;
    while (i < raw.length) {
      const ch = raw[i];
      if (ch === '"') break; // end of the string value
      if (ch !== '\\') {
        content += ch;
        i += 1;
        continue;
      }
      const next = raw[i + 1];
      if (next === undefined) break;
      if (next === 'u') {
        const hex = raw.slice(i + 2, i + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) break;
        content += String.fromCharCode(parseInt(hex, 16));
        i += 6;
        continue;
      }
      const escapes: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' };
      content += escapes[next] ?? next;
      i += 2;
    }

    const readString = (key: string): string | undefined => {
      const m = raw.match(new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`));
      if (!m) return undefined;
      try {
        return JSON.parse(`"${m[1]}"`);
      } catch {
        return undefined;
      }
    };

    return { title: readString('title'), summary: readString('summary'), content: content.trim() };
  }

  private titleFromContent(content: string): string | undefined {
    const m = content.match(/<h1[^>]*>(.*?)<\/h1>/is);
    return m ? this.stripHtmlTags(m[1]) : undefined;
  }

  /** Appends the Additional Resources section and computes final counts. */
  private async finalizeBlog(draft: BlogDraft, request: BlogGenerationRequest): Promise<BlogPost> {
      // Get dynamic resources section based on user selections
      const resolved = await this.resolveLinks(request);

      // Podcast and video links become clickable preview cards.
      let body = draft.content;
      for (const link of resolved.filter((l) => isMediaUrl(l.url))) {
        try {
          body = insertMediaCard(body, await buildMediaCard(link.url, link.title));
        } catch (e) {
          this.logger.warn(`Media card failed for ${link.url}: ${(e as Error).message}`);
        }
      }
      draft = { ...draft, content: body };

      const selectedResources = resolved.filter(
        (link) => !this.contentHasLink(draft.content, link.url),
      );

      // Build the dynamic resources section
      let resourcesSection = '';
      if (selectedResources.length > 0) {
        resourcesSection = `
<h2>Additional Resources for Healthcare Tech Teams</h2>
<p>Ready to take your healthcare software development to the next level? Explore these comprehensive resources:</p>
<ul>
${selectedResources.map(resource => `<li><a href="${resource.url}">${resource.title}</a> - ${resource.description || 'Essential resource for healthcare technology teams'}</li>`).join('\n')}
</ul>
<p>Need expert guidance for your healthcare software project? <a href="https://technologyrivers.com/contact-us/">Contact our team</a> for a complimentary consultation.</p>`;
      } else {
        // Fallback to default resources if none selected
        resourcesSection = `
<h2>Additional Resources for Healthcare Tech Teams</h2>
<p>Ready to take your healthcare software development to the next level? Explore these comprehensive resources:</p>
<ul>
<li><a href="https://technologyrivers.com/the-ultimate-checklist-for-software-development/">The Ultimate Checklist for Software Development</a> - Essential guidelines for successful software projects</li>
<li><a href="https://technologyrivers.com/blog/7-steps-to-developing-a-hipaa-compliant-healthcare-app/">7 Steps to Developing a HIPAA-Compliant Healthcare App</a> - Step-by-step guide for compliance</li>
<li><a href="https://technologyrivers.com/blog/top-hipaa-compliant-cloud-hosting-for-startup-and-enterprise/">Top HIPAA Compliant Cloud Hosting for Startup and Enterprise</a> - Secure hosting solutions</li>
</ul>
<p>Need expert guidance for your healthcare software project? <a href="https://technologyrivers.com/contact-us/">Contact our team</a> for a complimentary consultation.</p>`;
      }

      // Append the resources section to the content
      const finalContent = draft.content + resourcesSection;

      const actualWordCount = this.calculateWordCount(finalContent);
      const actualReadingTime = this.calculateReadingTime(finalContent);

      return {
        title: draft.title,
        summary: draft.summary,
        content: finalContent,
        topic: draft.topic,
        keywords: draft.keywords,
        wordCount: actualWordCount,
        readingTime: actualReadingTime,
        status: 'draft',
        createdAt: new Date(),
      };
  }

  private async createDocxDocument(blogPost: BlogPost): Promise<Buffer> {
    const children: Array<Paragraph | Table> = [];

    // Add title
    children.push(new Paragraph({
      text: blogPost.title,
      heading: HeadingLevel.HEADING_1,
      alignment: AlignmentType.CENTER,
      spacing: { after: 400 },
    }));

    // Add metadata section
    children.push(new Paragraph({
      text: `Summary: ${blogPost.summary}`,
      spacing: { after: 200 },
    }));

    children.push(new Paragraph({
      text: `Topic: ${blogPost.topic}`,
      spacing: { after: 200 },
    }));

    children.push(new Paragraph({
      text: `Keywords: ${blogPost.keywords.join(', ')}`,
      spacing: { after: 400 },
    }));

    // Parse HTML content properly
    const content = blogPost.content;
    
    // Remove the title h1 since we already added it
    const contentWithoutTitle = content.replace(/<h1>.*?<\/h1>/i, '');
    
    // Split content into HTML elements using regex
    const htmlElements = this.parseHtmlToElements(contentWithoutTitle);
    
    for (const element of htmlElements) {
      switch (element.type) {
        case 'h2':
          children.push(new Paragraph({
            text: element.text,
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 400, after: 200 },
          }));
          break;
          
        case 'h3':
          children.push(new Paragraph({
            text: element.text,
            heading: HeadingLevel.HEADING_3,
            spacing: { before: 300, after: 200 },
          }));
          break;
          
        case 'p':
          if (element.text.trim()) {
            const textRuns = this.parseTextWithFormatting(element.text);
            children.push(new Paragraph({
              children: textRuns,
              spacing: { before: 200, after: 200 },
            }));
          }
          break;
          
        case 'ul':
          // Process list items
          for (const listItem of element.items || []) {
            const textRuns = this.parseTextWithFormatting(listItem);
            children.push(new Paragraph({
              children: [new TextRun({ text: '• ' }), ...textRuns],
              spacing: { before: 100, after: 100 },
              indent: { left: 720 }, // Indent list items
            }));
          }
          break;

        case 'ol':
          (element.items || []).forEach((listItem, index) => {
            const textRuns = this.parseTextWithFormatting(listItem);
            children.push(new Paragraph({
              children: [new TextRun({ text: `${index + 1}. ` }), ...textRuns],
              spacing: { before: 100, after: 100 },
              indent: { left: 720 },
            }));
          });
          break;

        case 'blockquote':
          if (element.text.trim()) {
            children.push(new Paragraph({
              children: [new TextRun({ text: element.text, italics: true })],
              spacing: { before: 240, after: 240 },
              indent: { left: 720, right: 720 },
            }));
          }
          break;

        case 'table':
          if (element.rows && element.rows.length > 0) {
            children.push(this.buildDocxTable(element.rows, element.headerRow ?? false));
            children.push(new Paragraph({ text: '', spacing: { after: 200 } }));
          }
          break;
      }
    }

    const doc = new Document({
      sections: [
        {
          properties: {},
          children: children,
        },
      ],
    });

    return await Packer.toBuffer(doc);
  }

  private parseHtmlToElements(
    html: string,
  ): Array<{ type: string; text: string; items?: string[]; rows?: string[][]; headerRow?: boolean }> {
    const elements: Array<{
      type: string;
      text: string;
      items?: string[];
      rows?: string[][];
      headerRow?: boolean;
    }> = [];

    // Match all supported block elements, in document order
    const elementRegex = /<(h[23]|p|ul|ol|blockquote|table)(?:\s[^>]*)?>(.*?)<\/\1>/gs;
    let match;

    while ((match = elementRegex.exec(html)) !== null) {
      const tagName = match[1];
      const content = match[2];

      if (tagName === 'ul' || tagName === 'ol') {
        const listItems: string[] = [];
        const liRegex = /<li(?:\s[^>]*)?>(.*?)<\/li>/gs;
        let liMatch;

        while ((liMatch = liRegex.exec(content)) !== null) {
          listItems.push(this.stripHtmlTags(liMatch[1]));
        }

        elements.push({ type: tagName, text: '', items: listItems });
      } else if (tagName === 'table') {
        const rows: string[][] = [];
        let headerRow = false;
        const trRegex = /<tr(?:\s[^>]*)?>(.*?)<\/tr>/gs;
        let trMatch;

        while ((trMatch = trRegex.exec(content)) !== null) {
          const cells: string[] = [];
          const cellRegex = /<(t[hd])(?:\s[^>]*)?>(.*?)<\/\1>/gs;
          let cellMatch;
          while ((cellMatch = cellRegex.exec(trMatch[1])) !== null) {
            if (rows.length === 0 && cellMatch[1] === 'th') headerRow = true;
            cells.push(this.stripHtmlTags(cellMatch[2]));
          }
          if (cells.length > 0) rows.push(cells);
        }

        elements.push({ type: 'table', text: '', rows, headerRow });
      } else {
        elements.push({ type: tagName, text: this.stripHtmlTags(content) });
      }
    }

    return elements;
  }

  private buildDocxTable(rows: string[][], headerRow: boolean): Table {
    const columnCount = Math.max(...rows.map((r) => r.length));
    return new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: rows.map(
        (cells, rowIndex) =>
          new TableRow({
            tableHeader: headerRow && rowIndex === 0,
            children: Array.from({ length: columnCount }, (_, i) =>
              new TableCell({
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({ text: cells[i] ?? '', bold: headerRow && rowIndex === 0 }),
                    ],
                  }),
                ],
              }),
            ),
          }),
      ),
    });
  }

  private parseTextWithFormatting(text: string): TextRun[] {
    const textRuns: TextRun[] = [];
    
    // Handle <strong> tags
    const parts = text.split(/(<strong>.*?<\/strong>)/);
    
    for (const part of parts) {
      if (part.startsWith('<strong>') && part.endsWith('</strong>')) {
        const boldText = part.replace(/<\/?strong>/g, '');
        textRuns.push(new TextRun({
          text: boldText,
          bold: true,
        }));
      } else if (part.trim()) {
        // Remove any remaining HTML tags and decode entities
        const cleanText = this.stripHtmlTags(part);
        if (cleanText.trim()) {
          textRuns.push(new TextRun({
            text: cleanText,
          }));
        }
      }
    }
    
    return textRuns.length > 0 ? textRuns : [new TextRun({ text: text })];
  }

  private stripHtmlTags(html: string): string {
    return html
      .replace(/<[^>]*>/g, '') // Remove HTML tags
      .replace(/&nbsp;/g, ' ') // Replace non-breaking spaces
      .replace(/&amp;/g, '&') // Replace HTML entities
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .trim();
  }

  private async createHtmlDocument(blogPost: any): Promise<Buffer> {
    try {
      const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${blogPost.title || 'Blog Post'}</title>
    <style>
        body {
            font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
            line-height: 1.6;
            color: #333;
            max-width: 800px;
            margin: 0 auto;
            padding: 20px;
            background-color: #f9f9f9;
        }
        .container {
            background-color: white;
            padding: 40px;
            border-radius: 8px;
            box-shadow: 0 2px 10px rgba(0,0,0,0.1);
        }
        h1 {
            color: #2c3e50;
            text-align: center;
            border-bottom: 3px solid #3498db;
            padding-bottom: 10px;
            margin-bottom: 30px;
        }
        h2 {
            color: #34495e;
            margin-top: 30px;
            margin-bottom: 15px;
            border-left: 4px solid #3498db;
            padding-left: 15px;
        }
        h3 {
            color: #2c3e50;
            margin-top: 25px;
            margin-bottom: 10px;
        }
        p {
            margin-bottom: 15px;
            text-align: justify;
        }
        ul {
            margin-bottom: 15px;
            padding-left: 20px;
        }
        li {
            margin-bottom: 8px;
        }
        strong {
            color: #2c3e50;
        }
        a {
            color: #3498db;
            text-decoration: none;
        }
        a:hover {
            text-decoration: underline;
        }
        .metadata {
            background-color: #ecf0f1;
            padding: 15px;
            border-radius: 5px;
            margin: 20px 0;
            font-size: 14px;
        }
        .keywords {
            color: #3498db;
            font-weight: bold;
        }
        code {
            background-color: #f8f9fa;
            padding: 2px 4px;
            border-radius: 3px;
            font-family: 'Courier New', monospace;
        }
        ol {
            margin-bottom: 15px;
            padding-left: 24px;
        }
        blockquote {
            margin: 24px 0;
            padding: 12px 20px;
            border-left: 4px solid #74e206;
            background-color: #f5f5f5;
            font-style: italic;
        }
        blockquote p {
            margin: 0;
        }
        table {
            width: 100%;
            border-collapse: collapse;
            margin: 20px 0;
            font-size: 15px;
        }
        th, td {
            border: 1px solid #ddd;
            padding: 10px 12px;
            text-align: left;
            vertical-align: top;
        }
        th {
            background-color: #f5f5f5;
        }
        pre {
            background-color: #f8f9fa;
            padding: 15px;
            border-radius: 5px;
            overflow-x: auto;
            border-left: 4px solid #3498db;
        }
        .footer {
            margin-top: 40px;
            padding-top: 20px;
            border-top: 1px solid #ddd;
            text-align: center;
            color: #666;
            font-size: 14px;
        }
    </style>
</head>
<body>
    <div class="container">
        <h1>${blogPost.title}</h1>
        
        <div class="metadata">
            <p><strong>Summary:</strong> ${blogPost.summary || 'Blog summary'}</p>
            <p><strong>Topic:</strong> ${blogPost.topic || 'Blog topic'}</p>
            <p><strong>Keywords:</strong> <span class="keywords">${(blogPost.keywords || []).join(', ')}</span></p>
            <p><strong>Word Count:</strong> ${blogPost.wordCount || 0} | <strong>Reading Time:</strong> ${blogPost.readingTime || 1} minutes</p>
        </div>
        
        ${blogPost.content || '<p>No content available</p>'}
        
        <div class="footer">
            <p>Generated by Brook on ${blogPost.createdAt ? new Date(blogPost.createdAt).toLocaleDateString() : new Date().toLocaleDateString()}</p>
        </div>
    </div>
</body>
</html>`;

      return Buffer.from(htmlContent, 'utf-8');
    } catch (error) {
      this.logger.error('Error in createHtmlDocument:', error);
      throw error;
    }
  }

  async createDocxFromBlog(blogPost: any): Promise<Buffer> {
    return this.createDocxDocument(blogPost);
  }

  async createHtmlFromBlog(blogPost: any): Promise<Buffer> {
    try {
      return this.createHtmlDocument(blogPost);
    } catch (error) {
      this.logger.error('Failed to create HTML document:', error.message);
      throw new Error('Failed to generate HTML document');
    }
  }

  private calculateWordCount(content: string): number {
    return content.replace(/<[^>]*>/g, '').split(/\s+/).length;
  }

  private calculateReadingTime(content: string): number {
    const wordCount = this.calculateWordCount(content);
    return Math.ceil(wordCount / 200); // Average reading speed: 200 words per minute
  }
} 