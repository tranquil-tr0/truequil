import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import type { Dirent } from 'node:fs';
import type { CollectionEntry } from 'astro:content';

const DEFAULT_DESCRIPTION = "true tranquility doesn’t come easy.";
const DESCRIPTION_LIMIT = 160;
const pagesDir = join(process.cwd(), 'src/pages');

const excludedComponents = new Set(['Nav.astro', 'Footer.astro', 'BaseLayout.astro']);

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function stripFrontMatter(source: string): string {
  return source.replace(/^\s*---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
}

function stripAstroExpressions(source: string): string {
  let next = source;
  let previous = '';

  while (next !== previous) {
    previous = next;
    next = next.replace(/\{[^{}]*\}/g, ' ');
  }

  return next;
}

function stripMarkup(source: string): string {
  return source
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(
      /<[^>]*\bclass=["'][^"']*\beyebrow\b[^"']*["][^>]*>[\s\S]*?<\/[a-z][^>]*>/gi,
      ' ',
    )
    .replace(
      /<\/?(?:address|article|aside|blockquote|div|dl|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul)\b[^>]*>/gi,
      ' ',
    )
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/[{}]/g, ' ');
}

function getImportedAstroFiles(filePath: string): string[] {
  const source = readFileSync(filePath, 'utf8');
  const imports = source.matchAll(/import\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g);
  const dir = dirname(filePath);

  return [...imports]
    .map((match) => match[1])
    .filter((specifier) => specifier.startsWith('.') && specifier.endsWith('.astro'))
    .map((specifier) => resolve(dir, specifier));
}

function shouldSkipComponent(filePath: string): boolean {
  return excludedComponents.has(basename(filePath));
}

function extractVisibleText(filePath: string, seen = new Set<string>()): string {
  const resolvedPath = resolve(filePath);

  if (seen.has(resolvedPath) || !existsSync(resolvedPath)) {
    return '';
  }

  seen.add(resolvedPath);

  const source = readFileSync(resolvedPath, 'utf8');
  const textFromThisFile = stripMarkup(stripAstroExpressions(stripFrontMatter(source)));
  const textFromImports = getImportedAstroFiles(resolvedPath)
    .filter((file) => !shouldSkipComponent(file))
    .map((file) => extractVisibleText(file, seen))
    .join(' ');

  return normalizeWhitespace(`${textFromThisFile} ${textFromImports}`);
}

function filePathToRoute(filePath: string): string | undefined {
  const relativePath = relative(pagesDir, filePath).replace(/\\/g, '/');

  if (relativePath === 'index.astro') {
    return '/';
  }

  const withoutExt = relativePath.replace(/\.astro$/, '');

  if (withoutExt.endsWith('/index')) {
    return `/${withoutExt.slice(0, -'/index'.length)}/`;
  }

  if (withoutExt.includes('[')) {
    return undefined;
  }

  return `/${withoutExt}/`;
}

function walkAstroFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry: Dirent) => {
    const fullPath = join(dir, entry.name);

    if (entry.isDirectory()) {
      return walkAstroFiles(fullPath);
    }

    return entry.isFile() && entry.name.endsWith('.astro') ? [fullPath] : [];
  });
}

function truncateToSentence(text: string, limit: number) {
  const trimmed = normalizeWhitespace(text);

  if (!trimmed) {
    return '';
  }

  if (trimmed.length <= limit) {
    return trimmed;
  }

  const truncated = trimmed.slice(0, limit);
  const lastSpace = truncated.lastIndexOf(' ');
  const cutAt = lastSpace > limit * 0.65 ? lastSpace : limit;

  return `${truncated.slice(0, cutAt)}…`;
}

export function generateDescription(
  text: string,
  fallback = DEFAULT_DESCRIPTION,
  limit = DESCRIPTION_LIMIT,
) {
  const cleaned = normalizeWhitespace(
    stripMarkup(text).replace(/\bplaceholder\b/gi, ' ')
  );

  if (!cleaned) {
    return fallback;
  }

  const sentences = cleaned.match(/[^.!?]+[.!?]+/g) ?? [cleaned];
  const candidates = sentences
    .map((sentence) => normalizeWhitespace(sentence))
    .filter((sentence) => sentence.length >= 40);
  const firstUsableSentence =
    candidates[0] ??
    sentences.map((sentence) => normalizeWhitespace(sentence)).find((sentence) => sentence.length >= 24) ??
    sentences[0] ??
    cleaned;

  return truncateToSentence(firstUsableSentence, limit) || fallback;
}

export function getPageDescription(pathname: string, fallback = DEFAULT_DESCRIPTION) {
  const route = pathname.replace(/\?.*$/, '') || '/';
  const normalizedRoute = route === '/' ? '/' : `${route.replace(/\/$/, '')}/`;
  const pageText = PAGE_DESCRIPTIONS.get(normalizedRoute);

  return pageText ?? fallback;
}

export function getPostDescription(
  post: CollectionEntry<'blog'>,
  fallback = DEFAULT_DESCRIPTION,
) {
  const frontmatterDescription = post.data.description.trim();

  if (frontmatterDescription && !/^placeholder$/i.test(frontmatterDescription)) {
    return frontmatterDescription;
  }

  return generateDescription(post.body, fallback);
}

export const getBlogDescription = getPostDescription;

const PAGE_DESCRIPTIONS = new Map<string, string>();

for (const filePath of walkAstroFiles(pagesDir)) {
  const route = filePathToRoute(filePath);

  if (!route) {
    continue;
  }

  PAGE_DESCRIPTIONS.set(route, generateDescription(extractVisibleText(filePath)));
}
