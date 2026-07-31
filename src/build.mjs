import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';

const projectRoot = new URL('../', import.meta.url).pathname;
const outputDir = join(projectRoot, 'public');
const contentDir = join(projectRoot, 'content');
const config = JSON.parse(await readFile(join(projectRoot, 'site.config.json'), 'utf8'));

const escapeHtml = (value = '') => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#039;');

const escapeXml = escapeHtml;

function parseScalar(value) {
  const clean = value.trim();
  if (clean === 'true') return true;
  if (clean === 'false') return false;
  if (/^\d+$/.test(clean)) return Number(clean);
  return clean.replace(/^['"]|['"]$/g, '');
}

function parseFrontmatter(source) {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { data: {}, body: source };
  const data = {};
  for (const line of match[1].split(/\r?\n/)) {
    const separator = line.indexOf(':');
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    data[key] = key === 'tags'
      ? value.replace(/^\[|\]$/g, '').split(',').map((item) => item.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean)
      : parseScalar(value);
  }
  return { data, body: match[2].trim() };
}

function slugify(value) {
  return String(value)
    .trim()
    .toLowerCase()
    .replace(/[\s/]+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '')
    .replace(/-+/g, '-');
}

function inlineMarkdown(value) {
  let html = escapeHtml(value);
  html = html.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img src="$2" alt="$1" loading="lazy">');
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  return html;
}

function renderMarkdown(source) {
  const lines = source.replace(/\r/g, '').split('\n');
  const blocks = [];
  const headings = [];
  let paragraph = [];
  let list = null;
  let quote = [];
  let code = null;

  const flushParagraph = () => {
    if (paragraph.length) blocks.push(`<p>${inlineMarkdown(paragraph.join(' '))}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    blocks.push(`<${list.type}>${list.items.map((item) => `<li>${inlineMarkdown(item)}</li>`).join('')}</${list.type}>`);
    list = null;
  };
  const flushQuote = () => {
    if (quote.length) blocks.push(`<blockquote>${quote.map((line) => `<p>${inlineMarkdown(line)}</p>`).join('')}</blockquote>`);
    quote = [];
  };
  const flushAll = () => {
    flushParagraph();
    flushList();
    flushQuote();
  };

  for (const line of lines) {
    const fence = line.match(/^```(.*)$/);
    if (fence) {
      if (code) {
        blocks.push(`<pre><code class="language-${escapeHtml(code.lang)}">${escapeHtml(code.lines.join('\n'))}</code></pre>`);
        code = null;
      } else {
        flushAll();
        code = { lang: fence[1].trim(), lines: [] };
      }
      continue;
    }
    if (code) {
      code.lines.push(line);
      continue;
    }

    const heading = line.match(/^(#{2,4})\s+(.+)$/);
    if (heading) {
      flushAll();
      const level = heading[1].length;
      const text = heading[2].trim();
      const id = slugify(text);
      headings.push({ level, text, id });
      blocks.push(`<h${level} id="${id}">${inlineMarkdown(text)}<a class="heading-anchor" href="#${id}" aria-label="链接到本节">#</a></h${level}>`);
      continue;
    }

    const unordered = line.match(/^[-*]\s+(.+)$/);
    const ordered = line.match(/^\d+[.)]\s+(.+)$/);
    if (unordered || ordered) {
      flushParagraph();
      flushQuote();
      const type = ordered ? 'ol' : 'ul';
      if (list && list.type !== type) flushList();
      if (!list) list = { type, items: [] };
      list.items.push((ordered || unordered)[1]);
      continue;
    }

    const quoteLine = line.match(/^>\s?(.*)$/);
    if (quoteLine) {
      flushParagraph();
      flushList();
      quote.push(quoteLine[1]);
      continue;
    }

    if (/^---+$/.test(line.trim())) {
      flushAll();
      blocks.push('<hr>');
      continue;
    }

    if (!line.trim()) {
      flushAll();
      continue;
    }

    paragraph.push(line.trim());
  }
  flushAll();

  return { html: blocks.join('\n'), headings };
}

function stripMarkdown(source) {
  return source
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#>*_`-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function estimateReadTime(source) {
  const count = stripMarkdown(source).replace(/\s/g, '').length;
  return Math.max(1, Math.ceil(count / 500));
}

function formatDate(date, long = false) {
  const value = new Date(`${date}T12:00:00+08:00`);
  return new Intl.DateTimeFormat('zh-CN', long
    ? { year: 'numeric', month: 'long', day: 'numeric' }
    : { year: 'numeric', month: '2-digit', day: '2-digit' }
  ).format(value);
}

function absolute(path = '/') {
  return `${config.siteUrl}${path}`;
}

function layout({ title, description, path = '/', content, pageType = 'page', extraHead = '' }) {
  const fullTitle = path === '/' ? config.title : `${title} · ${config.title}`;
  const canonical = absolute(path);
  return `<!doctype html>
<html lang="${config.language}" data-theme="light">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(fullTitle)}</title>
  <meta name="description" content="${escapeHtml(description || config.description)}">
  <meta name="theme-color" content="#f3efe5">
  <link rel="canonical" href="${canonical}">
  <link rel="alternate" type="application/rss+xml" title="${escapeHtml(config.title)} RSS" href="/feed.xml">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="manifest" href="/site.webmanifest">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Noto+Serif+SC:wght@400;500;600;700;900&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/assets/site.css">
  <meta property="og:type" content="${pageType === 'article' ? 'article' : 'website'}">
  <meta property="og:title" content="${escapeHtml(fullTitle)}">
  <meta property="og:description" content="${escapeHtml(description || config.description)}">
  <meta property="og:url" content="${canonical}">
  ${extraHead}
</head>
<body data-page="${pageType}">
  <a class="skip-link" href="#main">跳到正文</a>
  <div class="grain" aria-hidden="true"></div>
  <header class="site-header">
    <a class="brand" href="/" aria-label="返回首页">
      <span class="brand-mark">A<span>I</span></span>
      <span class="brand-copy"><strong>${escapeHtml(config.shortTitle)}</strong><small>FIELD NOTES · 2026</small></span>
    </a>
    <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="site-nav"><span></span><span></span></button>
    <nav class="site-nav" id="site-nav" aria-label="主导航">
      <a href="/posts/">文章</a>
      <a href="/tags/">标签</a>
      <a href="/archives/">归档</a>
      <a href="/about/">关于</a>
      <a href="/search/" class="nav-search" aria-label="搜索">⌕</a>
      <button class="theme-toggle" type="button" aria-label="切换深浅色模式"><span class="sun">◐</span></button>
    </nav>
  </header>
  <main id="main">${content}</main>
  <footer class="site-footer">
    <div><span class="signal-dot"></span>持续记录，谨慎验证。</div>
    <div class="footer-links"><a href="${config.github}">GitHub</a><a href="/feed.xml">RSS</a><a href="${config.commercialSite}">培训与咨询</a></div>
    <div class="copyright">© ${new Date().getFullYear()} ${escapeHtml(config.author)} · Built from Markdown</div>
  </footer>
  <script src="/assets/site.js" defer></script>
</body>
</html>`;
}

function articleCard(post, index = 0, featured = false) {
  const tags = post.tags.map((tag) => `<a href="/tags/${encodeURIComponent(slugify(tag))}/">${escapeHtml(tag)}</a>`).join('');
  return `<article class="post-card ${featured ? 'post-card--featured' : ''}" style="--delay:${index * 70}ms">
    <a class="card-index" href="${post.url}" aria-hidden="true">${String(index + 1).padStart(2, '0')}</a>
    <div class="card-body">
      <div class="post-meta"><time datetime="${post.date}">${formatDate(post.date)}</time><span>${post.readTime} MIN READ</span></div>
      <h2><a href="${post.url}">${escapeHtml(post.title)}</a></h2>
      <p>${escapeHtml(post.description)}</p>
      <div class="tag-row">${tags}</div>
    </div>
    <a class="card-arrow" href="${post.url}" aria-label="阅读《${escapeHtml(post.title)}》">↗</a>
  </article>`;
}

async function writePage(relativePath, html) {
  const target = join(outputDir, relativePath);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, html);
}

async function loadPosts() {
  const files = (await readdir(join(contentDir, 'posts'))).filter((file) => extname(file) === '.md');
  const posts = [];
  for (const file of files) {
    const source = await readFile(join(contentDir, 'posts', file), 'utf8');
    const { data, body } = parseFrontmatter(source);
    if (data.draft) continue;
    const slug = data.slug || basename(file, '.md');
    const rendered = renderMarkdown(body);
    posts.push({
      ...data,
      body,
      html: rendered.html,
      headings: rendered.headings,
      slug,
      url: `/posts/${slug}/`,
      tags: Array.isArray(data.tags) ? data.tags : [],
      readTime: estimateReadTime(body)
    });
  }
  return posts.sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

function toc(headings) {
  const useful = headings.filter((heading) => heading.level <= 3);
  if (useful.length < 2) return '';
  return `<aside class="toc"><div class="toc-label">ON THIS PAGE</div><ol>${useful.map((heading) => `<li class="toc-l${heading.level}"><a href="#${heading.id}">${escapeHtml(heading.text)}</a></li>`).join('')}</ol></aside>`;
}

await rm(outputDir, { recursive: true, force: true });
await mkdir(outputDir, { recursive: true });
await cp(join(projectRoot, 'src', 'assets'), join(outputDir, 'assets'), { recursive: true });
await cp(join(projectRoot, '.nojekyll'), join(outputDir, '.nojekyll'));

const posts = await loadPosts();
const featured = posts.find((post) => post.featured) || posts[0];
const remaining = posts.filter((post) => post !== featured);
const tags = new Map();
for (const post of posts) {
  for (const tag of post.tags) {
    const key = slugify(tag);
    if (!tags.has(key)) tags.set(key, { name: tag, posts: [] });
    tags.get(key).posts.push(post);
  }
}

const home = `<section class="hero">
  <div class="hero-kicker"><span>PERSONAL TECHNOLOGY JOURNAL</span><span>ISSUE 001</span></div>
  <div class="hero-grid">
    <div class="hero-copy">
      <p class="eyebrow">AI · AGENTS · WORKFLOW</p>
      <h1>把 AI 的<br><em>可能性</em>，<br>变成可验证的实践。</h1>
      <p class="hero-lead">${escapeHtml(config.description)}</p>
      <div class="hero-actions"><a class="button button--ink" href="/posts/">开始阅读 <span>↗</span></a><a class="text-link" href="/about/">关于这个博客</a></div>
    </div>
    <div class="hero-visual" aria-hidden="true">
      <div class="orbit orbit-a"></div><div class="orbit orbit-b"></div>
      <div class="coordinate coordinate-x">MODEL → SYSTEM</div>
      <div class="coordinate coordinate-y">IDEA → EVIDENCE</div>
      <div class="hero-number">01</div>
      <div class="stamp">FIELD<br>TESTED*</div>
      <small>* 观点持续更新，以真实验证为准</small>
    </div>
  </div>
</section>
<section class="manifesto"><span>研究不是收藏更多链接</span><strong>而是建立自己的判断框架</strong><span>并把每次实践留下证据</span></section>
<section class="latest section-shell">
  <div class="section-heading"><div><p class="eyebrow">LATEST NOTES</p><h2>最近更新</h2></div><a href="/archives/">查看全部 ${posts.length} 篇 ↗</a></div>
  <div class="post-list">${featured ? articleCard(featured, 0, true) : ''}${remaining.map((post, index) => articleCard(post, index + 1)).join('')}</div>
</section>
<section class="topic-index section-shell">
  <div class="section-heading"><div><p class="eyebrow">TOPIC INDEX</p><h2>探索主题</h2></div></div>
  <div class="topic-grid">${[...tags.entries()].map(([slug, tag], index) => `<a href="/tags/${slug}/"><span>${String(index + 1).padStart(2, '0')}</span><strong>${escapeHtml(tag.name)}</strong><small>${tag.posts.length} NOTES</small></a>`).join('')}</div>
</section>`;

await writePage('index.html', layout({ title: config.title, description: config.description, path: '/', content: home, pageType: 'home' }));

for (let index = 0; index < posts.length; index += 1) {
  const post = posts[index];
  const previous = posts[index + 1];
  const next = posts[index - 1];
  const tagLinks = post.tags.map((tag) => `<a href="/tags/${slugify(tag)}/">${escapeHtml(tag)}</a>`).join('');
  const postContent = `<div class="reading-progress" aria-hidden="true"><span></span></div>
  <article class="article-shell">
    <header class="article-header">
      <a class="back-link" href="/posts/">← 返回文章</a>
      <div class="article-series">FIELD NOTE · ${String(posts.length - index).padStart(3, '0')}</div>
      <h1>${escapeHtml(post.title)}</h1>
      <p class="article-deck">${escapeHtml(post.description)}</p>
      <div class="article-meta"><time datetime="${post.date}">${formatDate(post.date, true)}</time><span>${post.readTime} 分钟阅读</span><span>${escapeHtml(config.author)}</span></div>
      <div class="tag-row">${tagLinks}</div>
    </header>
    <div class="article-layout">
      ${toc(post.headings)}
      <div class="prose">${post.html}</div>
      <aside class="article-rail"><div class="rail-label">SHARE / SAVE</div><button type="button" data-copy-link>复制链接</button><a href="/feed.xml">订阅 RSS</a></aside>
    </div>
    <footer class="article-footer">
      <div class="article-end">END OF NOTE <span>◆</span></div>
      <nav>${previous ? `<a href="${previous.url}"><small>上一篇</small><strong>${escapeHtml(previous.title)}</strong></a>` : '<span></span>'}${next ? `<a class="next" href="${next.url}"><small>下一篇</small><strong>${escapeHtml(next.title)}</strong></a>` : ''}</nav>
    </footer>
  </article>`;
  await writePage(`posts/${post.slug}/index.html`, layout({
    title: post.title,
    description: post.description,
    path: post.url,
    content: postContent,
    pageType: 'article',
    extraHead: `<meta property="article:published_time" content="${post.date}">`
  }));
}

const postsPage = `<section class="page-hero page-hero--compact"><p class="eyebrow">ALL NOTES</p><h1>文章</h1><p>关于 AI 工程、智能体、知识工作与企业落地的长期记录。</p></section><section class="section-shell"><div class="post-list">${posts.map((post, index) => articleCard(post, index)).join('')}</div></section>`;
await writePage('posts/index.html', layout({ title: '文章', description: '全部技术文章', path: '/posts/', content: postsPage }));

const archiveGroups = Map.groupBy ? Map.groupBy(posts, (post) => String(post.date).slice(0, 4)) : posts.reduce((map, post) => {
  const year = String(post.date).slice(0, 4);
  if (!map.has(year)) map.set(year, []);
  map.get(year).push(post);
  return map;
}, new Map());
const archives = `<section class="page-hero page-hero--compact"><p class="eyebrow">CHRONOLOGICAL INDEX</p><h1>归档</h1><p>按时间回看每一条公开笔记。</p></section><section class="archive section-shell">${[...archiveGroups].map(([year, yearPosts]) => `<div class="archive-year"><div class="year-label"><strong>${year}</strong><span>${yearPosts.length} NOTES</span></div><ol>${yearPosts.map((post) => `<li><time>${formatDate(post.date)}</time><a href="${post.url}">${escapeHtml(post.title)}</a><span>${post.readTime} MIN</span></li>`).join('')}</ol></div>`).join('')}</section>`;
await writePage('archives/index.html', layout({ title: '归档', description: '文章时间归档', path: '/archives/', content: archives }));

const tagsPage = `<section class="page-hero page-hero--compact"><p class="eyebrow">SUBJECT DIRECTORY</p><h1>标签</h1><p>沿着一个主题，连续阅读相关笔记。</p></section><section class="tag-cloud section-shell">${[...tags.entries()].map(([slug, tag], index) => `<a href="/tags/${slug}/"><span>${String(index + 1).padStart(2, '0')}</span><strong>${escapeHtml(tag.name)}</strong><small>${tag.posts.length} 篇</small></a>`).join('')}</section>`;
await writePage('tags/index.html', layout({ title: '标签', description: '文章标签', path: '/tags/', content: tagsPage }));

for (const [slug, tag] of tags.entries()) {
  const content = `<section class="page-hero page-hero--compact"><p class="eyebrow">TOPIC</p><h1>${escapeHtml(tag.name)}</h1><p>共 ${tag.posts.length} 篇相关笔记。</p></section><section class="section-shell"><div class="post-list">${tag.posts.map((post, index) => articleCard(post, index)).join('')}</div></section>`;
  await writePage(`tags/${slug}/index.html`, layout({ title: tag.name, description: `${tag.name} 相关文章`, path: `/tags/${slug}/`, content }));
}

const aboutSource = parseFrontmatter(await readFile(join(contentDir, 'about.md'), 'utf8'));
const aboutBody = renderMarkdown(aboutSource.body);
const about = `<section class="about-hero"><div><p class="eyebrow">ABOUT THIS JOURNAL</p><h1>${escapeHtml(aboutSource.data.title || '关于')}</h1><p class="about-deck">${escapeHtml(aboutSource.data.description || '')}</p></div><div class="about-monogram" aria-hidden="true"><span>AI</span><small>PRACTICE<br>OVER HYPE</small></div></section><section class="article-layout about-layout"><aside class="toc"><div class="toc-label">PROFILE</div><p>企业 AI 应用培训讲师<br>生成式 AI 落地顾问</p></aside><div class="prose">${aboutBody.html}</div></section>`;
await writePage('about/index.html', layout({ title: aboutSource.data.title || '关于', description: aboutSource.data.description, path: '/about/', content: about, pageType: 'about' }));

const search = `<section class="page-hero page-hero--compact"><p class="eyebrow">FULL-TEXT INDEX</p><h1>搜索</h1><p>输入标题、摘要、正文或标签。</p></section><section class="search-shell section-shell"><label for="search-input">SEARCH NOTES</label><div class="search-box"><input id="search-input" type="search" placeholder="例如：工作流、RAG、Codex…" autocomplete="off" autofocus><span>⌕</span></div><p id="search-status">输入关键词开始搜索</p><div id="search-results" class="search-results"></div></section>`;
await writePage('search/index.html', layout({ title: '搜索', description: '搜索文章', path: '/search/', content: search, pageType: 'search' }));

const searchIndex = posts.map(({ title, description, url, tags: postTags, date, body }) => ({ title, description, url, tags: postTags, date, text: stripMarkdown(body) }));
await writePage('search-index.json', JSON.stringify(searchIndex));

const rssItems = posts.slice(0, 20).map((post) => `<item><title>${escapeXml(post.title)}</title><link>${absolute(post.url)}</link><guid>${absolute(post.url)}</guid><pubDate>${new Date(`${post.date}T12:00:00+08:00`).toUTCString()}</pubDate><description>${escapeXml(post.description)}</description></item>`).join('');
await writePage('feed.xml', `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${escapeXml(config.title)}</title><link>${config.siteUrl}</link><description>${escapeXml(config.description)}</description><language>${config.language}</language>${rssItems}</channel></rss>`);

await writePage('favicon.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="8" fill="#171713"/><path d="M13 46 27 14h8l16 32h-9l-3-7H24l-3 7Zm14-14h9l-5-11Z" fill="#ff5c35"/></svg>`);
await writePage('site.webmanifest', JSON.stringify({ name: config.title, short_name: config.title, start_url: '/', display: 'standalone', background_color: '#f3efe5', theme_color: '#f3efe5', icons: [] }));
await writePage('404.html', layout({ title: '404', description: '页面不存在', path: '/404.html', content: '<section class="not-found"><span>404</span><h1>这页笔记还不存在。</h1><p>可能是链接发生了变化，也可能这篇内容仍在草稿箱。</p><a class="button button--ink" href="/">返回首页 ↗</a></section>' }));

console.log(`Built ${posts.length} posts and ${tags.size} tags → public/`);
