/**
 * ALL LLM PROMPTS LIVE IN THIS FILE.
 *
 * Edit prompts here only. Do not write prompt text in services, controllers or the frontend.
 *
 *  1. buildBlogGenerationPrompt     Main blog post generation (JSON with HTML body)
 *  2. buildExtensionPrompt          Adds new sections (plain HTML) when a draft is under the minimum word count
 *  2b. buildClosingPrompt           Writes the closing section when the first pass was cut off
 *  3. buildResearchQuestionsPrompt  Research questions shown in the generator's Research step
 *                                   (served to the frontend via POST /blog-generator/research-questions-prompt)
 *  4. SUGGESTED_TOPICS_PROMPT       Trending topic ideas
 *  5. FALLBACK_TOPICS_PROMPT        Topic ideas when the primary topic prompt fails
 */

export interface BlogPromptLink {
  title: string;
  url: string;
}

export interface BlogGenerationPromptParams {
  topic: string;
  tone: string;
  wordCount: number;
  minWordCount: number;
  includeRegulatoryInfo: boolean;
  primaryKeyword: string;
  secondaryKeywords: string[];
  keywords: string[];
  metaTitle?: string;
  metaDescription?: string;
  angle?: string;
  cta?: string;
  authorVoice?: string;
  researchQuestions?: string[];
  portfolioReferences?: string[];
  testimonials?: string[];
  services?: string[];
  introGuidance?: string;
  conclusionGuidance?: string;
  relevantLinks: BlogPromptLink[];
  createdAt: string;
}

function wordRange(total: number, share: number, floor = 60): string {
  const base = Math.max(floor, Math.round(total * share));
  const high = Math.round(base * 1.15);
  return `${base}-${high}`;
}

/**
 * Company facts the model may cite. Keep these accurate and current; the model is told
 * to use only these numbers and never invent others. Source: technologyrivers.com homepage.
 * Review before each release, and update when the website changes.
 */
export const COMPANY_PROOF_POINTS = [
  '61 healthcare products built',
  '32 HIPAA-compliant systems delivered',
  '145+ software projects launched',
  '100+ satisfied clients',
];

/** House style for Technology Rivers blog posts, scaled to the target length. */
function buildScaledContentStructure(
  wordCount: number,
  minWordCount: number,
  primaryKeyword: string,
  conclusionCta: string,
): string {
  return `<h1>[Decision-led or problem-led title containing "${primaryKeyword}". Examples of shape: a question the buyer is asking, "Why X Isn't Enough", or "N Ways to ... Before They Cost You"]</h1>
<p>[HOOK, about ${wordRange(wordCount, 0.04, 30)} words: the business pain or a common misconception, stated plainly. No scene-setting.]</p>
<p>[ANSWER FIRST, about ${wordRange(wordCount, 0.05, 40)} words: the direct answer or position. "${primaryKeyword}" must appear here.]</p>
<p>[WHO THIS IS FOR, about ${wordRange(wordCount, 0.04, 30)} words: which decision this helps the reader make, and what they will walk away with.]</p>

<h2>[Claim or reframe as the heading, for example "Why 'Should We Build?' Is the Wrong First Question". Not a label.]</h2>
<p>[Section 1, about ${wordRange(wordCount, 0.15)} words: why this matters to the business, including the cost of getting it wrong.]</p>

<h2>[Heading that names the options or framework]</h2>
<p>[Section 2, about ${wordRange(wordCount, 0.2)} words: the options or framework. Use H3s for 3+ parallel options, or a comparison table, or a numbered list of steps.]</p>

<h2>[Heading that promises a practical answer]</h2>
<p>[Section 3, about ${wordRange(wordCount, 0.2)} words: how it works in practice, with one real example from SOURCE MATERIAL or a clearly hypothetical one. Put the soft mid-article CTA after the first half of this section.]</p>

<h2>[Heading about business impact]</h2>
<p>[Section 4, about ${wordRange(wordCount, 0.15)} words: cover at least three of: cost and rework, ROI, time to market, sales cycles, risk, IP ownership, company valuation.]</p>

<h2>[Heading for the checklist, for example "Before You Decide, Check This"]</h2>
<p>[Section 5, about ${wordRange(wordCount, 0.1)} words: a short lead-in, then a <ul> of 4-6 yes/no questions the reader can answer today.]</p>

<h2>[Takeaway-style heading such as "The Bottom Line" or "Ready to Evaluate Your Options?"]</h2>
<p>[Closing, about ${wordRange(wordCount, 0.07, 60)} words: 2-3 sentences summarizing the decision${conclusionCta}. End with a no-pressure next step.]</p>

CRITICAL LENGTH CHECK: The HTML in "content" MUST be at least ${minWordCount} words (target ${wordCount}). Do not stop early. Add concrete examples, numbers from SOURCE MATERIAL, and business detail until the minimum is met.`;
}

