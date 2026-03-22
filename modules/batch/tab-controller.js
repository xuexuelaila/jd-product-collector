/**
 * 标签页控制模块
 * 负责创建、管理和关闭采集用的标签页
 */

const createLogger = window.createLogger || ((m) => ({ info: console.log, error: console.error, warn: console.warn, debug: console.debug }));

class TabController {
  constructor(options = {}) {
    this.logger = createLogger('TabController');
    this.activeTabs = new Map(); // tabId -> { url, status, createTime }
    this.tabTimeout = options.tabTimeout || 240000; // 标签页超时时间（毫秒）
    this.onTabComplete = options.onTabComplete || null;
    this.onTabTimeout = options.onTabTimeout || null;
  }

  /**
   * 创建新标签页并执行采集
   * @param {string} url - 目标URL
   * @param {Function} collector - 采集函数（会在目标页面执行）
   * @returns {Promise<any>} - 采集结果
   */
  async createAndCollect(url, collector) {
    return new Promise((resolve, reject) => {
      let tabId = null;
      let timeoutId = null;
      let messageListener = null;

      // 清理函数
      const cleanup = () => {
        if (timeoutId) {
          clearTimeout(timeoutId);
          timeoutId = null;
        }
        if (messageListener) {
          chrome.runtime.onMessage.removeListener(messageListener);
          messageListener = null;
        }
      };

      // 设置超时
      timeoutId = setTimeout(() => {
        this.logger.warn(`标签页超时: ${url}`);
        cleanup();
        this.removeTab(tabId).catch(err => this.logger.error('关闭超时标签页失败', err));

        if (this.onTabTimeout) {
          this.onTabTimeout(url);
        }

        reject(new Error('采集超时'));
      }, this.tabTimeout);

      // 监听采集结果
      messageListener = (message, sender, sendResponse) => {
        if (sender.tab && sender.tab.id === tabId && message.type === 'COLLECT_RESULT') {
          this.logger.info(`收到采集结果: ${url}`);

          cleanup();

          // 关闭标签页
          this.removeTab(tabId).catch(err => this.logger.error('关闭标签页失败', err));

          if (message.success) {
            if (this.onTabComplete) {
              this.onTabComplete(url, message.data);
            }
            resolve(message.data);
          } else {
            reject(new Error(message.error || '采集失败'));
          }
        }
      };

      chrome.runtime.onMessage.addListener(messageListener);

      // 创建标签页
      chrome.tabs.create({ url, active: false }, (tab) => {
        if (chrome.runtime.lastError) {
          cleanup();
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }

        tabId = tab.id;
        this.activeTabs.set(tabId, {
          url,
          status: 'created',
          createTime: Date.now()
        });

        this.logger.info(`已创建标签页: ${tabId} -> ${url}`);

        // 等待标签页加载完成
        const waitForLoad = () => {
          chrome.tabs.onUpdated.addListener(function onUpdated(updatedTabId, changeInfo) {
            if (updatedTabId === tabId && changeInfo.status === 'complete') {
              chrome.tabs.onUpdated.removeListener(onUpdated);

              this.activeTabs.set(tabId, {
                url,
                status: 'loaded',
                createTime: Date.now()
              });

              this.logger.info(`标签页加载完成: ${tabId}`);

              // 执行采集脚本
              setTimeout(() => {
                this.executeCollector(tabId, collector).catch(err => {
                  cleanup();
                  reject(err);
                });
              }, 2000); // 额外等待2秒确保页面完全渲染
            }
          });
        };

        waitForLoad();
      });
    });
  }

  /**
   * 在标签页中执行采集函数
   * @param {number} tabId - 标签页ID
   * @param {Function} collector - 采集函数
   */
  async executeCollector(tabId, collector) {
    try {
      this.logger.info(`开始在标签页 ${tabId} 执行采集`);

      // 将采集函数转换为字符串并执行
      const collectorScript = `(${collector.toString()})()`;

      const result = await chrome.scripting.executeScript({
        target: { tabId },
        func: new Function(collectorScript)
      });

      this.logger.info(`标签页 ${tabId} 采集脚本执行完成`);

      // 注意：结果应该通过消息返回，executeScript 的返回值可能不包含完整数据
    } catch (error) {
      this.logger.error(`标签页 ${tabId} 执行采集失败`, error);

      // 发送失败消息
      chrome.tabs.sendMessage(tabId, {
        type: 'COLLECT_RESULT',
        success: false,
        error: error.message
      }).catch(() => {
        // 标签页可能已关闭，忽略错误
      });

      throw error;
    }
  }

  /**
   * 关闭标签页
   * @param {number} tabId - 标签页ID
   */
  async removeTab(tabId) {
    try {
      await chrome.tabs.remove(tabId);
      this.activeTabs.delete(tabId);
      this.logger.info(`已关闭标签页: ${tabId}`);
    } catch (error) {
      this.logger.error(`关闭标签页失败: ${tabId}`, error);
    }
  }

  /**
   * 获取活跃标签页信息
   */
  getActiveTabs() {
    return Array.from(this.activeTabs.entries()).map(([tabId, info]) => ({
      tabId,
      ...info
    }));
  }

  /**
   * 关闭所有活跃标签页
   */
  async closeAllTabs() {
    const tabIds = Array.from(this.activeTabs.keys());

    for (const tabId of tabIds) {
      await this.removeTab(tabId);
    }

    this.logger.info(`已关闭所有活跃标签页，共 ${tabIds.length} 个`);
  }

  /**
   * 检查并清理超时的标签页
   */
  cleanupTimeoutTabs() {
    const now = Date.now();

    for (const [tabId, info] of this.activeTabs.entries()) {
      const age = now - info.createTime;

      if (age > this.tabTimeout) {
        this.logger.warn(`发现超时标签页，已存在 ${age}ms: ${tabId}`);
        this.removeTab(tabId).catch(err => this.logger.error('清理超时标签页失败', err));
      }
    }
  }
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = TabController;
} else {
  window.TabController = TabController;
}
