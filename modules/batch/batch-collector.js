/**
 * 批量采集器
 * 整合队列管理和标签页控制，提供批量采集功能
 */

const createLogger = window.createLogger || ((m) => ({ info: console.log, error: console.error, warn: console.warn, debug: console.debug }));

class BatchCollector {
  constructor(options = {}) {
    this.logger = createLogger('BatchCollector');

    // 初始化队列
    this.queue = new window.BatchQueue({
      maxConcurrent: options.maxConcurrent || 2,
      onProgress: options.onProgress,
      onItemComplete: this.onItemComplete.bind(this),
      onItemFail: this.onItemFail.bind(this),
      onAllComplete: this.onAllComplete.bind(this)
    });

    // 初始化标签页控制器
    this.tabController = new window.TabController({
      tabTimeout: options.tabTimeout || 120000,
      onTabComplete: options.onTabComplete,
      onTabTimeout: options.onTabTimeout
    });

    // 结果存储
    this.results = [];
    this.errors = [];

    // 外部回调
    this.externalCallbacks = {
      onProgress: options.onProgress || null,
      onItemComplete: options.onItemComplete || null,
      onItemFail: options.onItemFail || null,
      onAllComplete: options.onAllComplete || null
    };
  }

  /**
   * 添加采集链接
   * @param {string|Array} links - 链接或链接数组
   */
  addLinks(links) {
    this.queue.add(links);
  }

  /**
   * 开始批量采集
   * @returns {Promise<Object>} - 采集结果
   */
  async start() {
    this.logger.info('开始批量采集');
    this.results = [];
    this.errors = [];

    // 定期清理超时标签页
    this.cleanupInterval = setInterval(() => {
      this.tabController.cleanupTimeoutTabs();
    }, 30000);

    try {
      await this.queue.start((url) => this.processUrl(url));
    } finally {
      if (this.cleanupInterval) {
        clearInterval(this.cleanupInterval);
        this.cleanupInterval = null;
      }
    }

    const stats = this.queue.getStats();
    this.logger.info('批量采集完成', stats);

    return {
      success: true,
      results: this.results,
      errors: this.errors,
      stats
    };
  }

  /**
   * 处理单个URL
   * @param {string} url - 商品链接
   * @returns {Promise<any>} - 采集结果
   */
  async processUrl(url) {
    this.logger.info(`处理URL: ${url}`);

    try {
      // 使用标签页控制器创建并采集
      const result = await this.tabController.createAndCollect(url, this.getCollectorFunction());

      // 验证结果
      if (!result || !result.skuId) {
        throw new Error('采集结果无效');
      }

      return result;
    } catch (error) {
      this.logger.error(`处理URL失败: ${url}`, error);
      throw error;
    }
  }

  /**
   * 获取采集函数
   * 返回一个在目标页面执行的函数
   */
  getCollectorFunction() {
    // 这个函数将在目标页面的上下文中执行
    return async function() {
      try {
        // 检测页面类型
        const isItemPage = window.location.hostname === 'item.jd.com' || window.location.hostname === 'item.jd.cn';

        if (!isItemPage) {
          throw new Error('不是京东商品详情页');
        }

        // 导入采集函数（需要将 popup.js 中的采集函数复制过来）
        // 这里我们通过消息传递的方式获取采集脚本

        // 发送消息给 background 或 popup 执行采集
        const response = await new Promise((resolve, reject) => {
          chrome.runtime.sendMessage({
            type: 'COLLECT_ITEM_DETAIL',
            url: window.location.href
          }, (response) => {
            if (chrome.runtime.lastError) {
              reject(chrome.runtime.lastError);
            } else {
              resolve(response);
            }
          });
        });

        return response;
      } catch (error) {
        // 发送错误消息
        chrome.runtime.sendMessage({
          type: 'COLLECT_RESULT',
          success: false,
          error: error.message
        });

        throw error;
      }
    };
  }

  /**
   * 队列项完成回调
   */
  onItemComplete(item, result) {
    this.results.push(result);

    if (this.externalCallbacks.onItemComplete) {
      this.externalCallbacks.onItemComplete(item, result);
    }
  }

  /**
   * 队列项失败回调
   */
  onItemFail(item, error) {
    this.errors.push({
      url: item.url,
      error: error.message || error.toString()
    });

    if (this.externalCallbacks.onItemFail) {
      this.externalCallbacks.onItemFail(item, error);
    }
  }

  /**
   * 所有任务完成回调
   */
  onAllComplete(stats) {
    if (this.externalCallbacks.onAllComplete) {
      this.externalCallbacks.onAllComplete(stats);
    }
  }

  /**
   * 暂停采集
   */
  pause() {
    this.queue.pause();
  }

  /**
   * 继续采集
   */
  resume() {
    this.queue.resume();
  }

  /**
   * 停止采集
   */
  stop() {
    this.queue.stop();
  }

  /**
   * 重试失败的任务
   */
  retryFailed() {
    // 清空错误列表（因为会重试）
    this.errors = this.errors.filter(e => {
      const failedItem = this.queue.failed.find(item => item.url === e.url);
      return !failedItem;
    });

    this.queue.retryFailed();
  }

  /**
   * 获取队列状态
   */
  getStats() {
    return this.queue.getStats();
  }

  /**
   * 获取结果
   */
  getResults() {
    return {
      results: this.results,
      errors: this.errors
    };
  }

  /**
   * 清空队列
   */
  clear() {
    this.queue.clear();
    this.results = [];
    this.errors = [];
  }
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = BatchCollector;
} else {
  window.BatchCollector = BatchCollector;
}
