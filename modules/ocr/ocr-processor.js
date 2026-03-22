/**
 * OCR 处理器
 * 整合图片获取和OCR识别，提供批量识别功能
 */

const createLogger = window.createLogger || ((m) => ({ info: console.log, error: console.error, warn: console.warn, debug: console.debug }));

class OCRProcessor {
  constructor(options = {}) {
    this.logger = createLogger('OCRProcessor');

    // 初始化 OCR 服务
    this.ocrService = new window.BaiduOCRService();

    // 初始化图片获取器
    this.imageFetcher = new window.ImageFetcher();

    // 配置
    this.maxConcurrent = options.maxConcurrent || 3;
    this.delay = options.delay || 500;

    // 结果存储
    this.results = [];
    this.errors = [];

    // 外部回调
    this.onProgress = options.onProgress || null;
    this.onImageComplete = options.onImageComplete || null;
    this.onImageFail = options.onImageFail || null;
    this.onAllComplete = options.onAllComplete || null;
  }

  /**
   * 设置 OCR API 凭据
   * @param {string} apiKey - API Key
   * @param {string} secretKey - Secret Key
   */
  setCredentials(apiKey, secretKey) {
    this.ocrService.setCredentials(apiKey, secretKey);
  }

  /**
   * 识别单个商品的详情图
   * @param {Object} productData - 商品数据
   * @returns {Promise<Object>} - 识别结果
   */
  async recognizeProduct(productData) {
    this.logger.info(`开始识别商品: ${productData.skuId} - ${productData.title}`);

    try {
      // 提取详情图
      const images = this.imageFetcher.processUrls(
        this.imageFetcher.fetchDetailImages(productData)
      );

      if (images.length === 0) {
        this.logger.warn(`商品 ${productData.skuId} 没有详情图`);
        return {
          skuId: productData.skuId,
          title: productData.title,
          imageCount: 0,
          results: [],
          fullText: ''
        };
      }

      this.logger.info(`商品 ${productData.skuId} 有 ${images.length} 张详情图`);

      // 批量识别
      const ocrResults = await this.ocrService.recognizeBatch(images, {
        maxConcurrent: this.maxConcurrent,
        delay: this.delay,
        onProgress: (completed, total, url) => {
          this.logger.debug(`识别进度: ${completed}/${total} - ${url}`);

          if (this.onProgress) {
            this.onProgress({
              skuId: productData.skuId,
              completed,
              total,
              currentImage: url
            });
          }
        }
      });

      // 整理结果
      const successResults = ocrResults.filter(r => r.success);
      const failResults = ocrResults.filter(r => !r.success);

      // 合并所有文本
      const fullText = successResults
        .map(r => r.text)
        .filter(t => t.trim())
        .join('\n\n---\n\n');

      const result = {
        skuId: productData.skuId,
        title: productData.title,
        imageCount: images.length,
        successCount: successResults.length,
        failCount: failResults.length,
        results: ocrResults,
        fullText: fullText.trim()
      };

      this.logger.info(`商品 ${productData.skuId} 识别完成: ${successResults.length}/${images.length} 成功`);

      return result;
    } catch (error) {
      this.logger.error(`识别商品失败: ${productData.skuId}`, error);

      return {
        skuId: productData.skuId,
        title: productData.title,
        error: error.message
      };
    }
  }

  /**
   * 批量识别多个商品的详情图
   * @param {Array<Object>} products - 商品数据数组
   * @returns {Promise<Array<Object>>} - 识别结果数组
   */
  async recognizeBatch(products) {
    if (!Array.isArray(products) || products.length === 0) {
      this.logger.warn('商品列表为空');
      return [];
    }

    this.logger.info(`开始批量识别 ${products.length} 个商品的详情图`);

    this.results = [];
    this.errors = [];

    for (let i = 0; i < products.length; i++) {
      const product = products[i];

      try {
        const result = await this.recognizeProduct(product);
        this.results.push(result);

        if (this.onImageComplete) {
          this.onImageComplete(product, result);
        }

        // 更新整体进度
        if (this.onProgress) {
          this.onProgress({
            type: 'product',
            completed: i + 1,
            total: products.length,
            currentProduct: product.skuId
          });
        }

        // 商品之间延迟
        if (i < products.length - 1) {
          await this.sleep(1000);
        }
      } catch (error) {
        this.logger.error(`处理商品失败: ${product.skuId}`, error);

        this.errors.push({
          skuId: product.skuId,
          error: error.message
        });

        if (this.onImageFail) {
          this.onImageFail(product, error);
        }
      }
    }

    this.logger.info(`批量识别完成: ${this.results.length} 个商品`);

    if (this.onAllComplete) {
      this.onAllComplete({
        results: this.results,
        errors: this.errors
      });
    }

    return {
      results: this.results,
      errors: this.errors
    };
  }

  /**
   * 直接识别图片URL列表
   * @param {Array<string>} imageUrls - 图片URL数组
   * @param {Object} metadata - 元数据（如商品信息）
   * @returns {Promise<Object>} - 识别结果
   */
  async recognizeUrls(imageUrls, metadata = {}) {
    this.logger.info(`开始识别 ${imageUrls.length} 张图片`);

    const images = this.imageFetcher.processUrls(imageUrls);

    const ocrResults = await this.ocrService.recognizeBatch(images, {
      maxConcurrent: this.maxConcurrent,
      delay: this.delay,
      onProgress: (completed, total, url) => {
        if (this.onProgress) {
          this.onProgress({
            ...metadata,
            completed,
            total,
            currentImage: url
          });
        }
      }
    });

    const fullText = ocrResults
      .filter(r => r.success)
      .map(r => r.text)
      .filter(t => t.trim())
      .join('\n\n---\n\n');

    return {
      ...metadata,
      imageCount: images.length,
      successCount: ocrResults.filter(r => r.success).length,
      results: ocrResults,
      fullText: fullText.trim()
    };
  }

  /**
   * 导出纯文本结果
   * @returns {string} - 所有识别结果的纯文本
   */
  exportPlainText() {
    let text = '';

    for (const result of this.results) {
      if (result.error) {
        text += `## 商品: ${result.skuId} - ${result.title}\n`;
        text += `状态: 识别失败 - ${result.error}\n\n`;
        continue;
      }

      text += `## 商品: ${result.skuId} - ${result.title}\n`;
      text += `图片数量: ${result.imageCount}, 成功: ${result.successCount}, 失败: ${result.failCount}\n\n`;
      text += result.fullText || '(无文字内容)';
      text += '\n\n' + '='.repeat(50) + '\n\n';
    }

    return text;
  }

  /**
   * 导出 JSON 结果
   * @returns {Object} - JSON 格式的结果
   */
  exportJSON() {
    return {
      results: this.results,
      errors: this.errors,
      summary: {
        totalProducts: this.results.length + this.errors.length,
        successCount: this.results.filter(r => !r.error).length,
        failCount: this.errors.length,
        totalImages: this.results.reduce((sum, r) => sum + (r.imageCount || 0), 0),
        totalTextLength: this.exportPlainText().length
      }
    };
  }

  /**
   * 检查 OCR 服务状态
   * @returns {Promise<Object>} - 服务状态
   */
  async checkServiceStatus() {
    return await this.ocrService.checkStatus();
  }

  /**
   * 延迟函数
   */
  sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * 清空结果
   */
  clear() {
    this.results = [];
    this.errors = [];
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
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = OCRProcessor;
} else {
  window.OCRProcessor = OCRProcessor;
}