function listBlock(title: string, items?: string[], numbered = false): string {
  const clean = (items ?? []).map((i) => i.trim()).filter(Boolean);
  if (clean.length === 0) return '';
  const lines = clean.map((item, i) => (numbered ? `${i + 1}. ${item}` : `- ${item}`));
  return `${title}:\n${lines.join('\n')}\n\n`;
}

function textBlock(title: string, value?: string): string {
  return value?.trim() ? `${title}: ${value.trim()}\n\n` : '';
}

/** Style and accuracy rules shared by every prompt that writes article text. */
const SHARED_WRITING_RULES = `- Plain, direct sentences. Second person ("you"). Concrete analogies and examples over abstractions.
- American English. Do not use em dashes; use commas, colons or periods instead.
- Avoid filler ("In today's world", "At the end of the day") and hype words (revolutionary, game-changing, cutting-edge, seamless, unlock).
- Use <strong> for key terms only, never for whole sentences.
- ACCURACY: Never invent client names, quotes, statistics, studies, pricing, timelines or case results. If no real example is supplied, use a clearly hypothetical one ("Imagine a clinic that...") with no made-up numbers.`;

export function buildBlogGenerationPrompt(params: BlogGenerationPromptParams): string {
  const {
    topic,
    tone,
    wordCount,
    minWordCount,
    includeRegulatoryInfo,
    primaryKeyword,
    secondaryKeywords,
    keywords,
    metaTitle,
    metaDescription,
    angle,
    cta,
    authorVoice,
    researchQuestions,
    portfolioReferences,
    testimonials,
    services,
    introGuidance,
    conclusionGuidance,
    relevantLinks,
    createdAt,
  } = params;

  const seoBrief: string[] = [];
  if (metaTitle) seoBrief.push(`Target SEO Meta Title: ${metaTitle}`);
  if (metaDescription) seoBrief.push(`Target SEO Meta Description: ${metaDescription}`);
  if (angle) seoBrief.push(`Content Angle / Unique Perspective: ${angle}`);
  if (cta) seoBrief.push(`Call-to-Action for the closing section: ${cta}`);

  const regulatoryBlock =
    includeRegulatoryInfo !== false
      ? `\nREGULATORY CONTEXT: Where it applies, explain HIPAA and data security in business terms: what it means for risk, hospital sales cycles, and cost of rework, with concrete requirements (BAAs, audit logs, encryption, access control) rather than vague warnings. Never suggest putting PHI into a tool or vendor that has not signed a BAA, and never promise that a product is "compliant" by itself.`
      : '';

  const internalLinksBlock =
    relevantLinks.length > 0
      ? relevantLinks.map((l) => `- "${l.title}" → ${l.url}`).join('\n')
      : '- Link to relevant Technology Rivers service or blog pages where they fit';

  const metaTitleRule = metaTitle ? `7. The H1 title must closely match: "${metaTitle}"` : '';
  const metaDescriptionRule = metaDescription
    ? `8. The opening paragraphs must convey: "${metaDescription}"`
    : '';

  const conclusionCta = cta
    ? `, then this call-to-action: ${cta}`
    : ', then an invitation to talk with the Technology Rivers team about their project';

  const sourceMaterial =
    textBlock('INTRO GUIDANCE', introGuidance) +
    textBlock('CONCLUSION GUIDANCE', conclusionGuidance) +
    textBlock('AUTHOR VOICE', authorVoice) +
    listBlock('TOPICS THE BODY MUST COVER (weave into sections, do not write an FAQ)', researchQuestions, true) +
    listBlock('PORTFOLIO / CASE STUDIES YOU MAY REFERENCE', portfolioReferences) +
    listBlock('CLIENT TESTIMONIALS YOU MAY QUOTE (verbatim only)', testimonials) +
    listBlock('SERVICES TO MENTION NATURALLY', services);

  return `You are a senior B2B content strategist and healthcare software writer for Technology Rivers, a custom software company that builds web and mobile apps and HIPAA-compliant, AI-driven SaaS products.

AUDIENCE: Business leaders who buy or sponsor software: founders, CEOs, healthcare operators, and product owners, often non-technical, who may involve a CTO. They care about cost, risk, speed to market, compliance, owning their IP, and company valuation. Explain technical ideas in plain language, then say why they matter to the business.
GOAL: Earn trust and move the reader toward a conversation with our team. Every section must help the reader make a decision.

TOPIC: ${topic}
TONE: ${tone}
TARGET LENGTH: ${wordCount} words (HARD MINIMUM: ${minWordCount}+ words in the HTML content body, never submit a shorter article)${regulatoryBlock}

${seoBrief.length > 0 ? `SEO BRIEF FROM CONTENT PLANNER:\n${seoBrief.join('\n')}\n` : ''}PRIMARY KEYWORD: "${primaryKeyword}"
SECONDARY KEYWORDS: ${secondaryKeywords.length > 0 ? secondaryKeywords.join(', ') : 'Use topic-related business and technology terms'}

SEO REQUIREMENTS (MUST FOLLOW ALL):
1. Place "${primaryKeyword}" in the H1 title and the first two paragraphs
2. Use each secondary keyword naturally at least once in the body
3. Headings must state a claim, question, or decision. Never use "Introduction", "Overview" or "Conclusion"
4. Keep paragraphs to 2-4 sentences
5. Include at least 2 bulleted lists of 4-6 items
6. Do NOT include a FAQ section${metaTitleRule ? `\n${metaTitleRule}` : ''}${metaDescriptionRule ? `\n${metaDescriptionRule}` : ''}

${sourceMaterial ? `SOURCE MATERIAL (use it; this is the only place real clients, quotes and case results may come from):\n${sourceMaterial}` : ''}COMPANY PROOF POINTS (cite one or two at most, only where they fit; use no other company statistics): ${COMPANY_PROOF_POINTS.join('; ')}

INTERNAL LINKS CHOSEN BY THE EDITOR (use every link that is relevant to this topic, each exactly once, inside body paragraphs; never in headings). For each one, write a sentence of context that says what the reader will find there and why it matters to the point you are making, with descriptive anchor text, for example "our breakdown of HIPAA-compliant application architecture shows how teams document these controls"; never "click here". Copy each URL exactly. Skip a link only if it clearly does not fit the topic; skipped links are listed automatically in the resources section:
${internalLinksBlock}

HOUSE STYLE (our best posts all follow this shape; word counts scale to the ${wordCount}-word target):

${buildScaledContentStructure(wordCount, minWordCount, primaryKeyword, conclusionCta)}

REQUIRED ELEMENTS:
- Bulleted lists start each item with a bold lead-in phrase: <li><strong>Lead-in phrase.</strong> One or two sentences.</li>
- One <blockquote><p>...</p></blockquote> pull-quote holding the single most important insight, in your own words. Do not attribute it to a person unless it is a testimonial from SOURCE MATERIAL.
- One comparison <table> (with <thead> and <tbody>) or one numbered <ol> framework, whichever fits the topic.
- Exactly one soft mid-article call-to-action <p>, written as a question plus an offer, for example "Not sure whether X or Y fits your situation? Talk it through with the Technology Rivers team." Link it to a service page from INTERNAL LINKS when one fits. Make no other sales pitch before the closing.
- Business impact must be explicit: tie technical choices to cost, risk, time to market, hospital or enterprise sales cycles, IP ownership, and valuation (proprietary technology is what separates a business from competitors who can copy service quality or headcount).

WRITING RULES:
${SHARED_WRITING_RULES}
- Do NOT include an "Additional Resources" section. It is added automatically.

OUTPUT: Return ONLY a valid JSON object (no markdown code fences, no commentary):
{
  "title": "SEO-optimized, decision-led title with primary keyword",
  "summary": "Meta description under 160 characters that states the business benefit",
  "content": "Full HTML using only h1, h2, h3, p, ul, ol, li, strong, em, a, blockquote, table, thead, tbody, tr, th, td. MUST be at least ${minWordCount} words",
  "topic": "${topic}",
  "keywords": ${JSON.stringify(keywords.length > 0 ? keywords : ['healthcare', 'compliance'])},
  "status": "draft",
  "createdAt": "${createdAt}"
}`;
}

