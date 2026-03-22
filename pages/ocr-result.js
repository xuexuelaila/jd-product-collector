/**
 * OCR 结果页面脚本
 * 负责接收采集数据并执行 OCR 识别
 */

// DOM 元素
const elements = {
  loadingSection: null,
  errorSection: null,
  progressSection: null,
  resultsSection: null,
  progressFill: null,
  progressText: null,
  resultsContainer: null,
  exportTextBtn: null,
  exportJsonBtn: null
};

// OCR 处理器
let ocrProcessor = null;

// 识别结果
let ocrResults = [];
let currentProducts = [];

// 初始化
document.addEventListener('DOMContentLoaded', () => {
  initElements();
  initEvents();
  waitForData();
});

/**
 * 初始化 DOM 元素
 */
function initElements() {
  elements.loadingSection = document.getElementById('loadingSection');
  elements.errorSection = document.getElementById('errorSection');
  elements.progressSection = document.getElementById('progressSection');
  elements.resultsSection = document.getElementById('resultsSection');
  elements.progressFill = document.getElementById('progressFill');
  elements.progressText = document.getElementById('progressText');
  elements.resultsContainer = document.getElementById('resultsContainer');
  elements.exportTextBtn = document.getElementById('exportTextBtn');
  elements.exportJsonBtn = document.getElementById('exportJsonBtn');
}

/**
 * 初始化事件
 */
function initEvents() {
  elements.exportTextBtn?.addEventListener('click', exportPlainText);
  elements.exportJsonBtn?.addEventListener('click', exportJSON);
}

/**
 * 等待接收数据
 */
function waitForData() {
  // 监听来自 popup 的消息
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'START_OCR') {
      startOCR(message.products, message.settings);
      sendResponse({ received: true });
    }
  });
}

/**
 * 开始 OCR 识别
 */
async function startOCR(products, settings) {
  try {
    hideError();
    showProgress();

    // 检查设置
    if (!settings || !settings.apiKey || !settings.secretKey) {
      throw new Error('未配置百度 OCR API Key，请先在设置页面配置');
    }

    currentProducts = products;

    // 初始化 OCR 处理器
    ocrProcessor = new window.OCRProcessor({
      maxConcurrent: 3,
      delay: 500,
      onProgress: updateProgress
    });

    // 设置 API 凭据
    ocrProcessor.setCredentials(settings.apiKey, settings.secretKey);

    // 提取详情图
    const fetcher = new window.ImageFetcher();
    const productsWithImages = products.map(product => {
      const detailImages = product.detailImages || (product.data && product.data.detailImages) || [];
      return {
        skuId: product.skuId || (product.data && product.data.skuId),
        title: product.title || (product.data && product.data.title),
        detailImages: fetcher.processUrls(detailImages)
      };
    }).filter(p => p.detailImages.length > 0);

    if (productsWithImages.length === 0) {
      throw new Error('没有可识别的详情图片');
    }

    updateProgress({
      type: 'init',
      text: `准备识别 ${productsWithImages.length} 个商品的详情图`
    });

    // 开始识别
    const result = await ocrProcessor.recognizeBatch(productsWithImages);
    ocrResults = result.results;

    // 显示结果
    showResults(result);

  } catch (error) {
    console.error('OCR 识别失败:', error);
    showError(error.message);
  }
}

/**
 * 更新进度
 */
function updateProgress(data) {
  if (!data) return;

  let text = '';
  let progress = 0;

  if (data.type === 'product') {
    text = `正在处理第 ${data.completed}/${data.total} 个商品`;
    progress = (data.completed / data.total) * 100;
  } else if (data.type === 'init') {
    text = data.text || '准备中...';
  } else {
    text = `正在识别: ${data.completed}/${data.total}`;
    progress = (data.completed / data.total) * 100;
  }

  elements.progressText.textContent = text;
  elements.progressFill.style.width = `${progress}%`;
}

/**
 * 显示结果
 */
function showResults(result) {
  hideLoading();
  hideProgress();
  elements.resultsSection.style.display = 'block';

  let html = '';

  for (const item of result.results) {
    if (item.error) {
      html += `
        <div class="result-item">
          <h3>${item.title || '未知商品'}</h3>
          <div class="sku-id">SKU: ${item.skuId || '未知'}</div>
          <div class="error-message">识别失败: ${item.error}</div>
        </div>
      `;
      continue;
    }

    const textPreview = item.fullText ?
      item.fullText.substring(0, 500) + (item.fullText.length > 500 ? '...' : '') :
      '(无文字内容)';

    html += `
      <div class="result-item">
        <h3>${item.title || '未知商品'}</h3>
        <div class="sku-id">SKU: ${item.skuId || '未知'} | 图片: ${item.imageCount} | 成功: ${item.successCount}</div>
        <div class="text-content">${escapeHtml(textPreview)}</div>
      </div>
    `;
  }

  if (result.errors && result.errors.length > 0) {
    html += '<h2 style="margin: 30px 0 20px;">失败的商品</h2>';
    for (const err of result.errors) {
      html += `
        <div class="result-item">
          <h3>${err.skuId || '未知商品'}</h3>
          <div class="error-message">${err.error}</div>
        </div>
      `;
    }
  }

  elements.resultsContainer.innerHTML = html;
}

/**
 * 导出纯文本
 */
function exportPlainText() {
  if (!ocrProcessor || ocrResults.length === 0) {
    alert('没有可导出的结果');
    return;
  }

  const text = ocrProcessor.exportPlainText();
  downloadFile(text, `jd_ocr_${Date.now()}.txt`, 'text/plain');
}

/**
 * 导出 JSON
 */
function exportJSON() {
  if (!ocrProcessor || ocrResults.length === 0) {
    alert('没有可导出的结果');
    return;
  }

  const json = ocrProcessor.exportJSON();
  downloadFile(JSON.stringify(json, null, 2), `jd_ocr_${Date.now()}.json`, 'application/json');
}

/**
 * 下载文件
 */
function downloadFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * HTML 转义
 */
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

/**
 * 显示/隐藏辅助函数
 */
function hideLoading() {
  elements.loadingSection.style.display = 'none';
}

function showProgress() {
  elements.progressSection.style.display = 'block';
}

function hideProgress() {
  elements.progressSection.style.display = 'none';
}

function showError(message) {
  hideLoading();
  hideProgress();
  elements.errorSection.textContent = message;
  elements.errorSection.style.display = 'block';
}

function hideError() {
  elements.errorSection.style.display = 'none';
}
