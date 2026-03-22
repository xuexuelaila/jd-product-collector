/**
 * 批量采集页面脚本
 * 包含所有必需的模块代码
 */

// ========== BatchQueue 模块 ===========
class BatchQueue {
  constructor(options = {}) {
    this.logger = console;
    this.maxConcurrent = options.maxConcurrent || 2;
    this.queue = [];
    this.processing = new Map();
    this.completed = [];
    this.failed = [];
    this.isPaused = false;
    this.isStopped = false;
    this.onProgress = options.onProgress || null;
    this.onItemComplete = options.onItemComplete || null;
    this.onItemFail = options.onItemFail || null;
    this.onAllComplete = options.onAllComplete || null;
    this.processor = null;
    this.runPromise = null;
    this.resolveRun = null;
    this.completionNotified = false;
  }

  add(links) {
    const items = Array.isArray(links) ? links : [links];
    items.forEach(link => {
      const url = normalizeJDUrl(link);
      if (!url) return;
      if (!this.isValidJDUrl(url)) {
        console.warn(`跳过非京东链接: ${url}`);
        return;
      }
      if (this.queue.some(item => item.url === url) ||
          this.processing.has(url) ||
          this.completed.some(item => item.url === url) ||
          this.failed.some(item => item.url === url)) {
        return;
      }
      this.queue.push({
        url, id: `task_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        retryCount: 0, maxRetries: 1, status: 'pending', result: null, error: null
      });
    });
    console.log(`已添加 ${items.length} 个链接到队列`);
  }

  isValidJDUrl(url) {
    try {
      const parsed = new URL(url);
      return parsed.hostname === 'item.jd.com' ||
        parsed.hostname === 'item.jd.cn' ||
        parsed.hostname === 'union-click.jd.com';
    } catch { return false; }
  }

  getStats() {
    return {
      total: this.queue.length + this.processing.size + this.completed.length + this.failed.length,
      pending: this.queue.length, processing: this.processing.size,
      completed: this.completed.length, failed: this.failed.length,
      isPaused: this.isPaused, isStopped: this.isStopped
    };
  }

  async start(processor) {
    if (typeof processor === 'function') {
      this.processor = processor;
    } else if (processor !== undefined) {
      throw new Error('处理器必须是一个函数');
    }
    if (typeof this.processor !== 'function') {
      throw new Error('处理器必须是一个函数');
    }

    this.isPaused = false;
    this.isStopped = false;

    if (!this.runPromise) {
      this.runPromise = new Promise((resolve) => {
        this.resolveRun = resolve;
      });
    }

    this.completionNotified = false;
    this.processQueue();

    return this.runPromise;
  }

  processQueue() {
    if (this.isStopped) {
      this.finishRun();
      return;
    }

    if (this.isPaused) {
      return;
    }

    while (this.processing.size < this.maxConcurrent && this.queue.length > 0) {
      const item = this.queue.shift();
      if (!item) break;

      item.status = 'processing';
      this.processing.set(item.url, item);
      this.reportProgress();
      this.processItem(item);
    }

    this.finishIfDone();
  }

  async processItem(item) {
    try {
      const result = await this.processor(item.url);
      item.status = 'completed';
      item.result = result;
      this.completed.push(item);
      if (this.onItemComplete) this.onItemComplete(item, result);
      console.log(`处理成功: ${item.url}`);
    } catch (error) {
      item.status = 'failed';
      item.error = error.message || error.toString();
      if (item.retryCount < item.maxRetries) {
        item.retryCount++;
        item.status = 'pending';
        this.queue.push(item);
      } else {
        this.failed.push(item);
        if (this.onItemFail) this.onItemFail(item, error);
        console.error(`处理失败: ${item.url}`, error);
      }
    } finally {
      this.processing.delete(item.url);
      this.reportProgress();

      if (this.isStopped) {
        this.finishRun();
        return;
      }

      if (!this.isPaused) {
        setTimeout(() => this.processQueue(), 2000 + Math.random() * 3000);
      } else {
        this.finishIfDone();
      }
    }
  }

  reportProgress() {
    if (this.onProgress) this.onProgress(this.getStats());
  }

  finishIfDone() {
    if (this.queue.length !== 0 || this.processing.size !== 0) return;

    if (!this.completionNotified) {
      this.completionNotified = true;
      if (this.onAllComplete) this.onAllComplete(this.getStats());
    }

    this.finishRun();
  }

  finishRun() {
    if (this.resolveRun) {
      const resolve = this.resolveRun;
      this.resolveRun = null;
      this.runPromise = null;
      resolve(this.getStats());
    }
  }

  pause() {
    this.isPaused = true;
    this.reportProgress();
  }

  resume() {
    if (this.isStopped || !this.processor) return;
    this.isPaused = false;
    this.reportProgress();
    this.processQueue();
  }

  stop() {
    this.isStopped = true;
    this.reportProgress();
    this.finishRun();
  }

  retryFailed() {
    const failedItems = [...this.failed];
    this.failed = [];
    failedItems.forEach(item => {
      item.status = 'pending';
      item.retryCount = 0;
      item.error = null;
      this.queue.push(item);
    });
    this.completionNotified = false;
    this.reportProgress();
  }

  clear() {
    this.stop();
    this.queue = [];
    this.processing.clear();
    this.completed = [];
    this.failed = [];
    this.isPaused = false;
    this.isStopped = false;
    this.processor = null;
    this.completionNotified = false;
    this.resolveRun = null;
    this.runPromise = null;
    this.reportProgress();
  }
}

function normalizeJDUrl(url) {
  const value = String(url || '').trim();
  if (!value) return '';
  if (value.startsWith('//')) return `https:${value}`;
  return value;
}

function canonicalizeJDUrl(url) {
  const normalized = normalizeJDUrl(url);
  if (!normalized) return '';

  try {
    const parsed = new URL(normalized);
    parsed.hash = '';

    if (parsed.hostname === 'union-click.jd.com') {
      const sortedParams = Array.from(parsed.searchParams.entries())
        .sort(([a], [b]) => a.localeCompare(b));
      parsed.search = '';
      sortedParams.forEach(([key, value]) => {
        parsed.searchParams.append(key, value);
      });
      return parsed.toString();
    }

    return parsed.toString();
  } catch {
    return normalized;
  }
}

function extractJDItemUrls(rawText) {
  const text = String(rawText || '');
  const matches = text.match(/(?:https?:)?\/\/(?:item\.jd\.(?:com|cn)\/\d+\.html|union-click\.jd\.com\/jdc\?[^\s"'<>]*)[^\s"'<>]*/g) || [];
  const uniqueUrls = new Map();

  matches
    .map((url) => normalizeJDUrl(url.replace(/[)\],.;!?]+$/g, '').trim()))
    .filter(Boolean)
    .forEach((url) => {
      const key = canonicalizeJDUrl(url);
      if (!key || uniqueUrls.has(key)) return;
      uniqueUrls.set(key, url);
    });

  return Array.from(uniqueUrls.values());
}

function isDirectItemUrl(url) {
  try {
    const parsed = new URL(url);
    return (parsed.hostname === 'item.jd.com' || parsed.hostname === 'item.jd.cn') &&
      /\/\d+\.html/i.test(parsed.pathname || '');
  } catch {
    return false;
  }
}

function isUnionClickUrl(url) {
  try {
    return new URL(url).hostname === 'union-click.jd.com';
  } catch {
    return false;
  }
}

async function resolveUnionClickUrl(url, options = {}) {
  if (!isUnionClickUrl(url)) {
    return url;
  }

  const timeoutMs = options.timeoutMs || 20000;

  return new Promise((resolve) => {
    let tabId = null;
    let timer = null;
    let settled = false;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      chrome.tabs.onUpdated.removeListener(handleUpdated);
      if (tabId) {
        chrome.tabs.remove(tabId).catch(() => {});
      }
    };

    const finish = (finalUrl) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(finalUrl || url);
    };

    const handleUpdated = (updatedTabId, changeInfo, tab) => {
      if (updatedTabId !== tabId) return;

      const candidateUrl = changeInfo.url || tab?.url || '';
      if (isDirectItemUrl(candidateUrl)) {
        finish(candidateUrl);
        return;
      }

      if (changeInfo.status === 'complete' && candidateUrl && !isUnionClickUrl(candidateUrl)) {
        finish(candidateUrl);
      }
    };

    timer = setTimeout(() => finish(url), timeoutMs);
    chrome.tabs.onUpdated.addListener(handleUpdated);

    chrome.tabs.create({ url, active: false }, (tab) => {
      if (chrome.runtime.lastError || !tab?.id) {
        finish(url);
        return;
      }

      tabId = tab.id;

      if (isDirectItemUrl(tab.url || '')) {
        finish(tab.url);
      }
    });
  });
}

function getCommentDedupKey(comment) {
  return [
    (comment?.nickname || '').trim(),
    (comment?.content || '').replace(/\s+/g, ' ').trim().slice(0, 120)
  ].filter(Boolean).join('|');
}

function mergeCommentsPreferRich(primaryComments = [], fallbackComments = []) {
  const mergedMap = new Map();

  const getScore = (comment) => {
    let score = 0;
    if (comment?.date) score += 1;
    if (comment?.spec) score += 1;
    if (comment?.starLevel) score += 1;
    if (Array.isArray(comment?.images) && comment.images.length > 0) score += 1;
    if (comment?.additionalComment) score += 1;
    if (comment?.source && comment.source !== 'homepage') score += 2;
    return score;
  };

  [...primaryComments, ...fallbackComments].forEach((comment) => {
    if (!comment || !comment.content) return;

    const key = getCommentDedupKey(comment);
    if (!key) return;

    const existing = mergedMap.get(key);
    if (!existing || getScore(comment) > getScore(existing)) {
      mergedMap.set(key, { ...comment });
    }
  });

  return Array.from(mergedMap.values()).map((comment, index) => ({
    ...comment,
    index: index + 1
  }));
}

async function runTaskWithTimeout(label, task, timeoutMs, fallbackValue) {
  let timerId = null;

  try {
    return await Promise.race([
      Promise.resolve().then(task),
      new Promise((resolve) => {
        timerId = setTimeout(() => {
          console.warn(`>>> [BatchCollector] ${label} timeout, fallback applied`);
          resolve(fallbackValue);
        }, timeoutMs);
      })
    ]);
  } catch (error) {
    console.warn(`>>> [BatchCollector] ${label} failed:`, error.message);
    return fallbackValue;
  } finally {
    if (timerId) {
      clearTimeout(timerId);
    }
  }
}

async function activateTabForCollection(tabId, options = {}) {
  const { settleMs = 1200, simulateClick = true } = options;

  if (!tabId) return;

  try {
    const tab = await chrome.tabs.get(tabId);
    if (typeof tab.windowId === 'number') {
      await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    }

    await chrome.tabs.update(tabId, { active: true }).catch(() => {});

    if (simulateClick) {
      await chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        function: () => {
          const dispatchClick = (element) => {
            if (!element) return;

            ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach((eventName) => {
              const EventCtor = eventName.startsWith('pointer')
                ? (window.PointerEvent || MouseEvent)
                : MouseEvent;
              element.dispatchEvent(new EventCtor(eventName, {
                bubbles: true,
                cancelable: true,
                composed: true,
                view: window
              }));
            });

            if (typeof element.click === 'function') {
              element.click();
            }
          };

          try {
            window.focus();
            document.documentElement?.focus?.();
            document.body?.focus?.();
          } catch (error) {}

          const x = Math.max(80, Math.floor(window.innerWidth * 0.5));
          const y = Math.max(120, Math.floor(window.innerHeight * 0.35));
          const target =
            document.elementFromPoint(x, y) ||
            document.querySelector('.sku-name, .itemInfo-wrap, .product-intro, #detail, body');

          dispatchClick(target);
        }
      }).catch(() => {});
    }

    await new Promise((resolve) => setTimeout(resolve, settleMs));
  } catch (error) {
    console.warn('>>> [BatchCollector] activate tab failed:', error.message);
  }
}

async function collectPopupCommentsInMainWorld(tabId, targetCount = 100) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      args: [targetCount],
      function: async (maxCount) => {
        const waitFor = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const cleanText = (text) => String(text || '').replace(/\s+/g, ' ').trim();
        const normalizeImage = (url) => {
          let value = String(url || '').trim();
          if (!value) return '';
          if (value.startsWith('//')) value = 'https:' + value;
          return value.replace(/s\d+x\d+/gi, 's800x800');
        };
        const isVisible = (element) => {
          if (!element) return false;
          const style = window.getComputedStyle(element);
          if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };
        const findPopup = () => {
          const candidates = Array.from(
            document.querySelectorAll('.jdc-page-overlay, [class*="rateListBox"], [class*="overlay"], [class*="popup"]')
          );
          return candidates.find((popup) => {
            if (!isVisible(popup)) return false;
            const text = cleanText(
              popup.querySelector('._titleName_1ygkr_31, [class*="titleName"], [class*="title"]')?.textContent ||
              popup.textContent
            );
            return text.includes('商品评价') || Boolean(popup.querySelector('.jdc-pc-rate-card'));
          }) || null;
        };

        let allCommentButton = null;
        for (const element of document.querySelectorAll('div, button, span, a, li')) {
          const text = cleanText(element.textContent);
          if (text.includes('全部评价') || text.includes('全部评论') || text === '全部') {
            allCommentButton = element;
            break;
          }
        }

        if (!allCommentButton) {
          const selectorCandidates = [
            '.all-btn',
            '.all-btn div',
            '[class*="all-btn"]',
            '.comment-more a',
            '.all-comment',
            '.all-comments',
            '[class*="all-comment"]',
            '.comment-summary a'
          ];
          for (const selector of selectorCandidates) {
            const element = document.querySelector(selector);
            if (element) {
              allCommentButton = element;
              break;
            }
          }
        }

        if (!allCommentButton) return [];

        const clickTargets = [
          allCommentButton,
          allCommentButton.closest('.all-btn'),
          allCommentButton.querySelector?.('div'),
          allCommentButton.firstElementChild,
          allCommentButton.parentElement
        ].filter(Boolean);

        let popup = findPopup();
        for (let attempt = 0; attempt < 5 && !popup; attempt++) {
          for (const target of clickTargets) {
            try {
              target.scrollIntoView({ behavior: 'instant', block: 'center' });
              await waitFor(300);
              ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach((eventName) => {
                const EventCtor = eventName.startsWith('pointer')
                  ? (window.PointerEvent || MouseEvent)
                  : MouseEvent;
                target.dispatchEvent(new EventCtor(eventName, {
                  bubbles: true,
                  cancelable: true,
                  composed: true,
                  view: window
                }));
              });
              if (typeof target.click === 'function') target.click();
            } catch (error) {}

            await waitFor(1000);
            popup = findPopup();
            if (popup) break;
          }
        }

        if (!popup) return [];

        for (let i = 0; i < 12; i++) {
          if (popup.querySelector('.jdc-pc-rate-card')) break;
          await waitFor(500);
        }

        let scrollableElement =
          popup.querySelector('._rateListContainer_1ygkr_45') ||
          popup.querySelector('._list_1ygkr_67') ||
          popup.querySelector('.jdc-pc-rate-list') ||
          popup.querySelector('[data-viewport-type="window"]') ||
          popup.querySelector('[data-virtuoso-scroller="true"]') ||
          popup;

        if (scrollableElement.scrollHeight <= scrollableElement.clientHeight) {
          const descendants = popup.querySelectorAll('[data-viewport-type="window"], [data-virtuoso-scroller="true"], ._list_1ygkr_67 > div, div');
          for (const element of descendants) {
            if (element.scrollHeight > element.clientHeight) {
              scrollableElement = element;
              break;
            }
          }
        }

        const comments = [];
        const seen = new Set();
        let noNewCount = 0;

        const collectCards = () => {
          let added = 0;
          popup.querySelectorAll('.jdc-pc-rate-card').forEach((card) => {
            const nickname = cleanText(card.querySelector('.jdc-pc-rate-card-nick')?.textContent) || '匿名';
            const content = cleanText(card.querySelector('.jdc-pc-rate-card-main-desc')?.textContent);
            if (!content) return;

            const key = `${nickname}|${content.slice(0, 120)}`;
            if (seen.has(key)) return;
            seen.add(key);

            const images = Array.from(card.querySelectorAll('.jd-content-pc-media-list-item img'))
              .map((img) => normalizeImage(img.getAttribute('src') || img.getAttribute('data-src') || img.src))
              .filter((src) => src && !src.includes('wq'));

            const additionalComment = cleanText(
              card.querySelector('.jdc-pc-rate-card-after span:last-child, .additional, [class*="additional"]')?.textContent
            );

            comments.push({
              index: comments.length + 1,
              nickname,
              content,
              date: cleanText(card.querySelector('.date.list, .time, .date')?.textContent),
              spec: cleanText(card.querySelector('.jdc-pc-rate-card-info .info, .info')?.textContent),
              starLevel: card.querySelector('.jdc-pc-icon-star-good') ? '好评' : '',
              images,
              additionalComment,
              hasAdditionalComment: Boolean(additionalComment),
              source: 'popup_main'
            });
            added++;
          });
          return added;
        };

        for (let i = 0; i < 80; i++) {
          const oldTop = scrollableElement.scrollTop;
          const oldHeight = scrollableElement.scrollHeight;
          const added = collectCards();
          if (comments.length >= maxCount) break;

          const maxScrollTop = Math.max(0, scrollableElement.scrollHeight - scrollableElement.clientHeight);
          scrollableElement.scrollTop = Math.min(maxScrollTop, oldTop + 900);
          scrollableElement.dispatchEvent(new Event('scroll', { bubbles: true }));
          scrollableElement.dispatchEvent(new WheelEvent('wheel', { deltaY: 320, bubbles: true }));
          await waitFor(1800);

          const moved = scrollableElement.scrollTop > oldTop || scrollableElement.scrollHeight > oldHeight;
          noNewCount = added === 0 && !moved ? noNewCount + 1 : 0;
          if (noNewCount >= 5) break;
        }

        const closeButton = popup.querySelector('._closeIcon_1ygkr_39, .jdc-icon-close, [class*="close"]');
        if (closeButton && typeof closeButton.click === 'function') closeButton.click();

        return comments.slice(0, maxCount);
      }
    });

    return Array.isArray(results?.[0]?.result) ? results[0].result : [];
  } catch (error) {
    console.warn('>>> [BatchCollector] MAIN world 评论补采失败:', error.message);
    return [];
  }
}

async function enrichBatchResult(tabId, url, data) {
  if (!data || !data._itemDetail) return data;

  const currentComments = Array.isArray(data.comments) ? data.comments : [];
  const hasRichComments = currentComments.some((comment) => comment?.source && comment.source !== 'homepage');

  if (currentComments.length >= 20 || hasRichComments) {
    return data;
  }

  console.log(`>>> [BatchCollector] 尝试补采评论: ${url}`);
  await activateTabForCollection(tabId, { settleMs: 1000, simulateClick: true });
  const popupComments = await runTaskWithTimeout(
    'main-world-comment-enrich',
    () => collectPopupCommentsInMainWorld(tabId, 100),
    25000,
    []
  );
  if (popupComments.length > 0) {
    const mergedComments = mergeCommentsPreferRich(popupComments, currentComments).slice(0, 100);
    data.comments = mergedComments;
    if (data._debug) data._debug.commentsCount = mergedComments.length;
    console.log(`>>> [BatchCollector] 评论补采成功，数量: ${mergedComments.length}`);
  } else {
    console.log(`>>> [BatchCollector] 评论补采未拿到更多数据，保留原结果`);
  }

  return data;
}

// ========== BatchCollector 模块 ==========
class BatchCollector {
  constructor(options = {}) {
    this.results = [];
    this.errors = [];

    this.queue = new BatchQueue({
      maxConcurrent: options.maxConcurrent || 2,
      onProgress: options.onProgress,
      onItemComplete: (item, result) => {
        this.results.push(result);
        if (options.onItemComplete) options.onItemComplete(item, result);
      },
      onItemFail: (item, error) => {
        this.errors.push({
          url: item.url,
          error: error.message || error.toString()
        });
        if (options.onItemFail) options.onItemFail(item, error);
      },
      onAllComplete: options.onAllComplete
    });
  }

  addLinks(links) {
    this.queue.add(links);
  }

  async start() {
    this.results = [];
    this.errors = [];
    await this.queue.start((url) => this.processUrl(url));
    return {
      success: true,
      results: this.results,
      errors: this.errors,
      stats: this.queue.getStats()
    };
  }

  async processUrl(url) {
    const targetUrl = await resolveUnionClickUrl(url);
    console.log(`>>> [BatchCollector] 开始处理URL: ${targetUrl}`);

    return new Promise((resolve, reject) => {
      let tabId = null;
      let timeoutId = null;
      let messageListener = null;
      let loadTimeout = null;
      let pageUpdateListener = null;
      let settled = false;

      const cleanup = () => {
        console.log(`>>> [BatchCollector] 清理资源，tabId: ${tabId}`);
        if (timeoutId) {
          clearTimeout(timeoutId);
          timeoutId = null;
        }
        if (loadTimeout) {
          clearTimeout(loadTimeout);
          loadTimeout = null;
        }
        if (messageListener) {
          chrome.runtime.onMessage.removeListener(messageListener);
          messageListener = null;
        }
        if (pageUpdateListener) {
          chrome.tabs.onUpdated.removeListener(pageUpdateListener);
          pageUpdateListener = null;
        }
      };

      const settleResolve = (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      };

      const settleReject = (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };

      // 设置超时时间（4分钟）
      timeoutId = setTimeout(() => {
        console.error(`>>> [BatchCollector] 超时！tabId: ${tabId}, url: ${targetUrl}`);
        cleanup();
        chrome.tabs.remove(tabId).catch(() => {});
        reject(new Error('采集超时（4分钟）'));
      }, 240000);

      messageListener = (message, sender) => {
        if (sender.tab && sender.tab.id === tabId && message.type === 'BATCH_COLLECT_RESULT') {
          (async () => {
            if (settled) return;
            console.log(`>>> [BatchCollector] 收到结果:`, message.success ? '成功' : '失败');
            if (message.success) {
              console.log(`>>> [BatchCollector] 采集到的数据:`, message.data);
              cleanup();
              const enrichedData = await runTaskWithTimeout(
                'batch-result-enrich',
                () => enrichBatchResult(tabId, targetUrl, message.data),
                30000,
                message.data
              );
              console.log(`>>> [BatchCollector] 标签页 ${tabId} 保留，方便查看调试日志`);
              settleResolve(enrichedData);
            } else {
              console.error(`>>> [BatchCollector] 采集错误:`, message.error);
              cleanup();
              console.log(`>>> [BatchCollector] 标签页 ${tabId} 保留，方便查看调试日志`);
              reject(new Error(message.error || '采集失败'));
            }
          })().catch((error) => {
            console.error(`>>> [BatchCollector] 结果后处理失败:`, error);
            cleanup();
            settleReject(error);
          });
        }
      };

      console.log(`>>> [BatchCollector] 注册消息监听器`);
      chrome.runtime.onMessage.addListener(messageListener);

      // 注入采集脚本的函数
      const injectCollectorScript = async (tabId) => {
        console.log(`>>> [BatchCollector] 开始注入采集脚本，tabId: ${tabId}`);

        // 使用 files 参数注入脚本，更可靠
        console.log(`>>> [BatchCollector] 使用 executeScript files 参数注入`);
        await activateTabForCollection(tabId, { settleMs: 1500, simulateClick: true });
        chrome.scripting.executeScript({
          target: { tabId },
          files: ['content-scripts/product-collector.js']
        }).then((injectResult) => {
          console.log(`>>> [BatchCollector] executeScript injectResult:`, injectResult);
          if (pageUpdateListener) {
            chrome.tabs.onUpdated.removeListener(pageUpdateListener);
            pageUpdateListener = null;
          }
          // 注意：结果会通过消息监听器返回，这里不需要处理
        }).catch((err) => {
          console.error(`>>> [BatchCollector] executeScript 失败:`, err);
          console.error(`>>> [BatchCollector] 错误堆栈:`, err.stack);
          cleanup();
          reject(err);
        });
      };

      chrome.tabs.create({ url: targetUrl, active: true }, (tab) => {
        if (chrome.runtime.lastError) {
          console.error(`>>> [BatchCollector] 创建标签页失败:`, chrome.runtime.lastError);
          cleanup();
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }

        tabId = tab.id;
        console.log(`>>> [BatchCollector] 标签页已创建: ${tabId}, URL: ${targetUrl}`);

        // 监听标签页更新，等待页面完全加载
        let pageLoaded = false;
        let maxWaitTime = 30000; // 最多等待30秒

        pageUpdateListener = (updatedTabId, changeInfo) => {
          if (updatedTabId === tabId) {
            console.log(`>>> [BatchCollector] 标签页更新: status=${changeInfo.status}, url=${changeInfo.url}`);

            // 当页面状态变为 complete 时，表示页面加载完成
            if (changeInfo.status === 'complete' && !pageLoaded) {
              pageLoaded = true;
              console.log(`>>> [BatchCollector] 页面加载完成，等待2秒后注入脚本`);

              // 页面加载完成后，额外等待2秒让动态内容渲染
              setTimeout(() => {
                injectCollectorScript(tabId);
              }, 2000);
            }
          }
        };
        chrome.tabs.onUpdated.addListener(pageUpdateListener);

        // 设置超时保护（30秒后强制执行）
        loadTimeout = setTimeout(() => {
          if (!pageLoaded) {
            console.log(`>>> [BatchCollector] 等待超时(${maxWaitTime}ms)，强制注入脚本`);
            pageLoaded = true;
            injectCollectorScript(tabId);
          }
        }, maxWaitTime);
      });
    });
  }

  pause() { this.queue.pause(); }
  resume() { this.queue.resume(); }
  stop() { this.queue.stop(); }
  retryFailed() {
    this.errors = [];
    this.queue.retryFailed();
  }
  getStats() { return this.queue.getStats(); }
  getResults() { return { results: this.results, errors: this.errors }; }
  clear() {
    this.queue.clear();
    this.results = [];
    this.errors = [];
  }
}

// ========== CSV 导出工具 ==========
function exportToCSV(data) {
  if (!data || data.length === 0) return '';

  const items = data.map(item => item.data || item);

  const escapeCSV = (value) => {
    const normalized = value === null || value === undefined ? '' : String(value);
    return `"${normalized.replace(/"/g, '""')}"`;
  };

  const makeRow = (values) => values.map(escapeCSV).join(',');
  const formatList = (list) => Array.isArray(list) ? list.join('\n') : '';
  const formatAttributes = (attributes) => {
    if (!attributes || typeof attributes !== 'object') return '';
    return Object.entries(attributes).map(([key, value]) => `${key}: ${value}`).join('\n');
  };
  const formatAfterSales = (afterSales) => {
    if (!Array.isArray(afterSales)) return '';
    return afterSales
      .map((item, index) => `售后${index + 1} ${item.title || ''}\n${item.content || ''}`.trim())
      .join('\n\n');
  };
  const formatComments = (comments) => {
    if (!Array.isArray(comments)) return '';
    return comments.map((comment, index) => {
      const lines = [
        `评论${index + 1}`,
        `昵称: ${comment.nickname || '匿名'}`,
        comment.date ? `日期: ${comment.date}` : '',
        comment.spec ? `规格: ${comment.spec}` : '',
        comment.starLevel ? `星级: ${comment.starLevel}` : '',
        comment.source ? `来源: ${comment.source}` : '',
        `内容: ${comment.content || ''}`,
        comment.additionalComment ? `追评: ${comment.additionalComment}` : '',
        Array.isArray(comment.images) && comment.images.length > 0 ? `图片: ${comment.images.join(' | ')}` : ''
      ].filter(Boolean);
      return lines.join('\n');
    }).join('\n\n');
  };

  const summaryColumns = [
    { name: 'SKU ID', get: item => item.skuId || '' },
    { name: '商品标题', get: item => item.title || '' },
    { name: '价格', get: item => item.price || '' },
    { name: '原价', get: item => item.originalPrice || '' },
    { name: '店铺', get: item => item.shop || '' },
    { name: '商品链接', get: item => item.url || item.link || '' },
    { name: '主图数量', get: item => Array.isArray(item.mainImages) ? item.mainImages.length : 0 },
    { name: '详情图数量', get: item => Array.isArray(item.detailImages) ? item.detailImages.length : 0 },
    { name: '视频数量', get: item => Array.isArray(item.videos) ? item.videos.length : 0 },
    { name: '属性数量', get: item => item.attributes ? Object.keys(item.attributes).length : 0 },
    { name: '售后数量', get: item => Array.isArray(item.afterSales) ? item.afterSales.length : 0 },
    { name: '评论数量', get: item => Array.isArray(item.comments) ? item.comments.length : 0 },
    { name: '质保', get: item => item.warranty || '' },
    { name: '首条评论', get: item => Array.isArray(item.comments) && item.comments[0] ? item.comments[0].content || '' : '' },
    { name: '采集时间', get: item => item.collectionTime || '' }
  ];

  const rows = [];
  rows.push(makeRow(summaryColumns.map((column) => column.name)));
  items.forEach((item) => {
    rows.push(makeRow(summaryColumns.map((column) => column.get(item))));
  });

  rows.push('');
  rows.push(makeRow(['=== 详细数据展开 ===', '']));

  items.forEach((item, index) => {
    rows.push('');
    rows.push(makeRow([`=== 商品 ${index + 1} ===`, '']));
    rows.push(makeRow(['SKU ID', item.skuId || '']));
    rows.push(makeRow(['商品标题', item.title || '']));
    rows.push(makeRow(['价格', item.price || '']));
    rows.push(makeRow(['原价', item.originalPrice || '']));
    rows.push(makeRow(['店铺', item.shop || '']));
    rows.push(makeRow(['商品链接', item.url || item.link || '']));
    rows.push(makeRow(['主图列表', formatList(item.mainImages)]));
    rows.push(makeRow(['详情图列表', formatList(item.detailImages)]));
    rows.push(makeRow(['视频详情', Array.isArray(item.videos) ? JSON.stringify(item.videos) : '']));
    rows.push(makeRow(['属性详情', formatAttributes(item.attributes)]));
    rows.push(makeRow(['属性详情(JSON)', item.attributes ? JSON.stringify(item.attributes) : '']));
    rows.push(makeRow(['售后详情', formatAfterSales(item.afterSales)]));
    rows.push(makeRow(['售后详情(JSON)', Array.isArray(item.afterSales) ? JSON.stringify(item.afterSales) : '']));
    rows.push(makeRow(['评论详情', formatComments(item.comments)]));
    rows.push(makeRow(['评论详情(JSON)', Array.isArray(item.comments) ? JSON.stringify(item.comments) : '']));
    rows.push(makeRow(['完整调试信息', item._debug ? JSON.stringify(item._debug) : '']));
  });

  return rows.join('\n');
}

function createBatchExportPayload(format) {
  const items = ExportUtils.normalizeItems(collectedData);
  const timestamp = ExportUtils.getTimestamp();

  if (format === 'excel') {
    return ExportUtils.createWorkbookExport(items, {
      filename: `jd_batch_detail_${timestamp}.xls`
    });
  }

  if (format === 'csv') {
    return ExportUtils.createCsvExport(items, {
      filename: `jd_batch_summary_${timestamp}.csv`
    });
  }

  return {
    filename: `jd_batch_${timestamp}.json`,
    mimeType: 'application/json;charset=utf-8;',
    content: JSON.stringify(collectedData, null, 2)
  };
}

let completionReturnTimer = null;
let batchPageTabId = null;
let batchPageWindowId = null;
let isDownloadingMedia = false;
let resolvedSuccessKeys = new Set();
const DEFAULT_ROOT_FOLDER = 'jd-products';

// ========== 页面逻辑 ==========

let batchCollector = null;
let collectedData = [];

const elements = {
  linksInput: null, rootFolderInput: null, startBtn: null, pauseBtn: null, resumeBtn: null,
  stopBtn: null, retryBtn: null, exportBtn: null, exportExcelBtn: null, exportCSVBtn: null, exportJSONBtn: null, downloadMediaBtn: null, clearBtn: null, backBtn: null,
  statusBadge: null, progressSection: null, progressFill: null,
  queueSection: null, queueList: null, logSection: null, logSectionContent: null,
  failedSection: null, failedLinksOutput: null, failedHint: null, copyFailedBtn: null,
  totalCount: null, pendingCount: null, processingCount: null,
  completedCount: null, failedCount: null,
  completionOverlay: null, completionDesc: null,
  completionSuccess: null, completionFail: null, completionTotal: null,
  completionReturnBtn: null, completionStayBtn: null,
  completionExportExcelBtn: null, completionExportCsvBtn: null
};

// 页面加载完成后初始化 DOM
document.addEventListener('DOMContentLoaded', () => {
  initElements();
  initEvents();
  restoreRootFolderSelection().catch((error) => {
    console.warn('[BatchPage] failed to restore root folder:', error.message);
  });
  captureBatchPageContext().catch((error) => {
    console.warn('[BatchPage] failed to capture tab context:', error.message);
  });
  console.log('[BatchPage] 批量采集页面初始化完成');
});

function initElements() {
  elements.linksInput = document.getElementById('linksInput');
  elements.rootFolderInput = document.getElementById('rootFolderInput');
  elements.startBtn = document.getElementById('startBtn');
  elements.pauseBtn = document.getElementById('pauseBtn');
  elements.resumeBtn = document.getElementById('resumeBtn');
  elements.stopBtn = document.getElementById('stopBtn');
  elements.retryBtn = document.getElementById('retryBtn');
  elements.exportBtn = document.getElementById('exportBtn');
  elements.exportExcelBtn = document.getElementById('exportExcelBtn');
  elements.exportJSONBtn = document.getElementById('exportJSONBtn');
  elements.downloadMediaBtn = document.getElementById('downloadMediaBtn');
  elements.clearBtn = document.getElementById('clearBtn');
  elements.backBtn = document.getElementById('backBtn');
  elements.statusBadge = document.getElementById('statusBadge');
  elements.progressSection = document.getElementById('progressSection');
  elements.progressFill = document.getElementById('progressFill');
  elements.queueSection = document.getElementById('queueSection');
  elements.queueList = document.getElementById('queueList');
  elements.logSection = document.getElementById('logSection');
  elements.logSectionContent = document.getElementById('logSectionContent');
  elements.failedSection = document.getElementById('failedSection');
  elements.failedLinksOutput = document.getElementById('failedLinksOutput');
  elements.failedHint = document.getElementById('failedHint');
  elements.copyFailedBtn = document.getElementById('copyFailedBtn');
  elements.totalCount = document.getElementById('totalCount');
  elements.pendingCount = document.getElementById('pendingCount');
  elements.processingCount = document.getElementById('processingCount');
  elements.completedCount = document.getElementById('completedCount');
  elements.failedCount = document.getElementById('failedCount');
  elements.completionOverlay = document.getElementById('completionOverlay');
  elements.completionDesc = document.getElementById('completionDesc');
  elements.completionSuccess = document.getElementById('completionSuccess');
  elements.completionFail = document.getElementById('completionFail');
  elements.completionTotal = document.getElementById('completionTotal');
  elements.completionReturnBtn = document.getElementById('completionReturnBtn');
  elements.completionStayBtn = document.getElementById('completionStayBtn');
  elements.completionExportExcelBtn = document.getElementById('completionExportExcelBtn');
  elements.completionExportCsvBtn = document.getElementById('completionExportCsvBtn');
}

function getSelectedRootFolder() {
  return sanitizeFilename(elements.rootFolderInput?.value || DEFAULT_ROOT_FOLDER, DEFAULT_ROOT_FOLDER);
}

async function persistRootFolderSelection() {
  const rootFolder = getSelectedRootFolder();
  await chrome.storage.local.set({ preferredRootFolder: rootFolder });
  return rootFolder;
}

async function restoreRootFolderSelection() {
  const result = await chrome.storage.local.get(['preferredRootFolder']);
  if (elements.rootFolderInput) {
    elements.rootFolderInput.value = result.preferredRootFolder || DEFAULT_ROOT_FOLDER;
  }
}

function initEvents() {
  elements.startBtn.addEventListener('click', handleStart);
  elements.pauseBtn.addEventListener('click', handlePause);
  elements.resumeBtn.addEventListener('click', handleResume);
  elements.stopBtn.addEventListener('click', handleStop);
  elements.retryBtn.addEventListener('click', handleRetry);
  elements.exportBtn.addEventListener('click', () => handleExport('csv'));
  elements.exportExcelBtn.addEventListener('click', () => handleExport('excel'));
  elements.exportJSONBtn.addEventListener('click', () => handleExport('json'));
  elements.downloadMediaBtn.addEventListener('click', handleDownloadMedia);
  elements.clearBtn.addEventListener('click', handleClear);
  elements.copyFailedBtn.addEventListener('click', handleCopyFailedLinks);
  elements.backBtn.addEventListener('click', handleBack);
  elements.completionReturnBtn.addEventListener('click', () => returnToCollectorPage());
  elements.completionStayBtn.addEventListener('click', () => {
    cancelCompletionReturn();
    if (elements.completionOverlay) {
      elements.completionOverlay.classList.remove('show');
    }
  });
  elements.completionExportExcelBtn.addEventListener('click', () => {
    cancelCompletionReturn();
    handleExport('excel');
  });
  elements.completionExportCsvBtn.addEventListener('click', () => {
    cancelCompletionReturn();
    handleExport('csv');
  });
  chrome.runtime.onMessage.addListener(handleMessage);
}

async function captureBatchPageContext() {
  try {
    const currentTab = await chrome.tabs.getCurrent();
    if (currentTab?.id) {
      batchPageTabId = currentTab.id;
      batchPageWindowId = currentTab.windowId;
      return currentTab;
    }
  } catch (error) {
    console.warn('[BatchPage] chrome.tabs.getCurrent failed:', error.message);
  }

  try {
    const batchPageUrl = chrome.runtime.getURL('pages/batch.html');
    const matchedTabs = await chrome.tabs.query({ url: `${batchPageUrl}*` });
    const matchedTab = matchedTabs.find((tab) => tab.id === batchPageTabId) || matchedTabs[0];
    if (matchedTab?.id) {
      batchPageTabId = matchedTab.id;
      batchPageWindowId = matchedTab.windowId;
      return matchedTab;
    }
  } catch (error) {
    console.warn('[BatchPage] batch tab query failed:', error.message);
  }

  return batchPageTabId ? { id: batchPageTabId, windowId: batchPageWindowId } : null;
}

async function focusBatchPage(options = {}) {
  const { settleMs = 250 } = options;
  const context = await captureBatchPageContext();
  const targetTabId = context?.id || batchPageTabId;
  const targetWindowId = context?.windowId ?? batchPageWindowId;

  if (!targetTabId) return false;

  if (typeof targetWindowId === 'number') {
    await chrome.windows.update(targetWindowId, { focused: true }).catch(() => {});
  }

  await chrome.tabs.update(targetTabId, { active: true }).catch(() => {});

  try {
    window.focus();
  } catch (error) {}

  if (settleMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, settleMs));
  }