// primary and secondary keywords

export const SUGGESTED_TOPICS_PROMPT = `Generate 8 current blog topics for business leaders (founders, CEOs, healthcare operators, product owners) who are deciding how to build, buy, fix or scale software. Cover HIPAA compliance, AI integration, and modern software development in healthcare. Each topic should name a real business decision or risk (cost, speed to market, compliance, sales cycles, IP ownership, valuation) and show how technology addresses it.

Include business-decision topics such as:
- Build vs buy vs integrate
- Choosing and evaluating a software development partner
- Why software projects stall or fail, and how to rescue them
- Compliance as a growth lever (hospital sales cycles, security reviews)
- How proprietary technology and IP affect company valuation
- Cost, timeline and risk of AI projects and AI-built (vibe-coded) apps

Focus specifically on these areas:
- HIPAA compliance automation with AI/ML
- Healthcare data security using latest technologies
- AI-powered healthcare software solutions
- Cloud-native healthcare applications
- Modern API development for healthcare systems
- Healthcare software testing and validation
- DevOps and CI/CD for healthcare applications
- Latest frameworks and tools for healthcare development
- Blockchain and healthcare data integrity
- IoT and healthcare device integration
- Microservices architecture in healthcare
- Edge computing for healthcare applications

Each topic should be:
1. Relevant to current technology and market trends
2. Address specific healthcare/HIPAA challenges
3. Propose AI or modern technology solutions
4. Be actionable for business decision-makers, not only developers

Return ONLY a JSON array with this exact format:
[
  {
    "title": "[Specific business problem or decision] and how [technology approach] solves it",
    "description": "Brief description focusing on the healthcare challenge and modern technology solution",
    "keywords": ["hipaa", "healthcare", "ai", "keyword1", "keyword2"],
    "category": "healthcare-software-development",
    "relevance": 9,
    "trendingLevel": "high"
  }
]

Make sure topics cover:
- At least 3 topics related to HIPAA compliance automation
- At least 2 topics about AI in healthcare software
- At least 2 topics about current technology trends
- At least 1 topic about cloud-native healthcare solutions`;

