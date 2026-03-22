/**
 * 批量采集队列管理模块
 * 负责管理待采集的链接队列，支持暂停、继续、重试等操作
 */

const createLogger = window.createLogger || ((m) => ({ info: console.log, error: console.error, warn: console.warn, debug: console.debug }));

class BatchQueue {
  constructor(options = {}) {
    this.logger = createLogger('BatchQueue');
    this.maxConcurrent = options.maxConcurrent || 2; // 最大并发数
    this.queue = []; // 待处理队列
    this.processing = new Map(); // 正在处理的任务
    this.completed = []; // 已完成的任务
    this.failed = []; // 失败的任务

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

  /**
   * 添加链接到队列
   * @param {string|Array} links - 链接或链接数组
   */
  add(links) {
    const items = Array.isArray(links) ? links : [links];

    items.forEach(link => {
      const url = link.trim();
      if (!url) return;

      // 验证是否为京东链接
      if (!this.isValidJDUrl(url)) {
        this.logger.warn(`跳过非京东链接: ${url}`);
        return;
      }

      // 检查是否已存在
      if (this.queue.some(item => item.url === url) ||
          this.processing.has(url) ||
          this.completed.some(item => item.url === url) ||
          this.failed.some(item => item.url === url)) {
        this.logger.warn(`链接已存在，跳过: ${url}`);
        return;
      }

      this.queue.push({
        url,
        id: this.generateId(),
        retryCount: 0,
        maxRetries: 1,
        status: 'pending',
        result: null,
        error: null
      });
    });

    this.logger.info(`已添加 ${items.length} 个链接到队列，当前队列大小: ${this.queue.length}`);
  }

  /**
   * 验证是否为有效的京东链接
   */
  isValidJDUrl(url) {
    try {
      const parsed = new URL(url);
      return parsed.hostname === 'item.jd.com' || parsed.hostname === 'item.jd.cn';
    } catch {
      return false;
    }
  }

  /**
   * 生成唯一ID
   */
  generateId() {
    return `task_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  /**
   * 获取队列状态统计
   */
  getStats() {
    return {
      total: this.queue.length + this.processing.size + this.completed.length + this.failed.length,
      pending: this.queue.length,
      processing: this.processing.size,
      completed: this.completed.length,
      failed: this.failed.length,
      isPaused: this.isPaused,
      isStopped: this.isStopped
    };
  }

  /**
   * 开始处理队列
   * @param {Function} processor - 处理函数，接收 url，返回 Promise
   */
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
    this.logger.info('开始处理队列');

    if (!this.runPromise) {
      this.runPromise = new Promise((resolve) => {
        this.resolveRun = resolve;
      });
    }

    this.completionNotified = false;
    this.processQueue();

    return this.runPromise;
  }

  /**
   * 处理队列
   */
  processQueue() {
    if (this.isStopped) {
      this.logger.info('队列已停止');
      this.finishRun();
      return;
    }

    if (this.isPaused) {
      this.logger.info('队列已暂停');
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
      this.logger.info(`开始处理: ${item.url}`);

      const result = await this.processor(item.url);

      item.status = 'completed';
      item.result = result;
      this.completed.push(item);

      if (this.onItemComplete) {
        this.onItemComplete(item, result);
      }

      this.logger.info(`处理成功: ${item.url}`);
    } catch (error) {
      item.status = 'failed';
      item.error = error.message || error.toString();

      if (item.retryCount < item.maxRetries) {
        item.retryCount++;
        item.status = 'pending';
        this.queue.push(item);
        this.logger.warn(`处理失败，将重试 (${item.retryCount}/${item.maxRetries}): ${item.url}`);
      } else {
        this.failed.push(item);

        if (this.onItemFail) {
          this.onItemFail(item, error);
        }

        this.logger.error(`处理失败: ${item.url}`, error);
      }
    } finally {
      this.processing.delete(item.url);
      this.reportProgress();

      if (this.isStopped) {
        this.finishRun();
        return;
      }

      if (!this.isPaused) {
        setTimeout(() => this.processQueue(), 1000 + Math.random() * 2000);
      } else {
        this.finishIfDone();
      }
    }
  }

  /**
   * 报告进度
   */
  reportProgress() {
    if (this.onProgress) {
      this.onProgress(this.getStats());
    }
  }

  /**
   * 暂停队列
   */
  pause() {
    this.isPaused = true;
    this.logger.info('队列已暂停');
    this.reportProgress();
  }

  /**
   * 继续队列
   */
  resume() {
    if (this.isStopped || !this.processor) {
      return;
    }
    this.isPaused = false;
    this.logger.info('队列继续处理');
    this.reportProgress();
    this.processQueue();
  }

  /**
   * 停止队列
   */
  stop() {
    this.isStopped = true;
    this.logger.info('队列已停止');
    this.reportProgress();
    this.finishRun();
  }

  /**
   * 重试失败的任务
   */
  retryFailed() {
    const failedItems = [...this.failed];
    this.failed = [];

    failedItems.forEach(item => {
      item.status = 'pending';
      item.retryCount = 0;
      item.error = null;
      this.queue.push(item);
    });

    this.logger.info(`已将 ${failedItems.length} 个失败任务重新加入队列`);
    this.completionNotified = false;
    this.reportProgress();
  }

  /**
   * 清空队列
   */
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
    this.logger.info('队列已清空');
    this.reportProgress();
  }

  /**
   * 获取所有结果
   */
  getAllResults() {
    return {
      completed: this.completed.map(item => item.result).filter(r => r !== null),
      failed: this.failed.map(item => ({
        url: item.url,
        error: item.error
      }))
    };
  }

  finishIfDone() {
    if (this.queue.length !== 0 || this.processing.size !== 0) {
      return;
    }

    this.logger.info('所有任务已完成');

    if (!this.completionNotified) {
      this.completionNotified = true;
      if (this.onAllComplete) {
        this.onAllComplete(this.getStats());
      }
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
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = BatchQueue;
} else {
  window.BatchQueue = BatchQueue;
}
