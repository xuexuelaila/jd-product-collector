/**
 * 存储模块
 * 封装 chrome.storage.local API，提供 Promise 化的接口
 */

class Storage {
  /**
   * 获取存储的数据
   * @param {string|string[]} keys - 键或键数组
   * @returns {Promise<any>}
   */
  static async get(keys) {
    return new Promise((resolve, reject) => {
      try {
        chrome.storage.local.get(keys, (result) => {
          if (chrome.runtime.lastError) {
            reject(chrome.runtime.lastError);
          } else {
            // 如果是单个键，返回单个值
            if (typeof keys === 'string') {
              resolve(result[keys]);
            } else {
              resolve(result);
            }
          }
        });
      } catch (error) {
        reject(error);
      }
    });
  }

  /**
   * 设置存储的数据
   * @param {Object} data - 键值对数据
   * @returns {Promise<void>}
   */
  static async set(data) {
    return new Promise((resolve, reject) => {
      try {
        chrome.storage.local.set(data, () => {
          if (chrome.runtime.lastError) {
            reject(chrome.runtime.lastError);
          } else {
            resolve();
          }
        });
      } catch (error) {
        reject(error);
      }
    });
  }

  /**
   * 删除存储的数据
   * @param {string|string[]} keys - 键或键数组
   * @returns {Promise<void>}
   */
  static async remove(keys) {
    return new Promise((resolve, reject) => {
      try {
        chrome.storage.local.remove(keys, () => {
          if (chrome.runtime.lastError) {
            reject(chrome.runtime.lastError);
          } else {
            resolve();
          }
        });
      } catch (error) {
        reject(error);
      }
    });
  }

  /**
   * 清空所有存储数据
   * @returns {Promise<void>}
   */
  static async clear() {
    return new Promise((resolve, reject) => {
      try {
        chrome.storage.local.clear(() => {
          if (chrome.runtime.lastError) {
            reject(chrome.runtime.lastError);
          } else {
            resolve();
          }
        });
      } catch (error) {
        reject(error);
      }
    });
  }

  /**
   * 获取所有存储数据
   * @returns {Promise<Object>}
   */
  static async getAll() {
    return new Promise((resolve, reject) => {
      try {
        chrome.storage.local.get(null, (result) => {
          if (chrome.runtime.lastError) {
            reject(chrome.runtime.lastError);
          } else {
            resolve(result);
          }
        });
      } catch (error) {
        reject(error);
      }
    });
  }

  /**
   * 监听存储变化
   * @param {Function} callback - 变化回调函数
   * @returns {Function} - 取消监听的函数
   */
  static onChanged(callback) {
    const listener = (changes, areaName) => {
      if (areaName === 'local') {
        callback(changes);
      }
    };
    chrome.storage.onChanged.addListener(listener);

    // 返回取消监听函数
    return () => {
      chrome.storage.onChanged.removeListener(listener);
    };
  }
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = Storage;
} else {
  window.Storage = Storage;
}
