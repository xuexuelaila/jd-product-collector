/**
 * 百度 OCR 服务模块
 * 封装百度 OCR API 调用
 */

const createLogger = window.createLogger || ((m) => ({ info: console.log, error: console.error, warn: console.warn, debug: console.debug }));

class BaiduOCRService {
  constructor() {
    this.logger = createLogger('BaiduOCR');
    this.accessToken = null;
    this.tokenExpireTime = 0;
    this.apiUrl = 'https://aip.baidubce.com/rest/2.0/ocr/v1/general_basic';
    this.tokenUrl = 'https://aip.baidubce.com/oauth/2.0/token';

    // 默认 API Key（来自用户）
    this.apiKey = 'aNmdPjvfCm5TOt2o2HQClAfj';
    this.secretKey = 's4wCf7TuY37VvFYJQIjAokaUYnpWQlCx';
  }

  /**
   * 设置 API 凭据
   * @param {string} apiKey - API Key
   * @param {string} secretKey - Secret Key
   */
  setCredentials(apiKey, secretKey) {
    this.apiKey = apiKey;
    this.secretKey = secretKey;
    this.accessToken = null; // 清除旧 token
    this.logger.info('已更新 API 凭据');
  }

  /**
   * 获取 Access Token
   * @returns {Promise<string>}
   */
  async getAccessToken() {
    // 检查 token 是否仍然有效
    if (this.accessToken && Date.now() < this.tokenExpireTime) {
      return this.accessToken;
    }

    this.logger.info('正在获取新的 Access Token');

    try {
      const response = await fetch(`${this.tokenUrl}?grant_type=client_credentials&client_id=${this.apiKey}&client_secret=${this.secretKey}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        }
      });

      if (!response.ok) {
        throw new Error(`获取 Token 失败: ${response.status}`);
      }

      const data = await response.json();

      if (data.error) {
        throw new Error(`获取 Token 失败: ${data.error_description}`);
      }

      this.accessToken = data.access_token;
      // 提前5分钟过期
      this.tokenExpireTime = Date.now() + (data.expires_in - 300) * 1000;

      this.logger.info('Access Token 获取成功');
      return this.accessToken;
    } catch (error) {
      this.logger.error('获取 Access Token 失败', error);
      throw error;
    }
  }

  /**
   * 识别图片文字（URL 方式）
   * @param {string} imageUrl - 图片 URL
   * @returns {Promise<Object>} - 识别结果
   */
  async recognizeUrl(imageUrl) {
    try {
      this.logger.info(`开始识别图片: ${imageUrl}`);

      const token = await this.getAccessToken();

      // 使用 URL 参数方式
      const url = `${this.apiUrl}?access_token=${token}`;

      const formData = new URLSearchParams();
      formData.append('url', imageUrl);

      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: formData
      });

      if (!response.ok) {
        throw new Error(`OCR 请求失败: ${response.status}`);
      }

      const result = await response.json();

      if (result.error_code) {
        throw new Error(`OCR 错误: ${result.error_msg} (${result.error_code})`);
      }

      this.logger.info(`图片识别成功，识别到 ${result.words_result?.length || 0} 行文字`);

      return {
        success: true,
        imageUrl,
        text: this.extractText(result),
        raw: result
      };
    } catch (error) {
      this.logger.error(`图片识别失败: ${imageUrl}`, error);

      return {
        success: false,
        imageUrl,
        error: error.message
      };
    }
  }

  /**
   * 识别图片文字（Base64 方式，备用）
   * @param {string} base64Data - Base64 编码的图片数据
   * @returns {Promise<Object>} - 识别结果
   */
  async recognizeBase64(base64Data) {
    try {
      this.logger.info('开始识别图片 (Base64)');

      const token = await this.getAccessToken();

      const url = `${this.apiUrl}?access_token=${token}`;

      const formData = new URLSearchParams();
      formData.append('image', base64Data);

      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: formData
      });

      if (!response.ok) {
        throw new Error(`OCR 请求失败: ${response.status}`);
      }

      const result = await response.json();

      if (result.error_code) {
        throw new Error(`OCR 错误: ${result.error_msg} (${result.error_code})`);
      }

      this.logger.info(`图片识别成功，识别到 ${result.words_result?.length || 0} 行文字`);

      return {
        success: true,
        text: this.extractText(result),
        raw: result
      };
    } catch (error) {
      this.logger.error('图片识别失败 (Base64)', error);

      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * 从 OCR 结果中提取文本
   * @param {Object} result - OCR 原始结果
   * @returns {string} - 提取的文本
   */
  extractText(result) {
    if (!result.words_result || !Array.isArray(result.words_result)) {
      return '';
    }

    return result.words_result
      .map(item => item.words)
      .join('\n');
  }

  /**
   * 批量识别图片
   * @param {Array<string>} imageUrls - 图片 URL 数组
   * @param {Object} options - 选项
   * @returns {Promise<Array<Object>>} - 识别结果数组
   */
  async recognizeBatch(imageUrls, options = {}) {
    const {
      maxConcurrent = 3, // 最大并发数
      delay = 500, // 每次请求间隔（毫秒）
      onProgress = null // 进度回调
    } = options;

    this.logger.info(`开始批量识别 ${imageUrls.length} 张图片`);

    const results = [];
    let completed = 0;

    // 分批处理
    for (let i = 0; i < imageUrls.length; i += maxConcurrent) {
      const batch = imageUrls.slice(i, i + maxConcurrent);

      const batchResults = await Promise.all(
        batch.map(async (url) => {
          const result = await this.recognizeUrl(url);
          completed++;

          if (onProgress) {
            onProgress(completed, imageUrls.length, url);
          }

          // 延迟避免 QPS 超限
          if (completed < imageUrls.length) {
            await this.sleep(delay);
          }

          return result;
        })
      );

      results.push(...batchResults);
    }

    this.logger.info(`批量识别完成，成功 ${results.filter(r => r.success).length}/${results.length}`);

    return results;
  }

  /**
   * 延迟函数
   */
  sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * 检查服务状态
   * @returns {Promise<Object>} - 服务状态
   */
  async checkStatus() {
    try {
      const token = await this.getAccessToken();
      return {
        success: true,
        authenticated: true,
        tokenValid: !!token
      };
    } catch (error) {
      return {
        success: false,
        authenticated: false,
        error: error.message
      };
    }
  }
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = BaiduOCRService;
} else {
  window.BaiduOCRService = BaiduOCRService;
}
