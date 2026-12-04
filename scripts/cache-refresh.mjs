#!/usr/bin/env node
/**
 * cache-refresh.mjs — 修复“整本缓存里存成试读片段”的章节。
 *
 * 背景：旧版缓存把批量下载途中匿名兜底拿到的几百字试读片段当正文永久缓存，
 * 表现为“文章显示内容不全，只有部分”。本脚本扫描整本缓存的 meta.json，
 * 对所有 preview:true 的章节带登录态重新抓取，拿到更长的正文就回写。
 *
 * 用法（需要能跑 .mjs 的 Node / Electron）：
 *   ELECTRON_RUN_AS_NODE=1 "DeepSeek Harness.exe" scripts/cache-refresh.mjs           # 刷新所有书
 *   ELECTRON_RUN_AS_NODE=1 "DeepSeek Harness.exe" scripts/cache-refresh.mjs 822995    # 只刷新指定书
 *
 * 只读 session.json 的 cookie；不会改动 session 状态。
 */

import { readFile, writeFile, rename, mkdir, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import process from 'node:process';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const STATE_DIR = join(homedir(), '.dsh', 'weread-moyu');
const CACHE_DIR = join(STATE_DIR, 'cache');
const SESSION_FILE = join(STATE_DIR, 'session.json');
const CHAPTER_DELAY_MS = 300;
const RETRY_ATTEMPTS = 2;
const RETRY_DELAY_MS = 1500;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

async function writeJsonAtomic(file, value) {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temp, JSON.stringify(value));
  await rename(temp, file);
}

async function main() {
  const onlyBookId = process.argv[2] && String(process.argv[2]);
  const session = await readJson(SESSION_FILE);
  const cookie = session && session.cookie;
  if (!cookie) {
    console.error('✗ 未找到登录 cookie（' + SESSION_FILE + '）。请先在 DSH 里登录微信读书。');
    process.exitCode = 1;
    return;
  }
  let weread;
  try {
    weread = (await import(pathToFileURL(join(ROOT, 'lib', 'weread.js')).href)).default;
  } catch (error) {
    console.error('✗ 无法加载 lib/weread.js: ' + error.message);
    process.exitCode = 1;
    return;
  }

  let bookDirs = [];
  try {
    bookDirs = (await readdir(CACHE_DIR, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    console.error('✗ 缓存目录不存在：' + CACHE_DIR);
    process.exitCode = 1;
    return;
  }
  if (onlyBookId) bookDirs = bookDirs.filter((id) => id === onlyBookId);

  let totalFixed = 0;
  let totalStillPreview = 0;
  for (const bookId of bookDirs) {
    const meta = await readJson(join(CACHE_DIR, bookId, 'meta.json'));
    if (!meta) continue;
    const targets = (meta.chapters || []).filter(
      (chapter) => chapter.cached && chapter.preview && chapter.wordCount,
    );
    if (!targets.length) continue;
    console.log(`— ${meta.title || bookId}（${bookId}）：${targets.length} 章为试读片段，开始刷新…`);
    let fixed = 0;
    let still = 0;
    for (const chapter of targets) {
      const file = join(CACHE_DIR, bookId, `c${String(chapter.chapterUid)}.json`);
      let record = await readJson(file);
      if (!record || typeof record.text !== 'string') continue;
      let result = null;
      for (let attempt = 1; attempt <= RETRY_ATTEMPTS + 1; attempt += 1) {
        result = await weread.getChapterText(cookie, bookId, chapter.chapterUid, { fresh: true });
        if (result && result.ok !== false && !result.preview) break;
        if (attempt <= RETRY_ATTEMPTS) await sleep(RETRY_DELAY_MS * attempt);
      }
      if (!result || result.ok === false) {
        console.log(`  · 第 ${chapter.chapterIdx} 章 ${chapter.title}: 抓取失败（${result && result.code ? result.code : '网络错误'}），保留原文`);
        still += 1;
      } else {
        const text = String(result.text || '');
        if (result.preview || text.length <= Number(record.chars || record.text.length)) {
          console.log(`  · 第 ${chapter.chapterIdx} 章 ${chapter.title}: 仍是试读/未解锁（${text.length} 字）`);
          still += 1;
          record.fetchedAt = Date.now();
          await writeJsonAtomic(file, record);
        } else {
          const oldLen = Number(record.chars || record.text.length);
          record = {
            ...record,
            text,
            preview: Boolean(result.preview),
            anonymous: Boolean(result.anonymous),
            chars: text.length,
            fetchedAt: Date.now(),
          };
          await writeJsonAtomic(file, record);
          chapter.preview = record.preview;
          chapter.chars = text.length;
          fixed += 1;
          totalFixed += 1;
          console.log(`  ✓ 第 ${chapter.chapterIdx} 章 ${chapter.title}: ${oldLen} → ${text.length} 字`);
        }
      }
      await sleep(CHAPTER_DELAY_MS);
    }
    totalStillPreview += still;
    if (fixed > 0) {
      // 重算总字数（cached 章节求和）
      let totalChars = 0;
      for (const chapter of meta.chapters) {
        if (chapter.cached) totalChars += Number(chapter.chars) || 0;
      }
      meta.totalChars = totalChars;
      await writeJsonAtomic(join(CACHE_DIR, bookId, 'meta.json'), meta);
    }
    console.log(`  完成：修复 ${fixed} 章，仍为试读 ${still} 章`);
  }
  console.log(`\n完成：共修复 ${totalFixed} 章；${totalStillPreview} 章仍为试读（未解锁/无权限章节属上游限制）。`);
}

main().catch((error) => {
  console.error('✗ ' + (error && error.stack ? error.stack : error));
  process.exitCode = 1;
});