  return true;
}

function cancelCompletionReturn() {
  if (completionReturnTimer) {
    clearTimeout(completionReturnTimer);
    completionReturnTimer = null;
  }

  if (elements.completionDesc) {
    elements.completionDesc.textContent = '结果已保存。你可以继续留在当前页查看日志，或手动返回主采集页。';
  }
}

async function returnToCollectorPage() {
  cancelCompletionReturn();
  await focusBatchPage({ settleMs: 150 });
  if (elements.completionOverlay) {
    elements.completionOverlay.classList.add('show');
  }
  if (elements.completionDesc) {
    elements.completionDesc.textContent = '已定位到批量采集页，你可以继续查看采集和下载日志。';
  }
}

async function persistBatchResults(stats) {
  const baseFolder = getSelectedRootFolder();
  const summary = {
    total: stats?.total || collectedData.length,
    completed: stats?.completed || 0,
    failed: stats?.failed || 0,
    finishedAt: new Date().toISOString(),
    from: 'batch',
    failedLinks: getFailedLinksText(),
    baseFolder
  };

  await chrome.storage.local.set({
    collectedProducts: collectedData,
    lastBatchSummary: summary
  });

  return summary;
}

async function downloadFailedLinksFile(summary) {
  const failedLinks = String(summary?.failedLinks || '').trim();
  if (!failedLinks) return null;
  const baseFolder = sanitizeFilename(summary?.baseFolder || DEFAULT_ROOT_FOLDER, DEFAULT_ROOT_FOLDER);

  const timestamp = new Date().toISOString().slice(0, 19).replace(/[:-]/g, '').replace('T', '_');
  const content = [
    `批量采集失败链接`,
    `生成时间: ${new Date().toLocaleString()}`,
    `失败数量: ${summary?.failed || 0}`,
    '',
    failedLinks
  ].join('\n');

  const blob = new Blob([content], { type: 'text/plain;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const filename = `${baseFolder}/failed-links_${timestamp}.txt`;

  try {
    await chrome.downloads.download({
      url,
      filename,
      saveAs: false,
      conflictAction: 'uniquify'
    });
    return filename;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function showCompletionOverlay(summary) {
  if (!elements.completionOverlay) return;

  elements.completionSuccess.textContent = summary.completed || 0;
  elements.completionFail.textContent = summary.failed || 0;
  elements.completionTotal.textContent = summary.total || 0;
  elements.completionDesc.textContent = `结果已保存，5 秒后将返回主采集页。成功 ${summary.completed || 0} 条，失败 ${summary.failed || 0} 条。`;
  elements.completionOverlay.classList.add('show');

}

async function finalizeBatchCollection(stats) {
  const summary = await persistBatchResults(stats);
  await focusBatchPage({ settleMs: 300 });
  showCompletionOverlay(summary);
  cancelCompletionReturn();
  if (elements.completionDesc) {
    elements.completionDesc.textContent = `采集已完成，正在自动下载商品头图、视频和评论。成功 ${summary.completed || 0} 条，失败 ${summary.failed || 0} 条。`;
  }
  document.title = `采集完成 (${summary.completed || 0}/${summary.total || 0})`;
  if ((summary.failed || 0) > 0) {
    try {
      const failedFilename = await downloadFailedLinksFile(summary);
      if (failedFilename) {
        addLog(`已自动保存失败链接文件: ${failedFilename}`, 'warn');
      }
    } catch (error) {
      console.error('保存失败链接文件失败', error);
      addLog(`保存失败链接文件失败: ${error.message}`, 'error');
    }
  }
  if ((summary.completed || 0) > 0) {
    handleDownloadMedia().catch((error) => {
      console.error('自动下载失败', error);
      addLog(`自动下载失败: ${error.message}`, 'error');
    });
  }
}

async function handleStart() {
  const input = elements.linksInput.value.trim();
  if (!input) {
    addLog('请输入商品链接', 'error');
    return;
  }

  const selectedRootFolder = await persistRootFolderSelection();
  const links = extractJDItemUrls(input);
  if (links.length === 0) {
    addLog('没有识别到有效商品链接，请粘贴 item.jd.com 或 item.jd.cn 商品详情页链接', 'error');
    return;
  }

  addLog(`解析到 ${links.length} 个链接`, 'info');
  addLog(`本次保存到大文件夹: ${selectedRootFolder}`, 'info');
  await captureBatchPageContext();
  collectedData = [];
  resolvedSuccessKeys = new Set();
  document.title = '批量采集';
  cancelCompletionReturn();
  if (elements.completionOverlay) {
    elements.completionOverlay.classList.remove('show');
  }

  batchCollector = new BatchCollector({
    maxConcurrent: 1,
    onProgress: (stats) => {
      updateProgress(stats);
      updateQueueDisplay();
    },
    onItemComplete: (item, result) => {
      const dedupeKey = result?.skuId || result?.url || item.url;
      if (resolvedSuccessKeys.has(dedupeKey)) {
        addLog(`已跳过重复商品: ${result?.title || item.url}`, 'warn');
      } else {
        resolvedSuccessKeys.add(dedupeKey);
        addLog(`采集成功: ${item.url}`, 'info');
        collectedData.push(result);
      }
      updateQueueDisplay();
      updateFailedLinksDisplay();
    },
    onItemFail: (item, error) => {
      addLog(`采集失败: ${item.url} - ${error.message}`, 'error');
      updateQueueDisplay();
      updateFailedLinksDisplay();
    },
    onAllComplete: (stats) => {
      addLog(`采集完成！成功: ${stats.completed}, 失败: ${stats.failed}`, 'info');
      setStatus('completed');
      updateButtons('completed');
      finalizeBatchCollection(stats).catch((error) => {
        console.error('批量结果状态保存失败', error);
        addLog(`采集完成，但保存完成状态失败: ${error.message}`, 'error');
      });
    }
  });

  batchCollector.addLinks(links);
  if (batchCollector.getStats().total === 0) {
    addLog('没有可采集的有效商品详情页链接，当前仅支持 item.jd.com / item.jd.cn', 'error');
    return;
  }

  elements.progressSection.classList.remove('hidden');
  elements.queueSection.classList.remove('hidden');
  elements.logSection.classList.remove('hidden');
  elements.failedSection.classList.remove('hidden');

  updateProgress(batchCollector.getStats());
  updateQueueDisplay();
  updateFailedLinksDisplay();
  setStatus('running');
  updateButtons('running');

  try {
    await batchCollector.start();
  } catch (error) {
    console.error('批量采集失败', error);
    addLog(`批量采集失败: ${error.message}`, 'error');
    setStatus('idle');
    updateButtons('idle');
  }
}

function handlePause() {
  if (batchCollector) {
    batchCollector.pause();
    addLog('已暂停采集', 'warn');
    setStatus('paused');
    updateButtons('paused');
  }
}

function handleResume() {
  if (batchCollector) {
    batchCollector.resume();
    addLog('继续采集', 'info');
    setStatus('running');
    updateButtons('running');
  }
}

function handleStop() {
  if (batchCollector) {
    batchCollector.stop();
    addLog('已停止采集', 'warn');
    setStatus('idle');
    updateButtons('idle');
  }
}

function handleRetry() {
  if (batchCollector) {
    batchCollector.retryFailed();
    addLog('重新采集失败的任务', 'info');
    setStatus('running');
    updateButtons('running');
    updateFailedLinksDisplay();
    batchCollector.start().catch(error => {
      addLog(`重试失败: ${error.message}`, 'error');
    });
  }
}

async function handleCopyFailedLinks() {
  const failedLinks = getFailedLinksText();
  if (!failedLinks) {
    addLog('当前没有失败链接可复制', 'warn');
    return;
  }

  try {
    await navigator.clipboard.writeText(failedLinks);
    addLog('已复制失败链接，可直接重新粘贴采集', 'info');
  } catch (error) {
    addLog(`复制失败链接失败: ${error.message}`, 'error');
  }
}

function handleExport(format) {
  if (collectedData.length > 0) {
    const payload = createBatchExportPayload(format);
    ExportUtils.downloadTextFile(payload.content, payload.mimeType, payload.filename);

    const labelMap = {
      csv: '摘要CSV',
      excel: 'Excel多Sheet',
      json: 'JSON'
    };
    addLog(`已导出 ${collectedData.length} 条数据到 ${labelMap[format] || format} 文件`, 'info');
    return;
  }
  if (collectedData.length === 0) {
    addLog('没有可导出的数据', 'error');
    return;
  }

  const payload = createBatchExportPayload(format);
  ExportUtils.downloadTextFile(payload.content, payload.mimeType, payload.filename);

  const labelMap = {
    csv: '摘要CSV',
    excel: 'Excel多Sheet',
    json: 'JSON'
  };
  addLog(`已导出 ${collectedData.length} 条数据到 ${labelMap[format] || format} 文件`, 'info');
  return;

  const timestamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-').replace('T', '_');

  if (format === 'csv') {
    // 导出 CSV
    const csv = exportToCSV(collectedData);
    const dataBlob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(dataBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `jd_batch_${timestamp}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    addLog(`已导出 ${collectedData.length} 条数据到 CSV 文件`, 'info');
  } else {
    // 导出 JSON
    const dataStr = JSON.stringify(collectedData, null, 2);
    const dataBlob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(dataBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `jd_batch_${timestamp}.json`;
    link.click();
    URL.revokeObjectURL(url);
    addLog(`已导出 ${collectedData.length} 条数据到 JSON 文件`, 'info');
  }
}

function sanitizeFilename(value, fallback = 'untitled') {
  const sanitized = String(value || '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);

  return sanitized || fallback;
}

function getProductIdentityKey(item, rootFolder = DEFAULT_ROOT_FOLDER) {
  const productKey = sanitizeFilename(item?.skuId || item?.url || item?.title || 'unknown-product', 'unknown-product');
  return `${sanitizeFilename(rootFolder, DEFAULT_ROOT_FOLDER)}::${productKey}`;
}

async function getDownloadedProductMap() {
  const result = await chrome.storage.local.get(['downloadedProductMap']);
  return result.downloadedProductMap && typeof result.downloadedProductMap === 'object'
    ? result.downloadedProductMap
    : {};
}

async function markProductDownloaded(item, folder, rootFolder = DEFAULT_ROOT_FOLDER) {
  const map = await getDownloadedProductMap();
  map[getProductIdentityKey(item, rootFolder)] = {
    title: item?.title || '',
    folder: folder || '',
    downloadedAt: new Date().toISOString()
  };
  await chrome.storage.local.set({ downloadedProductMap: map });
}

function categorizeFailureReason(message) {
  const text = String(message || '').toLowerCase();
  if (!text) return '未知错误';
  if (text.includes('超时')) return '页面超时';
  if (text.includes('跳转')) return '跳转失败';
  if (text.includes('图片')) return '图片下载失败';
  if (text.includes('视频')) return '视频下载失败';
  if (text.includes('下载')) return '下载失败';
  if (text.includes('不是京东商品详情页')) return '链接落页错误';
  if (text.includes('采集结果无效')) return '结果无效';
  return '其他错误';
}

function getMediaExtension(url, fallback = 'jpg') {
  try {
    const pathname = new URL(url).pathname || '';
    const match = pathname.match(/\.([a-zA-Z0-9]+)$/);
    if (match) {
      return match[1].toLowerCase();
    }
  } catch (error) {
    console.warn('解析媒体扩展名失败:', url, error.message);
  }

  return fallback;
}

function getNormalizedImageExtension(url, mimeType = '') {
  const normalizedMime = String(mimeType || '').toLowerCase();
  if (normalizedMime.includes('png')) return 'png';
  if (normalizedMime.includes('jpeg') || normalizedMime.includes('jpg')) return 'jpg';

  const ext = getMediaExtension(url, 'jpg');
  if (ext === 'png') return 'png';
  if (ext === 'jpg' || ext === 'jpeg') return 'jpg';
  return 'jpg';
}

function getProductFolderName(item) {
  return sanitizeFilename(item?.title || item?.skuId || '商品', '商品');
}

function buildProductMediaQueue(item) {
  const queue = [];
  const mainImages = Array.isArray(item?.mainImages) ? item.mainImages : [];
  const videos = Array.isArray(item?.videos) ? item.videos : [];

  mainImages.forEach((url, index) => {
    if (!url) return;
    queue.push({
      kind: '主图',
      url,
      filenameBase: `主图/${String(index + 1).padStart(2, '0')}`
    });
  });

  videos.forEach((video, index) => {
    const videoUrl = video?.url;
    if (!videoUrl) return;
    queue.push({
      kind: '视频',
      url: videoUrl,
      filename: `视频/${String(index + 1).padStart(2, '0')}.${getMediaExtension(videoUrl, 'mp4')}`
    });
  });

  return queue;
}

async function downloadProductMetadata(item, rootFolder) {
  const commentsBlob = new Blob([JSON.stringify(Array.isArray(item?.comments) ? item.comments.slice(0, 100) : [], null, 2)], { type: 'application/json;charset=utf-8;' });
  const commentsUrl = URL.createObjectURL(commentsBlob);
  const metaBlob = new Blob([JSON.stringify({
    skuId: item?.skuId || '',
    title: item?.title || '',
    shop: item?.shop || '',
    url: item?.url || item?.link || '',
    collectionTime: item?.collectionTime || new Date().toISOString()
  }, null, 2)], { type: 'application/json;charset=utf-8;' });
  const metaUrl = URL.createObjectURL(metaBlob);

  try {
    await chrome.downloads.download({
      url: commentsUrl,
      filename: `${rootFolder}/商品评论.json`,
      saveAs: false,
      conflictAction: 'uniquify'
    });
    await chrome.downloads.download({
      url: metaUrl,
      filename: `${rootFolder}/商品信息.json`,
      saveAs: false,
      conflictAction: 'uniquify'
    });
  } finally {
    setTimeout(() => URL.revokeObjectURL(commentsUrl), 1000);
    setTimeout(() => URL.revokeObjectURL(metaUrl), 1000);
  }
}

async function downloadBlobAsset(blob, filename) {
  const url = URL.createObjectURL(blob);

  try {
    await chrome.downloads.download({
      url,
      filename,
      saveAs: false,
      conflictAction: 'uniquify'
    });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

async function normalizeImageBlob(blob, url) {
  const targetExt = getNormalizedImageExtension(url, blob?.type || '');
  const sourceType = String(blob?.type || '').toLowerCase();

  if (sourceType.includes('png') || sourceType.includes('jpeg') || sourceType.includes('jpg')) {
    return { blob, extension: targetExt };
  }

  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();

  const outputType = targetExt === 'png' ? 'image/png' : 'image/jpeg';
  const convertedBlob = await new Promise((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error('图片格式转换失败'));
    }, outputType, 0.92);
  });

  return { blob: convertedBlob, extension: targetExt };
}

async function downloadImageAsset(url, filenameWithoutExt) {
  const response = await fetch(url, { credentials: 'omit' });
  if (!response.ok) {
    throw new Error(`图片下载失败: ${response.status}`);
  }

  const sourceBlob = await response.blob();
  const normalized = await normalizeImageBlob(sourceBlob, url);
  await downloadBlobAsset(normalized.blob, `${filenameWithoutExt}.${normalized.extension}`);
}

async function downloadProductMedia(item, options = {}) {
  const mediaQueue = buildProductMediaQueue(item);
  const baseFolder = sanitizeFilename(options.baseFolder || DEFAULT_ROOT_FOLDER, DEFAULT_ROOT_FOLDER);
  const rootFolder = `${baseFolder}/${getProductFolderName(item)}`;
  const downloadedMap = await getDownloadedProductMap();
  const identityKey = getProductIdentityKey(item, baseFolder);

  if (downloadedMap[identityKey]) {
    return { success: 0, failed: 0, total: 0, folderName: rootFolder, skipped: true };
  }

  await downloadProductMetadata(item, rootFolder);

  if (mediaQueue.length === 0) {
    return { success: 0, failed: 0, total: 0, folderName: rootFolder, skipped: false };
  }

  let success = 0;
  let failed = 0;

  for (const media of mediaQueue) {
    try {
      if (media.kind === '主图') {
        await downloadImageAsset(media.url, `${rootFolder}/${media.filenameBase}`);
      } else {
        await chrome.downloads.download({
          url: media.url,
          filename: `${rootFolder}/${media.filename}`,
          saveAs: false,
          conflictAction: 'uniquify'
        });
      }
      success++;
    } catch (error) {
      failed++;
      console.error('下载媒体失败:', media.url, error);
    }

    if (typeof options.onProgress === 'function') {
      options.onProgress({ media, success, failed, total: mediaQueue.length, folderName: rootFolder });
    }

    await new Promise((resolve) => setTimeout(resolve, options.delayMs || 200));
  }

  if (failed === 0) {
    await markProductDownloaded(item, rootFolder, baseFolder);
  }
  return { success, failed, total: mediaQueue.length, folderName: rootFolder, skipped: false };
}

async function handleDownloadMedia() {
  if (isDownloadingMedia) {
    addLog('媒体下载进行中，请勿重复点击', 'warn');
    return;
  }

  if (collectedData.length === 0) {
    addLog('没有可下载的媒体数据', 'error');
    return;
  }

  const items = ExportUtils.normalizeItems(collectedData).filter((item) => item && item._itemDetail);
  if (items.length === 0) {
    addLog('当前批量结果里没有商品详情数据，无法下载主图、详情图和视频', 'error');
    return;
  }

  isDownloadingMedia = true;
  updateButtons('completed');

  let productSuccess = 0;
  let productFailed = 0;
  let mediaSuccess = 0;
  let mediaFailed = 0;

  try {
    const baseFolder = getSelectedRootFolder();
    addLog(`开始批量下载商品头图、视频和评论，共 ${items.length} 个商品`, 'info');

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const folderLabel = getProductFolderName(item);
      addLog(`开始下载第 ${i + 1}/${items.length} 个商品: ${folderLabel}`, 'info');

      const result = await downloadProductMedia(item, {
        baseFolder,
        delayMs: 250,
        onProgress: ({ success, failed, total }) => {
          document.title = `下载媒体 (${i + 1}/${items.length})`;
          if ((success + failed) % 5 === 0 || success + failed === total) {
            addLog(`下载进度 ${folderLabel}: ${success + failed}/${total}`, 'info');
          }
        }
      });

      mediaSuccess += result.success;
      mediaFailed += result.failed;

      if (result.skipped) {
        addLog(`已跳过已下载商品: ${folderLabel}`, 'warn');
      } else if (result.total === 0) {
        productFailed++;
        addLog(`跳过 ${folderLabel}，未发现可下载的头图或视频`, 'warn');
      } else if (result.failed === result.total) {
        productFailed++;
        addLog(`下载失败 ${folderLabel}，目录: ${result.folderName}`, 'error');
      } else {
        productSuccess++;
        addLog(`下载完成 ${folderLabel}，成功 ${result.success}，失败 ${result.failed}`, result.failed > 0 ? 'warn' : 'info');
      }
    }

    addLog(`下载完成：商品成功 ${productSuccess}，商品失败 ${productFailed}，资源成功 ${mediaSuccess}，资源失败 ${mediaFailed}`, mediaFailed > 0 ? 'warn' : 'info');
  } catch (error) {
    console.error('批量下载媒体失败', error);
    addLog(`批量下载媒体失败: ${error.message}`, 'error');
  } finally {
    isDownloadingMedia = false;
    document.title = '批量采集';
    updateButtons('completed');
  }
}

function handleClear() {
  if (batchCollector) batchCollector.clear();
  cancelCompletionReturn();
  collectedData = [];
  resolvedSuccessKeys = new Set();
  elements.linksInput.value = '';
  elements.progressSection.classList.add('hidden');
  elements.queueSection.classList.add('hidden');
  elements.failedSection.classList.add('hidden');
  elements.logSectionContent.innerHTML = '';
  elements.failedLinksOutput.value = '';
  elements.failedHint.textContent = '当前还没有失败链接';
  if (elements.completionOverlay) {
    elements.completionOverlay.classList.remove('show');
  }
  setStatus('idle');
  updateButtons('idle');
  addLog('已清空所有数据', 'info');
}

async function handleBack() {
  const context = await captureBatchPageContext();
  if (context?.id) {
    await chrome.tabs.remove(context.id).catch(() => {});
    return;
  }

  window.close();
}

function handleMessage(message, sender, sendResponse) {
  if (message.type === 'BATCH_COLLECT_RESULT') {
    sendResponse({ received: true });
  }
  return true;
}

function updateProgress(stats) {
  if (!stats) return;
  elements.totalCount.textContent = stats.total;
  elements.pendingCount.textContent = stats.pending;
  elements.processingCount.textContent = stats.processing;
  elements.completedCount.textContent = stats.completed;
  elements.failedCount.textContent = stats.failed;
  const progress = stats.total > 0 ? ((stats.completed + stats.failed) / stats.total * 100) : 0;
  elements.progressFill.style.width = `${progress}%`;
}

function updateQueueDisplay() {
  if (!batchCollector) return;
  const stats = batchCollector.getStats();

  let html = '';

  // 显示处理中的任务
  for (const [url, item] of batchCollector.queue.processing) {
    html += `<div class="queue-item">
      <span class="status processing"></span>
      <span class="url">${url.substring(0, 50)}...</span>
    </div>`;
  }

  // 显示待处理的任务（最多显示10个）
  const pendingToShow = batchCollector.queue.queue.slice(0, 10);
  for (const item of pendingToShow) {
    html += `<div class="queue-item">
      <span class="status pending"></span>
      <span class="url">${item.url.substring(0, 50)}...</span>
    </div>`;
  }

  if (batchCollector.queue.queue.length > 10) {
    html += `<div class="queue-item" style="justify-content: center; color: #999;">还有 ${batchCollector.queue.queue.length - 10} 个待处理...</div>`;
  }

  // 显示已完成的任务（最多显示5个）
  const completedToShow = batchCollector.queue.completed.slice(-5);
  for (const item of completedToShow) {
    html += `<div class="queue-item">
      <span class="status completed"></span>
      <span class="url">${item.url.substring(0, 50)}...</span>
    </div>`;
  }

  // 显示失败的任务
  for (const item of batchCollector.queue.failed) {
    html += `<div class="queue-item">
      <span class="status failed"></span>
      <span class="url">${item.url.substring(0, 50)}...</span>
      <span class="error">${item.error}</span>
    </div>`;
  }

  elements.queueList.innerHTML = html || '<div class="queue-item" style="justify-content: center; color: #999;">队列为空</div>';
}

function getFailedLinksText() {
  if (!batchCollector || !Array.isArray(batchCollector.queue.failed)) {
    return '';
  }

  return batchCollector.queue.failed
    .map((item) => item?.url || '')
    .filter(Boolean)
    .join('\n');
}

function updateFailedLinksDisplay() {
  if (!elements.failedSection || !elements.failedLinksOutput || !elements.failedHint) return;

  const failedLinks = getFailedLinksText();
  elements.failedLinksOutput.value = failedLinks;

  if (failedLinks) {
    elements.failedSection.classList.remove('hidden');
    const count = failedLinks.split('\n').filter(Boolean).length;
    const reasonCounts = (batchCollector?.queue?.failed || []).reduce((acc, item) => {
      const label = categorizeFailureReason(item?.error);
      acc[label] = (acc[label] || 0) + 1;
      return acc;
    }, {});
    const reasonSummary = Object.entries(reasonCounts).map(([label, num]) => `${label} ${num}`).join('，');
    elements.failedHint.textContent = `共有 ${count} 个失败链接。${reasonSummary ? `失败分类：${reasonSummary}。` : ''}你可以复制后重新粘贴到输入框采集`;
  } else {
    if (batchCollector) {
      elements.failedSection.classList.remove('hidden');
    }
    elements.failedHint.textContent = '当前还没有失败链接';
  }
}

function setStatus(status) {
  elements.statusBadge.className = 'status-badge ' + status;
  const statusText = { idle: '空闲', running: '运行中', paused: '已暂停', completed: '已完成' };
  elements.statusBadge.textContent = statusText[status] || status;
}

function updateButtons(state) {
  const states = {
    idle: { start: false, pause: true, resume: true, stop: true, retry: true, export: collectedData.length === 0, clear: false, downloadMedia: collectedData.length === 0 || isDownloadingMedia },
    running: { start: true, pause: false, resume: true, stop: false, retry: true, export: true, clear: true, downloadMedia: true },
    paused: { start: true, pause: true, resume: false, stop: false, retry: true, export: collectedData.length === 0, clear: true, downloadMedia: collectedData.length === 0 || isDownloadingMedia },
    completed: { start: true, pause: true, resume: true, stop: true, retry: batchCollector && batchCollector.queue.failed.length > 0, export: collectedData.length === 0, clear: false, downloadMedia: collectedData.length === 0 || isDownloadingMedia }
  };

  const config = states[state] || states.idle;
  elements.startBtn.disabled = config.start;
  elements.pauseBtn.disabled = config.pause;
  elements.resumeBtn.disabled = config.resume;
  elements.stopBtn.disabled = config.stop;
  elements.retryBtn.disabled = config.retry;
  elements.exportBtn.disabled = config.export;
  elements.exportExcelBtn.disabled = config.export;
  elements.exportJSONBtn.disabled = config.export;
  elements.downloadMediaBtn.disabled = config.downloadMedia;
  elements.clearBtn.disabled = config.clear;
}

function addLog(message, type = 'info') {
  const time = new Date().toLocaleTimeString();
  const entry = document.createElement('div');
  entry.className = 'log-entry ' + type;
  entry.textContent = `[${time}] ${message}`;
  elements.logSectionContent.appendChild(entry);
  elements.logSectionContent.scrollTop = elements.logSectionContent.scrollHeight;
}