export const FALLBACK_TOPICS_PROMPT = `Generate 6 healthcare software development topics with HIPAA and AI focus. Return only JSON array:
[
  {
    "title": "Topic title with HIPAA/AI focus",
    "description": "Brief description",
    "keywords": ["hipaa", "ai", "healthcare", "keyword"],
    "category": "healthcare-software-development",
    "relevance": 8,
    "trendingLevel": "medium"
  }
]`;


export interface ExtensionPromptParams {
  topic: string;
  tone: string;
  primaryKeyword: string;
  secondaryKeywords: string[];
  /** Headings already in the article, so new sections do not repeat them */
  existingHeadings: string[];
  /** Words of new content to write */
  missingWords: number;
  /** Optional topics the article should still cover */
  topicsToCover?: string[];
}

/** Asks for new sections only, as plain HTML (no JSON), to insert before the closing section. */
export function buildExtensionPrompt(params: ExtensionPromptParams): string {
  const { topic, tone, primaryKeyword, secondaryKeywords, existingHeadings, missingWords, topicsToCover } =
    params;
  const sections = missingWords > 700 ? '3 or 4' : '2 or 3';

  return `You are extending a blog article written for business leaders (founders, CEOs, healthcare operators, product owners) by Technology Rivers, a custom software company.

TOPIC: ${topic}
TONE: ${tone}
PRIMARY KEYWORD: "${primaryKeyword}"
SECONDARY KEYWORDS: ${secondaryKeywords.length > 0 ? secondaryKeywords.join(', ') : 'none'}

THE ARTICLE ALREADY HAS THESE SECTIONS (do not repeat their ground):
${existingHeadings.map((h) => `- ${h}`).join('\n')}
${listBlock('\nTOPICS STILL TO COVER IF NOT ALREADY COVERED', topicsToCover, true)}
Write about ${missingWords} words of NEW sections that deepen the article. They will be inserted before the closing section.

RULES:
- Return ONLY HTML. No JSON, no markdown fences, no <h1>, no commentary.
- Write ${sections} new <h2> sections, with <h3> sub-points where 3 or more parallel items exist. Each <h2> states a claim, question or decision, never a label.
- Focus on the business angle: cost, risk, time to market, sales cycles, IP ownership, valuation.
- Paragraphs of 2-4 sentences. Bulleted lists start each item with a bold lead-in: <li><strong>Lead-in phrase.</strong> One or two sentences.</li>
- Allowed tags: h2, h3, p, ul, ol, li, strong, em, a, blockquote, table, thead, tbody, tr, th, td.
- Do NOT write a conclusion, a summary, or a call-to-action. The closing section already exists.
${SHARED_WRITING_RULES}`;
}

