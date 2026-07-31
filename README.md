# AI 实践笔记

个人技术分享博客，面向 GitHub Pages 构建。内容使用 Markdown 编写，构建过程没有第三方运行时依赖。

## 本地使用

```bash
npm run build
npm run preview
```

浏览器访问 `http://127.0.0.1:4173`。

## 写一篇文章

在 `content/posts/` 新建 Markdown 文件：

```markdown
---
title: 文章标题
date: 2026-07-31
description: 一句话摘要
tags: AI工程, 工作流
featured: false
draft: false
---

正文从这里开始。
```

提交到 `main` 后，GitHub Actions 会生成静态文件并部署到 Pages。
