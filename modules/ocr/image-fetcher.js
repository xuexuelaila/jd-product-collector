/**
 * 图片获取模块
 * 负责从采集结果中提取图片URL
 */

const createLogger = window.createLogger || ((m) => ({ info: console.log, error: console.error, warn: console.warn, debug: console.debug }));

class ImageFetcher {
  constructor() {
    this.logger = createLogger('ImageFetcher');
  }

  /**
   * 从采集结果中提取详情图片
   * @param {Object} productData - 采集的商品数据
   * @returns {Array<string>} - 详情图片URL数组
   */
  fetchDetailImages(productData) {
    const images = [];

    try {
      if (!productData) {
        this.logger.warn('商品数据为空');
        return images;
      }

      // 提取详情图
      if (productData.detailImages && Array.isArray(productData.detailImages)) {
        images.push(...productData.detailImages);
      }

      this.logger.info(`从商品数据中提取到 ${images.length} 张详情图`);

      return images;
    } catch (error) {
      this.logger.error('提取详情图失败', error);
      return images;
    }
  }

  /**
   * 提取所有图片（主图 + 详情图）
   * @param {Object} productData - 采集的商品数据
   * @returns {Object} - 包含主图和详情图的对象
   */
  fetchAllImages(productData) {
    const result = {
      mainImages: [],
      detailImages: []
    };

    try {
      if (!productData) {
        return result;
      }

      // 提取主图
      if (productData.mainImages && Array.isArray(productData.mainImages)) {
        result.mainImages = [...productData.mainImages];
      }

      // 提取详情图
      if (productData.detailImages && Array.isArray(productData.detailImages)) {
        result.detailImages = [...productData.detailImages];
      }

      this.logger.info(`提取到 ${result.mainImages.length} 张主图，${result.detailImages.length} 张详情图`);

      return result;
    } catch (error) {
      this.logger.error('提取图片失败', error);
      return result;
    }
  }

  /**
   * 过滤有效的图片URL
   * @param {Array<string>} urls - 图片URL数组
   * @returns {Array<string>} - 过滤后的URL数组
   */
  filterValidUrls(urls) {
    if (!Array.isArray(urls)) {
      return [];
    }

    return urls.filter(url => {
      if (!url || typeof url !== 'string') {
        return false;
      }

      // 检查是否为有效的URL
      try {
        const parsed = new URL(url.startsWith('//') ? 'https:' + url : url);
        // 只允许 http/https 协议
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    });
  }

  /**
   * 去重图片URL
   * @param {Array<string>} urls - 图片URL数组
   * @returns {Array<string>} - 去重后的URL数组
   */
  deduplicateUrls(urls) {
    const seen = new Set();
    return urls.filter(url => {
      // 规范化URL（去掉协议差异）
      const normalized = url.replace(/^https?:/, '');

      if (seen.has(normalized)) {
        return false;
      }

      seen.add(normalized);
      return true;
    });
  }

  /**
   * 处理图片URL列表（过滤 + 去重）
   * @param {Array<string>} urls - 图片URL数组
   * @returns {Array<string>} - 处理后的URL数组
   */
  processUrls(urls) {
    const valid = this.filterValidUrls(urls);
    const unique = this.deduplicateUrls(valid);

    this.logger.info(`图片URL处理: ${urls.length} -> ${valid.length} (有效) -> ${unique.length} (去重)`);

    return unique;
  }

  /**
   * 从多个商品数据中提取所有详情图
   * @param {Array<Object>} products - 商品数据数组
   * @returns {Array<Object>} - 每个商品的图片信息
   */
  fetchFromMultipleProducts(products) {
    if (!Array.isArray(products)) {
      return [];
    }

    return products.map(product => ({
      skuId: product.skuId,
      title: product.title,
      detailImages: this.processUrls(this.fetchDetailImages(product))
    }));
  }

  /**
   * 获取图片URL的Base64编码（备用方案，用于OCR需要）
   * @param {string} url - 图片URL
   * @returns {Promise<string>} - Base64编码的图片数据
   */
  async fetchAsBase64(url) {
    try {
      this.logger.info(`正在获取图片: ${url}`);

      const response = await fetch(url.startsWith('//') ? 'https:' + url : url);

      if (!response.ok) {
        throw new Error(`获取图片失败: ${response.status}`);
      }

      const blob = await response.blob();

      return new Promise((resolve, reject) => {
        const reader = new FileReader();

        reader.onloadend = () => {
          // 移除 data:image/xxx;base64, 前缀
          const base64 = reader.result.split(',')[1];
          resolve(base64);
        };

        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    } catch (error) {
      this.logger.error(`获取图片Base64失败: ${url}`, error);
      throw error;
    }
  }
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = ImageFetcher;
} else {
  window.ImageFetcher = ImageFetcher;
}