export interface ClosingPromptParams {
  topic: string;
  tone: string;
  primaryKeyword: string;
  existingHeadings: string[];
  cta?: string;
  conclusionGuidance?: string;
}

/** Writes only the final section, used when the first pass was cut off before its ending. */
export function buildClosingPrompt(params: ClosingPromptParams): string {
  const { topic, tone, primaryKeyword, existingHeadings, cta, conclusionGuidance } = params;

  return `You are finishing a blog article written for business leaders by Technology Rivers, a custom software company. The article was cut off before its ending.

TOPIC: ${topic}
TONE: ${tone}
PRIMARY KEYWORD: "${primaryKeyword}"

THE ARTICLE ALREADY HAS THESE SECTIONS:
${existingHeadings.map((h) => `- ${h}`).join('\n')}

Write ONLY the final section, about 150 words:
- A takeaway-style <h2> such as "The Bottom Line" or "Ready to Evaluate Your Options?". Never "Conclusion".
- 2-3 sentences that summarize the decision the reader faces.
${cta ? `- Then this call-to-action: ${cta}` : '- Then a no-pressure invitation to talk with the Technology Rivers team about their project.'}
${conclusionGuidance ? `- Conclusion guidance: ${conclusionGuidance}\n` : ''}
RULES:
- Return ONLY HTML. No JSON, no markdown fences, no <h1>, no commentary.
- Allowed tags: h2, p, ul, li, strong, a.
${SHARED_WRITING_RULES}`;
}

export interface ResearchQuestionsPromptParams {
  topic: string;
  primaryKeywords: string[];
  secondaryKeywords?: string[];
}

export function buildResearchQuestionsPrompt(params: ResearchQuestionsPromptParams): string {
  const { topic, primaryKeywords, secondaryKeywords = [] } = params;
  const keywords = [...primaryKeywords, ...secondaryKeywords].filter(Boolean).join(', ');

  return `Generate 5–7 research questions for a blog post on the following topic.

These questions are NOT for an FAQ section. They define which topics, angles, and concerns the article must address in depth throughout the body.

TOPIC: ${topic}
PRIMARY KEYWORDS: ${keywords || topic}

Requirements:
- Each question should explore a distinct angle readers care about
- Cover technical depth, business impact, compliance (if relevant), and practical implementation
- Write questions that guide comprehensive coverage, not short FAQ answers
- Return one question per line, no numbering or bullet prefixes`;
}
