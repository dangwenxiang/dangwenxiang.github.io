const root = document.documentElement;
const storedTheme = localStorage.getItem('theme');
const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
root.dataset.theme = storedTheme || (prefersDark ? 'dark' : 'light');

document.querySelector('.theme-toggle')?.addEventListener('click', () => {
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('theme', root.dataset.theme);
});

const navToggle = document.querySelector('.nav-toggle');
const nav = document.querySelector('.site-nav');
navToggle?.addEventListener('click', () => {
  const expanded = navToggle.getAttribute('aria-expanded') === 'true';
  navToggle.setAttribute('aria-expanded', String(!expanded));
  nav?.classList.toggle('is-open', !expanded);
});

document.querySelector('[data-copy-link]')?.addEventListener('click', async (event) => {
  await navigator.clipboard.writeText(window.location.href);
  const button = event.currentTarget;
  const original = button.textContent;
  button.textContent = '已复制 ✓';
  window.setTimeout(() => { button.textContent = original; }, 1600);
});

const progress = document.querySelector('.reading-progress span');
if (progress) {
  const updateProgress = () => {
    const available = document.documentElement.scrollHeight - window.innerHeight;
    progress.style.width = `${available > 0 ? Math.min(100, window.scrollY / available * 100) : 0}%`;
  };
  updateProgress();
  window.addEventListener('scroll', updateProgress, { passive: true });
}

const tocLinks = [...document.querySelectorAll('.toc a[href^="#"]')];
if (tocLinks.length) {
  const sections = tocLinks.map((link) => document.querySelector(link.getAttribute('href'))).filter(Boolean);
  const observer = new IntersectionObserver((entries) => {
    const visible = entries.find((entry) => entry.isIntersecting);
    if (!visible) return;
    tocLinks.forEach((link) => link.classList.toggle('is-active', link.getAttribute('href') === `#${visible.target.id}`));
  }, { rootMargin: '-15% 0px -72% 0px' });
  sections.forEach((section) => observer.observe(section));
}

const searchInput = document.querySelector('#search-input');
if (searchInput) {
  const status = document.querySelector('#search-status');
  const results = document.querySelector('#search-results');
  let index = [];
  fetch('/search-index.json').then((response) => response.json()).then((data) => { index = data; });

  const escape = (value) => String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[character]);
  searchInput.addEventListener('input', () => {
    const query = searchInput.value.trim().toLocaleLowerCase('zh-CN');
    if (!query) {
      status.textContent = '输入关键词开始搜索';
      results.innerHTML = '';
      return;
    }
    const matched = index.filter((item) => [item.title, item.description, item.text, item.tags.join(' ')].join(' ').toLocaleLowerCase('zh-CN').includes(query));
    status.textContent = `找到 ${matched.length} 条结果`;
    results.innerHTML = matched.map((item) => `<a class="search-result" href="${item.url}"><time>${escape(item.date)}</time><div><h2>${escape(item.title)}</h2><p>${escape(item.description)}</p></div></a>`).join('');
  });
}
